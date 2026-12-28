/** One table of a TrueType or OpenType font. */
export type SfntTable = {
  readonly tag: string;
  readonly bytes: Uint8Array;
};

const headTag = "head";

const wholeFontSum = 0xb1b0afba;

function sum32(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;

  for (let offset = 0; offset < bytes.byteLength; offset += 4) {
    // A table can end in the middle of a word. The rest of that word counts as zeros.
    const word =
      offset + 4 <= bytes.byteLength
        ? view.getUint32(offset, false)
        : ((bytes[offset] ?? 0) << 24) |
          ((bytes[offset + 1] ?? 0) << 16) |
          ((bytes[offset + 2] ?? 0) << 8);

    sum = (sum + word) >>> 0;
  }

  return sum;
}

/** Write tables into a standalone font file with fresh offsets and checksums. */
export function writeSfnt(version: number, tables: readonly SfntTable[]): Uint8Array<ArrayBuffer> {
  const sorted = tables.toSorted((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const count = sorted.length;
  const entrySelector = Math.max(0, Math.floor(Math.log2(Math.max(1, count))));
  const searchRange = 2 ** entrySelector * 16;
  const headerSize = 12 + count * 16;

  const total = sorted.reduce(
    (size, table) => size + Math.ceil(table.bytes.byteLength / 4) * 4,
    headerSize,
  );

  const output = new Uint8Array(total);
  const view = new DataView(output.buffer);
  view.setUint32(0, version, false);
  view.setUint16(4, count, false);
  view.setUint16(6, searchRange, false);
  view.setUint16(8, entrySelector, false);
  view.setUint16(10, count * 16 - searchRange, false);

  let offset = headerSize;
  let headOffset: number | undefined;

  for (const [index, table] of sorted.entries()) {
    const { bytes, tag } = table;
    const record = 12 + index * 16;
    output.set(bytes, offset);

    if (tag === headTag && bytes.byteLength >= 12) {
      headOffset = offset;
      view.setUint32(offset + 8, 0, false);
    }

    for (let letter = 0; letter < 4; letter += 1)
      output[record + letter] = tag.charCodeAt(letter) & 0xff;

    view.setUint32(record + 4, sum32(output.subarray(offset, offset + bytes.byteLength)), false);
    view.setUint32(record + 8, offset, false);
    view.setUint32(record + 12, bytes.byteLength, false);
    offset += Math.ceil(bytes.byteLength / 4) * 4;
  }

  if (headOffset !== undefined)
    view.setUint32(headOffset + 8, (wholeFontSum - sum32(output)) >>> 0, false);

  return output;
}
