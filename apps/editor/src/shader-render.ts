import { Option, Predicate, Schema } from "effect";
import {
  LegacyShaderFillStruct,
  migrateLegacyShaderFill,
  migrateOmittedShaderDefaults,
  shaderDefinition,
  ShaderFillStruct,
  shaderPrimaryColors,
  validShaderFill,
  type PaintSurface,
  type ShaderFill,
  type ShaderSurface,
} from "@draftroom/core";
import { onShaderAssetReady, renderShaderGl } from "./shader-gl.ts";

type Rgb = readonly [number, number, number];

type RenderOptions = {
  readonly width?: number;
  readonly height?: number;
  readonly time?: number;
  readonly opacity?: number;
  readonly pixelRatio?: number;
};

const fallbackBaseMaxDimension = 256;

const fallbackScaledMaxDimension = 384;

/** Maximum WebGL shader surface area matching @paper-design/shaders ShaderMount. */
export const shaderMaxPixelCount = 1920 * 1080 * 4;

/** Minimum live render pixel ratio matching @paper-design/shaders ShaderMount. */
export const shaderMinLivePixelRatio = 2;

const cacheLimit = 64;

/** A full-size shader image can take many megabytes, so the cache is also limited by length. */
const cacheMaxLength = 64 * 1024 * 1024;

const dataUrlCache = new Map<string, string>();

onShaderAssetReady(() => {
  dataUrlCache.clear();
});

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

function parseHexRgb(hex: string): Rgb {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);

  return [Number.isFinite(r) ? r : 0, Number.isFinite(g) ? g : 0, Number.isFinite(b) ? b : 0];
}

function fnv1a(text: string): number {
  let hash = 2166136261;

  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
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

/** Bounded surface dimensions and effective pixel ratio computed for shader rendering. */
export type ShaderSurfaceDimensions = {
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
};

/**
 * Compute backing dimensions and effective pixel ratio matching @paper-design/shaders ShaderMount.
 * Caps total area at `maxPixelCount` (default 1920×1080×4) and scales `pixelRatio` by the same factor
 * so pattern uniforms stay true to CSS coordinates even when capped.
 */
export function shaderSurfaceSize(
  width: number,
  height: number,
  pixelRatio = 1,
  maxPixelCount = shaderMaxPixelCount,
): ShaderSurfaceDimensions {
  const cssWidth = Math.max(1, Math.round(Number.isFinite(width) && width > 0 ? width : 128));
  const cssHeight = Math.max(1, Math.round(Number.isFinite(height) && height > 0 ? height : 128));
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const targetWidth = cssWidth * ratio;
  const targetHeight = cssHeight * ratio;
  const totalPixels = targetWidth * targetHeight;
  const scale = totalPixels > maxPixelCount ? Math.sqrt(maxPixelCount / totalPixels) : 1;
  const backingWidth = Math.max(1, Math.round(targetWidth * scale));
  const backingHeight = Math.max(1, Math.round(targetHeight * scale));

  return {
    width: backingWidth,
    height: backingHeight,
    pixelRatio: backingWidth / cssWidth,
  };
}

function cpuFallbackSurfaceSize(width: number, height: number, pixelRatio = 1) {
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const safeW = Number.isFinite(width) && width > 0 ? width * ratio : 128;
  const safeH = Number.isFinite(height) && height > 0 ? height * ratio : 128;
  const limit = ratio > 1 ? fallbackScaledMaxDimension : fallbackBaseMaxDimension;
  const longest = Math.max(safeW, safeH);
  const scale = longest > limit ? limit / longest : 1;

  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

function fallbackSeed(fill: ShaderFill): number {
  const signature = JSON.stringify({
    kind: fill.kind,
    params: fill.params,
    colors: fill.colors,
    image: fill.image?.slice(0, 64),
    frame: fill.frame ?? 0,
    scale: fill.scale ?? 1,
    rotation: fill.rotation ?? 0,
    offsetX: fill.offsetX ?? 0,
    offsetY: fill.offsetY ?? 0,
  });

  return fnv1a(signature);
}

/**
 * Pure deterministic RGBA pixel buffer generator for static fallbacks when WebGL2 is unavailable.
 * Produces identical output across repeated calls for the same fill parameters and time.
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
  const colors = shaderPrimaryColors(fill);
  const rawPalette = colors.map(parseHexRgb);

  const palette: readonly Rgb[] =
    rawPalette.length === 1 && rawPalette[0] !== undefined
      ? [
          rawPalette[0],
          [
            Math.round(rawPalette[0][0] * 0.45),
            Math.round(rawPalette[0][1] * 0.45),
            Math.round(rawPalette[0][2] * 0.45),
          ] as const,
        ]
      : rawPalette;

  const def = shaderDefinition(fill.kind);
  const effectiveTime = def.animated ? time : 0;
  const seed = fallbackSeed(fill);
  const rand = mulberry32(seed + 101);
  const count = Math.max(4, palette.length * 2);
  const phase = effectiveTime * 1.4 + ((fill.frame ?? 0) / 1000) * 0.5;
  const seedPhase = (seed % 360) * (Math.PI / 180);
  const scale = fill.scale ?? 1;

  const nodes: { readonly x: number; readonly y: number; readonly rgb: Rgb }[] = [];

  for (let i = 0; i < count; i += 1) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const rows = Math.max(1, Math.ceil(count / 2) - 1);
    const baseX = (col === 0 ? 0.18 : 0.82) + (rand() - 0.5) * 0.34;
    const baseY = (rows === 0 ? 0.5 : 0.14 + (row / rows) * 0.72) + (rand() - 0.5) * 0.28;
    const freqX = 0.7 + rand() * 0.9;
    const freqY = 0.7 + rand() * 0.9;
    const offset = rand() * Math.PI * 2;
    const radius = 0.18;
    const rgb = palette[i % palette.length] ?? ([99, 70, 237] as const);

    nodes.push({
      x: baseX + Math.cos(phase * freqX + offset) * radius,
      y: baseY + Math.sin(phase * freqY + offset) * radius,
      rgb,
    });
  }

  const sigma = 0.46 / Math.sqrt(Math.max(0.1, scale));
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);
  const warpFreq = Math.PI * 2 * Math.min(4, Math.max(0.5, scale));
  const invW = safeW > 1 ? 1 / (safeW - 1) : 0;
  const invH = safeH > 1 ? 1 / (safeH - 1) : 0;

  let offset = 0;

  for (let y = 0; y < safeH; y += 1) {
    const v = y * invH;

    for (let x = 0; x < safeW; x += 1) {
      const u = x * invW;
      const wu = u + 0.09 * Math.sin(v * warpFreq + phase + seedPhase);
      const wv = v + 0.09 * Math.cos(u * warpFreq - phase + seedPhase * 0.7);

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

  return pixels;
}

/** Draw a shader frame via shared WebGL2, falling back to a deterministic 2D static frame. */
export function renderShaderCanvas(
  canvas: HTMLCanvasElement,
  fill: ShaderFill,
  options: RenderOptions = {},
): boolean {
  const ratio =
    options.pixelRatio !== undefined &&
    Number.isFinite(options.pixelRatio) &&
    options.pixelRatio > 0
      ? options.pixelRatio
      : 1;

  const cssWidth = options.width ?? canvas.width;
  const cssHeight = options.height ?? canvas.height;
  const target = shaderSurfaceSize(cssWidth, cssHeight, ratio);

  if (canvas.width !== target.width) canvas.width = target.width;

  if (canvas.height !== target.height) canvas.height = target.height;

  const time = options.time ?? 0;
  const opacity = options.opacity ?? 1;

  if (renderShaderGl(canvas, fill, target.width, target.height, time, opacity, target.pixelRatio))
    return true;

  const fallback = cpuFallbackSurfaceSize(cssWidth, cssHeight, ratio);

  if (canvas.width !== fallback.width) canvas.width = fallback.width;

  if (canvas.height !== fallback.height) canvas.height = fallback.height;

  const context = canvas.getContext("2d");

  if (context === null) return false;

  const pixels = renderShaderPixels(fill, fallback.width, fallback.height, time, opacity);

  const imageData = context.createImageData(fallback.width, fallback.height);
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

function entryLength(key: string, image: string): number {
  return key.length + image.length;
}

/** Keep recent images within a count and total length, dropping the oldest first. */
export function rememberImage(
  cache: Map<string, string>,
  key: string,
  image: string,
  maxLength = cacheMaxLength,
): void {
  cache.delete(key);

  if (entryLength(key, image) > maxLength) return;
  let total = entryLength(key, image);

  for (const [entryKey, entry] of cache) total += entryLength(entryKey, entry);

  for (const [entryKey, entry] of cache) {
    if (cache.size < cacheLimit && total <= maxLength) break;
    cache.delete(entryKey);
    total -= entryLength(entryKey, entry);
  }

  cache.set(key, image);
}

/** Generate a deterministic static PNG data URI for exports, CSS, and offline fallbacks. */
export function shaderDataUrl(
  fill: ShaderFill,
  width: number,
  height: number,
  opacity = 1,
  pixelRatio = 1,
  time?: number,
): string {
  const target = shaderSurfaceSize(width, height, pixelRatio);
  const alpha = clampUnit(opacity);
  const def = shaderDefinition(fill.kind);

  const renderTime =
    time !== undefined && def.animated && !fill.paused && fill.speed !== 0 ? time * fill.speed : 0;

  const key = JSON.stringify([fill, target.width, target.height, target.pixelRatio, alpha]);

  if (time === undefined) {
    const cached = dataUrlCache.get(key);

    if (cached !== undefined) return cached;
  }

  let uri: string | undefined;

  if ("document" in globalThis) {
    const canvas = document.createElement("canvas");

    if (
      renderShaderCanvas(canvas, fill, {
        width,
        height,
        time: renderTime,
        opacity: alpha,
        pixelRatio,
      })
    ) {
      const encoded = canvas.toDataURL("image/png");

      if (encoded.startsWith("data:image/png;base64,")) uri = encoded;
    }
  }

  let resolved = uri;

  if (resolved === undefined) {
    const fallback = cpuFallbackSurfaceSize(width, height, pixelRatio);

    resolved = encodePngDataUrl(
      renderShaderPixels(fill, fallback.width, fallback.height, renderTime, alpha),
      fallback.width,
      fallback.height,
    );
  }

  if (time === undefined) rememberImage(dataUrlCache, key, resolved);

  return resolved;
}

/** Deterministic CSS background declaration for static shader rendering and offline exports. */
export function shaderStyle(
  fill: ShaderFill,
  width: number,
  height: number,
  opacity = 1,
  pixelRatio = 1,
  time?: number,
): PaintSurface {
  return {
    backgroundImage: 'url("' + shaderDataUrl(fill, width, height, opacity, pixelRatio, time) + '")',
    backgroundSize: "100% 100%",
    backgroundRepeat: "no-repeat",
    backgroundPosition: "center",
    backgroundOrigin: "border-box",
  };
}

/** Rasterize shader paints at a pixel density for the shared layer styles. */
export function shaderSurface(pixelRatio = 1, time?: number): ShaderSurface {
  return (fill, size, opacity) =>
    shaderStyle(fill, size.width, size.height, opacity, pixelRatio, time);
}

const metadataOpacity = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

const modernMetadataSchema = Schema.Struct({
  ...ShaderFillStruct.fields,
  opacity: metadataOpacity,
}).check(
  Schema.makeFilter((value) => {
    const { opacity: _opacity, ...shader } = value;

    return validShaderFill(shader);
  }),
);

const legacyMetadataSchema = Schema.Struct({
  ...LegacyShaderFillStruct.fields,
  opacity: metadataOpacity,
});

const shaderMetadataSchema = Schema.fromJsonString(
  Schema.Union([modernMetadataSchema, legacyMetadataSchema]),
);

/** Serialize validated shader configuration metadata for HTML/JSX attributes and CSS comments. */
export function shaderMetadata(fill: ShaderFill, opacity = 1): string {
  return JSON.stringify({
    ...fill,
    opacity: clampUnit(opacity),
  });
}

/** Format a documented CSS comment recording procedural shader settings alongside fallback CSS. */
export function shaderCssComment(fill: ShaderFill, opacity = 1): string {
  return "/* draftroom-shader: " + shaderMetadata(fill, opacity).replaceAll("*/", "*\\/") + " */";
}

/** Minimal element surface inspected when restoring a shader fill from HTML. */
export type ShaderMetadataElement = {
  readonly getAttribute: (name: string) => string | null;
  readonly style: { readonly backgroundImage: string };
};

/** Restore an editable shader fill from an exported Draftroom HTML element. */
export function importShaderPaint(
  element: ShaderMetadataElement,
): { readonly fill: ShaderFill; readonly opacity: number } | undefined {
  const value = element.getAttribute("data-draftroom-shader");

  if (value === null) return undefined;

  const decoded = Schema.decodeOption(shaderMetadataSchema)(value);

  if (Option.isNone(decoded)) return undefined;

  if (!element.style.backgroundImage.includes("data:image/png;base64,")) return undefined;

  const { opacity, ...raw } = decoded.value;

  if (Predicate.hasProperty(raw, "params")) {
    return { fill: migrateOmittedShaderDefaults(raw), opacity };
  }

  return { fill: migrateLegacyShaderFill(raw), opacity };
}
