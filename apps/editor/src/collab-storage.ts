import { Option, Schema } from "effect";
import {
  ClientId,
  Replica,
  RoomId,
  RoomVersion,
  ServerSeq,
  SyncPatch,
  UNSTATED_ROOM_VERSION,
} from "@draftroom/core";

const DB_NAME = "draftroom.collab.v2";

const DB_VERSION = 1;

const ROOMS_STORE = "rooms";

const TABS_STORE = "tabs";

const TABS_BY_ROOM_INDEX = "byRoom";

const RoomSnapshotRecordSchema = Schema.Struct({
  version: Schema.Literal(2),
  roomId: RoomId,
  lastSeq: ServerSeq,
  confirmed: Schema.NullOr(Replica),
  /** Version of the server that the copy is from. Older apps did not save it. */
  roomVersion: Schema.optionalKey(RoomVersion),
});

/** Room-level last confirmed replica snapshot persisted separately from per-tab pending queues. */
type RoomSnapshotRecord = typeof RoomSnapshotRecordSchema.Type;

const TabQueueRecordSchema = Schema.Struct({
  version: Schema.Literal(2),
  key: Schema.NonEmptyString,
  roomId: RoomId,
  clientId: ClientId,
  nextOpSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  pending: Schema.Array(SyncPatch),
});

/** Per-tab identity and unacknowledged pending patch queue (never stores the full confirmed replica). */
type TabQueueRecord = typeof TabQueueRecordSchema.Type;

const decodeRoomRecord = Schema.decodeUnknownOption(RoomSnapshotRecordSchema, {
  onExcessProperty: "error",
});

const decodeTabRecord = Schema.decodeUnknownOption(TabQueueRecordSchema, {
  onExcessProperty: "error",
});

const encodeRoomRecord = Schema.encodeSync(RoomSnapshotRecordSchema);

const encodeTabRecord = Schema.encodeSync(TabQueueRecordSchema);

/** Result of persisting collaboration state to browser storage. */
export type StorageResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Persistence backend for collaboration room snapshots and per-tab pending queues. */
export interface CollabStorageBackend {
  readonly loadRoom: (roomId: RoomId) => Promise<RoomSnapshotRecord | null>;
  readonly saveRoom: (record: RoomSnapshotRecord) => Promise<StorageResult>;
  readonly listTabs: (roomId: RoomId) => Promise<readonly TabQueueRecord[]>;
  readonly saveTab: (record: TabQueueRecord) => Promise<StorageResult>;
  readonly deleteTab: (roomId: RoomId, clientId: ClientId) => Promise<void>;
}

/** Exclusive non-blocking lock provider used to assign one live identity per browser tab. */
export interface TabLockProvider {
  readonly tryAcquire: (lockName: string) => Promise<(() => void) | null>;
}

/** Active tab's adopted or newly minted identity, hydrated state, and incremental persistence writers. */
export interface TabStorageSession {
  readonly clientId: ClientId;
  readonly nextOpSeq: number;
  readonly lastSeq: ServerSeq;
  readonly confirmed: Replica | null;
  /** Version of the server that `confirmed` is from. */
  readonly roomVersion: RoomVersion;
  readonly pending: readonly SyncPatch[];
  readonly initialSaveError: string | null;
  readonly saveRoomSnapshot: (
    lastSeq: ServerSeq,
    confirmed: Replica | null,
    roomVersion: RoomVersion,
  ) => Promise<StorageResult>;
  readonly saveTabQueue: (
    nextOpSeq: number,
    pending: readonly SyncPatch[],
  ) => Promise<StorageResult>;
  readonly release: () => void;
}

function tabStorageKey(roomId: RoomId, clientId: ClientId): string {
  return roomId + ":" + clientId;
}

function tabLockName(roomId: RoomId, clientId: ClientId): string {
  return "draftroom.collab.tab." + roomId + "." + clientId;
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

function indexedDbBackend(): CollabStorageBackend {
  let dbPromise: Promise<IDBDatabase | null> | null = null;

  function getDb(): Promise<IDBDatabase | null> {
    dbPromise ??= openDatabase();

    return dbPromise;
  }

  return {
    loadRoom: async (roomId) => {
      const db = await getDb();

      if (db === null) return null;

      return await new Promise<RoomSnapshotRecord | null>((resolve) => {
        try {
          const tx = db.transaction(ROOMS_STORE, "readonly");
          const req = tx.objectStore(ROOMS_STORE).get(roomId);

          req.addEventListener(
            "success",
            () => {
              const parsed = decodeRoomRecord(req.result);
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
          const encoded = encodeRoomRecord(record);
          const req = tx.objectStore(ROOMS_STORE).put(encoded);

          tx.addEventListener("complete", () => finish({ ok: true }), { once: true });
          tx.addEventListener(
            "abort",
            () =>
              finish({
                ok: false,
                reason: errorMessage(tx.error, "Could not save room snapshot"),
              }),
            { once: true },
          );
          tx.addEventListener(
            "error",
            () =>
              finish({
                ok: false,
                reason: errorMessage(tx.error, "Could not save room snapshot"),
              }),
            { once: true },
          );
          req.addEventListener(
            "error",
            () =>
              finish({
                ok: false,
                reason: errorMessage(req.error, "Could not save room snapshot"),
              }),
            { once: true },
          );
        } catch (error) {
          finish({
            ok: false,
            reason:
              error instanceof Error ? error.message : "Could not write room snapshot to IndexedDB",
          });
        }
      });
    },

    listTabs: async (roomId) => {
      const db = await getDb();

      if (db === null) return [];

      return await new Promise<readonly TabQueueRecord[]>((resolve) => {
        try {
          const tx = db.transaction(TABS_STORE, "readonly");
          const index = tx.objectStore(TABS_STORE).index(TABS_BY_ROOM_INDEX);
          const req = index.getAll(roomId);

          req.addEventListener(
            "success",
            () => {
              const rows: TabQueueRecord[] = [];

              if (Array.isArray(req.result)) {
                for (const item of req.result) {
                  const parsed = decodeTabRecord(item);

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
          const encoded = encodeTabRecord(record);
          const req = tx.objectStore(TABS_STORE).put(encoded);

          tx.addEventListener("complete", () => finish({ ok: true }), { once: true });
          tx.addEventListener(
            "abort",
            () =>
              finish({
                ok: false,
                reason: errorMessage(tx.error, "Could not save offline edits"),
              }),
            { once: true },
          );
          tx.addEventListener(
            "error",
            () =>
              finish({
                ok: false,
                reason: errorMessage(tx.error, "Could not save offline edits"),
              }),
            { once: true },
          );
          req.addEventListener(
            "error",
            () =>
              finish({
                ok: false,
                reason: errorMessage(req.error, "Could not save offline edits"),
              }),
            { once: true },
          );
        } catch (error) {
          finish({
            ok: false,
            reason:
              error instanceof Error ? error.message : "Could not write offline edits to IndexedDB",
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
        // Without locks a saved identity may belong to a live tab, so never adopt one.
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

/** Faithful in-memory storage backend for deterministic unit tests (supports failure injection). */
export function createMemoryCollabStorage(options?: {
  failRoomSaves?: () => string | null;
  failTabSaves?: () => string | null;
}): CollabStorageBackend & {
  readonly roomSaveCount: () => number;
  readonly tabSaveCount: () => number;
} {
  const rooms = new Map<RoomId, RoomSnapshotRecord>();
  const tabs = new Map<string, TabQueueRecord>();
  let roomSaves = 0;
  let tabSaves = 0;

  return {
    roomSaveCount: () => roomSaves,
    tabSaveCount: () => tabSaves,
    loadRoom: (roomId) => Promise.resolve(rooms.get(roomId) ?? null),
    saveRoom: (record) => {
      roomSaves += 1;
      const err = options?.failRoomSaves?.() ?? null;

      if (err !== null) return Promise.resolve({ ok: false, reason: err });
      rooms.set(record.roomId, record);

      return Promise.resolve({ ok: true });
    },
    listTabs: (roomId) =>
      Promise.resolve([...tabs.values()].filter((entry) => entry.roomId === roomId)),
    saveTab: (record) => {
      tabSaves += 1;
      const err = options?.failTabSaves?.() ?? null;

      if (err !== null) return Promise.resolve({ ok: false, reason: err });
      tabs.set(record.key, record);

      return Promise.resolve({ ok: true });
    },
    deleteTab: (roomId, clientId) => {
      tabs.delete(tabStorageKey(roomId, clientId));

      return Promise.resolve();
    },
  };
}

/** Faithful in-memory exclusive Web Lock provider for multi-tab and duplicated-tab unit tests. */
export function createMemoryLockProvider(): TabLockProvider {
  const held = new Set<string>();

  return {
    tryAcquire: (lockName) => {
      if (held.has(lockName)) return Promise.resolve(null);
      held.add(lockName);
      let released = false;

      return Promise.resolve(() => {
        if (released) return;
        released = true;
        held.delete(lockName);
      });
    },
  };
}

const defaultBackend = indexedDbBackend();

const defaultLocks = webLockProvider();

/** Write one record at a time. Records replaced while waiting are skipped, never written late. */
function latestWriter<Record>(write: (record: Record) => Promise<StorageResult>) {
  let running: Promise<StorageResult> = Promise.resolve({ ok: true });
  let waiting: { record: Record; readonly result: Promise<StorageResult> } | null = null;

  return (record: Record): Promise<StorageResult> => {
    if (waiting !== null) {
      waiting.record = record;

      return waiting.result;
    }

    const result = running.then(() => {
      const latest = waiting?.record ?? record;
      waiting = null;

      return write(latest);
    });

    waiting = { record, result };
    running = result;

    return result;
  };
}

/**
 * Acquire a per-tab exclusive Web Lock identity for `roomId`, adopting any orphaned tab's
 * unacknowledged offline queue (from a previously closed tab) while guaranteeing that two live
 * tabs—or a duplicated tab—never share a `clientId` or overwrite each other's pending queue.
 */
export async function openTabStorage(
  roomId: RoomId,
  options?: {
    readonly backend?: CollabStorageBackend;
    readonly locks?: TabLockProvider;
  },
): Promise<TabStorageSession> {
  const backend = options?.backend ?? defaultBackend;
  const locks = options?.locks ?? defaultLocks;

  const [roomRecord, existingTabs] = await Promise.all([
    backend.loadRoom(roomId),
    backend.listTabs(roomId),
  ]);

  // Prefer adopting an unlocked slot that still has unsynced offline edits.
  const sortedTabs = existingTabs.toSorted((a, b) => b.pending.length - a.pending.length);

  const lockAttempts = await Promise.all(
    sortedTabs.map((tab) => locks.tryAcquire(tabLockName(roomId, tab.clientId))),
  );

  let adoptedTab: TabQueueRecord | null = null;
  let releasePrimary: (() => void) | null = null;
  const adoptedPending: SyncPatch[] = [];
  const mergedExtraTabs: { readonly tab: TabQueueRecord; readonly release: () => void }[] = [];

  for (const [idx, tab] of sortedTabs.entries()) {
    const release = lockAttempts[idx] ?? null;

    if (release === null) continue;

    if (adoptedTab === null) {
      adoptedTab = tab;
      releasePrimary = release;

      for (const patch of tab.pending) adoptedPending.push(patch);
    } else {
      for (const patch of tab.pending) adoptedPending.push(patch);
      mergedExtraTabs.push({ tab, release });
    }
  }

  let clientId: ClientId;
  let nextOpSeq: number;
  let initialSaveError: string | null = null;

  if (adoptedTab !== null && releasePrimary !== null) {
    clientId = adoptedTab.clientId;
    nextOpSeq = adoptedTab.nextOpSeq;

    if (mergedExtraTabs.length > 0) {
      const savedMerged = await backend.saveTab({
        version: 2,
        key: tabStorageKey(roomId, clientId),
        roomId,
        clientId,
        nextOpSeq,
        pending: adoptedPending,
      });

      if (savedMerged.ok) {
        await Promise.all(
          mergedExtraTabs.map(({ tab }) => backend.deleteTab(roomId, tab.clientId)),
        );
      } else {
        initialSaveError = savedMerged.reason;
      }

      for (const { release } of mergedExtraTabs) release();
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

    const created = await backend.saveTab({
      version: 2,
      key: tabStorageKey(roomId, clientId),
      roomId,
      clientId,
      nextOpSeq,
      pending: [],
    });

    if (!created.ok) initialSaveError = created.reason;
  }

  let released = false;

  const saveRoomRecord = latestWriter(backend.saveRoom);

  const saveTabRecord = latestWriter(backend.saveTab);

  const saveRoomSnapshot = (
    lastSeq: ServerSeq,
    confirmed: Replica | null,
    roomVersion: RoomVersion,
  ) => saveRoomRecord({ version: 2, roomId, lastSeq, confirmed, roomVersion });

  const saveTabQueue = (seq: number, pending: readonly SyncPatch[]) =>
    saveTabRecord({
      version: 2,
      key: tabStorageKey(roomId, clientId),
      roomId,
      clientId,
      nextOpSeq: seq,
      pending,
    });

  return {
    clientId,
    nextOpSeq,
    lastSeq: roomRecord?.lastSeq ?? ServerSeq.make(0),
    confirmed: roomRecord?.confirmed ?? null,
    roomVersion: roomRecord?.roomVersion ?? UNSTATED_ROOM_VERSION,
    pending: adoptedPending,
    initialSaveError,
    saveRoomSnapshot,
    saveTabQueue,
    release: () => {
      if (released) return;
      released = true;
      releasePrimary();
    },
  };
}
