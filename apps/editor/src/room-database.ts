import { Option, Schema } from "effect";
import type { ClientId, RoomId } from "@draftroom/core";

const ROOMS_STORE = "rooms";

const TABS_STORE = "tabs";

const TABS_BY_ROOM_INDEX = "byRoom";

/** A copied server has the same room IDs, so saved edits belong to a server and a room. */
export type ServerRoom = {
  /** HTTP origin of the server that the edits were made on. */
  readonly server: string;
  readonly roomId: RoomId;
};

/** Identity and unsent edits of one tab in a room. */
export type TabQueue<Edit> = ServerRoom & {
  readonly clientId: ClientId;
  readonly nextOpSeq: number;
  readonly pending: readonly Edit[];
};

/** Result of persisting collaboration state to browser storage. */
export type StorageResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Exclusive non-blocking lock provider used to assign one live identity per browser tab. */
export interface TabLockProvider {
  readonly tryAcquire: (lockName: string) => Promise<(() => void) | null>;
}

/** What an earlier version saved for a room ID without naming its server. */
export type LegacyRoom<Room, Edit> = {
  readonly room: Room | null;
  readonly tabs: readonly TabQueue<Edit>[];
};

/** Room snapshots and the unsent edits of each tab. */
export interface RoomDatabase<Room extends ServerRoom, Edit> {
  readonly loadRoom: (room: ServerRoom) => Promise<Room | null>;
  readonly saveRoom: (record: Room) => Promise<StorageResult>;
  readonly listTabs: (room: ServerRoom) => Promise<readonly TabQueue<Edit>[]>;
  readonly saveTab: (record: TabQueue<Edit>) => Promise<StorageResult>;
  readonly deleteTab: (room: ServerRoom, clientId: ClientId) => Promise<void>;
  /** Read old records as if they were made on `room.server`. The caller decides whether they were. */
  readonly loadLegacy: (room: ServerRoom) => Promise<LegacyRoom<Room, Edit>>;
  /** Delete old queues, then the old snapshot once no queue needs it, readable or not. */
  readonly deleteLegacyTabs: (roomId: RoomId, clientIds: readonly ClientId[]) => Promise<void>;
}

/** One tab as an earlier version saved it. */
type LegacyTab<Edit> = Omit<TabQueue<Edit>, "server"> & { readonly key: string };

/** Names and codecs of one kind of room data. */
type RoomDatabaseFormat<Room, Edit, OldRoom> = {
  readonly name: string;
  readonly legacyName: string;
  readonly room: Schema.Codec<Room, object>;
  readonly tab: Schema.Codec<TabQueue<Edit>, object>;
  readonly legacyRoom: Schema.Codec<OldRoom, object>;
  readonly legacyTab: Schema.Codec<LegacyTab<Edit>, object>;
  /** Encode a snapshot as `room` does. For formats that can keep the work of the one before. */
  readonly encodeRoom?: (record: Room) => object;
  readonly withServer: (record: OldRoom, server: string) => Room;
  readonly saveRoomFailed: string;
  readonly saveTabFailed: string;
};

/** Records are decoded one by one, so that an unreadable one does not hide the others. */
const RecordList = Schema.Array(Schema.Unknown);

const strict = { onExcessProperty: "error" } as const;

function errorMessage(error: DOMException | Error | null | undefined, fallback: string): string {
  if (error === null || error === undefined) return fallback;

  if (error.name === "QuotaExceededError") return "Browser storage quota exceeded";

  return error.message.length > 0 ? error.message : fallback;
}

function openDatabase(
  name: string,
  create: ((db: IDBDatabase) => void) | null,
): Promise<IDBDatabase | null> {
  if (!("indexedDB" in globalThis)) return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const request =
        create === null ? globalThis.indexedDB.open(name) : globalThis.indexedDB.open(name, 1);

      request.addEventListener("upgradeneeded", () => {
        // Aborting keeps the browser from creating an empty database.
        if (create === null) request.transaction?.abort();
        else create(request.result);
      });
      request.addEventListener("success", () => resolve(request.result), { once: true });
      request.addEventListener("error", () => resolve(null), { once: true });
      request.addEventListener("blocked", () => resolve(null), { once: true });
    } catch {
      resolve(null);
    }
  });
}

function createStores(db: IDBDatabase): void {
  db.createObjectStore(ROOMS_STORE, { keyPath: ["server", "roomId"] });
  const tabs = db.createObjectStore(TABS_STORE, { keyPath: ["server", "roomId", "clientId"] });
  tabs.createIndex(TABS_BY_ROOM_INDEX, ["server", "roomId"], { unique: false });
}

/** Run one read. A failed read or an unreadable record gives `undefined`, like a missing one. */
function readRecord<A>(
  schema: Schema.Codec<A, unknown>,
  open: () => IDBRequest,
): Promise<A | undefined> {
  const decode = Schema.decodeUnknownOption(schema, strict);

  return new Promise((resolve) => {
    try {
      const request = open();
      request.addEventListener(
        "success",
        () => resolve(Option.getOrUndefined(decode(request.result))),
        { once: true },
      );
      request.addEventListener("error", () => resolve(undefined), { once: true });
    } catch {
      resolve(undefined);
    }
  });
}

function writeRecords(
  db: IDBDatabase | null,
  stores: readonly string[],
  failed: string,
  write: (tx: IDBTransaction) => void,
): Promise<StorageResult> {
  if (db === null) {
    return Promise.resolve({ ok: false, reason: "IndexedDB is unavailable in this browser" });
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([...stores], "readwrite");
      const fail = () => resolve({ ok: false, reason: errorMessage(tx.error, failed) });
      tx.addEventListener("complete", () => resolve({ ok: true }), { once: true });
      tx.addEventListener("abort", fail, { once: true });
      tx.addEventListener("error", fail, { once: true });
      write(tx);
    } catch (error) {
      resolve({ ok: false, reason: error instanceof Error ? error.message : failed });
    }
  });
}

/** Keep room data in IndexedDB, in a new database so that tabs of an older version keep theirs. */
export function indexedDbRooms<Room extends ServerRoom, Edit, OldRoom>(
  format: RoomDatabaseFormat<Room, Edit, OldRoom>,
): RoomDatabase<Room, Edit> {
  const encodeRoom = format.encodeRoom ?? Schema.encodeSync(format.room);
  const decodeTab = Schema.decodeUnknownOption(format.tab, strict);
  const encodeTab = Schema.encodeSync(format.tab);
  const decodeLegacyTab = Schema.decodeUnknownOption(format.legacyTab, strict);
  let current: Promise<IDBDatabase | null> | null = null;
  let legacy: Promise<IDBDatabase | null> | null = null;

  function getDb(): Promise<IDBDatabase | null> {
    current ??= openDatabase(format.name, createStores);

    return current;
  }

  function getLegacyDb(): Promise<IDBDatabase | null> {
    legacy ??= openDatabase(format.legacyName, null);

    return legacy;
  }

  return {
    loadRoom: async ({ server, roomId }) => {
      const db = await getDb();

      if (db === null) return null;

      const record = await readRecord(format.room, () =>
        db.transaction(ROOMS_STORE, "readonly").objectStore(ROOMS_STORE).get([server, roomId]),
      );

      return record ?? null;
    },

    saveRoom: async (record) =>
      await writeRecords(await getDb(), [ROOMS_STORE], format.saveRoomFailed, (tx) => {
        tx.objectStore(ROOMS_STORE).put(encodeRoom(record));
      }),

    listTabs: async ({ server, roomId }) => {
      const db = await getDb();

      if (db === null) return [];

      const values = await readRecord(RecordList, () =>
        db
          .transaction(TABS_STORE, "readonly")
          .objectStore(TABS_STORE)
          .index(TABS_BY_ROOM_INDEX)
          .getAll([server, roomId]),
      );

      return (values ?? []).flatMap((value) => Option.toArray(decodeTab(value)));
    },

    saveTab: async (record) =>
      await writeRecords(await getDb(), [TABS_STORE], format.saveTabFailed, (tx) => {
        tx.objectStore(TABS_STORE).put(encodeTab(record));
      }),

    deleteTab: async ({ server, roomId }, clientId) => {
      await writeRecords(await getDb(), [TABS_STORE], format.saveTabFailed, (tx) => {
        tx.objectStore(TABS_STORE).delete([server, roomId, clientId]);
      });
    },

    loadLegacy: async ({ server, roomId }) => {
      const db = await getLegacyDb();

      if (db === null) return { room: null, tabs: [] };

      const [room, tabs] = await Promise.all([
        readRecord(format.legacyRoom, () =>
          db.transaction(ROOMS_STORE, "readonly").objectStore(ROOMS_STORE).get(roomId),
        ),
        readRecord(RecordList, () =>
          db
            .transaction(TABS_STORE, "readonly")
            .objectStore(TABS_STORE)
            .index(TABS_BY_ROOM_INDEX)
            .getAll(roomId),
        ),
      ]);

      return {
        room: room === undefined ? null : format.withServer(room, server),
        tabs: (tabs ?? []).flatMap((value) =>
          Option.toArray(decodeLegacyTab(value)).map(({ clientId, nextOpSeq, pending }) => ({
            server,
            roomId,
            clientId,
            nextOpSeq,
            pending,
          })),
        ),
      };
    },

    deleteLegacyTabs: async (roomId, clientIds) => {
      await writeRecords(
        await getLegacyDb(),
        [ROOMS_STORE, TABS_STORE],
        format.saveTabFailed,
        (tx) => {
          const tabs = tx.objectStore(TABS_STORE);

          for (const clientId of clientIds) tabs.delete(roomId + ":" + clientId);
          const left = tabs.index(TABS_BY_ROOM_INDEX).count(roomId);

          left.addEventListener("success", () => {
            if (left.result === 0) tx.objectStore(ROOMS_STORE).delete(roomId);
          });
        },
      );
    },
  };
}

function memoryKey(room: ServerRoom): string {
  return room.server + " " + room.roomId;
}

/** Faithful in-memory database for deterministic unit tests (supports failure injection). */
export function createMemoryRooms<Room extends ServerRoom, Edit>(options: {
  readonly failRoomSaves?: () => string | null;
  readonly failTabSaves?: () => string | null;
  /** Records of an earlier version. Their server is ignored, because it was not saved. */
  readonly legacy?: LegacyRoom<Room, Edit>;
}): RoomDatabase<Room, Edit> & {
  readonly roomSaveCount: () => number;
  readonly tabSaveCount: () => number;
} {
  const rooms = new Map<string, Room>();
  const tabs = new Map<string, TabQueue<Edit>>();
  let legacyTabs = options.legacy?.tabs ?? [];
  let legacyRoom = options.legacy?.room ?? null;
  let roomSaves = 0;
  let tabSaves = 0;

  return {
    roomSaveCount: () => roomSaves,
    tabSaveCount: () => tabSaves,
    loadRoom: (room) => Promise.resolve(rooms.get(memoryKey(room)) ?? null),
    saveRoom: (record) => {
      roomSaves += 1;
      const reason = options.failRoomSaves?.() ?? null;

      if (reason !== null) return Promise.resolve({ ok: false, reason });
      rooms.set(memoryKey(record), record);

      return Promise.resolve({ ok: true });
    },
    listTabs: (room) =>
      Promise.resolve([...tabs.values()].filter((tab) => memoryKey(tab) === memoryKey(room))),
    saveTab: (record) => {
      tabSaves += 1;
      const reason = options.failTabSaves?.() ?? null;

      if (reason !== null) return Promise.resolve({ ok: false, reason });
      tabs.set(memoryKey(record) + " " + record.clientId, record);

      return Promise.resolve({ ok: true });
    },
    deleteTab: (room, clientId) => {
      tabs.delete(memoryKey(room) + " " + clientId);

      return Promise.resolve();
    },
    loadLegacy: ({ server, roomId }) =>
      Promise.resolve({
        room:
          legacyRoom !== null && legacyRoom.roomId === roomId ? { ...legacyRoom, server } : null,
        tabs: legacyTabs.flatMap((tab) => (tab.roomId === roomId ? [{ ...tab, server }] : [])),
      }),
    deleteLegacyTabs: (roomId, clientIds) => {
      legacyTabs = legacyTabs.filter(
        (tab) => tab.roomId !== roomId || !clientIds.includes(tab.clientId),
      );

      if (!legacyTabs.some((tab) => tab.roomId === roomId)) legacyRoom = null;

      return Promise.resolve();
    },
  };
}

/** Web Locks, which the browser releases when a tab closes. */
export const webLocks: TabLockProvider = {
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
