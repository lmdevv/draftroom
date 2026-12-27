import { Option, Schema } from "effect";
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

/** Holds numbers only. Older builds drop the reads of every file when they meet anything else. */
const READ_STATE_KEY = "draftroom.comment-reads.v1";

const UNREAD_MARKS_KEY = "draftroom.comment-unread-marks.v1";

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

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const ReadStateMapSchema = Schema.fromJsonString(
  Schema.Record(Schema.NonEmptyString, Schema.Record(Schema.NonEmptyString, NonNegativeInt)),
);

const UnreadMarksSchema = Schema.fromJsonString(
  Schema.Record(Schema.NonEmptyString, Schema.Array(CommentThreadId)),
);

const decodeLocalCommentsMap = Schema.decodeUnknownOption(LocalCommentsMapSchema);

const encodeLocalCommentsMap = Schema.encodeSync(LocalCommentsMapSchema);

const decodeReadStateMap = Schema.decodeUnknownOption(ReadStateMapSchema);

const encodeReadStateMap = Schema.encodeSync(ReadStateMapSchema);

const decodeUnreadMarks = Schema.decodeUnknownOption(UnreadMarksSchema);

const encodeUnreadMarks = Schema.encodeSync(UnreadMarksSchema);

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

/** Saved comments of every local file, or null when storage has none or cannot be read. */
function readAllLocalComments(): Record<string, readonly CommentThread[]> | null {
  if (!("localStorage" in globalThis)) return null;

  try {
    const raw = globalThis.localStorage.getItem(LOCAL_COMMENTS_KEY);

    return raw === null ? null : Option.getOrNull(decodeLocalCommentsMap(raw));
  } catch {
    return null;
  }
}

/** Load locally saved comment threads for a standalone file (stored outside document state). */
export function loadLocalFileComments(fileId: FileId): readonly CommentThread[] {
  return readAllLocalComments()?.[fileId] ?? [];
}

const encodeThread = Schema.encodeSync(Schema.fromJsonString(CommentThread));

/** Comment threads as text, the same for the same threads before and after saving. */
export function commentsText(threads: readonly CommentThread[]): string {
  return threads.map((thread) => encodeThread(thread)).join("\n");
}

/** One file's threads after taking over what other tabs changed. */
type MergedLocalComments = {
  /** The threads in storage. */
  readonly stored: readonly CommentThread[];
  /** The threads this tab shows. */
  readonly threads: readonly CommentThread[];
};

/**
 * Bring in what other tabs saved for this file since this tab last did. `base` holds the threads as
 * this tab last loaded or saved them, and `mine` as it shows them now. They differ only after a
 * failed save. Then this tab's own changes stay, except in a thread that another tab deleted.
 */
export function mergeLocalFileComments(
  fileId: FileId,
  base: readonly CommentThread[],
  mine: readonly CommentThread[],
): MergedLocalComments {
  const all = readAllLocalComments();

  // Cleared or unreadable storage says nothing about what other tabs did.
  if (all === null) return { stored: base, threads: mine };
  const baseById = new Map(base.map((thread) => [thread.id, thread]));

  // Keep the known object of an unchanged thread, so that object identity shows what changed.
  const stored = (all[fileId] ?? []).map((saved) => {
    const before = baseById.get(saved.id);

    return before !== undefined && encodeThread(before) === encodeThread(saved) ? before : saved;
  });

  const storedById = new Map(stored.map((thread) => [thread.id, thread]));
  const mineIds = new Set(mine.map((thread) => thread.id));

  const kept = mine.flatMap((thread) => {
    const before = baseById.get(thread.id);

    if (before === undefined) return [thread];
    const saved = storedById.get(thread.id);

    if (saved === undefined) return [];

    return [before === thread ? saved : thread];
  });

  const added = stored.filter((thread) => !mineIds.has(thread.id) && !baseById.has(thread.id));

  return { stored, threads: [...kept, ...added] };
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
    const all = new Map(Object.entries(readAllLocalComments() ?? {}));

    if (threads.length === 0) all.delete(fileId);
    else all.set(fileId, threads);
    globalThis.localStorage.setItem(
      LOCAL_COMMENTS_KEY,
      encodeLocalCommentsMap(Object.fromEntries(all)),
    );

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "Could not save local comments",
    };
  }
}

function readStored<A>(key: string, decode: (raw: string) => Option.Option<A>): A | null {
  const raw = globalThis.localStorage.getItem(key);

  return raw === null ? null : Option.getOrNull(decode(raw));
}

/** Load per-thread read state (last-read timestamp + manual unread mark) for a room or local file scope. */
export function loadCommentReadState(
  scope: string,
): ReadonlyMap<CommentThreadId, CommentThreadReadState> {
  if (!("localStorage" in globalThis)) return new Map();

  try {
    const reads = readStored(READ_STATE_KEY, decodeReadStateMap)?.[scope] ?? {};
    const map = new Map<CommentThreadId, CommentThreadReadState>();

    for (const [id, lastReadAt] of Object.entries(reads)) {
      map.set(CommentThreadId.make(id), { lastReadAt, markedUnread: false });
    }

    for (const id of readStored(UNREAD_MARKS_KEY, decodeUnreadMarks)?.[scope] ?? []) {
      map.set(id, { lastReadAt: map.get(id)?.lastReadAt ?? 0, markedUnread: true });
    }

    return map;
  } catch {
    return new Map();
  }
}

/**
 * Save the read state of one thread, or forget it with `null`. Other threads keep what is stored,
 * because another tab may have changed them.
 */
export function saveCommentReadState(
  scope: string,
  threadId: CommentThreadId,
  state: CommentThreadReadState | null,
): void {
  if (!("localStorage" in globalThis)) return;

  try {
    const reads = readStored(READ_STATE_KEY, decodeReadStateMap) ?? {};
    const { [threadId]: _previous, ...otherReads } = reads[scope] ?? {};

    globalThis.localStorage.setItem(
      READ_STATE_KEY,
      encodeReadStateMap({
        ...reads,
        [scope]:
          state === null
            ? otherReads
            : { ...otherReads, [threadId]: Math.max(0, Math.floor(state.lastReadAt)) },
      }),
    );

    const marks = readStored(UNREAD_MARKS_KEY, decodeUnreadMarks) ?? {};
    const others = (marks[scope] ?? []).filter((id) => id !== threadId);

    globalThis.localStorage.setItem(
      UNREAD_MARKS_KEY,
      encodeUnreadMarks({
        ...marks,
        [scope]: state?.markedUnread === true ? [...others, threadId] : others,
      }),
    );
  } catch {
    // Unread indicator persistence is best-effort.
  }
}
