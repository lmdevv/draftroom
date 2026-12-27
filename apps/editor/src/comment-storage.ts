import { Option, Predicate, Schema } from "effect";
import {
  ClientId,
  CommentAuthorId,
  CommentMutation,
  CommentSeq,
  CommentThread,
  CommentThreadId,
  RoomId,
  type CommentThreadReadState,
} from "@draftroom/core";
import type { FileId } from "./file-directory.ts";
import { type StorageResult, type TabLockProvider } from "./collab-storage.ts";

const DB_NAME = "draftroom.comments.v1";

const DB_VERSION = 1;

const ROOMS_STORE = "rooms";

const TABS_STORE = "tabs";

const TABS_BY_ROOM_INDEX = "byRoom";

const LOCAL_COMMENTS_KEY = "draftroom.local-comments.v1";

const READ_STATE_KEY = "draftroom.comment-reads.v1";

const RoomCommentsRecordSchema = Schema.Struct({
  version: Schema.Literal(1),
  roomId: RoomId,
  lastCommentSeq: CommentSeq,
  selfAuthorId: Schema.NullOr(CommentAuthorId),
  confirmed: Schema.Array(CommentThread),
});

type RoomCommentsRecord = typeof RoomCommentsRecordSchema.Type;

const TabCommentsRecordSchema = Schema.Struct({
  version: Schema.Literal(1),
  key: Schema.NonEmptyString,
  roomId: RoomId,
  clientId: ClientId,
  nextOpSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  pending: Schema.Array(CommentMutation),
});

type TabCommentsRecord = typeof TabCommentsRecordSchema.Type;

const LocalCommentsMapSchema = Schema.fromJsonString(
  Schema.Record(Schema.NonEmptyString, Schema.Array(CommentThread)),
);

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const StoredReadEntrySchema = Schema.Union([
  NonNegativeInt,
  Schema.Struct({
    lastReadAt: NonNegativeInt,
    markedUnread: Schema.Boolean,
  }),
]);

type StoredReadEntry = typeof StoredReadEntrySchema.Type;

const ReadStateMapSchema = Schema.fromJsonString(
  Schema.Record(Schema.NonEmptyString, Schema.Record(Schema.NonEmptyString, StoredReadEntrySchema)),
);

const decodeRoomComments = Schema.decodeUnknownOption(RoomCommentsRecordSchema, {
  onExcessProperty: "error",
});

const decodeTabComments = Schema.decodeUnknownOption(TabCommentsRecordSchema, {
  onExcessProperty: "error",
});

const encodeRoomComments = Schema.encodeSync(RoomCommentsRecordSchema);

const encodeTabComments = Schema.encodeSync(TabCommentsRecordSchema);

const decodeLocalCommentsMap = Schema.decodeUnknownOption(LocalCommentsMapSchema);

const encodeLocalCommentsMap = Schema.encodeSync(LocalCommentsMapSchema);

const decodeReadStateMap = Schema.decodeUnknownOption(ReadStateMapSchema);

const encodeReadStateMap = Schema.encodeSync(ReadStateMapSchema);

/** Persistence backend for collaborative room comment snapshots and offline mutation queues. */
export interface CommentStorageBackend {
  readonly loadRoom: (roomId: RoomId) => Promise<RoomCommentsRecord | null>;
  readonly saveRoom: (record: RoomCommentsRecord) => Promise<StorageResult>;
  readonly listTabs: (roomId: RoomId) => Promise<readonly TabCommentsRecord[]>;
  readonly saveTab: (record: TabCommentsRecord) => Promise<StorageResult>;
  readonly deleteTab: (roomId: RoomId, clientId: ClientId) => Promise<void>;
}

/** Active tab's hydrated comment state and writers for a collaborative room. */
export interface CommentTabStorageSession {
  readonly clientId: ClientId;
  readonly nextOpSeq: number;
  readonly lastCommentSeq: CommentSeq;
  readonly selfAuthorId: CommentAuthorId | null;
  readonly confirmed: readonly CommentThread[];
  readonly pending: readonly CommentMutation[];
  readonly saveRoomSnapshot: (
    lastCommentSeq: CommentSeq,
    selfAuthorId: CommentAuthorId | null,
    confirmed: readonly CommentThread[],
  ) => Promise<StorageResult>;
  readonly saveTabQueue: (
    nextOpSeq: number,
    pending: readonly CommentMutation[],
  ) => Promise<StorageResult>;
  readonly release: () => void;
}

function tabStorageKey(roomId: RoomId, clientId: ClientId): string {
  return roomId + ":" + clientId;
}

function tabLockName(roomId: RoomId, clientId: ClientId): string {
  return "draftroom.comments.tab." + roomId + "." + clientId;
}

function errorMessage(error: DOMException | Error | null | undefined, fallback: string): string {
  if (error === null || error === undefined) return fallback;

  if (error.name === "QuotaExceededError") return "Browser storage quota exceeded";

  return error.message.length > 0 ? error.message : fallback;
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (!("indexedDB" in globalThis)) return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);

      request.addEventListener("upgradeneeded", () => {
        const db = request.result;

        if (!db.objectStoreNames.contains(ROOMS_STORE)) {
          db.createObjectStore(ROOMS_STORE, { keyPath: "roomId" });
        }

        if (!db.objectStoreNames.contains(TABS_STORE)) {
          const tabs = db.createObjectStore(TABS_STORE, { keyPath: "key" });
          tabs.createIndex(TABS_BY_ROOM_INDEX, "roomId", { unique: false });
        }
      });

      request.addEventListener("success", () => resolve(request.result), { once: true });
      request.addEventListener("error", () => resolve(null), { once: true });
      request.addEventListener("blocked", () => resolve(null), { once: true });
    } catch {
      resolve(null);
    }
  });
}

function indexedDbBackend(): CommentStorageBackend {
  let dbPromise: Promise<IDBDatabase | null> | null = null;

  function getDb(): Promise<IDBDatabase | null> {
    dbPromise ??= openDatabase();

    return dbPromise;
  }

  return {
    loadRoom: async (roomId) => {
      const db = await getDb();

      if (db === null) return null;

      return await new Promise<RoomCommentsRecord | null>((resolve) => {
        try {
          const tx = db.transaction(ROOMS_STORE, "readonly");
          const req = tx.objectStore(ROOMS_STORE).get(roomId);

          req.addEventListener(
            "success",
            () => {
              const parsed = decodeRoomComments(req.result);
              resolve(Option.isSome(parsed) ? parsed.value : null);
            },
            { once: true },
          );

          req.addEventListener("error", () => resolve(null), { once: true });
        } catch {
          resolve(null);
        }
      });
    },

    saveRoom: async (record) => {
      const db = await getDb();

      if (db === null) return { ok: false, reason: "IndexedDB is unavailable in this browser" };

      return await new Promise<StorageResult>((resolve) => {
        let settled = false;

        const finish = (result: StorageResult) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };

        try {
          const tx = db.transaction(ROOMS_STORE, "readwrite");
          const req = tx.objectStore(ROOMS_STORE).put(encodeRoomComments(record));

          tx.addEventListener("complete", () => finish({ ok: true }), { once: true });
          tx.addEventListener(
            "abort",
            () =>
              finish({
                ok: false,
                reason: errorMessage(tx.error, "Could not save room comments"),
              }),
            { once: true },
          );
          tx.addEventListener(
            "error",
            () =>
              finish({
                ok: false,
                reason: errorMessage(tx.error, "Could not save room comments"),
              }),
            { once: true },
          );
          req.addEventListener(
            "error",
            () =>
              finish({
                ok: false,
                reason: errorMessage(req.error, "Could not save room comments"),
              }),
            { once: true },
          );
        } catch (error) {
          finish({
            ok: false,
            reason: error instanceof Error ? error.message : "Could not save room comments",
          });
        }
      });
    },

    listTabs: async (roomId) => {
      const db = await getDb();

      if (db === null) return [];

      return await new Promise<readonly TabCommentsRecord[]>((resolve) => {
        try {
          const tx = db.transaction(TABS_STORE, "readonly");
          const index = tx.objectStore(TABS_STORE).index(TABS_BY_ROOM_INDEX);
          const req = index.getAll(roomId);

          req.addEventListener(
            "success",
            () => {
              const rows: TabCommentsRecord[] = [];

              if (Array.isArray(req.result)) {
                for (const item of req.result) {
                  const parsed = decodeTabComments(item);

                  if (Option.isSome(parsed)) rows.push(parsed.value);
                }
              }

              resolve(rows);
            },
            { once: true },
          );

          req.addEventListener("error", () => resolve([]), { once: true });
        } catch {
          resolve([]);
        }
      });
    },

    saveTab: async (record) => {
      const db = await getDb();

      if (db === null) return { ok: false, reason: "IndexedDB is unavailable in this browser" };

      return await new Promise<StorageResult>((resolve) => {
        let settled = false;

        const finish = (result: StorageResult) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };

        try {
          const tx = db.transaction(TABS_STORE, "readwrite");
          const req = tx.objectStore(TABS_STORE).put(encodeTabComments(record));

          tx.addEventListener("complete", () => finish({ ok: true }), { once: true });
          tx.addEventListener(
            "abort",
            () =>
              finish({
                ok: false,
                reason: errorMessage(tx.error, "Could not save offline comments"),
              }),
            { once: true },
          );
          tx.addEventListener(
            "error",
            () =>
              finish({
                ok: false,
                reason: errorMessage(tx.error, "Could not save offline comments"),
              }),
            { once: true },
          );
          req.addEventListener(
            "error",
            () =>
              finish({
                ok: false,
                reason: errorMessage(req.error, "Could not save offline comments"),
              }),
            { once: true },
          );
        } catch (error) {
          finish({
            ok: false,
            reason: error instanceof Error ? error.message : "Could not save offline comments",
          });
        }
      });
    },

    deleteTab: async (roomId, clientId) => {
      const db = await getDb();

      if (db === null) return;

      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(TABS_STORE, "readwrite");
          tx.objectStore(TABS_STORE).delete(tabStorageKey(roomId, clientId));
          tx.addEventListener("complete", () => resolve(), { once: true });
          tx.addEventListener("abort", () => resolve(), { once: true });
          tx.addEventListener("error", () => resolve(), { once: true });
        } catch {
          resolve();
        }
      });
    },
  };
}

function webLockProvider(): TabLockProvider {
  return {
    tryAcquire: (lockName) => {
      if (!("navigator" in globalThis) || !("locks" in globalThis.navigator)) {
        return Promise.resolve(null);
      }

      const locks = globalThis.navigator.locks;

      return new Promise<(() => void) | null>((resolve) => {
        let settled = false;

        void locks
          .request(lockName, { mode: "exclusive", ifAvailable: true }, (lock) => {
            if (lock === null) {
              if (!settled) {
                settled = true;
                resolve(null);
              }

              return Promise.resolve();
            }

            return new Promise<void>((release) => {
              if (!settled) {
                settled = true;
                resolve(() => release());
              } else {
                release();
              }
            });
          })
          .catch(() => {
            if (!settled) {
              settled = true;
              resolve(null);
            }
          });
      });
    },
  };
}

/** Faithful in-memory backend for deterministic comment offline-queue unit tests. */
export function createMemoryCommentStorage(): CommentStorageBackend {
  const rooms = new Map<RoomId, RoomCommentsRecord>();
  const tabs = new Map<string, TabCommentsRecord>();

  return {
    loadRoom: (roomId) => Promise.resolve(rooms.get(roomId) ?? null),
    saveRoom: (record) => {
      rooms.set(record.roomId, record);

      return Promise.resolve({ ok: true });
    },
    listTabs: (roomId) =>
      Promise.resolve([...tabs.values()].filter((entry) => entry.roomId === roomId)),
    saveTab: (record) => {
      tabs.set(record.key, record);

      return Promise.resolve({ ok: true });
    },
    deleteTab: (roomId, clientId) => {
      tabs.delete(tabStorageKey(roomId, clientId));

      return Promise.resolve();
    },
  };
}

const defaultBackend = indexedDbBackend();

const defaultLocks = webLockProvider();

/** Open a per-tab comment offline-queue session, adopting any closed tab's unsent comments. */
export async function openCommentTabStorage(
  roomId: RoomId,
  options?: {
    readonly backend?: CommentStorageBackend;
    readonly locks?: TabLockProvider;
  },
): Promise<CommentTabStorageSession> {
  const backend = options?.backend ?? defaultBackend;
  const locks = options?.locks ?? defaultLocks;

  const [roomRecord, existingTabs] = await Promise.all([
    backend.loadRoom(roomId),
    backend.listTabs(roomId),
  ]);

  const sortedTabs = existingTabs.toSorted((a, b) => b.pending.length - a.pending.length);

  const lockAttempts = await Promise.all(
    sortedTabs.map((tab) => locks.tryAcquire(tabLockName(roomId, tab.clientId))),
  );

  let adoptedTab: TabCommentsRecord | null = null;
  let releasePrimary: (() => void) | null = null;
  const adoptedPending: CommentMutation[] = [];
  const mergedExtra: { readonly tab: TabCommentsRecord; readonly release: () => void }[] = [];

  for (const [idx, tab] of sortedTabs.entries()) {
    const release = lockAttempts[idx] ?? null;

    if (release === null) continue;

    if (adoptedTab === null) {
      adoptedTab = tab;
      releasePrimary = release;

      for (const mutation of tab.pending) adoptedPending.push(mutation);
    } else {
      for (const mutation of tab.pending) adoptedPending.push(mutation);
      mergedExtra.push({ tab, release });
    }
  }

  let clientId: ClientId;
  let nextOpSeq: number;

  if (adoptedTab !== null && releasePrimary !== null) {
    clientId = adoptedTab.clientId;
    nextOpSeq = adoptedTab.nextOpSeq;

    if (mergedExtra.length > 0) {
      const saved = await backend.saveTab({
        version: 1,
        key: tabStorageKey(roomId, clientId),
        roomId,
        clientId,
        nextOpSeq,
        pending: adoptedPending,
      });

      if (saved.ok) {
        await Promise.all(mergedExtra.map(({ tab }) => backend.deleteTab(roomId, tab.clientId)));
      }

      for (const { release } of mergedExtra) release();
    }
  } else {
    clientId = ClientId.make(crypto.randomUUID());
    nextOpSeq = 1;
    const freshLock = await locks.tryAcquire(tabLockName(roomId, clientId));

    releasePrimary =
      freshLock ??
      (() => {
        // Fallback no-op when locks are unavailable.
      });

    await backend.saveTab({
      version: 1,
      key: tabStorageKey(roomId, clientId),
      roomId,
      clientId,
      nextOpSeq,
      pending: [],
    });
  }

  let roomWriteChain: Promise<StorageResult> = Promise.resolve({ ok: true });
  let tabWriteChain: Promise<StorageResult> = Promise.resolve({ ok: true });
  let released = false;

  return {
    clientId,
    nextOpSeq,
    lastCommentSeq: roomRecord?.lastCommentSeq ?? CommentSeq.make(0),
    selfAuthorId: roomRecord?.selfAuthorId ?? null,
    confirmed: roomRecord?.confirmed ?? [],
    pending: adoptedPending,
    saveRoomSnapshot: (lastCommentSeq, selfAuthorId, confirmed) => {
      roomWriteChain = roomWriteChain.then(() =>
        backend.saveRoom({ version: 1, roomId, lastCommentSeq, selfAuthorId, confirmed }),
      );

      return roomWriteChain;
    },
    saveTabQueue: (seq, pending) => {
      tabWriteChain = tabWriteChain.then(() =>
        backend.saveTab({
          version: 1,
          key: tabStorageKey(roomId, clientId),
          roomId,
          clientId,
          nextOpSeq: seq,
          pending,
        }),
      );

      return tabWriteChain;
    },
    release: () => {
      if (released) return;
      released = true;
      releasePrimary();
    },
  };
}

function readAllLocalComments(): Record<string, readonly CommentThread[]> {
  if (!("localStorage" in globalThis)) return {};

  try {
    const raw = globalThis.localStorage.getItem(LOCAL_COMMENTS_KEY);

    if (raw === null) return {};
    const parsed = decodeLocalCommentsMap(raw);

    return Option.isSome(parsed) ? parsed.value : {};
  } catch {
    return {};
  }
}

/** Load locally saved comment threads for a standalone file (stored outside document state). */
export function loadLocalFileComments(fileId: FileId): readonly CommentThread[] {
  const all = readAllLocalComments();

  return all[fileId] ?? [];
}

/** Persist local comment threads for one standalone file without touching document storage. */
export function saveLocalFileComments(
  fileId: FileId,
  threads: readonly CommentThread[],
): StorageResult {
  if (!("localStorage" in globalThis)) {
    return { ok: false, reason: "Local storage is unavailable" };
  }

  try {
    const all = { ...readAllLocalComments() };

    if (threads.length === 0) {
      delete all[fileId];
    } else {
      all[fileId] = threads;
    }

    globalThis.localStorage.setItem(LOCAL_COMMENTS_KEY, encodeLocalCommentsMap(all));

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "Could not save local comments",
    };
  }
}

/** Load per-thread read state (last-read timestamp + manual unread mark) for a room or local file scope. */
export function loadCommentReadState(
  scope: string,
): ReadonlyMap<CommentThreadId, CommentThreadReadState> {
  if (!("localStorage" in globalThis)) return new Map();

  try {
    const raw = globalThis.localStorage.getItem(READ_STATE_KEY);

    if (raw === null) return new Map();
    const parsed = decodeReadStateMap(raw);

    if (Option.isNone(parsed)) return new Map();
    const entries = parsed.value[scope];

    if (entries === undefined) return new Map();
    const map = new Map<CommentThreadId, CommentThreadReadState>();

    for (const [id, entry] of Object.entries(entries)) {
      map.set(
        CommentThreadId.make(id),
        Predicate.isNumber(entry)
          ? { lastReadAt: entry, markedUnread: false }
          : { lastReadAt: entry.lastReadAt, markedUnread: entry.markedUnread },
      );
    }

    return map;
  } catch {
    return new Map();
  }
}

/** Save per-thread read state for a room or local file scope while keeping old numeric entries compatible. */
export function saveCommentReadState(
  scope: string,
  map: ReadonlyMap<CommentThreadId, CommentThreadReadState>,
): void {
  if (!("localStorage" in globalThis)) return;

  try {
    const raw = globalThis.localStorage.getItem(READ_STATE_KEY);
    const parsed = raw === null ? Option.none() : decodeReadStateMap(raw);

    const existing: Record<string, Record<string, StoredReadEntry>> = Option.isSome(parsed)
      ? { ...parsed.value }
      : {};

    const nextScope: Record<string, StoredReadEntry> = {};

    for (const [id, entry] of map.entries()) {
      const safeTs = Math.max(0, Math.floor(entry.lastReadAt));
      nextScope[id] = entry.markedUnread ? { lastReadAt: safeTs, markedUnread: true } : safeTs;
    }

    existing[scope] = nextScope;
    globalThis.localStorage.setItem(READ_STATE_KEY, encodeReadStateMap(existing));
  } catch {
    // Unread indicator persistence is best-effort.
  }
}
