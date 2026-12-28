import { deflateSync } from "node:zlib";

const pngSignature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

const crcTable = buildCrcTable();

function buildCrcTable(): Uint32Array {
  const table = new Uint32Array(256);

  for (let n = 0; n < 256; n += 1) {
    let c = n;

    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }

  return table;
}

/** Standard IEEE 802.3 CRC-32 checksum shared by PNG chunks and ZIP entries. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (const byte of bytes) crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);

  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);

  for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)), false);

  return chunk;
}

function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);

  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(raw, { level: 9 });

  const parts = [
    pngSignature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", new Uint8Array(0)),
  ];

  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;

  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }

  return output;
}

function roundedBoxSignedDistance(
  px: number,
  py: number,
  halfWidth: number,
  halfHeight: number,
  radius: number,
): number {
  const qx = Math.abs(px) - halfWidth + radius;
  const qy = Math.abs(py) - halfHeight + radius;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);

  return outside + inside - radius;
}

function blendPixel(
  rgba: Uint8Array,
  index: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
): void {
  const a = Math.max(0, Math.min(1, alpha));

  if (a <= 0) return;
  const dstA = (rgba[index + 3] ?? 0) / 255;
  const outA = a + dstA * (1 - a);

  if (outA <= 0) return;
  const dstR = rgba[index] ?? 0;
  const dstG = rgba[index + 1] ?? 0;
  const dstB = rgba[index + 2] ?? 0;

  rgba[index] = Math.round((r * a + dstR * dstA * (1 - a)) / outA);
  rgba[index + 1] = Math.round((g * a + dstG * dstA * (1 - a)) / outA);
  rgba[index + 2] = Math.round((b * a + dstB * dstA * (1 - a)) / outA);
  rgba[index + 3] = Math.round(outA * 255);
}

/**
 * Render an original Draftroom Snapshot icon (rounded slate-indigo frame with viewfinder corner
 * brackets and an inner layered card) as a crisp RGBA PNG buffer at the requested square size.
 */
export function renderExtensionIconPng(size: number): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const half = size / 2;
  const pad = size * 0.06;
  const tileHalf = half - pad;
  const tileRadius = size * 0.22;

  const bracketOuter = size * 0.31;
  const bracketStroke = Math.max(1.25, size * 0.068);
  const bracketArm = size * 0.17;
  const innerCardHalfW = size * 0.145;
  const innerCardHalfH = size * 0.125;
  const innerCardRadius = Math.max(1, size * 0.045);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5 - half;
      const py = y + 0.5 - half;
      const idx = (y * size + x) * 4;

      const tileDist = roundedBoxSignedDistance(px, py, tileHalf, tileHalf, tileRadius);
      const tileAlpha = Math.max(0, Math.min(1, 0.5 - tileDist));

      if (tileAlpha > 0) {
        const t = Math.max(0, Math.min(1, (px + py + size) / (2 * size)));
        const bgR = Math.round(28 + t * 24);
        const bgG = Math.round(33 + t * 18);
        const bgB = Math.round(64 + t * 88);
        blendPixel(rgba, idx, bgR, bgG, bgB, tileAlpha);
      }

      // Four viewfinder corner brackets framing the captured layer.
      const ax = Math.abs(px);
      const ay = Math.abs(py);

      const inOuterSquare = ax <= bracketOuter && ay <= bracketOuter;

      const onHorizontalArm =
        ay >= bracketOuter - bracketStroke && ay <= bracketOuter && ax >= bracketOuter - bracketArm;

      const onVerticalArm =
        ax >= bracketOuter - bracketStroke && ax <= bracketOuter && ay >= bracketOuter - bracketArm;

      if (inOuterSquare && (onHorizontalArm || onVerticalArm)) {
        blendPixel(rgba, idx, 248, 250, 252, 0.96);
      }

      // Center captured card layer with an accent highlight bar.
      const cardDist = roundedBoxSignedDistance(
        px,
        py,
        innerCardHalfW,
        innerCardHalfH,
        innerCardRadius,
      );

      const cardAlpha = Math.max(0, Math.min(1, 0.5 - cardDist));

      if (cardAlpha > 0) {
        const topBand = py < -innerCardHalfH + size * 0.065;

        if (topBand) blendPixel(rgba, idx, 129, 140, 248, cardAlpha);
        else blendPixel(rgba, idx, 226, 232, 240, cardAlpha * 0.92);
      }
    }
  }

  return encodePng(size, size, rgba);
}
