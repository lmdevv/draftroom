import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

function readUIntBase128(bytes: Uint8Array, start: number) {
  let accum = 0;

  for (let i = 0; i < 5; i += 1) {
    const b = bytes[start + i];

    if (b === undefined) return undefined;
    accum = (accum << 7) | (b & 0x7f);

    if ((b & 0x80) === 0) return { value: accum, next: start + i + 1 };
  }

  return undefined;
}

/** Change the `fvar` record of one axis inside a real WOFF2 file. */
function editAxis(
  woff2: Uint8Array,
  targetTag: string,
  edit: (record: DataView) => void,
): Uint8Array {
  const view = new DataView(woff2.buffer, woff2.byteOffset, woff2.byteLength);
  const numTables = view.getUint16(12, false);
  const totalComp = view.getUint32(20, false);

  const entries: { readonly tagIdx: number; readonly len: number }[] = [];
  let offset = 48;

  for (let i = 0; i < numTables; i += 1) {
    const flags = woff2[offset] ?? 0;
    offset += 1;
    const tagIdx = flags & 0x3f;

    if (tagIdx === 63) offset += 4;
    const orig = readUIntBase128(woff2, offset);

    if (orig === undefined) throw new Error("Invalid WOFF2 directory");
    offset = orig.next;
    let streamLen = orig.value;
    const tv = (flags >>> 6) & 3;
    const isTransformed = tagIdx === 10 || tagIdx === 11 ? tv !== 3 : tagIdx === 3 && tv === 1;

    if (isTransformed) {
      const tr = readUIntBase128(woff2, offset);

      if (tr === undefined) throw new Error("Invalid transformed WOFF2 length");
      offset = tr.next;
      streamLen = tr.value;
    }

    entries.push({ tagIdx, len: streamLen });
  }

  const dirEnd = offset;
  const raw = new Uint8Array(brotliDecompressSync(woff2.subarray(dirEnd, dirEnd + totalComp)));

  let cursor = 0;

  for (const entry of entries) {
    // Known WOFF2 tag index 47 is `fvar`.
    if (entry.tagIdx === 47) {
      const fvarView = new DataView(raw.buffer, raw.byteOffset + cursor, entry.len);
      const axesOffset = fvarView.getUint16(4, false);
      const axisCount = fvarView.getUint16(8, false);
      const axisSize = fvarView.getUint16(10, false);

      for (let i = 0; i < axisCount; i += 1) {
        const rec = cursor + axesOffset + i * axisSize;

        const tag = String.fromCharCode(
          raw[rec] ?? 0,
          raw[rec + 1] ?? 0,
          raw[rec + 2] ?? 0,
          raw[rec + 3] ?? 0,
        );

        if (tag === targetTag) edit(new DataView(raw.buffer, raw.byteOffset + rec, axisSize));
      }
    }

    cursor += entry.len;
  }

  const recompressed = new Uint8Array(
    brotliCompressSync(raw, {
      params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT },
    }),
  );

  const paddedLen = (dirEnd + recompressed.byteLength + 3) & ~3;
  const out = new Uint8Array(paddedLen);
  out.set(woff2.subarray(0, dirEnd), 0);
  out.set(recompressed, dirEnd);

  const outView = new DataView(out.buffer);
  outView.setUint32(8, out.byteLength, false);
  outView.setUint32(20, recompressed.byteLength, false);

  return out;
}

/** Set the hidden bit (0x0001) of an axis. */
export function hideAxis(woff2: Uint8Array, tag: string): Uint8Array {
  return editAxis(woff2, tag, (record) =>
    record.setUint16(16, record.getUint16(16, false) | 0x0001, false),
  );
}

/** Give an axis another name. It changes the outlines as before. */
export function renameAxis(woff2: Uint8Array, tag: string, next: string): Uint8Array {
  return editAxis(woff2, tag, (record) => {
    for (let index = 0; index < 4; index += 1) record.setUint8(index, next.charCodeAt(index));
  });
}
