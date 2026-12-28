import { brotliTransforms, loadBrotliDictionary } from "./brotli-dict.ts";

// Pure-TypeScript RFC 7932 Brotli decoder used when the runtime lacks
// `DecompressionStream("brotli")` (e.g. Chromium < 160) so WOFF2 font
// tables (`fvar`, `GSUB`, `GPOS`) can still be parsed client-side.

const maxHuffmanBits = 15;

const dictNbits = [
  0, 0, 0, 0, 10, 10, 11, 11, 10, 10, 10, 10, 10, 9, 9, 8, 7, 7, 8, 7, 7, 6, 6, 5, 5,
] as const;

const dictOffsets = [
  0, 0, 0, 0, 0, 4096, 9216, 21504, 35840, 44032, 53248, 63488, 74752, 87040, 93696, 100864, 104704,
  106752, 108928, 113536, 115968, 118528, 119872, 121280, 122016,
] as const;

const codeLengthOrder = [1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;

const insertBase = [
  0, 1, 2, 3, 4, 5, 6, 8, 10, 14, 18, 26, 34, 50, 66, 98, 130, 194, 322, 578, 1090, 2114, 6210,
  22594,
] as const;

const insertExtra = [
  0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24,
] as const;

const copyBase = [
  2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 18, 22, 30, 38, 54, 70, 102, 134, 198, 326, 582, 1094, 2118,
] as const;

const copyExtra = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24,
] as const;

const blockLengthBase = [
  1, 5, 9, 13, 17, 25, 33, 41, 49, 65, 81, 97, 113, 145, 177, 209, 241, 305, 369, 497, 753, 1265,
  2289, 4337, 8433, 16625,
] as const;

const blockLengthExtra = [
  2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24,
] as const;

const distShortIndexOffset = [0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1] as const;

const distShortValueOffset = [0, 0, 0, 0, -1, 1, -2, 2, -3, 3, -1, 1, -2, 2, -3, 3] as const;

const insertRangeLut = [0, 0, 0, 0, 8, 8, 0, 16, 8, 16, 16] as const;

const copyRangeLut = [0, 8, 0, 8, 0, 8, 16, 0, 16, 8, 16] as const;

const utf8Lut0 = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 4, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8,
  12, 16, 12, 12, 20, 12, 16, 24, 28, 12, 12, 32, 12, 36, 12, 44, 44, 44, 44, 44, 44, 44, 44, 44,
  44, 32, 32, 24, 40, 28, 12, 12, 48, 52, 52, 52, 48, 52, 52, 52, 48, 52, 52, 52, 52, 52, 48, 52,
  52, 52, 52, 52, 48, 52, 52, 52, 52, 52, 24, 12, 28, 12, 12, 12, 56, 60, 60, 60, 56, 60, 60, 60,
  56, 60, 60, 60, 60, 60, 56, 60, 60, 60, 60, 60, 56, 60, 60, 60, 60, 60, 24, 12, 28, 12, 0, 0, 1,
  0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0,
  1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 2, 3, 2, 3,
  2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2,
  3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3,
] as const;

const utf8Lut1 = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 2,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 3, 3,
  3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 1, 1, 1, 1, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
] as const;

const signedLut = [
  0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3,
  3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
  3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4,
  4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
  4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5,
  5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5,
  5, 5, 5, 5, 5, 5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 7,
] as const;

type HuffmanTable = {
  readonly maxLen: number;
  readonly counts: Int32Array;
  readonly symbols: Int32Array;
};

class BitReader {
  private readonly data: Uint8Array;
  private bytePos = 0;
  private bitPos = 0;

  constructor(data: Uint8Array) {
    this.data = data;
  }

  readBits(n: number): number {
    let result = 0;
    let shift = 0;
    let remaining = n;

    while (remaining > 0) {
      const current = this.data[this.bytePos] ?? 0;
      const available = 8 - this.bitPos;
      const take = Math.min(remaining, available);
      const mask = (1 << take) - 1;
      result |= ((current >>> this.bitPos) & mask) << shift;
      this.bitPos += take;
      shift += take;
      remaining -= take;

      if (this.bitPos === 8) {
        this.bitPos = 0;
        this.bytePos += 1;
      }
    }

    return result;
  }

  alignToByte(): void {
    if (this.bitPos !== 0) {
      this.bitPos = 0;
      this.bytePos += 1;
    }
  }

  readRawBytes(dest: Uint8Array, destOffset: number, count: number): void {
    this.alignToByte();

    for (let index = 0; index < count; index += 1) {
      dest[destOffset + index] = this.data[this.bytePos + index] ?? 0;
    }

    this.bytePos += count;
  }
}

function buildHuffman(lengths: Int32Array, alphabetSize: number): HuffmanTable {
  const counts = new Int32Array(maxHuffmanBits + 1);
  let maxLen = 0;

  for (let sym = 0; sym < alphabetSize; sym += 1) {
    const len = lengths[sym] ?? 0;

    if (len > 0) {
      counts[len] = (counts[len] ?? 0) + 1;

      if (len > maxLen) maxLen = len;
    }
  }

  const offsets = new Int32Array(maxHuffmanBits + 1);
  let total = 0;

  for (let bits = 1; bits <= maxLen; bits += 1) {
    offsets[bits] = total;
    total += counts[bits] ?? 0;
  }

  const symbols = new Int32Array(total);

  for (let sym = 0; sym < alphabetSize; sym += 1) {
    const len = lengths[sym] ?? 0;

    if (len > 0) {
      const pos = offsets[len] ?? 0;
      symbols[pos] = sym;
      offsets[len] = pos + 1;
    }
  }

  return { maxLen, counts, symbols };
}

function readSymbol(reader: BitReader, table: HuffmanTable): number {
  if (table.maxLen === 0 || table.symbols.length === 1) return table.symbols[0] ?? 0;
  let code = 0;
  let first = 0;
  let index = 0;

  for (let len = 1; len <= table.maxLen; len += 1) {
    code = (code << 1) | reader.readBits(1);
    const count = table.counts[len] ?? 0;

    if (code - count < first) {
      return table.symbols[index + (code - first)] ?? 0;
    }

    index += count;
    first = (first + count) << 1;
  }

  return -1;
}

function decodeWindowBits(reader: BitReader): number {
  if (reader.readBits(1) === 0) return 16;
  const n = reader.readBits(3);

  if (n !== 0) return 17 + n;
  const m = reader.readBits(3);

  if (m !== 0) return 8 + m;

  return 17;
}

function decodeVarUint8(reader: BitReader): number {
  if (reader.readBits(1) === 0) return 0;
  const n = reader.readBits(3);

  if (n === 0) return 1;

  return reader.readBits(n) + (1 << n);
}

function readCodeLengthCode(reader: BitReader): number {
  const b0 = reader.readBits(1);

  if (b0 === 0) {
    return reader.readBits(1) === 0 ? 0 : 3;
  }

  const b1 = reader.readBits(1);

  if (b1 === 0) return 4;

  const b2 = reader.readBits(1);

  if (b2 === 0) return 2;

  return reader.readBits(1) === 0 ? 1 : 5;
}

function readHuffmanCode(reader: BitReader, alphabetSize: number): HuffmanTable {
  const simpleCodeOrSkip = reader.readBits(2);

  if (simpleCodeOrSkip === 1) {
    let maxBits = 0;
    let maxVal = alphabetSize - 1;

    while (maxVal > 0) {
      maxVal >>>= 1;
      maxBits += 1;
    }

    const numSymbols = reader.readBits(2) + 1;
    const symbols = new Int32Array(numSymbols);

    for (let index = 0; index < numSymbols; index += 1) {
      symbols[index] = reader.readBits(maxBits);
    }

    if (numSymbols === 1) {
      return { maxLen: 0, counts: new Int32Array(1), symbols: Int32Array.from([symbols[0] ?? 0]) };
    }

    const lengths = new Int32Array(alphabetSize);

    if (numSymbols === 2) {
      lengths[symbols[0] ?? 0] = 1;
      lengths[symbols[1] ?? 0] = 1;
    } else if (numSymbols === 3) {
      lengths[symbols[0] ?? 0] = 1;
      lengths[symbols[1] ?? 0] = 2;
      lengths[symbols[2] ?? 0] = 2;
    } else {
      const treeSelect = reader.readBits(1);

      if (treeSelect === 0) {
        lengths[symbols[0] ?? 0] = 2;
        lengths[symbols[1] ?? 0] = 2;
        lengths[symbols[2] ?? 0] = 2;
        lengths[symbols[3] ?? 0] = 2;
      } else {
        lengths[symbols[0] ?? 0] = 1;
        lengths[symbols[1] ?? 0] = 2;
        lengths[symbols[2] ?? 0] = 3;
        lengths[symbols[3] ?? 0] = 3;
      }
    }

    return buildHuffman(lengths, alphabetSize);
  }

  const codeLenLengths = new Int32Array(18);
  let space = 32;
  let numCodes = 0;

  for (let i = simpleCodeOrSkip; i < 18 && space > 0; i += 1) {
    const idx = codeLengthOrder[i] ?? 0;
    const v = readCodeLengthCode(reader);
    codeLenLengths[idx] = v;

    if (v !== 0) {
      space -= 32 >>> v;
      numCodes += 1;
    }
  }

  const codeLenTable = buildHuffman(codeLenLengths, 18);
  const lengths = new Int32Array(alphabetSize);
  let symbol = 0;
  let prevLen = 8;
  let repeat = 0;
  let repeatLen = 0;
  let remaining = 32768;

  while (symbol < alphabetSize && remaining > 0) {
    const code = numCodes === 1 ? (codeLenTable.symbols[0] ?? 0) : readSymbol(reader, codeLenTable);

    if (code < 0) break;

    if (code < 16) {
      repeat = 0;
      lengths[symbol] = code;
      symbol += 1;

      if (code !== 0) {
        prevLen = code;
        remaining -= 32768 >>> code;
      }
    } else {
      const extraBits = code - 14;
      const newLen = code === 16 ? prevLen : 0;

      if (repeatLen !== newLen) {
        repeat = 0;
        repeatLen = newLen;
      }

      const oldRepeat = repeat;

      if (repeat > 0) {
        repeat -= 2;
        repeat <<= extraBits;
      }

      repeat += reader.readBits(extraBits) + 3;
      const delta = repeat - oldRepeat;

      for (let count = 0; count < delta && symbol < alphabetSize; count += 1) {
        lengths[symbol] = newLen;
        symbol += 1;
      }

      if (newLen !== 0) {
        remaining -= delta * (32768 >>> newLen);
      }
    }
  }

  return buildHuffman(lengths, alphabetSize);
}

function readBlockLength(reader: BitReader, table: HuffmanTable): number {
  const code = readSymbol(reader, table);
  const base = blockLengthBase[code] ?? 1;
  const extra = blockLengthExtra[code] ?? 0;

  return base + (extra > 0 ? reader.readBits(extra) : 0);
}

function inverseMoveToFront(v: Uint8Array): void {
  const mtf = new Uint8Array(256);

  for (let i = 0; i < 256; i += 1) mtf[i] = i;

  for (let i = 0; i < v.length; i += 1) {
    const index = v[i] ?? 0;
    const value = mtf[index] ?? 0;
    v[i] = value;

    for (let j = index; j > 0; j -= 1) {
      mtf[j] = mtf[j - 1] ?? 0;
    }

    mtf[0] = value;
  }
}

function decodeContextMap(reader: BitReader, mapSize: number) {
  const numTrees = decodeVarUint8(reader) + 1;
  const map = new Uint8Array(mapSize);

  if (numTrees <= 1) return { numTrees, map };

  const useRle = reader.readBits(1);
  const maxRunLengthPrefix = useRle === 1 ? reader.readBits(4) + 1 : 0;
  const table = readHuffmanCode(reader, numTrees + maxRunLengthPrefix);
  let i = 0;

  while (i < mapSize) {
    const code = readSymbol(reader, table);

    if (code === 0) {
      map[i] = 0;
      i += 1;
    } else if (code <= maxRunLengthPrefix) {
      const reps = (1 << code) + reader.readBits(code);

      for (let r = 0; r < reps && i < mapSize; r += 1) {
        map[i] = 0;
        i += 1;
      }
    } else {
      map[i] = code - maxRunLengthPrefix;
      i += 1;
    }
  }

  if (reader.readBits(1) === 1) inverseMoveToFront(map);

  return { numTrees, map };
}

function literalContext(mode: number, prev1: number, prev2: number): number {
  switch (mode) {
    case 0:
      return prev1 & 0x3f;
    case 1:
      return prev1 >>> 2;
    case 2:
      return (utf8Lut0[prev1] ?? 0) | (utf8Lut1[prev2] ?? 0);
    default:
      return ((signedLut[prev1] ?? 0) << 3) | (signedLut[prev2] ?? 0);
  }
}

type BlockState = {
  numTypes: number;
  type: number;
  prevType: number;
  length: number;
  typeTable: HuffmanTable | null;
  lengthTable: HuffmanTable | null;
};

function initBlockState(reader: BitReader): BlockState {
  const numTypes = decodeVarUint8(reader) + 1;

  if (numTypes < 2) {
    return {
      numTypes: 1,
      type: 0,
      prevType: 1,
      length: 1 << 28,
      typeTable: null,
      lengthTable: null,
    };
  }

  const typeTable = readHuffmanCode(reader, numTypes + 2);
  const lengthTable = readHuffmanCode(reader, 26);
  const length = readBlockLength(reader, lengthTable);

  return {
    numTypes,
    type: 0,
    prevType: 1,
    length,
    typeTable,
    lengthTable,
  };
}

function advanceBlock(reader: BitReader, state: BlockState): void {
  if (state.typeTable === null || state.lengthTable === null) return;
  const code = readSymbol(reader, state.typeTable);
  let nextType: number;

  if (code === 0) nextType = state.prevType;
  else if (code === 1) nextType = (state.type + 1) % state.numTypes;
  else nextType = code - 2;

  state.prevType = state.type;
  state.type = nextType;
  state.length = readBlockLength(reader, state.lengthTable);
}

function uppercaseUtf8(buf: Uint8Array, idx: number): number {
  const c = buf[idx] ?? 0;

  if (c < 0xc0) {
    if (c >= 97 && c <= 122) buf[idx] = c ^ 32;

    return 1;
  }

  if (c < 0xe0) {
    buf[idx + 1] = (buf[idx + 1] ?? 0) ^ 32;

    return 2;
  }

  buf[idx + 2] = (buf[idx + 2] ?? 0) ^ 5;

  return 3;
}

function applyDictionaryTransform(
  dict: Uint8Array,
  len: number,
  wordId: number,
): Uint8Array | undefined {
  if (len < 4 || len > 24) return undefined;
  const nbits = dictNbits[len] ?? 0;
  const baseOffset = dictOffsets[len] ?? 0;
  const wordIndex = wordId & ((1 << nbits) - 1);
  const transformId = wordId >>> nbits;
  const transform = brotliTransforms[transformId];

  if (transform === undefined) return undefined;

  const [prefix, op, suffix] = transform;
  const start = baseOffset + wordIndex * len;

  if (start + len > dict.byteLength) return undefined;

  let sliceStart = 0;
  let sliceEnd = len;

  if (op.startsWith("of")) {
    sliceStart = Math.min(len, Number.parseInt(op.slice(2), 10));
  } else if (op.startsWith("ol")) {
    sliceEnd = Math.max(0, len - Number.parseInt(op.slice(2), 10));
  }

  const wordLen = Math.max(0, sliceEnd - sliceStart);
  const out = new Uint8Array(prefix.length + wordLen + suffix.length);
  let cursor = 0;

  for (let i = 0; i < prefix.length; i += 1) {
    out[cursor] = prefix.charCodeAt(i);
    cursor += 1;
  }

  const wordOutStart = cursor;

  for (let i = sliceStart; i < sliceEnd; i += 1) {
    out[cursor] = dict[start + i] ?? 0;
    cursor += 1;
  }

  const wordOutEnd = cursor;

  if (op === "uf" && wordLen > 0) {
    uppercaseUtf8(out, wordOutStart);
  } else if (op === "ua") {
    let idx = wordOutStart;

    while (idx < wordOutEnd) {
      idx += uppercaseUtf8(out, idx);
    }
  }

  for (let i = 0; i < suffix.length; i += 1) {
    out[cursor] = suffix.charCodeAt(i);
    cursor += 1;
  }

  return out;
}

/**
 * Decompress a Brotli stream (RFC 7932) into a byte buffer, returning `undefined` on invalid
 * streams or when a static-dictionary reference is encountered without `dictionary`.
 */
function decompressBrotli(
  input: Uint8Array,
  expectedLength?: number,
  dictionary?: Uint8Array,
): Uint8Array | undefined {
  const reader = new BitReader(input);
  const windowBits = decodeWindowBits(reader);
  const maxBackward = (1 << windowBits) - 16;

  let capacity = expectedLength !== undefined && expectedLength > 0 ? expectedLength : 4096;
  let output = new Uint8Array(capacity);
  let pos = 0;

  function ensureSpace(extra: number): void {
    if (pos + extra <= capacity) return;

    while (pos + extra > capacity) capacity = Math.max(capacity * 2, pos + extra);
    const grown = new Uint8Array(capacity);
    grown.set(output.subarray(0, pos));
    output = grown;
  }

  const distRing = [16, 15, 11, 4];
  let distRingIdx = 0;

  for (;;) {
    const isLast = reader.readBits(1) === 1;

    if (isLast && reader.readBits(1) === 1) break;

    const mnibblesCode = reader.readBits(2);
    const mnibbles = mnibblesCode === 3 ? 0 : mnibblesCode + 4;

    if (mnibbles === 0) {
      if (reader.readBits(1) !== 0) return undefined;
      const mskipBytes = reader.readBits(2);

      if (mskipBytes > 0) {
        const skipLen = reader.readBits(mskipBytes * 8) + 1;
        reader.alignToByte();
        reader.readRawBytes(new Uint8Array(skipLen), 0, skipLen);
      }

      if (isLast) break;
      continue;
    }

    const metaBlockLength = reader.readBits(mnibbles * 4) + 1;

    // A small file could otherwise grow without end.
    if (
      expectedLength !== undefined &&
      expectedLength > 0 &&
      pos + metaBlockLength > expectedLength
    )
      return undefined;
    const isUncompressed = !isLast && reader.readBits(1) === 1;

    if (isUncompressed) {
      ensureSpace(metaBlockLength);
      reader.readRawBytes(output, pos, metaBlockLength);
      pos += metaBlockLength;
      continue;
    }

    const litState = initBlockState(reader);
    const cmdState = initBlockState(reader);
    const distState = initBlockState(reader);

    const npostfix = reader.readBits(2);
    const ndirect = reader.readBits(4) << npostfix;
    const postfixMask = (1 << npostfix) - 1;

    const litContextModes = new Uint8Array(litState.numTypes);

    for (let i = 0; i < litState.numTypes; i += 1) {
      litContextModes[i] = reader.readBits(2);
    }

    const litCtx = decodeContextMap(reader, litState.numTypes * 64);
    const distCtx = decodeContextMap(reader, distState.numTypes * 4);

    const litTables: HuffmanTable[] = [];

    for (let i = 0; i < litCtx.numTrees; i += 1) litTables.push(readHuffmanCode(reader, 256));

    const cmdTables: HuffmanTable[] = [];

    for (let i = 0; i < cmdState.numTypes; i += 1) cmdTables.push(readHuffmanCode(reader, 704));

    const distAlphabetSize = 16 + ndirect + (48 << npostfix);
    const distTables: HuffmanTable[] = [];

    for (let i = 0; i < distCtx.numTrees; i += 1)
      distTables.push(readHuffmanCode(reader, distAlphabetSize));

    let remaining = metaBlockLength;

    while (remaining > 0) {
      if (cmdState.length === 0) advanceBlock(reader, cmdState);
      cmdState.length -= 1;

      const cmdTable = cmdTables[cmdState.type];

      if (cmdTable === undefined) return undefined;
      const cmdCode = readSymbol(reader, cmdTable);

      if (cmdCode < 0) return undefined;

      const rangeIdx = cmdCode >>> 6;
      const distanceCodeZero = rangeIdx < 2;
      const insertCode = (insertRangeLut[rangeIdx] ?? 0) + ((cmdCode >>> 3) & 7);
      const copyCode = (copyRangeLut[rangeIdx] ?? 0) + (cmdCode & 7);

      const insertLen =
        (insertBase[insertCode] ?? 0) +
        ((insertExtra[insertCode] ?? 0) > 0 ? reader.readBits(insertExtra[insertCode] ?? 0) : 0);

      const copyLen =
        (copyBase[copyCode] ?? 0) +
        ((copyExtra[copyCode] ?? 0) > 0 ? reader.readBits(copyExtra[copyCode] ?? 0) : 0);

      ensureSpace(insertLen + copyLen);

      for (let i = 0; i < insertLen; i += 1) {
        if (litState.length === 0) advanceBlock(reader, litState);
        litState.length -= 1;

        const prev1 = pos > 0 ? (output[pos - 1] ?? 0) : 0;
        const prev2 = pos > 1 ? (output[pos - 2] ?? 0) : 0;
        const mode = litContextModes[litState.type] ?? 0;
        const ctx = literalContext(mode, prev1, prev2);
        const treeIdx = litCtx.map[litState.type * 64 + ctx] ?? 0;
        const litTable = litTables[treeIdx];

        if (litTable === undefined) return undefined;
        const sym = readSymbol(reader, litTable);

        if (sym < 0) return undefined;
        output[pos] = sym;
        pos += 1;
      }

      remaining -= insertLen;

      if (remaining <= 0) break;

      let distance: number;

      if (distanceCodeZero) {
        distance = distRing[(distRingIdx - 1) & 3] ?? 1;
      } else {
        if (distState.length === 0) advanceBlock(reader, distState);
        distState.length -= 1;

        const dCtx = copyLen > 4 ? 3 : copyLen - 2;
        const dTreeIdx = distCtx.map[distState.type * 4 + dCtx] ?? 0;
        const dTable = distTables[dTreeIdx];

        if (dTable === undefined) return undefined;
        const dCode = readSymbol(reader, dTable);

        if (dCode < 0) return undefined;

        if (dCode < 16) {
          const idx = (distRingIdx - 1 - (distShortIndexOffset[dCode] ?? 0)) & 3;
          distance = (distRing[idx] ?? 1) + (distShortValueOffset[dCode] ?? 0);

          if (distance <= 0) return undefined;
        } else if (dCode < 16 + ndirect) {
          distance = dCode - 15;
        } else {
          const offset = dCode - 16 - ndirect;
          const nbits = 1 + (offset >>> (npostfix + 1));
          const hcode = (offset >>> npostfix) & 1;
          const lcode = offset & postfixMask;
          const extra = reader.readBits(nbits);
          distance = (((2 + hcode) << nbits) - 4 + extra) * (1 << npostfix) + lcode + ndirect + 1;
        }

        if (dCode !== 0 && distance <= Math.min(pos, maxBackward)) {
          distRing[distRingIdx & 3] = distance;
          distRingIdx = (distRingIdx + 1) & 3;
        }
      }

      const maxDist = Math.min(pos, maxBackward);

      if (distance > maxDist) {
        if (dictionary === undefined) return undefined;
        const wordId = distance - maxDist - 1;
        const transformed = applyDictionaryTransform(dictionary, copyLen, wordId);

        if (transformed === undefined) return undefined;
        ensureSpace(transformed.byteLength);
        output.set(transformed, pos);
        pos += transformed.byteLength;
        remaining -= transformed.byteLength;
      } else {
        for (let i = 0; i < copyLen; i += 1) {
          output[pos] = output[pos - distance] ?? 0;
          pos += 1;
        }

        remaining -= copyLen;
      }
    }

    if (isLast) break;
  }

  return output.subarray(0, pos);
}

/**
 * Decompress a Brotli stream (RFC 7932) including static-dictionary references.
 * Lazily inflates the RFC 7932 static dictionary on first use.
 */
export async function decompressBrotliAsync(
  input: Uint8Array,
  expectedLength?: number,
): Promise<Uint8Array | undefined> {
  const dictionary = await loadBrotliDictionary();

  return decompressBrotli(input, expectedLength, dictionary);
}
