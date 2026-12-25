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
  preview: Schema.optionalKey(Schema.Boolean),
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

const utf8Encoder = new TextEncoder();

function sheetByteLength(sheet: CachedStylesheet): number {
  return utf8Encoder.encode(JSON.stringify(sheet)).byteLength;
}

type FaceIndexEntry = {
  readonly byteLength: number;
  accessedAt: number;
};

type SheetIndexEntry = {
  readonly byteLength: number;
  accessedAt: number;
  readonly faceUrls: readonly string[];
};

type EvictedKeys = {
  readonly evictedFaces: readonly string[];
  readonly evictedSheets: readonly string[];
};

/** One cached `.woff2` font face entry stored for offline reuse and table inspection. */
export type CachedFontFace = {
  readonly url: string;
  readonly family: string;
  readonly style: "normal" | "italic";
  readonly weight: string;
  readonly unicodeRange?: string;
  readonly preview?: boolean;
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
  readonly totalBytes: () => number;
  readonly clear: () => Effect.Effect<void>;
};

const useSaveIntervalMs = 24 * 60 * 60 * 1000;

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

function idbReadAllFaces(db: IDBDatabase): Promise<readonly CachedFontFace[]> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(faceStoreName, "readonly");
      const req = tx.objectStore(faceStoreName).getAll();

      req.addEventListener(
        "success",
        () => {
          const raw = Array.isArray(req.result) ? req.result : [];
          const decoded: CachedFontFace[] = [];

          for (const item of raw) {
            const parsed = Option.getOrUndefined(decodeStoredFace(item));

            if (parsed !== undefined) decoded.push(parsed);
          }

          resolve(decoded);
        },
        { once: true },
      );

      req.addEventListener("error", () => resolve([]), { once: true });
    } catch {
      resolve([]);
    }
  });
}

function idbReadAllSheets(db: IDBDatabase): Promise<readonly CachedStylesheet[]> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(sheetStoreName, "readonly");
      const req = tx.objectStore(sheetStoreName).getAll();

      req.addEventListener(
        "success",
        () => {
          const raw = Array.isArray(req.result) ? req.result : [];
          const decoded: CachedStylesheet[] = [];

          for (const item of raw) {
            const parsed = Option.getOrUndefined(decodeStoredStylesheet(item));

            if (parsed !== undefined) decoded.push(parsed);
          }

          resolve(decoded);
        },
        { once: true },
      );

      req.addEventListener("error", () => resolve([]), { once: true });
    } catch {
      resolve([]);
    }
  });
}

async function applyEvictions(database: IDBDatabase | null, evicted: EvictedKeys): Promise<void> {
  if (database === null) return;

  await Promise.all([
    ...evicted.evictedFaces.map((key) => idbDelete(database, faceStoreName, key)),
    ...evicted.evictedSheets.map((key) => idbDelete(database, sheetStoreName, key)),
  ]);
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
  const faceIndex = new Map<string, FaceIndexEntry>();
  const sheetIndex = new Map<string, SheetIndexEntry>();
  const savedUses = new Map<string, number>();
  let bytesUsed = 0;
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  let hydratedPromise: Promise<void> | null = null;

  function db() {
    if (!persistent) return Promise.resolve(null);
    dbPromise ??= openDb();

    return dbPromise;
  }

  /** Save the last use at most once a day, because each save rewrites the whole font. */
  async function persistUse(
    database: IDBDatabase | null,
    storeName: string,
    previousUse: number,
    entry: CachedFontFace | CachedStylesheet,
  ): Promise<void> {
    const savedUse = savedUses.get(entry.url) ?? previousUse;

    if (database === null || entry.accessedAt - savedUse < useSaveIntervalMs) return;
    savedUses.set(entry.url, entry.accessedAt);
    await idbWrite(database, storeName, entry);
  }

  function removeSheet(url: string, evictedSheets: string[]): void {
    const meta = sheetIndex.get(url);

    if (meta === undefined) return;
    sheetIndex.delete(url);
    sheets.delete(url);
    bytesUsed -= meta.byteLength;
    evictedSheets.push(url);
  }

  function evictFor(needed: number): EvictedKeys {
    const evictedFaces: string[] = [];
    const evictedSheets: string[] = [];

    if (bytesUsed + needed <= maxBytes) return { evictedFaces, evictedSheets };

    const candidates: (
      | { readonly kind: "face"; readonly url: string; readonly accessedAt: number }
      | { readonly kind: "sheet"; readonly url: string; readonly accessedAt: number }
    )[] = [];

    for (const [url, meta] of faceIndex) {
      candidates.push({ kind: "face", url, accessedAt: meta.accessedAt });
    }

    for (const [url, meta] of sheetIndex) {
      candidates.push({ kind: "sheet", url, accessedAt: meta.accessedAt });
    }

    candidates.sort((a, b) => a.accessedAt - b.accessedAt);

    for (const item of candidates) {
      if (bytesUsed + needed <= maxBytes) break;

      if (item.kind === "sheet") {
        removeSheet(item.url, evictedSheets);
        continue;
      }

      const meta = faceIndex.get(item.url);

      if (meta === undefined) continue;
      faceIndex.delete(item.url);
      faces.delete(item.url);
      bytesUsed -= meta.byteLength;
      evictedFaces.push(item.url);

      // Drop stylesheets referencing an evicted face so stale manifests do not accumulate.
      for (const [sheetUrl, sheetMeta] of Array.from(sheetIndex.entries())) {
        if (sheetMeta.faceUrls.includes(item.url)) {
          removeSheet(sheetUrl, evictedSheets);
        }
      }
    }

    return { evictedFaces, evictedSheets };
  }

  function ensureHydrated(database: IDBDatabase | null): Promise<void> {
    if (database === null) return Promise.resolve();

    hydratedPromise ??= (async () => {
      const [storedFaces, storedSheets] = await Promise.all([
        idbReadAllFaces(database),
        idbReadAllSheets(database),
      ]);

      for (const face of storedFaces) {
        if (faceIndex.has(face.url)) continue;
        faceIndex.set(face.url, {
          byteLength: face.bytes.byteLength,
          accessedAt: face.accessedAt,
        });
        bytesUsed += face.bytes.byteLength;
      }

      for (const sheet of storedSheets) {
        if (sheetIndex.has(sheet.url)) continue;
        const size = sheetByteLength(sheet);

        sheetIndex.set(sheet.url, {
          byteLength: size,
          accessedAt: sheet.accessedAt,
          faceUrls: sheet.faces.map((face) => face.url),
        });
        bytesUsed += size;
      }

      const evicted = evictFor(0);
      await applyEvictions(database, evicted);
    })();

    return hydratedPromise;
  }

  function recordFace(face: CachedFontFace) {
    const size = face.bytes.byteLength;
    const existing = faceIndex.get(face.url);

    if (existing !== undefined) {
      bytesUsed -= existing.byteLength;
      faceIndex.delete(face.url);
      faces.delete(face.url);
    }

    const evicted = evictFor(size);
    faces.set(face.url, face);
    faceIndex.set(face.url, { byteLength: size, accessedAt: face.accessedAt });
    bytesUsed += size;

    return evicted;
  }

  function recordSheet(sheet: CachedStylesheet) {
    const size = sheetByteLength(sheet);
    const existing = sheetIndex.get(sheet.url);

    if (existing !== undefined) {
      bytesUsed -= existing.byteLength;
      sheetIndex.delete(sheet.url);
      sheets.delete(sheet.url);
    }

    const evicted = evictFor(size);
    sheets.set(sheet.url, sheet);
    sheetIndex.set(sheet.url, {
      byteLength: size,
      accessedAt: sheet.accessedAt,
      faceUrls: sheet.faces.map((face) => face.url),
    });
    bytesUsed += size;

    return evicted;
  }

  return {
    maxBytes,

    getStylesheet: (url) =>
      Effect.tryPromise({
        try: async () => {
          const database = await db();
          await ensureHydrated(database);
          const memory = sheets.get(url);

          if (memory !== undefined) {
            const refreshed = { ...memory, accessedAt: Date.now() };
            sheets.set(url, refreshed);
            const meta = sheetIndex.get(url);

            if (meta !== undefined) meta.accessedAt = refreshed.accessedAt;

            await persistUse(database, sheetStoreName, memory.accessedAt, refreshed);

            return refreshed;
          }

          if (database === null) return undefined;
          const stored = await idbReadStylesheet(database, url);

          if (stored === undefined) return undefined;
          const refreshed = { ...stored, accessedAt: Date.now() };
          sheets.set(url, refreshed);
          const meta = sheetIndex.get(url);

          if (meta !== undefined) meta.accessedAt = refreshed.accessedAt;
          await persistUse(database, sheetStoreName, stored.accessedAt, refreshed);

          return refreshed;
        },
        catch: () => new FontCacheError({ reason: "Failed to read cached stylesheet" }),
      }).pipe(Effect.orElseSucceed(() => undefined)),

    putStylesheet: (sheet) =>
      Effect.tryPromise({
        try: async () => {
          const database = await db();
          await ensureHydrated(database);
          const size = sheetByteLength(sheet);

          if (size > maxBytes) return;
          const evicted = recordSheet(sheet);
          await applyEvictions(database, evicted);

          if (database !== null) await idbWrite(database, sheetStoreName, sheet);
        },
        catch: () => new FontCacheError({ reason: "Failed to write cached stylesheet" }),
      }).pipe(Effect.orElseSucceed(() => undefined)),

    getFace: (url) =>
      Effect.tryPromise({
        try: async () => {
          const database = await db();
          await ensureHydrated(database);
          const memory = faces.get(url);

          if (memory !== undefined) {
            const refreshed = { ...memory, accessedAt: Date.now() };
            faces.set(url, refreshed);
            const meta = faceIndex.get(url);

            if (meta !== undefined) meta.accessedAt = refreshed.accessedAt;

            await persistUse(database, faceStoreName, memory.accessedAt, refreshed);

            return refreshed;
          }

          if (database === null) return undefined;
          const stored = await idbReadFace(database, url);

          if (stored === undefined) return undefined;
          const refreshed = { ...stored, accessedAt: Date.now() };
          faces.set(url, refreshed);
          const meta = faceIndex.get(url);

          if (meta !== undefined) meta.accessedAt = refreshed.accessedAt;
          await persistUse(database, faceStoreName, stored.accessedAt, refreshed);

          return refreshed;
        },
        catch: () => new FontCacheError({ reason: "Failed to read cached face" }),
      }).pipe(Effect.orElseSucceed(() => undefined)),

    putFace: (face) =>
      Effect.tryPromise({
        try: async () => {
          const database = await db();
          await ensureHydrated(database);

          if (face.bytes.byteLength > maxBytes) return;
          const evicted = recordFace(face);
          await applyEvictions(database, evicted);

          if (database !== null) await idbWrite(database, faceStoreName, face);
        },
        catch: () => new FontCacheError({ reason: "Failed to write cached face" }),
      }).pipe(Effect.orElseSucceed(() => undefined)),

    cachedFaceBytes: (family, style) => {
      const key = family.toLowerCase();

      for (const face of faces.values()) {
        if (face.preview === true) continue;

        if (face.family.toLowerCase() === key && face.style === style) return face.bytes;
      }

      return undefined;
    },

    totalBytes: () => bytesUsed,

    clear: () =>
      Effect.tryPromise({
        try: async () => {
          faces.clear();
          sheets.clear();
          faceIndex.clear();
          sheetIndex.clear();
          bytesUsed = 0;
          hydratedPromise = Promise.resolve();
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
