import { Option, Schema } from "effect";
import { ShaderFill } from "@draftroom/core";
import type { CSSProperties } from "react";

type Rgb = readonly [number, number, number];

type RenderOptions = {
  readonly width?: number;
  readonly height?: number;
  readonly time?: number;
  readonly opacity?: number;
  readonly pixelRatio?: number;
};

const baseMaxDimension = 256;

const scaledMaxDimension = 384;

const cacheLimit = 64;

const dataUrlCache = new Map<string, string>();

const base64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const crcTable = (() => {
  const table = new Uint32Array(256);

  for (let n = 0; n < 256; n += 1) {
    let c = n;

    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }

    table[n] = c >>> 0;
  }

  return table;
})();

function clampByte(value: number): number {
  if (value <= 0) return 0;

  if (value >= 255) return 255;

  return Math.round(value);
}

function clampUnit(value: number): number {
  if (value <= 0) return 0;

  if (value >= 1) return 1;

  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;

  if (span === 0) return x < edge0 ? 0 : 1;
  const t = clampUnit((x - edge0) / span);

  return t * t * (3 - 2 * t);
}

function parseHexRgb(hex: string): Rgb {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);

  return [Number.isFinite(r) ? r : 0, Number.isFinite(g) ? g : 0, Number.isFinite(b) ? b : 0];
}

function mulberry32(seed: number): () => number {
  let state = (seed | 0) + 0x6d2b79f5;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2d(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);

  return (h >>> 0) / 4294967296;
}

function samplePalette(palette: readonly Rgb[], t: number): Rgb {
  const first = palette[0] ?? ([0, 0, 0] as const);

  if (palette.length <= 1) return first;
  const clamped = clampUnit(t) * (palette.length - 1);
  const low = Math.floor(clamped);
  const high = Math.min(palette.length - 1, low + 1);
  const frac = clamped - low;
  const a = palette[low] ?? first;
  const b = palette[high] ?? first;

  return [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac, a[2] + (b[2] - a[2]) * frac];
}

/** Compute bounded deterministic backing dimensions while preserving layer aspect ratio. */
export function shaderSurfaceSize(width: number, height: number, pixelRatio = 1) {
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const safeW = Number.isFinite(width) && width > 0 ? width * ratio : 128;
  const safeH = Number.isFinite(height) && height > 0 ? height * ratio : 128;
  const limit = ratio > 1 ? scaledMaxDimension : baseMaxDimension;
  const longest = Math.max(safeW, safeH);
  const scale = longest > limit ? limit / longest : 1;

  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

function renderMesh(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  palette: readonly Rgb[],
  fill: ShaderFill,
  time: number,
  alpha: number,
) {
  const rand = mulberry32(fill.seed + 101);
  const count = Math.max(4, palette.length * 2);
  const phase = time * 1.4;
  const seedPhase = (fill.seed % 360) * (Math.PI / 180);

  const nodes: {
    readonly x: number;
    readonly y: number;
    readonly rgb: Rgb;
  }[] = [];

  for (let i = 0; i < count; i += 1) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const rows = Math.max(1, Math.ceil(count / 2) - 1);
    const baseX = (col === 0 ? 0.18 : 0.82) + (rand() - 0.5) * 0.34;
    const baseY = (rows === 0 ? 0.5 : 0.14 + (row / rows) * 0.72) + (rand() - 0.5) * 0.28;
    const freqX = 0.7 + rand() * 0.9;
    const freqY = 0.7 + rand() * 0.9;
    const offset = rand() * Math.PI * 2;
    const radius = 0.2 * (0.3 + 0.7 * fill.intensity);
    const rgb = palette[i % palette.length] ?? ([99, 70, 237] as const);

    nodes.push({
      x: baseX + Math.cos(phase * freqX + offset) * radius,
      y: baseY + Math.sin(phase * freqY + offset) * radius,
      rgb,
    });
  }

  const sigma = 0.46 / Math.sqrt(fill.scale);
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);
  const warpAmp = 0.11 * fill.intensity;
  const warpFreq = Math.PI * 2 * Math.min(4, fill.scale);
  const invW = width > 1 ? 1 / (width - 1) : 0;
  const invH = height > 1 ? 1 / (height - 1) : 0;

  let offset = 0;

  for (let y = 0; y < height; y += 1) {
    const v = y * invH;

    for (let x = 0; x < width; x += 1) {
      const u = x * invW;
      const wu = u + warpAmp * Math.sin(v * warpFreq + phase + seedPhase);
      const wv = v + warpAmp * Math.cos(u * warpFreq - phase + seedPhase * 0.7);

      let sumW = 0;
      let r = 0;
      let g = 0;
      let b = 0;

      for (const node of nodes) {
        const dx = wu - node.x;
        const dy = wv - node.y;
        const w = Math.exp(-(dx * dx + dy * dy) * invTwoSigmaSq) + 0.002;
        sumW += w;
        r += node.rgb[0] * w;
        g += node.rgb[1] * w;
        b += node.rgb[2] * w;
      }

      const invSum = 1 / sumW;
      pixels[offset] = clampByte(r * invSum);
      pixels[offset + 1] = clampByte(g * invSum);
      pixels[offset + 2] = clampByte(b * invSum);
      pixels[offset + 3] = alpha;
      offset += 4;
    }
  }
}

function renderGrain(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  palette: readonly Rgb[],
  fill: ShaderFill,
  time: number,
  alpha: number,
) {
  const base = palette[0] ?? ([38, 38, 54] as const);
  const accent = palette[1] ?? ([244, 232, 193] as const);
  const frameStep = Math.floor(time * 12);
  const seedBase = fill.seed + frameStep * 7919;
  const gridDensity = 160 / fill.scale;
  const invW = width > 1 ? 1 / (width - 1) : 0;
  const invH = height > 1 ? 1 / (height - 1) : 0;
  const strength = fill.intensity;

  let offset = 0;

  for (let y = 0; y < height; y += 1) {
    const v = y * invH;
    const gy = Math.floor(v * gridDensity);

    for (let x = 0; x < width; x += 1) {
      const u = x * invW;
      const gx = Math.floor(u * gridDensity);

      const gradientT = clampUnit(u * 0.55 + v * 0.45);
      const surface = palette.length > 2 ? samplePalette(palette, gradientT) : base;

      const coarse = hash2d(gx, gy, seedBase) * 2 - 1;
      const fine = hash2d(gx * 2 + 17, gy * 2 + 31, seedBase + 131) * 2 - 1;
      const grain = coarse * 0.72 + fine * 0.28;
      const tintMix = clampUnit(0.5 + grain * 0.5) * strength * 0.48;
      const lumaShift = grain * strength * 78;

      const r = surface[0] + (accent[0] - surface[0]) * tintMix + lumaShift;
      const g = surface[1] + (accent[1] - surface[1]) * tintMix + lumaShift;
      const b = surface[2] + (accent[2] - surface[2]) * tintMix + lumaShift;

      pixels[offset] = clampByte(r);
      pixels[offset + 1] = clampByte(g);
      pixels[offset + 2] = clampByte(b);
      pixels[offset + 3] = alpha;
      offset += 4;
    }
  }
}

function renderHalftone(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  palette: readonly Rgb[],
  fill: ShaderFill,
  time: number,
  alpha: number,
) {
  const background = palette[0] ?? ([247, 243, 232] as const);

  const dotPalette =
    palette.length > 2 ? palette.slice(1) : [palette[1] ?? ([45, 42, 74] as const)];

  const aspect = width / Math.max(1, height);
  const angle = ((22.5 + (fill.seed % 67)) * Math.PI) / 180;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const cells = 7 * fill.scale;
  const drift = time * 0.35;
  const seedPhase = (fill.seed % 360) * (Math.PI / 180);
  const aa = Math.max(0.025, (cells / Math.max(1, Math.min(width, height))) * 0.9);
  const invW = width > 1 ? 1 / (width - 1) : 0;
  const invH = height > 1 ? 1 / (height - 1) : 0;

  let offset = 0;

  for (let y = 0; y < height; y += 1) {
    const v = y * invH;

    for (let x = 0; x < width; x += 1) {
      const u = x * invW;
      const ax = (u - 0.5) * aspect;
      const ay = v - 0.5;
      const rx = (ax * cosA - ay * sinA) * cells + drift;
      const ry = (ax * sinA + ay * cosA) * cells - drift * 0.6;

      const cellX = Math.floor(rx);
      const cellY = Math.floor(ry);
      const fx = rx - cellX - 0.5;
      const fy = ry - cellY - 0.5;
      const dist = Math.hypot(fx, fy);

      const wave =
        0.5 + 0.5 * Math.sin((cellX + 0.5) * 0.55 + (cellY + 0.5) * 0.42 + seedPhase + time * 1.4);

      const radius = (0.14 + 0.34 * wave) * (0.2 + 0.8 * fill.intensity);
      const mask = 1 - smoothstep(radius - aa, radius + aa, dist);
      const dotColor = samplePalette(dotPalette, clampUnit(u * 0.65 + v * 0.35));

      pixels[offset] = clampByte(background[0] + (dotColor[0] - background[0]) * mask);
      pixels[offset + 1] = clampByte(background[1] + (dotColor[1] - background[1]) * mask);
      pixels[offset + 2] = clampByte(background[2] + (dotColor[2] - background[2]) * mask);
      pixels[offset + 3] = alpha;
      offset += 4;
    }
  }
}

/**
 * Pure deterministic RGBA pixel buffer generator for procedural shader and texture fills.
 * Produces identical output across live rendering and static exports for the same seed and time.
 */
export function renderShaderPixels(
  fill: ShaderFill,
  width: number,
  height: number,
  time = 0,
  opacity = 1,
): Uint8ClampedArray {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const pixels = new Uint8ClampedArray(safeW * safeH * 4);
  const alpha = clampByte(clampUnit(opacity) * 255);
  const palette = fill.colors.map(parseHexRgb);
  const effectiveTime = fill.paused || fill.speed === 0 ? 0 : time;

  switch (fill.kind) {
    case "mesh":
      renderMesh(pixels, safeW, safeH, palette, fill, effectiveTime, alpha);
      break;
    case "grain":
      renderGrain(pixels, safeW, safeH, palette, fill, effectiveTime, alpha);
      break;
    case "halftone":
      renderHalftone(pixels, safeW, safeH, palette, fill, effectiveTime, alpha);
      break;
  }

  return pixels;
}

/** Draw a deterministic procedural shader frame directly into a 2D HTML canvas. */
export function renderShaderCanvas(
  canvas: HTMLCanvasElement,
  fill: ShaderFill,
  options: RenderOptions = {},
): boolean {
  const target = shaderSurfaceSize(
    options.width ?? canvas.width,
    options.height ?? canvas.height,
    options.pixelRatio ?? 1,
  );

  if (canvas.width !== target.width) canvas.width = target.width;

  if (canvas.height !== target.height) canvas.height = target.height;

  const context = canvas.getContext("2d");

  if (context === null) return false;

  const pixels = renderShaderPixels(
    fill,
    target.width,
    target.height,
    options.time ?? 0,
    options.opacity ?? 1,
  );

  const imageData = context.createImageData(target.width, target.height);
  imageData.data.set(pixels);
  context.putImageData(imageData, 0, 0);

  return true;
}

function writeUint32BE(target: Uint8Array, offset: number, value: number) {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function crc32(bytes: Uint8Array, start: number, length: number): number {
  let c = 0xffffffff;

  for (let i = start; i < start + length; i += 1) {
    const byte = bytes[i] ?? 0;
    c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }

  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;

  for (const byte of bytes) {
    s1 = (s1 + byte) % 65521;
    s2 = (s2 + s1) % 65521;
  }

  return ((s2 << 16) | s1) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeUint32BE(out, 0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  writeUint32BE(out, 8 + data.length, crc32(out, 4, 4 + data.length));

  return out;
}

function encodeBase64(bytes: Uint8Array): string {
  let result = "";
  const len = bytes.length;

  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < len ? (bytes[i + 1] ?? 0) : 0;
    const b2 = i + 2 < len ? (bytes[i + 2] ?? 0) : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;

    result +=
      (base64Alphabet[(triple >>> 18) & 63] ?? "") +
      (base64Alphabet[(triple >>> 12) & 63] ?? "") +
      (i + 1 < len ? (base64Alphabet[(triple >>> 6) & 63] ?? "") : "=") +
      (i + 2 < len ? (base64Alphabet[triple & 63] ?? "") : "=");
  }

  return result;
}

/** Pure RGBA-to-PNG data-URI encoder used when no browser canvas encoder is available. */
export function encodePngDataUrl(pixels: Uint8ClampedArray, width: number, height: number): string {
  const stride = width * 4;
  const raw = new Uint8Array(height * (1 + stride));

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + stride);
    raw[rowStart] = 0;
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const maxBlock = 65535;
  const blocks = Math.max(1, Math.ceil(raw.length / maxBlock));
  const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;

  let zOffset = 2;
  let rOffset = 0;

  for (let block = 0; block < blocks; block += 1) {
    const remaining = raw.length - rOffset;
    const chunkLen = Math.min(maxBlock, remaining);
    const isFinal = block === blocks - 1 ? 1 : 0;
    const nlen = chunkLen ^ 0xffff;

    zlib[zOffset] = isFinal;
    zlib[zOffset + 1] = chunkLen & 0xff;
    zlib[zOffset + 2] = (chunkLen >>> 8) & 0xff;
    zlib[zOffset + 3] = nlen & 0xff;
    zlib[zOffset + 4] = (nlen >>> 8) & 0xff;
    zlib.set(raw.subarray(rOffset, rOffset + chunkLen), zOffset + 5);

    zOffset += 5 + chunkLen;
    rOffset += chunkLen;
  }

  writeUint32BE(zlib, zOffset, adler32(raw));

  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, width);
  writeUint32BE(ihdr, 4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = pngChunk("IHDR", ihdr);
  const idatChunk = pngChunk("IDAT", zlib);
  const iendChunk = pngChunk("IEND", new Uint8Array(0));

  const png = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  );

  let pos = 0;
  png.set(signature, pos);
  pos += signature.length;
  png.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  png.set(idatChunk, pos);
  pos += idatChunk.length;
  png.set(iendChunk, pos);

  return "data:image/png;base64," + encodeBase64(png);
}

/** Generate a deterministic static PNG data URI for exports, CSS, and offline fallbacks. */
export function shaderDataUrl(
  fill: ShaderFill,
  width: number,
  height: number,
  opacity = 1,
  pixelRatio = 1,
): string {
  const target = shaderSurfaceSize(width, height, pixelRatio);
  const alpha = clampUnit(opacity);

  const key = [
    fill.kind,
    fill.colors.join(","),
    fill.scale,
    fill.intensity,
    fill.seed,
    target.width,
    target.height,
    alpha,
  ].join("|");

  const cached = dataUrlCache.get(key);

  if (cached !== undefined) return cached;

  let uri: string | undefined;

  if ("document" in globalThis) {
    const canvas = document.createElement("canvas");

    if (
      renderShaderCanvas(canvas, fill, {
        width: target.width,
        height: target.height,
        time: 0,
        opacity: alpha,
        pixelRatio: 1,
      })
    ) {
      const encoded = canvas.toDataURL("image/png");

      if (encoded.startsWith("data:image/png;base64,")) uri = encoded;
    }
  }

  const resolved =
    uri ??
    encodePngDataUrl(
      renderShaderPixels(fill, target.width, target.height, 0, alpha),
      target.width,
      target.height,
    );

  if (dataUrlCache.size >= cacheLimit) {
    const oldest = dataUrlCache.keys().next().value;

    if (oldest !== undefined) dataUrlCache.delete(oldest);
  }

  dataUrlCache.set(key, resolved);

  return resolved;
}

/** Deterministic CSS background declaration for static shader rendering and offline exports. */
export function shaderStyle(
  fill: ShaderFill,
  width: number,
  height: number,
  opacity = 1,
  pixelRatio = 1,
): CSSProperties {
  return {
    backgroundImage: 'url("' + shaderDataUrl(fill, width, height, opacity, pixelRatio) + '")',
    backgroundSize: "100% 100%",
    backgroundRepeat: "no-repeat",
    backgroundPosition: "center",
    backgroundOrigin: "border-box",
  };
}

const shaderMetadataSchema = Schema.fromJsonString(
  Schema.Struct({
    ...ShaderFill.fields,
    opacity: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  }),
);

/** Serialize validated shader configuration metadata for HTML/JSX attributes and CSS comments. */
export function shaderMetadata(fill: ShaderFill, opacity = 1): string {
  return JSON.stringify({
    kind: fill.kind,
    colors: fill.colors,
    scale: fill.scale,
    intensity: fill.intensity,
    seed: fill.seed,
    speed: fill.speed,
    paused: fill.paused,
    opacity: clampUnit(opacity),
  });
}

/** Format a documented CSS comment recording procedural shader settings alongside fallback CSS. */
export function shaderCssComment(fill: ShaderFill, opacity = 1): string {
  return "/* draftroom-shader: " + shaderMetadata(fill, opacity).replaceAll("*/", "*\\/") + " */";
}

/** Restore an editable procedural shader fill from an exported Draftroom HTML element. */
export function importShaderPaint(
  element: HTMLElement,
): { readonly fill: ShaderFill; readonly opacity: number } | undefined {
  const value = element.getAttribute("data-draftroom-shader");

  if (value === null) return undefined;

  const decoded = Schema.decodeOption(shaderMetadataSchema)(value);

  if (Option.isNone(decoded)) return undefined;

  if (!element.style.backgroundImage.includes("data:image/png;base64,")) return undefined;

  const { opacity, ...shader } = decoded.value;

  return { fill: shader, opacity };
}
