import { Option, Schema } from "effect";
import {
  ClientId,
  CommentAuthorId,
  CommentMutation,
  CommentSeq,
  CommentThread,
  CommentThreadId,
  RoomId,
} from "@draftroom/core";
import type { FileId } from "./file-directory.ts";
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

const LOCAL_COMMENTS_KEY = "draftroom.local-comments.v1";

const READ_STATE_KEY = "draftroom.comment-reads.v1";

const RoomCommentsRecord = Schema.Struct({
  server: Schema.NonEmptyString,
  roomId: RoomId,
  lastCommentSeq: CommentSeq,
  selfAuthorId: Schema.NullOr(CommentAuthorId),
  confirmed: Schema.Array(CommentThread),
});

type RoomCommentsRecord = typeof RoomCommentsRecord.Type;

const TabCommentsRecord = Schema.Struct({
  server: Schema.NonEmptyString,
  roomId: RoomId,
  clientId: ClientId,
  nextOpSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  pending: Schema.Array(CommentMutation),
});

/** Version 1 named the room but not its server. */
const LegacyRoomRecord = Schema.Struct({
  version: Schema.Literal(1),
  roomId: RoomId,
  lastCommentSeq: CommentSeq,
  selfAuthorId: Schema.NullOr(CommentAuthorId),
  confirmed: Schema.Array(CommentThread),
});

const LegacyTabRecord = Schema.Struct({
  version: Schema.Literal(1),
  key: Schema.NonEmptyString,
  roomId: RoomId,
  clientId: ClientId,
  nextOpSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  pending: Schema.Array(CommentMutation),
});

const LocalCommentsMapSchema = Schema.fromJsonString(
  Schema.Record(Schema.NonEmptyString, Schema.Array(CommentThread)),
);

const ReadStateMapSchema = Schema.fromJsonString(
  Schema.Record(
    Schema.NonEmptyString,
    Schema.Record(Schema.NonEmptyString, Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  ),
);

const decodeLocalCommentsMap = Schema.decodeUnknownOption(LocalCommentsMapSchema);

const encodeLocalCommentsMap = Schema.encodeSync(LocalCommentsMapSchema);

const decodeReadStateMap = Schema.decodeUnknownOption(ReadStateMapSchema);

const encodeReadStateMap = Schema.encodeSync(ReadStateMapSchema);

/** Persistence backend for collaborative room comment snapshots and offline mutation queues. */
export type CommentStorageBackend = RoomDatabase<RoomCommentsRecord, CommentMutation>;

/** Active tab's hydrated comment state and writers for a collaborative room. */
export interface CommentTabStorageSession {
  readonly clientId: ClientId;
  readonly nextOpSeq: number;
  readonly lastCommentSeq: CommentSeq;
  readonly selfAuthorId: CommentAuthorId | null;
  readonly confirmed: readonly CommentThread[];
  readonly pending: readonly CommentMutation[];
  readonly unclaimed: UnclaimedEdits<RoomCommentsRecord, CommentMutation> | null;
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

/** Faithful in-memory backend for deterministic comment offline-queue unit tests. */
export function createMemoryCommentStorage(options?: {
  readonly legacy?: LegacyRoom<RoomCommentsRecord, CommentMutation>;
}): CommentStorageBackend {
  return createMemoryRooms<RoomCommentsRecord, CommentMutation>(options ?? {});
}

const defaultBackend: CommentStorageBackend = indexedDbRooms({
  name: "draftroom.comments.v2",
  legacyName: "draftroom.comments.v1",
  room: RoomCommentsRecord,
  tab: TabCommentsRecord,
  legacyRoom: LegacyRoomRecord,
  legacyTab: LegacyTabRecord,
  withServer: ({ version: _version, ...record }, server) => ({ ...record, server }),
  saveRoomFailed: "Could not save room comments",
  saveTabFailed: "Could not save offline comments",
});

/** Open a per-tab comment offline-queue session, adopting any closed tab's unsent comments. */
export async function openCommentTabStorage(
  room: ServerRoom,
  options?: {
    readonly backend?: CommentStorageBackend;
    readonly locks?: TabLockProvider;
    readonly legacyServers?: readonly string[];
  },
): Promise<CommentTabStorageSession> {
  const backend = options?.backend ?? defaultBackend;
  const { server, roomId } = room;

  const tab = await openRoomTab({
    room,
    database: backend,
    locks: options?.locks ?? webLocks,
    lockPrefix: "draftroom.comments.tab.",
    legacyServers: options?.legacyServers ?? legacyRoomServers(roomId),
  });

  let roomWriteChain: Promise<StorageResult> = Promise.resolve({ ok: true });
  let tabWriteChain: Promise<StorageResult> = Promise.resolve({ ok: true });

  return {
    clientId: tab.clientId,
    nextOpSeq: tab.nextOpSeq,
    lastCommentSeq: tab.room?.lastCommentSeq ?? CommentSeq.make(0),
    selfAuthorId: tab.room?.selfAuthorId ?? null,
    confirmed: tab.room?.confirmed ?? [],
    pending: tab.pending,
    unclaimed: tab.unclaimed,
    saveRoomSnapshot: (lastCommentSeq, selfAuthorId, confirmed) => {
      roomWriteChain = roomWriteChain.then(() =>
        backend.saveRoom({ server, roomId, lastCommentSeq, selfAuthorId, confirmed }),
      );

      return roomWriteChain;
    },
    saveTabQueue: (nextOpSeq, pending) => {
      tabWriteChain = tabWriteChain.then(() =>
        backend.saveTab({ server, roomId, clientId: tab.clientId, nextOpSeq, pending }),
      );

      return tabWriteChain;
    },
    release: tab.release,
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

/** Load per-thread last-read timestamps for a room or local file scope. */
export function loadCommentReadState(scope: string): ReadonlyMap<CommentThreadId, number> {
  if (!("localStorage" in globalThis)) return new Map();

  try {
    const raw = globalThis.localStorage.getItem(READ_STATE_KEY);

    if (raw === null) return new Map();
    const parsed = decodeReadStateMap(raw);

    if (Option.isNone(parsed)) return new Map();
    const entries = parsed.value[scope];

    if (entries === undefined) return new Map();
    const map = new Map<CommentThreadId, number>();

    for (const [id, ts] of Object.entries(entries)) {
      map.set(CommentThreadId.make(id), ts);
    }

    return map;
  } catch {
    return new Map();
  }
}

/** Save per-thread last-read timestamps for a room or local file scope. */
export function saveCommentReadState(
  scope: string,
  map: ReadonlyMap<CommentThreadId, number>,
): void {
  if (!("localStorage" in globalThis)) return;

  try {
    const raw = globalThis.localStorage.getItem(READ_STATE_KEY);
    const parsed = raw === null ? Option.none() : decodeReadStateMap(raw);

    const existing: Record<string, Record<string, number>> = Option.isSome(parsed)
      ? { ...parsed.value }
      : {};

    const nextScope: Record<string, number> = {};

    for (const [id, ts] of map.entries()) nextScope[id] = Math.max(0, Math.floor(ts));
    existing[scope] = nextScope;
    globalThis.localStorage.setItem(READ_STATE_KEY, encodeReadStateMap(existing));
  } catch {
    // Unread indicator persistence is best-effort.
  }
}
