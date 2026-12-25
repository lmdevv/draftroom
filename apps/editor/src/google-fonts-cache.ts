import { Effect, Option, Schema } from "effect";
import type { ParsedGoogleFace } from "./google-fonts-css.ts";

/** Default maximum total bytes retained in the offline Google Fonts cache (25 MiB). */
const defaultFontCacheMaxBytes = 25 * 1024 * 1024;

/** Failure returned when persistent font cache storage fails. */
class FontCacheError extends Schema.TaggedError<
  FontCacheError,
  { readonly brand: unique symbol }
>()("FontCacheError", { reason: Schema.String }) {}

const StoredFace = Schema.Struct({
  url: Schema.NonEmptyString,
  family: Schema.NonEmptyString,
  style: Schema.Literals(["normal", "italic"]),
  weight: Schema.NonEmptyString,
  unicodeRange: Schema.optionalKey(Schema.String),
  bytes: Schema.instanceOf(Uint8Array),
  accessedAt: Schema.Finite,
});

const StoredStylesheet = Schema.Struct({
  url: Schema.NonEmptyString,
  accessedAt: Schema.Finite,
  faces: Schema.Array(
    Schema.Struct({
      family: Schema.NonEmptyString,
      style: Schema.Literals(["normal", "italic"]),
      weight: Schema.NonEmptyString,
      url: Schema.NonEmptyString,
      unicodeRange: Schema.optionalKey(Schema.String),
    }),
  ),
});

const decodeStoredStylesheet = Schema.decodeUnknownOption(StoredStylesheet);

const decodeStoredFace = Schema.decodeUnknownOption(StoredFace);

/** One cached `.woff2` font face entry stored for offline reuse and table inspection. */
type CachedFontFace = {
  readonly url: string;
  readonly family: string;
  readonly style: "normal" | "italic";
  readonly weight: string;
  readonly unicodeRange?: string;
  readonly bytes: Uint8Array;
  readonly accessedAt: number;
};

/** Cached stylesheet mapping a CSS2 request URL to its parsed face descriptors. */
type CachedStylesheet = {
  readonly url: string;
  readonly faces: readonly ParsedGoogleFace[];
  readonly accessedAt: number;
};

/** Bounded cache interface for Google Font stylesheets and `.woff2` face binaries. */
export type GoogleFontCache = {
  readonly maxBytes: number;
  readonly getStylesheet: (url: string) => Effect.Effect<CachedStylesheet | undefined>;
  readonly putStylesheet: (sheet: CachedStylesheet) => Effect.Effect<void>;
  readonly getFace: (url: string) => Effect.Effect<CachedFontFace | undefined>;
  readonly putFace: (face: CachedFontFace) => Effect.Effect<void>;
  readonly cachedFaceBytes: (family: string, style: "normal" | "italic") => Uint8Array | undefined;
  readonly cachedFacesFor: (
    family: string,
    style: "normal" | "italic",
  ) => readonly CachedFontFace[];
  readonly totalBytes: () => number;
  readonly clear: () => Effect.Effect<void>;
};

const dbName = "draftroom-google-fonts-v1";

const faceStoreName = "faces";

const sheetStoreName = "stylesheets";

function openDb(): Promise<IDBDatabase | null> {
  if (!("indexedDB" in globalThis)) return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(dbName, 1);

      request.addEventListener(
        "upgradeneeded",
        () => {
          const db = request.result;

          if (!db.objectStoreNames.contains(faceStoreName)) {
            db.createObjectStore(faceStoreName, { keyPath: "url" });
          }

          if (!db.objectStoreNames.contains(sheetStoreName)) {
            db.createObjectStore(sheetStoreName, { keyPath: "url" });
          }
        },
        { once: true },
      );

      request.addEventListener("success", () => resolve(request.result), { once: true });
      request.addEventListener("error", () => resolve(null), { once: true });
    } catch {
      resolve(null);
    }
  });
}

function idbReadStylesheet(db: IDBDatabase, key: string): Promise<CachedStylesheet | undefined> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(sheetStoreName, "readonly");
      const req = tx.objectStore(sheetStoreName).get(key);

      req.addEventListener(
        "success",
        () => {
          resolve(Option.getOrUndefined(decodeStoredStylesheet(req.result)));
        },
        { once: true },
      );

      req.addEventListener("error", () => resolve(undefined), { once: true });
    } catch {
      resolve(undefined);
    }
  });
}

function idbReadFace(db: IDBDatabase, key: string): Promise<CachedFontFace | undefined> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(faceStoreName, "readonly");
      const req = tx.objectStore(faceStoreName).get(key);

      req.addEventListener(
        "success",
        () => {
          resolve(Option.getOrUndefined(decodeStoredFace(req.result)));
        },
        { once: true },
      );

      req.addEventListener("error", () => resolve(undefined), { once: true });
    } catch {
      resolve(undefined);
    }
  });
}

function idbWrite(
  db: IDBDatabase,
  storeName: string,
  value: CachedFontFace | CachedStylesheet,
): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value);
      tx.addEventListener("complete", () => resolve(), { once: true });
      tx.addEventListener("error", () => resolve(), { once: true });
    } catch {
      resolve();
    }
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.addEventListener("complete", () => resolve(), { once: true });
      tx.addEventListener("error", () => resolve(), { once: true });
    } catch {
      resolve();
    }
  });
}

function idbClear(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).clear();
      tx.addEventListener("complete", () => resolve(), { once: true });
      tx.addEventListener("error", () => resolve(), { once: true });
    } catch {
      resolve();
    }
  });
}

/** Create a size-bounded LRU font cache backed by IndexedDB when available. */
export function createGoogleFontCache(
  options: { readonly maxBytes?: number; readonly persistent?: boolean } = {},
): GoogleFontCache {
  const maxBytes = options.maxBytes ?? defaultFontCacheMaxBytes;
  const persistent = options.persistent ?? true;
  const faces = new Map<string, CachedFontFace>();
  const sheets = new Map<string, CachedStylesheet>();
  let bytesUsed = 0;
  let dbPromise: Promise<IDBDatabase | null> | null = null;

  function db() {
    if (!persistent) return Promise.resolve(null);
    dbPromise ??= openDb();

    return dbPromise;
  }

  function evictIfNeeded(needed: number): readonly string[] {
    const evicted: string[] = [];

    if (bytesUsed + needed <= maxBytes) return evicted;

    const ordered = Array.from(faces.values()).toSorted((a, b) => a.accessedAt - b.accessedAt);

    for (const entry of ordered) {
      if (bytesUsed + needed <= maxBytes) break;
      faces.delete(entry.url);
      bytesUsed -= entry.bytes.byteLength;
      evicted.push(entry.url);
    }

    return evicted;
  }

  function storeMemoryFace(face: CachedFontFace): readonly string[] {
    if (face.bytes.byteLength > maxBytes) return [];

    const existing = faces.get(face.url);

    if (existing !== undefined) {
      bytesUsed -= existing.bytes.byteLength;
      faces.delete(face.url);
    }

    const evicted = evictIfNeeded(face.bytes.byteLength);
    faces.set(face.url, face);
    bytesUsed += face.bytes.byteLength;

    return evicted;
  }

  return {
    maxBytes,

    getStylesheet: (url) =>
      Effect.tryPromise({
        try: async () => {
          const memory = sheets.get(url);

          if (memory !== undefined) {
            const refreshed = { ...memory, accessedAt: Date.now() };
            sheets.set(url, refreshed);

            return refreshed;
          }

          const database = await db();

          if (database === null) return undefined;
          const stored = await idbReadStylesheet(database, url);

          if (stored === undefined) return undefined;
          const refreshed = { ...stored, accessedAt: Date.now() };
          sheets.set(url, refreshed);

          return refreshed;
        },
        catch: () => new FontCacheError({ reason: "Failed to read cached stylesheet" }),
      }).pipe(Effect.orElseSucceed(() => undefined)),

    putStylesheet: (sheet) =>
      Effect.tryPromise({
        try: async () => {
          sheets.set(sheet.url, sheet);
          const database = await db();

          if (database !== null) await idbWrite(database, sheetStoreName, sheet);
        },
        catch: () => new FontCacheError({ reason: "Failed to write cached stylesheet" }),
      }).pipe(Effect.orElseSucceed(() => undefined)),

    getFace: (url) =>
      Effect.tryPromise({
        try: async () => {
          const memory = faces.get(url);

          if (memory !== undefined) {
            const refreshed = { ...memory, accessedAt: Date.now() };
            faces.set(url, refreshed);

            return refreshed;
          }

          const database = await db();

          if (database === null) return undefined;
          const stored = await idbReadFace(database, url);

          if (stored === undefined) return undefined;
          const refreshed = { ...stored, accessedAt: Date.now() };
          storeMemoryFace(refreshed);

          return refreshed;
        },
        catch: () => new FontCacheError({ reason: "Failed to read cached face" }),
      }).pipe(Effect.orElseSucceed(() => undefined)),

    putFace: (face) =>
      Effect.tryPromise({
        try: async () => {
          if (face.bytes.byteLength > maxBytes) return;
          const evicted = storeMemoryFace(face);
          const database = await db();

          if (database === null) return;

          await Promise.all(evicted.map((key) => idbDelete(database, faceStoreName, key)));
          await idbWrite(database, faceStoreName, face);
        },
        catch: () => new FontCacheError({ reason: "Failed to write cached face" }),
      }).pipe(Effect.orElseSucceed(() => undefined)),

    cachedFaceBytes: (family, style) => {
      const key = family.toLowerCase();

      for (const face of faces.values()) {
        if (face.family.toLowerCase() === key && face.style === style) return face.bytes;
      }

      return undefined;
    },

    cachedFacesFor: (family, style) => {
      const key = family.toLowerCase();
      const matched: CachedFontFace[] = [];

      for (const face of faces.values()) {
        if (face.family.toLowerCase() === key && face.style === style) matched.push(face);
      }

      return matched;
    },

    totalBytes: () => bytesUsed,

    clear: () =>
      Effect.tryPromise({
        try: async () => {
          faces.clear();
          sheets.clear();
          bytesUsed = 0;
          const database = await db();

          if (database === null) return;
          await idbClear(database, faceStoreName);
          await idbClear(database, sheetStoreName);
        },
        catch: () => new FontCacheError({ reason: "Failed to clear font cache" }),
      }).pipe(Effect.orElseSucceed(() => undefined)),
  };
}

/** Shared browser font cache used by the on-demand Google Fonts loader and exporter. */
export const googleFontCache = createGoogleFontCache();
