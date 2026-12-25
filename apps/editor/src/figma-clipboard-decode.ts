import { Array as Arr, Effect, Predicate, Result, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { Decompress } from "fzstd";
import {
  ByteBuffer,
  decodeBinarySchema,
  type Definition,
  type Field,
  type Schema as KiwiSchema,
} from "kiwi-schema";
import {
  defaultFigmaClipboardLimits,
  FigmaClipboardArchive,
  FigmaClipboardError,
  FigmaClipboardMeta,
  type FigmaClipboardErrorCode,
  type FigmaClipboardLimits,
} from "./figma-clipboard-schema.ts";

const FIG_KIWI_MAGIC = "fig-kiwi";

const FIG_JAM_MAGIC = "fig-jam.";

const ZSTD_MAGIC_0 = 0x28;

const ZSTD_MAGIC_1 = 0xb5;

const ZSTD_MAGIC_2 = 0x2f;

const ZSTD_MAGIC_3 = 0xfd;

const ZSTD_SLICE_BYTES = 16 * 1024;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const decodeArchive = Schema.decodeUnknownEffect(FigmaClipboardArchive);

const decodeMeta = Schema.decodeUnknownEffect(Schema.fromJsonString(FigmaClipboardMeta));

function fail(code: FigmaClipboardErrorCode, reason: string) {
  return new FigmaClipboardError({ code, reason });
}

function invalidArchive(reason = "Invalid Figma data. No layers changed.") {
  return fail("InvalidArchive", reason);
}

type ExtractedFigmaBlocks = {
  readonly figma: string | undefined;
  readonly figmeta: string | undefined;
};

function extractFigmaBlocks(source: string): ExtractedFigmaBlocks {
  const figmaMatch = /<!--\s*\(figma\)([\s\S]*?)\(\/figma\)\s*-->/i.exec(source);
  const figmetaMatch = /<!--\s*\(figmeta\)([\s\S]*?)\(\/figmeta\)\s*-->/i.exec(source);

  return {
    figma: figmaMatch?.[1]?.trim(),
    figmeta: figmetaMatch?.[1]?.trim(),
  };
}

function isFigmaBinaryHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  const prelude = new TextDecoder().decode(bytes.subarray(0, 8));

  return prelude === FIG_KIWI_MAGIC || prelude === FIG_JAM_MAGIC;
}

/** Synchronously detect a binary `fig-kiwi` clipboard payload without decoding the full buffer. */
export function isFigmaBinaryClipboard(source: string): boolean {
  const { figma } = extractFigmaBlocks(source);

  if (figma === undefined || figma === "" || /^[{[<]/.test(figma)) return false;
  const compact = figma.slice(0, 64).replace(/\s/g, "");

  if (compact.length < 16) return false;
  const decoded = Base64.decode(compact.slice(0, 16));

  if (Result.isFailure(decoded)) return false;

  return isFigmaBinaryHeader(decoded.success);
}

function isZstd(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === ZSTD_MAGIC_0 &&
    bytes[1] === ZSTD_MAGIC_1 &&
    bytes[2] === ZSTD_MAGIC_2 &&
    bytes[3] === ZSTD_MAGIC_3
  );
}

function checkZstdFrameHeader(
  bytes: Uint8Array,
  maxInflatedBytes: number,
): FigmaClipboardError | undefined {
  if (bytes.byteLength < 6) {
    return invalidArchive("Truncated Figma Zstandard chunk.");
  }

  const descriptor = bytes[4] ?? 0;
  const fcsFlag = (descriptor >>> 6) & 3;
  const singleSegment = ((descriptor >>> 5) & 1) === 1;
  const dictFlag = descriptor & 3;
  let offset = 5;

  if (!singleSegment) {
    const windowDesc = bytes[offset];

    if (windowDesc === undefined) return invalidArchive("Truncated Figma Zstandard window header.");
    offset += 1;
    const exponent = windowDesc >>> 3;
    const mantissa = windowDesc & 7;
    const windowBase = 1024 * 2 ** exponent;
    const windowSize = windowBase + (windowBase / 8) * mantissa;

    if (
      !Number.isFinite(windowSize) ||
      windowSize > Math.max(maxInflatedBytes * 2, 64 * 1024 * 1024)
    ) {
      return fail(
        "InflatedTooLarge",
        "Figma clipboard data is too large. Copy fewer layers and try again.",
      );
    }
  }

  const dictSizes = [0, 1, 2, 4] as const;
  offset += dictSizes[dictFlag] ?? 0;

  const fcsSize = fcsFlag === 0 ? (singleSegment ? 1 : 0) : 1 << fcsFlag;

  if (offset + fcsSize > bytes.byteLength) {
    return invalidArchive("Truncated Figma Zstandard frame header.");
  }

  if (fcsSize === 0) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let declared = 0;

  if (fcsSize === 1) declared = view.getUint8(offset);
  else if (fcsSize === 2) declared = view.getUint16(offset, true) + 256;
  else if (fcsSize === 4) declared = view.getUint32(offset, true);
  else {
    const lo = view.getUint32(offset, true);
    const hi = view.getUint32(offset + 4, true);

    if (hi > 0 || lo > maxInflatedBytes) {
      return fail(
        "InflatedTooLarge",
        "Figma clipboard data is too large. Copy fewer layers and try again.",
      );
    }

    declared = lo;
  }

  if (declared > maxInflatedBytes) {
    return fail(
      "InflatedTooLarge",
      "Figma clipboard data is too large. Copy fewer layers and try again.",
    );
  }

  return undefined;
}

function concatChunks(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return out;
}

const inflateZstd = Effect.fn("figma.inflateZstd")(function* (
  bytes: Uint8Array,
  maxInflatedBytes: number,
) {
  const headerError = checkZstdFrameHeader(bytes, maxInflatedBytes);

  if (headerError !== undefined) return yield* headerError;

  return yield* Effect.try({
    try: () => {
      const outputChunks: Uint8Array[] = [];
      let total = 0;

      const stream = new Decompress((chunk) => {
        total += chunk.byteLength;

        if (total > maxInflatedBytes) {
          throw new Error("INFLATED_LIMIT");
        }

        // Copy each emitted view because fzstd may reuse internal buffers across callbacks.
        outputChunks.push(chunk.slice());
      });

      for (let offset = 0; offset < bytes.byteLength; offset += ZSTD_SLICE_BYTES) {
        const end = Math.min(offset + ZSTD_SLICE_BYTES, bytes.byteLength);
        stream.push(bytes.subarray(offset, end), end === bytes.byteLength);
      }

      return concatChunks(outputChunks, total);
    },
    catch: (error) =>
      error instanceof Error && error.message === "INFLATED_LIMIT"
        ? fail(
            "InflatedTooLarge",
            "Figma clipboard data is too large. Copy fewer layers and try again.",
          )
        : invalidArchive("Corrupt Figma Zstandard chunk."),
  });
});

async function readBoundedStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxInflatedBytes: number,
): Promise<Uint8Array> {
  const outputChunks: Uint8Array[] = [];
  let total = 0;

  async function pump(): Promise<void> {
    const step = await reader.read();

    if (step.done) return;
    total += step.value.byteLength;

    if (total > maxInflatedBytes) {
      await reader.cancel();
      throw new Error("INFLATED_LIMIT");
    }

    outputChunks.push(step.value);

    return pump();
  }

  try {
    await pump();
  } finally {
    reader.releaseLock();
  }

  return concatChunks(outputChunks, total);
}

const inflateDeflateRaw = Effect.fn("figma.inflateDeflateRaw")(function* (
  bytes: Uint8Array,
  maxInflatedBytes: number,
) {
  if (!("DecompressionStream" in globalThis)) {
    return yield* fail(
      "UnsupportedCompression",
      "This browser cannot decompress Figma clipboard data.",
    );
  }

  return yield* Effect.tryPromise({
    try: async () => {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      const reader = ds.readable.getReader();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);

      const writeTask = writer
        .write(copy)
        .then(() => writer.close())
        .catch(() => undefined);

      const inflated = await readBoundedStream(reader, maxInflatedBytes);
      await writeTask;

      return inflated;
    },
    catch: (error) =>
      error instanceof Error && error.message === "INFLATED_LIMIT"
        ? fail(
            "InflatedTooLarge",
            "Figma clipboard data is too large. Copy fewer layers and try again.",
          )
        : invalidArchive("Corrupt Figma compressed chunk."),
  });
});

const decompressChunk = Effect.fn("figma.decompressChunk")(function* (
  bytes: Uint8Array,
  maxInflatedBytes: number,
) {
  if (isZstd(bytes)) return yield* inflateZstd(bytes, maxInflatedBytes);

  return yield* inflateDeflateRaw(bytes, maxInflatedBytes);
});

type ParsedArchiveContainer = {
  readonly version: number;
  readonly chunks: readonly Uint8Array[];
};

function parseContainer(
  bytes: Uint8Array,
  limits: FigmaClipboardLimits,
): Effect.Effect<ParsedArchiveContainer, FigmaClipboardError> {
  if (!isFigmaBinaryHeader(bytes)) return Effect.fail(invalidArchive());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(8, true);
  const chunks: Uint8Array[] = [];
  let offset = 12;

  while (offset < bytes.byteLength) {
    if (chunks.length >= limits.maxChunks) {
      return Effect.fail(
        fail("LimitExceeded", "Figma clipboard archive contains too many chunks."),
      );
    }

    if (offset + 4 > bytes.byteLength) {
      return Effect.fail(invalidArchive("Truncated Figma archive chunk header."));
    }

    const size = view.getUint32(offset, true);
    offset += 4;

    if (size === 0 || offset + size > bytes.byteLength) {
      return Effect.fail(invalidArchive("Truncated Figma archive chunk body."));
    }

    chunks.push(bytes.subarray(offset, offset + size));
    offset += size;
  }

  if (chunks.length < 2) {
    return Effect.fail(invalidArchive("Incomplete Figma clipboard archive."));
  }

  return Effect.succeed({ version, chunks });
}

type KiwiRecordBox = {
  readonly kind: "record";
  readonly entries: readonly (readonly [string, KiwiValue])[];
};

type KiwiValue = boolean | number | string | Uint8Array | readonly KiwiValue[] | KiwiRecordBox;

type PlainKiwiValue =
  | boolean
  | number
  | string
  | Uint8Array
  | readonly PlainKiwiValue[]
  | { readonly [key: string]: PlainKiwiValue };

function isKiwiArray(value: KiwiValue): value is readonly KiwiValue[] {
  return Arr.isArray(value);
}

function isKiwiRecordBox(value: KiwiValue): value is KiwiRecordBox {
  return Predicate.isObject(value) && !(value instanceof Uint8Array) && !isKiwiArray(value);
}

function kiwiBoxToPlain(value: KiwiValue): PlainKiwiValue {
  if (isKiwiRecordBox(value)) {
    const out: [string, PlainKiwiValue][] = [];

    for (const [key, item] of value.entries) {
      out.push([key, kiwiBoxToPlain(item)]);
    }

    return Object.fromEntries(out);
  }

  if (isKiwiArray(value)) {
    return value.map((item) => kiwiBoxToPlain(item));
  }

  return value;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";

  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }

  return out;
}

class KiwiBudgetError extends Error {
  readonly code: FigmaClipboardErrorCode;

  constructor(code: FigmaClipboardErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

type CompiledKiwiSchema = {
  readonly definitions: ReadonlyMap<string, Definition>;
  readonly enums: ReadonlyMap<string, ReadonlyMap<number, string>>;
  readonly fieldsById: ReadonlyMap<string, ReadonlyMap<number, Field>>;
};

function indexKiwiSchema(schema: KiwiSchema, limits: FigmaClipboardLimits): CompiledKiwiSchema {
  if (schema.definitions.length > limits.maxSchemaDefinitions) {
    throw new KiwiBudgetError("LimitExceeded", "Figma clipboard schema is too large.");
  }

  const definitions = new Map<string, Definition>();
  const enums = new Map<string, ReadonlyMap<number, string>>();
  const fieldsById = new Map<string, ReadonlyMap<number, Field>>();
  let fieldCount = 0;

  for (const def of schema.definitions) {
    fieldCount += def.fields.length;

    if (fieldCount > limits.maxSchemaFields) {
      throw new KiwiBudgetError("LimitExceeded", "Figma clipboard schema has too many fields.");
    }

    definitions.set(def.name, def);

    if (def.kind === "ENUM") {
      const mapping = new Map<number, string>();

      for (const field of def.fields) {
        mapping.set(field.value, field.name);
      }

      enums.set(def.name, mapping);
    } else if (def.kind === "MESSAGE") {
      const mapping = new Map<number, Field>();

      for (const field of def.fields) {
        mapping.set(field.value, field);
      }

      fieldsById.set(def.name, mapping);
    }
  }

  return { definitions, enums, fieldsById };
}

function decodeKiwiMessageBounded(
  schemaBytes: Uint8Array,
  messageBytes: Uint8Array,
  limits: FigmaClipboardLimits,
): Effect.Effect<KiwiRecordBox, FigmaClipboardError> {
  return Effect.try({
    try: () => {
      const rawSchema = decodeBinarySchema(schemaBytes);
      const compiled = indexKiwiSchema(rawSchema, limits);
      const rootDef = compiled.definitions.get("Message");

      if (rootDef === undefined || (rootDef.kind !== "MESSAGE" && rootDef.kind !== "STRUCT")) {
        throw new KiwiBudgetError(
          "DecodeFailed",
          "Missing root Message definition in Figma schema.",
        );
      }

      const bb = new ByteBuffer(messageBytes);
      let decodedValues = 0;
      let blobBytesTotal = 0;

      function bumpValues(count: number) {
        decodedValues += count;

        if (decodedValues > limits.maxDecodedValues) {
          throw new KiwiBudgetError(
            "LimitExceeded",
            "Figma clipboard payload exceeds complexity limit.",
          );
        }
      }

      function readSingle(typeName: string | null, depth: number): KiwiValue | undefined {
        switch (typeName) {
          case "bool":
            return bb.readByte() !== 0;
          case "byte":
            return bb.readByte();
          case "int":
            return bb.readVarInt();
          case "uint":
            return bb.readVarUint();
          case "float":
            return bb.readVarFloat();
          case "string":
            return bb.readString();
          case "int64": {
            const value = bb.readVarInt64();

            return value >= BigInt(Number.MIN_SAFE_INTEGER) &&
              value <= BigInt(Number.MAX_SAFE_INTEGER)
              ? Number(value)
              : value.toString();
          }

          case "uint64": {
            const value = bb.readVarUint64();

            return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
          }

          case null:
            throw new KiwiBudgetError("DecodeFailed", "Missing Kiwi field type.");

          default: {
            const enumMap = compiled.enums.get(typeName);

            if (enumMap !== undefined) {
              const raw = bb.readVarUint();

              return enumMap.get(raw);
            }

            const nested = compiled.definitions.get(typeName);

            if (nested === undefined) {
              throw new KiwiBudgetError("DecodeFailed", "Unknown Kiwi type: " + typeName);
            }

            return readDefinition(nested, depth + 1);
          }
        }
      }

      function readFieldValue(
        parentName: string,
        field: Field,
        depth: number,
      ): KiwiValue | undefined {
        if (!field.isArray) {
          const single = readSingle(field.type, depth);
          bumpValues(1);

          return single;
        }

        if (field.type === "byte") {
          const bytes = bb.readByteArray();
          bumpValues(1);

          if (parentName === "Blob" && field.name === "bytes") {
            blobBytesTotal += bytes.byteLength;

            if (blobBytesTotal > limits.maxVectorBlobBytes) {
              throw new KiwiBudgetError(
                "LimitExceeded",
                "Figma clipboard vector data exceeds size limit.",
              );
            }

            return bytes;
          }

          if (field.name === "hash") {
            return bytesToHex(bytes);
          }

          return bytes;
        }

        const length = bb.readVarUint();

        if (length > limits.maxDecodedValues - decodedValues) {
          throw new KiwiBudgetError("LimitExceeded", "Figma clipboard array exceeds item budget.");
        }

        if (parentName === "Message" && field.name === "nodeChanges" && length > limits.maxNodes) {
          throw new KiwiBudgetError(
            "LimitExceeded",
            "Figma clipboard contains too many layers (" +
              String(length) +
              " exceeds limit of " +
              String(limits.maxNodes) +
              ").",
          );
        }

        // Every Kiwi array element consumes at least one byte in the remaining buffer.
        if (length > messageBytes.byteLength) {
          throw new KiwiBudgetError("InvalidArchive", "Corrupt Figma array length.");
        }

        const values: KiwiValue[] = [];
        bumpValues(length);

        for (let index = 0; index < length; index += 1) {
          const item = readSingle(field.type, depth);

          if (item !== undefined) values.push(item);
        }

        return values;
      }

      function readDefinition(def: Definition, depth: number): KiwiRecordBox {
        if (depth > limits.maxDepth) {
          throw new KiwiBudgetError(
            "LimitExceeded",
            "Figma clipboard nesting exceeds maximum depth.",
          );
        }

        bumpValues(1);
        const entries: [string, KiwiValue][] = [];

        if (def.kind === "STRUCT") {
          for (const field of def.fields) {
            const value = readFieldValue(def.name, field, depth);

            if (value !== undefined && !field.isDeprecated && !FORBIDDEN_KEYS.has(field.name)) {
              entries.push([field.name, value]);
            }
          }

          return { kind: "record", entries };
        }

        const fieldMap = compiled.fieldsById.get(def.name);

        if (fieldMap === undefined) {
          throw new KiwiBudgetError("DecodeFailed", "Missing field index for " + def.name);
        }

        for (let fieldId = bb.readVarUint(); fieldId !== 0; fieldId = bb.readVarUint()) {
          const field = fieldMap.get(fieldId);

          if (field === undefined) {
            throw new KiwiBudgetError(
              "DecodeFailed",
              "Unknown field ID " + String(fieldId) + " in " + def.name,
            );
          }

          const value = readFieldValue(def.name, field, depth);

          if (value !== undefined && !field.isDeprecated && !FORBIDDEN_KEYS.has(field.name)) {
            entries.push([field.name, value]);
          }
        }

        return { kind: "record", entries };
      }

      return readDefinition(rootDef, 0);
    },
    catch: (error) => {
      if (error instanceof KiwiBudgetError) return fail(error.code, error.message);

      return fail("DecodeFailed", "Invalid Figma clipboard data. No layers changed.");
    },
  });
}

const decodeFigMeta = Effect.fn("figma.decodeMeta")(function* (raw: string | undefined) {
  if (raw === undefined || raw === "") return {};

  const json = raw.startsWith("{")
    ? raw
    : yield* Effect.try({
        try: () => {
          const decoded = Base64.decode(raw.replace(/\s/g, ""));

          if (Result.isFailure(decoded)) throw new Error("BAD_BASE64");

          return new TextDecoder().decode(decoded.success);
        },
        catch: () => invalidArchive("Invalid Figma clipboard metadata."),
      });

  return yield* decodeMeta(json).pipe(
    Effect.mapError(() => invalidArchive("Invalid Figma clipboard metadata.")),
  );
});

/** Decode raw `fig-kiwi` archive bytes with strict size, inflation, node, and depth limits. */
export const decodeFigmaArchiveBytes = Effect.fn("figma.decodeArchiveBytes")(function* (
  archiveBytes: Uint8Array,
  meta: FigmaClipboardMeta = {},
  limits: FigmaClipboardLimits = defaultFigmaClipboardLimits,
) {
  if (archiveBytes.byteLength > limits.maxArchiveBytes) {
    return yield* fail(
      "InputTooLarge",
      "Figma clipboard data is too large. Copy fewer layers and try again.",
    );
  }

  const container = yield* parseContainer(archiveBytes, limits);
  const schemaChunk = container.chunks[0];
  const messageChunk = container.chunks[1];

  if (schemaChunk === undefined || messageChunk === undefined) {
    return yield* invalidArchive("Incomplete Figma clipboard archive.");
  }

  const schemaBytes = yield* decompressChunk(schemaChunk, limits.maxInflatedSchemaBytes);
  const messageBytes = yield* decompressChunk(messageChunk, limits.maxInflatedMessageBytes);
  const decodedMessage = yield* decodeKiwiMessageBounded(schemaBytes, messageBytes, limits);

  return yield* decodeArchive({
    version: container.version,
    meta,
    message: kiwiBoxToPlain(decodedMessage),
  }).pipe(Effect.mapError(() => fail("DecodeFailed", "Invalid Figma data. No layers changed.")));
});

/** Decode a Figma clipboard HTML string containing `(figmeta)` and binary `(figma)` blocks. */
export const decodeFigmaClipboardHtml = Effect.fn("figma.decodeClipboardHtml")(function* (
  html: string,
  limits: FigmaClipboardLimits = defaultFigmaClipboardLimits,
) {
  if (html.length > limits.maxInputBytes) {
    return yield* fail(
      "InputTooLarge",
      "Figma clipboard data is too large. Copy fewer layers and try again.",
    );
  }

  const blocks = extractFigmaBlocks(html);

  if (blocks.figma === undefined || blocks.figma === "") {
    return yield* invalidArchive();
  }

  const compact = blocks.figma.replace(/\s/g, "");

  if (compact.length === 0) return yield* invalidArchive();

  // Base64 expands 3 bytes into 4 characters; reject oversize payloads before allocating.
  if (Math.ceil((compact.length * 3) / 4) > limits.maxArchiveBytes) {
    return yield* fail(
      "InputTooLarge",
      "Figma clipboard data is too large. Copy fewer layers and try again.",
    );
  }

  const archiveBytes = yield* Effect.try({
    try: () => {
      const decoded = Base64.decode(compact);

      if (Result.isFailure(decoded)) throw new Error("BAD_BASE64");

      return decoded.success;
    },
    catch: () => invalidArchive(),
  });

  const meta = yield* decodeFigMeta(blocks.figmeta);

  return yield* decodeFigmaArchiveBytes(archiveBytes, meta, limits);
});
