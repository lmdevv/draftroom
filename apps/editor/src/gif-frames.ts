import { Predicate, Result } from "effect";
import { decode } from "effect/encoding/Base64";
import { isFillEnabled, type FillPaint, type ImageFill, type Layer } from "@draftroom/core";
import { encodePngDataUrl } from "./shader-render.ts";

/** One decoded frame of an animated GIF with its start/end presentation interval in milliseconds. */
type GifTimelineFrame = {
  readonly startMs: number;
  readonly endMs: number;
  readonly dataUrl: string;
};

/** Pre-decoded frame timeline for an animated GIF image source. */
export type GifTimeline = {
  readonly totalDurationMs: number;
  readonly loopCount: number;
  readonly frames: readonly GifTimelineFrame[];
};

const maxGifFrames = 300;

const maxGifPixels = 2048 * 2048;

const defaultFrameDelayMs = 100;

const gifDataPrefix = "data:image/gif;base64,";

/** Return true if a data URL carries a base64 GIF payload. */
function isGifDataUrl(src: string): boolean {
  return src.startsWith(gifDataPrefix);
}

function decodeGifBase64(src: string): Uint8Array | undefined {
  if (!isGifDataUrl(src)) return undefined;
  const decoded = decode(src.slice(gifDataPrefix.length));

  return Result.isSuccess(decoded) ? decoded.success : undefined;
}

function readSubBlocks(bytes: Uint8Array, start: number) {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let pos = start;

  while (pos < bytes.length) {
    const size = bytes[pos] ?? 0;
    pos += 1;

    if (size === 0) break;

    const end = Math.min(bytes.length, pos + size);
    const slice = bytes.subarray(pos, end);
    chunks.push(slice);
    total += slice.byteLength;
    pos = end;
  }

  const data = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { data, next: pos };
}

function decodeLzw(minCodeSize: number, encoded: Uint8Array, pixelCount: number): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;
  const maxTable = 4096;

  const prefix = new Int32Array(maxTable);
  const suffix = new Uint8Array(maxTable);
  const stack = new Uint8Array(maxTable);

  for (let i = 0; i < clearCode; i += 1) {
    prefix[i] = -1;
    suffix[i] = i;
  }

  const output = new Uint8Array(pixelCount);
  let outPos = 0;
  let bitPos = 0;
  const totalBits = encoded.length * 8;

  function readCode(): number {
    if (bitPos + codeSize > totalBits) return endCode;
    let code = 0;

    for (let i = 0; i < codeSize; i += 1) {
      const byteIndex = (bitPos + i) >>> 3;
      const bitIndex = (bitPos + i) & 7;
      const bit = ((encoded[byteIndex] ?? 0) >>> bitIndex) & 1;
      code |= bit << i;
    }

    bitPos += codeSize;

    return code;
  }

  let prevCode = -1;
  let firstChar = 0;

  while (outPos < pixelCount) {
    const code = readCode();

    if (code === endCode) break;

    if (code === clearCode) {
      codeSize = minCodeSize + 1;
      nextCode = endCode + 1;
      prevCode = -1;
      continue;
    }

    let inCode = code;
    let stackLen = 0;

    if (code >= nextCode) {
      if (prevCode < 0) break;
      stack[stackLen] = firstChar;
      stackLen += 1;
      inCode = prevCode;
    }

    while (inCode >= clearCode && stackLen < maxTable) {
      stack[stackLen] = suffix[inCode] ?? 0;
      stackLen += 1;
      inCode = prefix[inCode] ?? -1;
    }

    if (inCode < 0 || inCode >= clearCode) break;

    firstChar = suffix[inCode] ?? 0;
    stack[stackLen] = firstChar;
    stackLen += 1;

    while (stackLen > 0 && outPos < pixelCount) {
      stackLen -= 1;
      output[outPos] = stack[stackLen] ?? 0;
      outPos += 1;
    }

    if (prevCode >= 0 && nextCode < maxTable) {
      prefix[nextCode] = prevCode;
      suffix[nextCode] = firstChar;
      nextCode += 1;

      if (nextCode === 1 << codeSize && codeSize < 12) codeSize += 1;
    }

    prevCode = code;
  }

  return output;
}

function deinterlaceRow(rowIndex: number, height: number): number {
  const pass1 = Math.ceil(height / 8);

  if (rowIndex < pass1) return rowIndex * 8;
  const rem1 = rowIndex - pass1;
  const pass2 = Math.ceil(Math.max(0, height - 4) / 8);

  if (rem1 < pass2) return 4 + rem1 * 8;
  const rem2 = rem1 - pass2;
  const pass3 = Math.ceil(Math.max(0, height - 2) / 4);

  if (rem2 < pass3) return 2 + rem2 * 4;

  return 1 + (rem2 - pass3) * 2;
}

/** Pure GIF89a/GIF87a frame decoder handling global/local palettes, transparency, and disposal. */
export function decodeGifBytesPure(bytes: Uint8Array): GifTimeline | undefined {
  if (bytes.length < 14) return undefined;

  const sig = String.fromCharCode(
    bytes[0] ?? 0,
    bytes[1] ?? 0,
    bytes[2] ?? 0,
    bytes[3] ?? 0,
    bytes[4] ?? 0,
    bytes[5] ?? 0,
  );

  if (sig !== "GIF89a" && sig !== "GIF87a") return undefined;

  const width = (bytes[6] ?? 0) | ((bytes[7] ?? 0) << 8);
  const height = (bytes[8] ?? 0) | ((bytes[9] ?? 0) << 8);

  if (width < 1 || height < 1 || width * height > maxGifPixels) return undefined;

  const packed = bytes[10] ?? 0;
  const hasGct = (packed & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((packed & 0x07) + 1) : 0;
  let pos = 13;

  let gct: Uint8Array | undefined;

  if (hasGct) {
    if (pos + gctSize * 3 > bytes.length) return undefined;
    gct = bytes.subarray(pos, pos + gctSize * 3);
    pos += gctSize * 3;
  }

  const canvas = new Uint8ClampedArray(width * height * 4);
  let delayMs = defaultFrameDelayMs;
  let disposal = 0;
  let transparentIndex = -1;
  let loopCount = 0;
  let cursorMs = 0;
  const frames: GifTimelineFrame[] = [];

  while (pos < bytes.length && frames.length < maxGifFrames) {
    const blockType = bytes[pos] ?? 0;
    pos += 1;

    if (blockType === 0x3b) break;

    if (blockType === 0x21) {
      const label = bytes[pos] ?? 0;
      pos += 1;

      if (label === 0xf9 && pos + 5 <= bytes.length) {
        const blockSize = bytes[pos] ?? 0;

        if (blockSize === 4) {
          const gcePacked = bytes[pos + 1] ?? 0;
          disposal = (gcePacked >>> 2) & 0x07;
          const hasTransparency = (gcePacked & 0x01) !== 0;
          const rawDelay = ((bytes[pos + 2] ?? 0) | ((bytes[pos + 3] ?? 0) << 8)) * 10;
          delayMs = rawDelay >= 20 ? rawDelay : defaultFrameDelayMs;
          transparentIndex = hasTransparency ? (bytes[pos + 4] ?? -1) : -1;
        }

        pos = readSubBlocks(bytes, pos).next;
      } else if (label === 0xff) {
        const appBlock = readSubBlocks(bytes, pos);
        pos = appBlock.next;

        if (appBlock.data.length >= 14) {
          const appId = String.fromCharCode(...appBlock.data.subarray(0, 11));

          if (appId === "NETSCAPE2.0" || appId === "ANIMEXTS1.0") {
            loopCount = (appBlock.data[12] ?? 0) | ((appBlock.data[13] ?? 0) << 8);
          }
        }
      } else {
        pos = readSubBlocks(bytes, pos).next;
      }

      continue;
    }

    if (blockType === 0x2c) {
      if (pos + 10 > bytes.length) break;

      const left = (bytes[pos] ?? 0) | ((bytes[pos + 1] ?? 0) << 8);
      const top = (bytes[pos + 2] ?? 0) | ((bytes[pos + 3] ?? 0) << 8);
      const frameW = (bytes[pos + 4] ?? 0) | ((bytes[pos + 5] ?? 0) << 8);
      const frameH = (bytes[pos + 6] ?? 0) | ((bytes[pos + 7] ?? 0) << 8);
      const localPacked = bytes[pos + 8] ?? 0;
      pos += 9;

      const hasLct = (localPacked & 0x80) !== 0;
      const interlaced = (localPacked & 0x40) !== 0;
      const lctSize = hasLct ? 1 << ((localPacked & 0x07) + 1) : 0;
      let palette = gct;

      if (hasLct) {
        if (pos + lctSize * 3 > bytes.length) break;
        palette = bytes.subarray(pos, pos + lctSize * 3);
        pos += lctSize * 3;
      }

      if (pos >= bytes.length) break;
      const minCodeSize = bytes[pos] ?? 0;
      pos += 1;

      if (minCodeSize < 2 || minCodeSize > 11) break;

      const lzwBlock = readSubBlocks(bytes, pos);
      pos = lzwBlock.next;

      const previous = disposal === 3 ? new Uint8ClampedArray(canvas) : undefined;
      const indices = decodeLzw(minCodeSize, lzwBlock.data, frameW * frameH);

      if (palette !== undefined) {
        for (let y = 0; y < frameH; y += 1) {
          const destY = top + (interlaced ? deinterlaceRow(y, frameH) : y);

          if (destY < 0 || destY >= height) continue;

          for (let x = 0; x < frameW; x += 1) {
            const destX = left + x;

            if (destX < 0 || destX >= width) continue;
            const index = indices[y * frameW + x] ?? 0;

            if (index === transparentIndex) continue;

            const palOffset = index * 3;
            const dstOffset = (destY * width + destX) * 4;
            canvas[dstOffset] = palette[palOffset] ?? 0;
            canvas[dstOffset + 1] = palette[palOffset + 1] ?? 0;
            canvas[dstOffset + 2] = palette[palOffset + 2] ?? 0;
            canvas[dstOffset + 3] = 255;
          }
        }
      }

      const startMs = cursorMs;
      const endMs = cursorMs + delayMs;
      cursorMs = endMs;
      frames.push({ startMs, endMs, dataUrl: encodePngDataUrl(canvas, width, height) });

      if (disposal === 2) {
        for (let y = top; y < Math.min(height, top + frameH); y += 1) {
          for (let x = left; x < Math.min(width, left + frameW); x += 1) {
            const dstOffset = (y * width + x) * 4;
            canvas[dstOffset] = 0;
            canvas[dstOffset + 1] = 0;
            canvas[dstOffset + 2] = 0;
            canvas[dstOffset + 3] = 0;
          }
        }
      } else if (disposal === 3 && previous !== undefined) {
        canvas.set(previous);
      }

      delayMs = defaultFrameDelayMs;
      disposal = 0;
      transparentIndex = -1;
      continue;
    }

    break;
  }

  if (frames.length <= 1) return undefined;

  return { totalDurationMs: cursorMs, loopCount, frames };
}

async function decodeGifWithImageDecoder(bytes: Uint8Array): Promise<GifTimeline | undefined> {
  if (!("ImageDecoder" in globalThis) || !("document" in globalThis)) return undefined;

  try {
    const supported = await ImageDecoder.isTypeSupported("image/gif");

    if (!supported) return undefined;
  } catch {
    return undefined;
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const decoder = new ImageDecoder({ data: copy, type: "image/gif" });

  try {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;

    if (track === null || !track.animated || track.frameCount <= 1) return undefined;

    const frameCount = Math.min(track.frameCount, maxGifFrames);
    const canvas = document.createElement("canvas");
    const frames: GifTimelineFrame[] = [];
    let cursorMs = 0;

    const decodeNext = async (index: number): Promise<boolean> => {
      if (index >= frameCount) return true;
      const { image } = await decoder.decode({ frameIndex: index });

      try {
        if (image.displayWidth * image.displayHeight > maxGifPixels) return false;

        if (canvas.width !== image.displayWidth) canvas.width = image.displayWidth;

        if (canvas.height !== image.displayHeight) canvas.height = image.displayHeight;

        const ctx = canvas.getContext("2d");

        if (ctx === null) return false;

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);

        const durationMs =
          image.duration !== null && image.duration > 0
            ? Math.max(20, Math.round(image.duration / 1000))
            : defaultFrameDelayMs;

        const startMs = cursorMs;
        const endMs = cursorMs + durationMs;
        cursorMs = endMs;
        frames.push({ startMs, endMs, dataUrl: canvas.toDataURL("image/png") });
      } finally {
        image.close();
      }

      return decodeNext(index + 1);
    };

    if (!(await decodeNext(0))) return undefined;

    const rawLoops = track.repetitionCount;
    const loopCount = Number.isFinite(rawLoops) && rawLoops >= 0 ? rawLoops : 0;

    return frames.length > 1 ? { totalDurationMs: cursorMs, loopCount, frames } : undefined;
  } catch {
    return undefined;
  } finally {
    decoder.close();
  }
}

/** Decode an animated GIF data URL into timed PNG frames; returns undefined for static GIFs. */
export async function decodeAnimatedGif(src: string): Promise<GifTimeline | undefined> {
  const bytes = decodeGifBase64(src);

  if (bytes === undefined) return undefined;

  const native = await decodeGifWithImageDecoder(bytes);

  if (native !== undefined) return native;

  return decodeGifBytesPure(bytes);
}

/** Resolve the exact GIF frame data URL at `timeMs` respecting loop count and wrap-around. */
export function gifFrameAtTime(timeline: GifTimeline, timeMs: number): string {
  const first = timeline.frames[0];
  const last = timeline.frames[timeline.frames.length - 1];

  if (first === undefined || last === undefined) return "";

  if (timeMs <= 0 || timeline.totalDurationMs <= 0) return first.dataUrl;

  if (timeline.loopCount > 0 && timeMs >= timeline.totalDurationMs * timeline.loopCount) {
    return last.dataUrl;
  }

  const wrapped = timeMs % timeline.totalDurationMs;

  for (const frame of timeline.frames) {
    if (wrapped < frame.endMs) return frame.dataUrl;
  }

  return last.dataUrl;
}

function collectLayerGifs(layer: Layer, urls: Set<string>): void {
  const checkFill = (fill: Layer["fill"]) => {
    if (!Predicate.isString(fill) && fill.kind === "image" && isGifDataUrl(fill.src)) {
      urls.add(fill.src);
    }
  };

  if (isFillEnabled(layer)) checkFill(layer.fill);

  if (layer.fillStack !== undefined) {
    for (const row of layer.fillStack.above) {
      if (row.fillEnabled) checkFill(row.fill);
    }

    for (const row of layer.fillStack.below) {
      if (row.fillEnabled) checkFill(row.fill);
    }
  }
}

/** The bytes of the color table that a packed field announces. */
function tableBytes(packed: number): number {
  return (packed & 0x80) === 0 ? 0 : 3 * (1 << ((packed & 0x07) + 1));
}

/** Count image blocks up to the second one, without decoding any pixels. */
function hasSecondFrame(bytes: Uint8Array): boolean {
  let pos = 13 + tableBytes(bytes[10] ?? 0);
  let frames = 0;

  while (pos < bytes.length) {
    const block = bytes[pos];

    if (block === 0x21) pos = readSubBlocks(bytes, pos + 2).next;
    else if (block === 0x2c) {
      frames += 1;

      if (frames === 2) return true;
      // The image header is ten bytes, then its colors and the code size.
      pos = readSubBlocks(bytes, pos + 11 + tableBytes(bytes[pos + 9] ?? 0)).next;
    } else return false;
  }

  return false;
}

/** Whether any visible fill is a GIF with several frames. */
export function hasMovingGif(layers: readonly Layer[]): boolean {
  const urls = new Set<string>();

  for (const layer of layers) collectLayerGifs(layer, urls);

  return [...urls].some((url) => {
    const bytes = decodeGifBase64(url);

    return bytes !== undefined && hasSecondFrame(bytes);
  });
}

/** Decode all unique animated GIF fills present in `layers` once before video rendering. */
export async function prepareAnimatedGifs(
  layers: readonly Layer[],
): Promise<ReadonlyMap<string, GifTimeline>> {
  const urls = new Set<string>();

  for (const layer of layers) collectLayerGifs(layer, urls);

  const decoded = await Promise.all(
    Array.from(urls, async (url) => [url, await decodeAnimatedGif(url)] as const),
  );

  const timelines = new Map<string, GifTimeline>();

  for (const [url, timeline] of decoded) {
    if (timeline !== undefined) timelines.set(url, timeline);
  }

  return timelines;
}

function replaceFillGif(
  fill: Layer["fill"],
  timelines: ReadonlyMap<string, GifTimeline>,
  timeMs: number,
): Layer["fill"] {
  if (Predicate.isString(fill) || fill.kind !== "image") return fill;
  const timeline = timelines.get(fill.src);

  if (timeline === undefined) return fill;

  return { ...fill, src: gifFrameAtTime(timeline, timeMs) } satisfies ImageFill;
}

function replacePaintGif(
  paint: FillPaint,
  timelines: ReadonlyMap<string, GifTimeline>,
  timeMs: number,
): FillPaint {
  const nextFill = replaceFillGif(paint.fill, timelines, timeMs);

  return nextFill === paint.fill ? paint : { ...paint, fill: nextFill };
}

/** Return a layer with animated GIF sources replaced by their exact frame at `timeMs`. */
export function layerWithGifTime(
  layer: Layer,
  timelines: ReadonlyMap<string, GifTimeline>,
  timeMs: number,
): Layer {
  if (timelines.size === 0) return layer;

  const nextFill = replaceFillGif(layer.fill, timelines, timeMs);
  let stackChanged = false;
  let nextStack = layer.fillStack;

  if (layer.fillStack !== undefined) {
    const above = layer.fillStack.above.map((row) => replacePaintGif(row, timelines, timeMs));
    const below = layer.fillStack.below.map((row) => replacePaintGif(row, timelines, timeMs));

    stackChanged =
      above.some((row, idx) => row !== layer.fillStack?.above[idx]) ||
      below.some((row, idx) => row !== layer.fillStack?.below[idx]);

    if (stackChanged) nextStack = { above, below };
  }

  if (nextFill === layer.fill && !stackChanged) return layer;

  return nextStack === undefined
    ? { ...layer, fill: nextFill }
    : { ...layer, fill: nextFill, fillStack: nextStack };
}
