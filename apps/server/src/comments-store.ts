import { createHash } from "node:crypto";
import { Effect, Predicate, Schema } from "effect";
import {
  applyCommentAction,
  authorizeCommentAction,
  canonicalJson,
  CommentAction,
  CommentInvalidError,
  CommentSeq,
  CommentThread,
  ConfirmedCommentEvent,
  type CommentMutation,
  type CommentNotFoundError,
  type CommentUnauthorizedError,
  type RoomId,
} from "@draftroom/core";
import { toAuthorSnapshot, type CommentAuthor } from "./comments-author.ts";
import { RoomNotFound, StorageError, type RoomStore } from "./storage.ts";

const ThreadsJson = Schema.fromJsonString(Schema.Array(CommentThread));

const EventJson = Schema.fromJsonString(ConfirmedCommentEvent);

const ActionJson = Schema.fromJsonString(CommentAction);

const encodeThreads = Schema.encodeEffect(ThreadsJson);

const decodeThreads = Schema.decodeEffect(ThreadsJson, { onExcessProperty: "error" });

const encodeEvent = Schema.encodeEffect(EventJson);

const decodeEvent = Schema.decodeEffect(EventJson, { onExcessProperty: "error" });

const encodeAction = Schema.encodeEffect(ActionJson);

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Json));

const CommentRoomRow = Schema.Struct({
  comment_seq: Schema.Int,
  threads_json: Schema.String,
});

const CommentEventRow = Schema.Struct({
  comment_seq: Schema.Int,
  event_json: Schema.String,
});

const CommentDedupRow = Schema.Struct({
  comment_seq: Schema.Int,
  payload_digest: Schema.String,
});

const decodeCommentRoomRow = Schema.decodeUnknownEffect(CommentRoomRow);

const decodeCommentEventRow = Schema.decodeUnknownEffect(CommentEventRow);

const decodeCommentDedupRow = Schema.decodeUnknownEffect(CommentDedupRow);

/** Result of loading room comments for initial sync or reconnect catch-up. */
export type LoadedComments = {
  readonly commentSeq: CommentSeq;
  readonly threads: readonly CommentThread[] | null;
  readonly events: readonly ConfirmedCommentEvent[];
};

/** Result of durably committing one idempotent comment mutation. */
export type CommentCommitResult = {
  readonly deduplicated: boolean;
  readonly seq: CommentSeq;
  readonly event: ConfirmedCommentEvent | null;
};

/** SQLite persistence capability for room-scoped comment threads and idempotent event logs. */
export interface CommentStore {
  readonly seedThreads: (
    roomId: RoomId,
    threads: readonly CommentThread[],
  ) => Effect.Effect<void, RoomNotFound | CommentInvalidError | StorageError>;
  readonly loadComments: (
    roomId: RoomId,
    sinceSeq: CommentSeq,
  ) => Effect.Effect<LoadedComments, RoomNotFound | StorageError>;
  readonly listThreads: (
    roomId: RoomId,
  ) => Effect.Effect<readonly CommentThread[], RoomNotFound | StorageError>;
  readonly commitComment: (
    roomId: RoomId,
    author: CommentAuthor,
    mutation: CommentMutation,
  ) => Effect.Effect<
    CommentCommitResult,
    | RoomNotFound
    | CommentUnauthorizedError
    | CommentInvalidError
    | CommentNotFoundError
    | StorageError
  >;
}

function sqlEffect<A>(operation: string, fn: () => A): Effect.Effect<A, StorageError> {
  return Effect.try({
    try: fn,
    catch: (error) =>
      new StorageError({
        operation,
        reason: error instanceof Error ? error.message : "SQLite error",
      }),
  });
}

function decodeStorageSchema<A>(
  operation: string,
  effect: Effect.Effect<A, Schema.SchemaError>,
): Effect.Effect<A, StorageError> {
  return effect.pipe(
    Effect.mapError((error) => new StorageError({ operation, reason: error.message })),
  );
}

const actionDigest = Effect.fn("commentStore.actionDigest")(function* (action: CommentAction) {
  const encoded = yield* decodeStorageSchema("encodeCommentAction", encodeAction(action));
  const value = yield* decodeStorageSchema("decodeCommentActionJson", decodeJson(encoded));

  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
});

/**
 * Initialize additive SQLite comment tables on an existing `RoomStore` connection.
 * Existing room databases open cleanly with zero migration steps.
 */
export function openCommentStore(roomStore: RoomStore): CommentStore {
  const db = roomStore.database;

  db.exec(`
    PRAGMA secure_delete = ON;

    CREATE TABLE IF NOT EXISTS comment_rooms (
      room_id TEXT PRIMARY KEY,
      comment_seq INTEGER NOT NULL,
      threads_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comment_events (
      room_id TEXT NOT NULL,
      comment_seq INTEGER NOT NULL,
      client_id TEXT NOT NULL,
      op_seq INTEGER NOT NULL,
      event_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, comment_seq),
      UNIQUE (room_id, client_id, op_seq),
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comment_op_dedup (
      room_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      op_seq INTEGER NOT NULL,
      comment_seq INTEGER NOT NULL,
      payload_digest TEXT NOT NULL,
      PRIMARY KEY (room_id, client_id, op_seq),
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );
  `);

  const stmtRoomExists = db.prepare("SELECT room_id FROM rooms WHERE room_id = ?");

  const stmtSelectCommentRoom = db.prepare(
    "SELECT comment_seq, threads_json FROM comment_rooms WHERE room_id = ?",
  );

  const stmtUpsertCommentRoom = db.prepare(
    `INSERT INTO comment_rooms (room_id, comment_seq, threads_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(room_id) DO UPDATE SET
       comment_seq = excluded.comment_seq,
       threads_json = excluded.threads_json,
       updated_at = excluded.updated_at`,
  );

  const stmtSelectEventsAfter = db.prepare(
    "SELECT comment_seq, event_json FROM comment_events WHERE room_id = ? AND comment_seq > ? ORDER BY comment_seq ASC",
  );

  const stmtSelectEventBySeq = db.prepare(
    "SELECT comment_seq, event_json FROM comment_events WHERE room_id = ? AND comment_seq = ?",
  );

  const stmtInsertEvent = db.prepare(
    "INSERT INTO comment_events (room_id, comment_seq, client_id, op_seq, event_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );

  const stmtPurgeRoomEventsBefore = db.prepare(
    "DELETE FROM comment_events WHERE room_id = ? AND comment_seq < ?",
  );

  const stmtSelectDedup = db.prepare(
    "SELECT comment_seq, payload_digest FROM comment_op_dedup WHERE room_id = ? AND client_id = ? AND op_seq = ?",
  );

  const stmtInsertDedup = db.prepare(
    "INSERT INTO comment_op_dedup (room_id, client_id, op_seq, comment_seq, payload_digest) VALUES (?, ?, ?, ?, ?)",
  );

  const emptyThreads: readonly CommentThread[] = [];

  const requireRoom = Effect.fn("commentStore.requireRoom")(function* (roomId: RoomId) {
    const exists = yield* sqlEffect("selectRoomExists", () => stmtRoomExists.get(roomId));

    if (exists === undefined) return yield* new RoomNotFound({ roomId });

    return undefined;
  });

  const loadRoomThreads = Effect.fn("commentStore.loadRoomThreads")(function* (roomId: RoomId) {
    yield* requireRoom(roomId);
    const raw = yield* sqlEffect("selectCommentRoom", () => stmtSelectCommentRoom.get(roomId));

    if (raw === undefined) {
      return {
        commentSeq: CommentSeq.make(0),
        threads: emptyThreads,
      };
    }

    const row = yield* decodeStorageSchema("decodeCommentRoom", decodeCommentRoomRow(raw));

    const threads = yield* decodeStorageSchema(
      "decodeCommentThreads",
      decodeThreads(row.threads_json),
    );

    return {
      commentSeq: CommentSeq.make(row.comment_seq),
      threads,
    };
  });

  const seedThreads = Effect.fn("commentStore.seedThreads")(function* (
    roomId: RoomId,
    threads: readonly CommentThread[],
  ) {
    if (threads.length === 0) return undefined;

    const seenIds = new Set<string>();

    for (const thread of threads) {
      if (seenIds.has(thread.id)) {
        return yield* new CommentInvalidError({
          reason: "Duplicate comment thread ID: " + thread.id,
        });
      }

      seenIds.add(thread.id);
    }

    yield* sqlEffect("beginSeedCommentsTx", () => {
      db.exec("BEGIN IMMEDIATE");
    });

    const body = Effect.gen(function* () {
      const current = yield* loadRoomThreads(roomId);

      if (current.threads.length > 0 || current.commentSeq > 0) {
        return yield* new CommentInvalidError({
          reason: "Cannot seed comments into a room that already has comment history",
        });
      }

      const encoded = yield* decodeStorageSchema("encodeSeedThreads", encodeThreads(threads));
      const now = Date.now();

      yield* sqlEffect("upsertSeedCommentRoom", () => {
        stmtUpsertCommentRoom.run(roomId, 0, encoded, now);
      });

      return undefined;
    });

    yield* body.pipe(
      Effect.tap(() =>
        sqlEffect("commitSeedCommentsTx", () => {
          db.exec("COMMIT");
        }),
      ),
      Effect.onError(() =>
        Effect.sync(() => {
          if (db.isTransaction) db.exec("ROLLBACK");
        }),
      ),
    );

    return undefined;
  });

  const loadComments = Effect.fn("commentStore.loadComments")(function* (
    roomId: RoomId,
    sinceSeq: CommentSeq,
  ): Effect.fn.Return<LoadedComments, RoomNotFound | StorageError> {
    const state = yield* loadRoomThreads(roomId);

    if (sinceSeq > 0 && sinceSeq <= state.commentSeq) {
      const rawEvents = yield* sqlEffect("selectCommentEventsAfter", () =>
        stmtSelectEventsAfter.all(roomId, sinceSeq),
      );

      const expectedCount = state.commentSeq - sinceSeq;

      if (rawEvents.length === expectedCount) {
        const events: ConfirmedCommentEvent[] = [];

        for (const rawRow of rawEvents) {
          const row = yield* decodeStorageSchema(
            "decodeCommentEventRow",
            decodeCommentEventRow(rawRow),
          );

          const event = yield* decodeStorageSchema(
            "decodeCommentEvent",
            decodeEvent(row.event_json),
          );

          events.push(event);
        }

        return {
          commentSeq: state.commentSeq,
          threads: null,
          events,
        };
      }
    }

    return {
      commentSeq: state.commentSeq,
      threads: state.threads,
      events: [],
    };
  });

  const listThreads = Effect.fn("commentStore.listThreads")(function* (roomId: RoomId) {
    const state = yield* loadRoomThreads(roomId);

    return state.threads;
  });

  const commitComment = Effect.fn("commentStore.commitComment")(function* (
    roomId: RoomId,
    author: CommentAuthor,
    mutation: CommentMutation,
  ) {
    yield* sqlEffect("beginCommentTx", () => {
      db.exec("BEGIN IMMEDIATE");
    });

    const body = Effect.gen(function* () {
      const digest = yield* actionDigest(mutation.action);

      const existingRaw = yield* sqlEffect("selectCommentDedup", () =>
        stmtSelectDedup.get(roomId, mutation.opId.clientId, mutation.opId.seq),
      );

      if (existingRaw !== undefined) {
        const dedup = yield* decodeStorageSchema(
          "decodeCommentDedup",
          decodeCommentDedupRow(existingRaw),
        );

        if (dedup.payload_digest !== digest) {
          return yield* new CommentInvalidError({
            reason:
              "Conflicting comment mutation submitted under an already-committed operation ID",
          });
        }

        const storedRaw = yield* sqlEffect("selectDedupEvent", () =>
          stmtSelectEventBySeq.get(roomId, dedup.comment_seq),
        );

        if (storedRaw === undefined) {
          return {
            deduplicated: true,
            seq: CommentSeq.make(dedup.comment_seq),
            event: null,
          } satisfies CommentCommitResult;
        }

        const storedRow = yield* decodeStorageSchema(
          "decodeDedupEventRow",
          decodeCommentEventRow(storedRaw),
        );

        const event = yield* decodeStorageSchema(
          "decodeDedupEvent",
          decodeEvent(storedRow.event_json),
        );

        return { deduplicated: true, seq: event.seq, event } satisfies CommentCommitResult;
      }

      const current = yield* loadRoomThreads(roomId);

      yield* authorizeCommentAction(
        author.id,
        author.role,
        current.threads,
        mutation.action,
        author.isAnonymous,
      );

      const now = Date.now();
      const snapshot = toAuthorSnapshot(author);

      const nextThreads = yield* applyCommentAction(
        current.threads,
        snapshot,
        now,
        mutation.action,
      );

      const nextSeq = CommentSeq.make(current.commentSeq + 1);

      const event: ConfirmedCommentEvent = {
        seq: nextSeq,
        opId: mutation.opId,
        author: snapshot,
        timestamp: now,
        action: mutation.action,
      };

      const encodedEvent = yield* decodeStorageSchema("encodeCommentEvent", encodeEvent(event));

      const encodedThreads = yield* decodeStorageSchema(
        "encodeCommentThreads",
        encodeThreads(nextThreads),
      );

      const purgesPriorContent =
        Predicate.isTagged(mutation.action, "EditMessage") ||
        Predicate.isTagged(mutation.action, "DeleteMessage");

      yield* sqlEffect("insertCommentCommit", () => {
        if (purgesPriorContent) {
          stmtPurgeRoomEventsBefore.run(roomId, nextSeq);
        }

        stmtInsertEvent.run(
          roomId,
          nextSeq,
          mutation.opId.clientId,
          mutation.opId.seq,
          encodedEvent,
          now,
        );
        stmtInsertDedup.run(roomId, mutation.opId.clientId, mutation.opId.seq, nextSeq, digest);
        stmtUpsertCommentRoom.run(roomId, nextSeq, encodedThreads, now);
      });

      return { deduplicated: false, seq: nextSeq, event } satisfies CommentCommitResult;
    });

    return yield* body.pipe(
      Effect.tap(() =>
        sqlEffect("commitCommentTx", () => {
          db.exec("COMMIT");
        }),
      ),
      Effect.onError(() =>
        Effect.sync(() => {
          if (db.isTransaction) db.exec("ROLLBACK");
        }),
      ),
    );
  });

  return {
    seedThreads: (roomId, threads) => roomStore.exclusive(seedThreads(roomId, threads)),
    loadComments: (roomId, sinceSeq) => roomStore.exclusive(loadComments(roomId, sinceSeq)),
    listThreads: (roomId) => roomStore.exclusive(listThreads(roomId)),
    commitComment: (roomId, author, mutation) =>
      roomStore.exclusive(commitComment(roomId, author, mutation)),
  };
}
