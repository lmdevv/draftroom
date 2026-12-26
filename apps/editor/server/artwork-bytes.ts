import { fitsArtwork, type Generation } from "../src/openrouter-protocol.ts";
import { detectImageMime } from "./remote-image.ts";

// Inspect frame headers before giving compressed bytes to a browser decoder.
function jpegSize(bytes: Buffer) {
  let i = 2;

  while (i + 9 < bytes.length && bytes[i] === 255) {
    if (bytes[i + 1] === 255) {
      i++;
      continue;
    }

    const marker = bytes.readUInt8(i + 1);
    const length = bytes.readUInt16BE(i + 2);

    if (marker === 218 || length < 2) return false;

    if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker))
      return fitsArtwork(bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5));
    i += length + 2;
  }

  return false;
}

function webpSize(bytes: Buffer) {
  if (bytes.length < 30) return false;

  switch (bytes.toString("ascii", 12, 16)) {
    case "VP8X":
      return fitsArtwork(1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3));
    case "VP8 ":
      return fitsArtwork(bytes.readUInt16LE(26) & 16383, bytes.readUInt16LE(28) & 16383);
    case "VP8L": {
      const dimensions = bytes.readUInt32LE(21);

      return fitsArtwork(1 + (dimensions & 16383), 1 + ((dimensions >>> 14) & 16383));
    }

    default:
      return false;
  }
}

const palette = (flags: number) => (flags & 128 ? 6 << (flags & 7) : 0);

function gifSize(bytes: Buffer) {
  if (bytes.length < 14) return false;
  const width = bytes.readUInt16LE(6);
  const height = bytes.readUInt16LE(8);

  if (!fitsArtwork(width, height)) return false;

  let i = 13 + palette(bytes.readUInt8(10));
  let frames = 0;

  while (i < bytes.length) {
    const marker = bytes.readUInt8(i++);

    if (marker === 59) return frames > 0;

    if (marker === 44 && i + 10 <= bytes.length) {
      if (
        ++frames * width * height > 16777216 ||
        bytes.readUInt16LE(i + 4) > width ||
        bytes.readUInt16LE(i + 6) > height
      )
        return false;
      i += 10 + palette(bytes.readUInt8(i + 8));
    } else if (marker === 33) i++;
    else return false;

    while (i < bytes.length) {
      const count = bytes.readUInt8(i++);

      if (count === 0) break;
      i += count;
    }
  }

  return false;
}

function validRaster(bytes: Buffer, mime: string) {
  switch (mime) {
    case "image/png":
      return (
        bytes.length >= 33 &&
        bytes.toString("ascii", 12, 16) === "IHDR" &&
        fitsArtwork(bytes.readUInt32BE(16), bytes.readUInt32BE(20))
      );
    case "image/gif":
      return gifSize(bytes);
    case "image/jpeg":
      return jpegSize(bytes);
    case "image/webp":
      return webpSize(bytes);
    default:
      return false;
  }
}

/** Only accept bounded local PNG references, including for image-only tools. */
export function referenceSize(
  url: string,
): { readonly width: number; readonly height: number } | undefined {
  const bytes = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");

  if (detectImageMime(bytes) !== "image/png" || !validRaster(bytes, "image/png")) return undefined;

  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Ignore provider URLs and infer raster formats from bytes. SVG still requires importSvg. */
export function artworkSource(
  bytes: Buffer,
  format: Generation["format"],
  mediaType?: string,
): string | undefined {
  if (bytes.length > 10 * 1024 * 1024) return undefined;

  if (format === "svg") {
    if (
      (mediaType !== undefined && mediaType !== "image/svg+xml") ||
      bytes.length > 2 * 1024 * 1024
    )
      return undefined;
    const xml = bytes.toString("utf8").trim();

    return /^(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(xml) ? xml : undefined;
  }

  const mime = detectImageMime(bytes);

  if (
    mime === undefined ||
    (mediaType !== undefined && mediaType !== mime) ||
    (mime === "image/gif") !== (format === "gif") ||
    !validRaster(bytes, mime)
  )
    return undefined;

  return "data:" + mime + ";base64," + bytes.toString("base64");
}
