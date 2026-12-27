import { Schema } from "effect";
import {
  ClientId,
  type LayerId,
  LayerRecord,
  Replica,
  RoomId,
  RoomVersion,
  ServerSeq,
  SyncPatch,
} from "@draftroom/core";
import {
  createMemoryRooms,
  indexedDbRooms,
  webLocks,
  type LegacyRoom,
  type RoomDatabase,
  type ServerRoom,
  type StorageResult,
  type TabLockProvider,
} from "./room-database.ts";
import { openRoomTab, type UnclaimedEdits } from "./room-tab.ts";
import { legacyRoomServers } from "./share-client.ts";

const RoomSnapshotRecord = Schema.Struct({
  server: Schema.NonEmptyString,
  roomId: RoomId,
  lastSeq: ServerSeq,
  confirmed: Schema.NullOr(Replica),
  /**
   * Version that the app and the server had in common when this copy arrived in full. Later changes
   * build on that copy, so saving it again keeps the version. A server with another version sends
   * the room in full again. Null for a copy from before the version was saved.
   */
  copyVersion: Schema.NullOr(RoomVersion),
});

/** Room-level last confirmed replica snapshot persisted separately from per-tab pending queues. */
type RoomSnapshotRecord = typeof RoomSnapshotRecord.Type;

const encodeWhole = Schema.encodeSync(RoomSnapshotRecord);

const encodeLayer = Schema.encodeSync(LayerRecord);

/** Nothing changes a layer record in place, so its encoding holds for as long as the record exists. */
const encodedLayers = new WeakMap<LayerRecord, typeof LayerRecord.Encoded>();

/** Every confirmed edit saves the whole room again, so only the layers it changed are encoded. */
export function encodeRoomSnapshot(record: RoomSnapshotRecord): typeof RoomSnapshotRecord.Encoded {
  const { confirmed } = record;

  if (confirmed === null) return encodeWhole(record);
  const rest = encodeWhole({ ...record, confirmed: { ...confirmed, layers: {} } });

  if (rest.confirmed === null) return rest;
  const layers: [LayerId, typeof LayerRecord.Encoded][] = [];

  for (const [id, layer] of Object.entries(confirmed.layers)) {
    // Checking the record checks its own ID. A record under another name needs the whole schema.
    if (layer.id !== id) return encodeWhole(record);
    const encoded = encodedLayers.get(layer) ?? encodeLayer(layer);
    encodedLayers.set(layer, encoded);
    layers.push([layer.id, encoded]);
  }

  return { ...rest, confirmed: { ...rest.confirmed, layers: Object.fromEntries(layers) } };
}

/** Per-tab identity and unacknowledged pending patches (never stores the full confirmed replica). */
const TabQueueRecord = Schema.Struct({
  server: Schema.NonEmptyString,
  roomId: RoomId,
  clientId: ClientId,
  nextOpSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  pending: Schema.Array(SyncPatch),
});

/** Version 2 named the room but not its server. */
const LegacyRoomRecord = Schema.Struct({
  version: Schema.Literal(2),
  roomId: RoomId,
  lastSeq: ServerSeq,
  confirmed: Schema.NullOr(Replica),
});

const LegacyTabRecord = Schema.Struct({
  version: Schema.Literal(2),
  key: Schema.NonEmptyString,
  roomId: RoomId,
  clientId: ClientId,
  nextOpSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  pending: Schema.Array(SyncPatch),
});

/** Persistence backend for collaboration room snapshots and per-tab pending queues. */
export type CollabStorageBackend = RoomDatabase<RoomSnapshotRecord, SyncPatch>;

/** Active tab's adopted or newly minted identity, hydrated state, and incremental persistence writers. */
export interface TabStorageSession {
  readonly clientId: ClientId;
  readonly nextOpSeq: number;
  readonly lastSeq: ServerSeq;
  readonly confirmed: Replica | null;
  readonly copyVersion: RoomVersion | null;
  readonly pending: readonly SyncPatch[];
  readonly unclaimed: UnclaimedEdits<RoomSnapshotRecord, SyncPatch> | null;
  readonly initialSaveError: string | null;
  readonly saveRoomSnapshot: (
    lastSeq: ServerSeq,
    confirmed: Replica | null,
    copyVersion: RoomVersion | null,
  ) => Promise<StorageResult>;
  readonly saveTabQueue: (
    nextOpSeq: number,
    pending: readonly SyncPatch[],
  ) => Promise<StorageResult>;
  readonly release: () => void;
}

/** Faithful in-memory storage backend for deterministic unit tests (supports failure injection). */
export function createMemoryCollabStorage(options?: {
  readonly failRoomSaves?: () => string | null;
  readonly failTabSaves?: () => string | null;
  readonly legacy?: LegacyRoom<RoomSnapshotRecord, SyncPatch>;
}) {
  return createMemoryRooms<RoomSnapshotRecord, SyncPatch>(options ?? {});
}

const defaultBackend: CollabStorageBackend = indexedDbRooms({
  name: "draftroom.collab.v3",
  legacyName: "draftroom.collab.v2",
  room: RoomSnapshotRecord,
  encodeRoom: encodeRoomSnapshot,
  tab: TabQueueRecord,
  legacyRoom: LegacyRoomRecord,
  legacyTab: LegacyTabRecord,
  withServer: ({ version: _version, ...record }, server) => ({
    ...record,
    server,
    copyVersion: null,
  }),
  saveRoomFailed: "Could not save room snapshot",
  saveTabFailed: "Could not save offline edits",
});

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

/** Open this tab's saved identity and unsent edits for one room on one server. */
export async function openTabStorage(
  room: ServerRoom,
  options?: {
    readonly backend?: CollabStorageBackend;
    readonly locks?: TabLockProvider;
    readonly legacyServers?: readonly string[];
  },
): Promise<TabStorageSession> {
  const backend = options?.backend ?? defaultBackend;
  const { server, roomId } = room;

  const tab = await openRoomTab({
    room,
    database: backend,
    locks: options?.locks ?? webLocks,
    lockPrefix: "draftroom.collab.tab.",
    legacyServers: options?.legacyServers ?? legacyRoomServers(roomId),
  });

  const saveRoomRecord = latestWriter(backend.saveRoom);
  const saveTabRecord = latestWriter(backend.saveTab);

  return {
    clientId: tab.clientId,
    nextOpSeq: tab.nextOpSeq,
    lastSeq: tab.room?.lastSeq ?? ServerSeq.make(0),
    confirmed: tab.room?.confirmed ?? null,
    copyVersion: tab.room?.copyVersion ?? null,
    pending: tab.pending,
    unclaimed: tab.unclaimed,
    initialSaveError: tab.saveError,
    saveRoomSnapshot: (lastSeq, confirmed, copyVersion) =>
      saveRoomRecord({ server, roomId, lastSeq, confirmed, copyVersion }),
    saveTabQueue: (nextOpSeq, pending) =>
      saveTabRecord({ server, roomId, clientId: tab.clientId, nextOpSeq, pending }),
    release: tab.release,
  };
}
