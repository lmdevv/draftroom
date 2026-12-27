import { createHash } from "node:crypto";
import { Array as Arr, Effect, Predicate, Schema } from "effect";
import {
  applyCommentAction,
  authorizeCommentAction,
  canonicalJson,
  ClientId,
  CommentAction,
  CommentAnchor,
  CommentAttachmentId,
  CommentAttachmentMime,
  CommentAuthorId,
  CommentAuthorSnapshot,
  CommentInvalidError,
  CommentLimitExceededError,
  CommentMessageId,
  CommentNotFoundError,
  CommentReactionEmoji,
  CommentSeq,
  CommentStatus,
  CommentThread,
  CommentThreadId,
  ConfirmedCommentEvent,
  DEFAULT_MAX_ROOM_COMMENT_ATTACHMENT_BYTES,
  DEFAULT_MAX_ROOM_COMMENT_MESSAGES,
  DEFAULT_MAX_ROOM_COMMENT_THREADS,
  isValidCommentAttachmentDataUrl,
  MAX_ATTACHMENT_BYTES,
  OperationSeq,
  type CommentAttachment,
  type CommentMessage,
  type CommentMutation,
  type CommentReaction,
  type CommentUnauthorizedError,
  type PageId,
  type RoomId,
} from "@draftroom/core";
import { toAuthorSnapshot, type CommentAuthor } from "./comments-author.ts";
import { RoomNotFound, StorageError, type RoomStore } from "./storage.ts";

const DEFAULT_MAX_EVENT_LOG_SIZE = 200;

const LegacyThreadsJson = Schema.fromJsonString(Schema.Array(CommentThread));

const AnchorJson = Schema.fromJsonString(CommentAnchor);

const AuthorJson = Schema.fromJsonString(CommentAuthorSnapshot);

const EventJson = Schema.fromJsonString(ConfirmedCommentEvent);

const ActionJson = Schema.fromJsonString(CommentAction);

const decodeLegacyThreads = Schema.decodeEffect(LegacyThreadsJson, { onExcessProperty: "error" });

const encodeAnchor = Schema.encodeEffect(AnchorJson);

const decodeAnchor = Schema.decodeEffect(AnchorJson, { onExcessProperty: "error" });

const encodeAuthor = Schema.encodeEffect(AuthorJson);

const decodeAuthor = Schema.decodeEffect(AuthorJson, { onExcessProperty: "error" });

const encodeEvent = Schema.encodeEffect(EventJson);

const decodeEvent = Schema.decodeEffect(EventJson, { onExcessProperty: "error" });

const encodeAction = Schema.encodeEffect(ActionJson);

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Json));

const RoomMetaRow = Schema.Struct({
  comment_seq: Schema.Int,
});

const LegacyCommentRoomRow = Schema.Struct({
  room_id: Schema.String,
  comment_seq: Schema.Int,
  threads_json: Schema.String,
  updated_at: Schema.Int,
});

const ThreadRow = Schema.Struct({
  thread_id: CommentThreadId,
  anchor_json: Schema.String,
  status: CommentStatus,
  created_at: Schema.Int,
  updated_at: Schema.Int,
  resolved_at: Schema.NullOr(Schema.Int),
  resolved_by_json: Schema.NullOr(Schema.String),
});

const MessageRow = Schema.Struct({
  thread_id: CommentThreadId,
  message_id: CommentMessageId,
  position: Schema.Int,
  author_json: Schema.String,
  body: Schema.String,
  created_at: Schema.Int,
  edited_at: Schema.NullOr(Schema.Int),
  deleted: Schema.Int,
});

const ReactionRow = Schema.Struct({
  message_id: CommentMessageId,
  emoji: CommentReactionEmoji,
  author_id: CommentAuthorId,
  author_name: Schema.String,
});

const AttachmentMetaRow = Schema.Struct({
  attachment_id: CommentAttachmentId,
  message_id: CommentMessageId,
  name: Schema.String,
  mime_type: CommentAttachmentMime,
  width: Schema.NullOr(Schema.Int),
  height: Schema.NullOr(Schema.Int),
  byte_length: Schema.Int,
});

const AttachmentBlobRow = Schema.Struct({
  attachment_id: CommentAttachmentId,
  name: Schema.String,
  mime_type: CommentAttachmentMime,
  byte_length: Schema.Int,
  data: Schema.Uint8Array,
});

const CommentEventRow = Schema.Struct({
  comment_seq: Schema.Int,
  event_json: Schema.String,
});

const CommentDedupRow = Schema.Struct({
  comment_seq: Schema.Int,
  payload_digest: Schema.String,
});

const decodeRoomMetaRow = Schema.decodeUnknownEffect(RoomMetaRow);

const decodeLegacyCommentRoomRow = Schema.decodeUnknownEffect(LegacyCommentRoomRow);

const decodeThreadRow = Schema.decodeUnknownEffect(ThreadRow);

const decodeMessageRow = Schema.decodeUnknownEffect(MessageRow);

const decodeReactionRow = Schema.decodeUnknownEffect(ReactionRow);

const decodeAttachmentMetaRow = Schema.decodeUnknownEffect(AttachmentMetaRow);

const decodeAttachmentBlobRow = Schema.decodeUnknownEffect(AttachmentBlobRow);

const decodeCommentEventRow = Schema.decodeUnknownEffect(CommentEventRow);

const decodeCommentDedupRow = Schema.decodeUnknownEffect(CommentDedupRow);

/** Optional configuration overrides for the SQLite comment store. */
export interface CommentStoreOptions {
  readonly maxEventLogSize?: number;
  readonly maxThreadsPerRoom?: number;
  readonly maxMessagesPerRoom?: number;
  readonly maxAttachmentBytesPerRoom?: number;
}

/** Decoded binary image attachment fetched lazily over an authorized HTTP request. */
interface StoredCommentAttachment {
  readonly id: CommentAttachmentId;
  readonly name: string;
  readonly mimeType: CommentAttachmentMime;
  readonly byteLength: number;
  readonly data: Uint8Array;
}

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

/** SQLite persistence capability for normalized room comment threads, binary attachments, and bounded events. */
export interface CommentStore {
  readonly seedThreads: (
    roomId: RoomId,
    threads: readonly CommentThread[],
  ) => Effect.Effect<
    void,
    RoomNotFound | CommentInvalidError | CommentLimitExceededError | StorageError
  >;
  readonly loadComments: (
    roomId: RoomId,
    sinceSeq: CommentSeq,
  ) => Effect.Effect<LoadedComments, RoomNotFound | StorageError>;
  readonly listThreads: (
    roomId: RoomId,
  ) => Effect.Effect<readonly CommentThread[], RoomNotFound | StorageError>;
  readonly getAttachment: (
    roomId: RoomId,
    attachmentId: CommentAttachmentId,
  ) => Effect.Effect<StoredCommentAttachment | undefined, RoomNotFound | StorageError>;
  readonly commitComment: (
    roomId: RoomId,
    author: CommentAuthor,
    mutation: CommentMutation,
  ) => Effect.Effect<
    CommentCommitResult,
    | RoomNotFound
    | CommentUnauthorizedError
    | CommentInvalidError
    | CommentLimitExceededError
    | CommentNotFoundError
    | StorageError
  >;
  readonly recordServerAnchorFallback: (
    roomId: RoomId,
    threadId: CommentThreadId,
    fallbackPageId: PageId,
    fallbackX: number,
    fallbackY: number,
  ) => Effect.Effect<ConfirmedCommentEvent | null, RoomNotFound | StorageError>;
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

type DecodedAttachmentBinary = {
  readonly meta: CommentAttachment;
  readonly data: Buffer;
  readonly byteLength: number;
};

const decodeAttachmentToBinary = Effect.fn("commentStore.decodeAttachmentToBinary")(function* (
  attachment: CommentAttachment,
): Effect.fn.Return<DecodedAttachmentBinary, CommentInvalidError> {
  const dataUrl = attachment.dataUrl;

  if (dataUrl === undefined) {
    return yield* new CommentInvalidError({
      reason: "Attachment image data is required when uploading a comment",
    });
  }

  if (!isValidCommentAttachmentDataUrl(attachment.mimeType, dataUrl)) {
    return yield* new CommentInvalidError({
      reason: "Attachment image data failed MIME or size validation",
    });
  }

  const comma = dataUrl.indexOf(",");
  const base64 = dataUrl.slice(comma + 1);
  const data = Buffer.from(base64, "base64");

  if (data.byteLength <= 0 || data.byteLength > MAX_ATTACHMENT_BYTES) {
    return yield* new CommentInvalidError({
      reason: "Attachment exceeds maximum allowed size",
    });
  }

  const meta: CommentAttachment = {
    id: attachment.id,
    name: attachment.name,
    mimeType: attachment.mimeType,
    byteLength: data.byteLength,
    ...(attachment.width !== undefined && { width: attachment.width }),
    ...(attachment.height !== undefined && { height: attachment.height }),
  };

  return { meta, data, byteLength: data.byteLength };
});

function toMetadataOnlyAction(
  action: CommentAction,
  strippedAttachments: readonly CommentAttachment[],
): CommentAction {
  if (Predicate.isTagged(action, "CreateThread")) {
    return CommentAction.cases.CreateThread.make({
      threadId: action.threadId,
      messageId: action.messageId,
      anchor: action.anchor,
      body: action.body,
      attachments: [...strippedAttachments],
    });
  }

  if (Predicate.isTagged(action, "AddReply")) {
    return CommentAction.cases.AddReply.make({
      threadId: action.threadId,
      messageId: action.messageId,
      body: action.body,
      attachments: [...strippedAttachments],
    });
  }

  return action;
}

/**
 * Initialize normalized SQLite comment tables on an existing `RoomStore` connection.
 * Automatically migrates any pre-existing `comment_rooms.threads_json` rows into normalized
 * per-thread/message/reaction/attachment tables and opens legacy room databases cleanly.
 */
export function openCommentStore(
  roomStore: RoomStore,
  options: CommentStoreOptions = {},
): CommentStore {
  const maxEventLogSize = Math.max(1, options.maxEventLogSize ?? DEFAULT_MAX_EVENT_LOG_SIZE);

  const maxThreadsPerRoom = Math.max(
    1,
    options.maxThreadsPerRoom ?? DEFAULT_MAX_ROOM_COMMENT_THREADS,
  );

  const maxMessagesPerRoom = Math.max(
    1,
    options.maxMessagesPerRoom ?? DEFAULT_MAX_ROOM_COMMENT_MESSAGES,
  );

  const maxAttachmentBytesPerRoom = Math.max(
    1,
    options.maxAttachmentBytesPerRoom ?? DEFAULT_MAX_ROOM_COMMENT_ATTACHMENT_BYTES,
  );

  const db = roomStore.database;

  db.exec(`
    PRAGMA secure_delete = ON;

    CREATE TABLE IF NOT EXISTS comment_room_meta (
      room_id TEXT PRIMARY KEY,
      comment_seq INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comment_threads (
      room_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      anchor_json TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      resolved_at INTEGER,
      resolved_by_json TEXT,
      PRIMARY KEY (room_id, thread_id),
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comment_messages (
      room_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      author_json TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      edited_at INTEGER,
      deleted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (room_id, message_id),
      FOREIGN KEY (room_id, thread_id) REFERENCES comment_threads(room_id, thread_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_comment_messages_thread
      ON comment_messages(room_id, thread_id, position);

    CREATE TABLE IF NOT EXISTS comment_reactions (
      room_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      PRIMARY KEY (room_id, message_id, emoji, author_id),
      FOREIGN KEY (room_id, message_id) REFERENCES comment_messages(room_id, message_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comment_attachments (
      room_id TEXT NOT NULL,
      attachment_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      width INTEGER,
      height INTEGER,
      byte_length INTEGER NOT NULL,
      data BLOB NOT NULL,
      PRIMARY KEY (room_id, attachment_id),
      FOREIGN KEY (room_id, message_id) REFERENCES comment_messages(room_id, message_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_comment_attachments_msg
      ON comment_attachments(room_id, message_id, position);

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

    CREATE TABLE IF NOT EXISTS comment_deleted_threads (
      room_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      deleted_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, thread_id),
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );
  `);

  const stmtRoomExists = db.prepare("SELECT room_id FROM rooms WHERE room_id = ?");

  const stmtSelectRoomMeta = db.prepare(
    "SELECT comment_seq FROM comment_room_meta WHERE room_id = ?",
  );

  const stmtUpsertRoomMeta = db.prepare(
    `INSERT INTO comment_room_meta (room_id, comment_seq, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(room_id) DO UPDATE SET
       comment_seq = excluded.comment_seq,
       updated_at = excluded.updated_at`,
  );

  const stmtSelectAllThreads = db.prepare(
    `SELECT thread_id, anchor_json, status, created_at, updated_at, resolved_at, resolved_by_json
     FROM comment_threads WHERE room_id = ? ORDER BY created_at ASC`,
  );

  const stmtSelectOneThread = db.prepare(
    `SELECT thread_id, anchor_json, status, created_at, updated_at, resolved_at, resolved_by_json
     FROM comment_threads WHERE room_id = ? AND thread_id = ?`,
  );

  const stmtCountRoomThreads = db.prepare(
    "SELECT COUNT(*) AS count FROM comment_threads WHERE room_id = ?",
  );

  const stmtCountRoomMessages = db.prepare(
    "SELECT COUNT(*) AS count FROM comment_messages WHERE room_id = ?",
  );

  const stmtSumRoomAttachmentBytes = db.prepare(
    "SELECT COALESCE(SUM(byte_length), 0) AS total FROM comment_attachments WHERE room_id = ?",
  );

  const decodeIntCount = Schema.decodeUnknownEffect(Schema.Struct({ count: Schema.Int }));

  const decodeIntTotal = Schema.decodeUnknownEffect(Schema.Struct({ total: Schema.Int }));

  const stmtInsertThread = db.prepare(
    `INSERT INTO comment_threads
      (room_id, thread_id, anchor_json, status, created_at, updated_at, resolved_at, resolved_by_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const stmtUpdateThreadUpdatedAt = db.prepare(
    "UPDATE comment_threads SET updated_at = ? WHERE room_id = ? AND thread_id = ?",
  );

  const stmtUpdateThreadStatus = db.prepare(
    `UPDATE comment_threads
     SET status = ?, updated_at = ?, resolved_at = ?, resolved_by_json = ?
     WHERE room_id = ? AND thread_id = ?`,
  );

  const stmtUpdateThreadAnchor = db.prepare(
    "UPDATE comment_threads SET anchor_json = ? WHERE room_id = ? AND thread_id = ?",
  );

  const stmtDeleteThread = db.prepare(
    "DELETE FROM comment_threads WHERE room_id = ? AND thread_id = ?",
  );

  const stmtIsThreadDeleted = db.prepare(
    "SELECT 1 AS deleted FROM comment_deleted_threads WHERE room_id = ? AND thread_id = ?",
  );

  const stmtInsertDeletedThread = db.prepare(
    `INSERT INTO comment_deleted_threads (room_id, thread_id, deleted_at)
     VALUES (?, ?, ?)
     ON CONFLICT(room_id, thread_id) DO UPDATE SET deleted_at = excluded.deleted_at`,
  );

  const stmtSelectAllMessages = db.prepare(
    `SELECT thread_id, message_id, position, author_json, body, created_at, edited_at, deleted
     FROM comment_messages WHERE room_id = ? ORDER BY thread_id ASC, position ASC`,
  );

  const stmtSelectThreadMessages = db.prepare(
    `SELECT thread_id, message_id, position, author_json, body, created_at, edited_at, deleted
     FROM comment_messages WHERE room_id = ? AND thread_id = ? ORDER BY position ASC`,
  );

  const stmtInsertMessage = db.prepare(
    `INSERT INTO comment_messages
      (room_id, thread_id, message_id, position, author_json, body, created_at, edited_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const stmtUpdateMessageBody = db.prepare(
    "UPDATE comment_messages SET body = ?, edited_at = ? WHERE room_id = ? AND message_id = ?",
  );

  const stmtTombstoneMessage = db.prepare(
    "UPDATE comment_messages SET body = '', deleted = 1, edited_at = ? WHERE room_id = ? AND message_id = ?",
  );

  const stmtDeleteMessage = db.prepare(
    "DELETE FROM comment_messages WHERE room_id = ? AND message_id = ?",
  );

  const stmtSelectAllReactions = db.prepare(
    "SELECT message_id, emoji, author_id, author_name FROM comment_reactions WHERE room_id = ?",
  );

  const stmtSelectThreadReactions = db.prepare(
    `SELECT r.message_id, r.emoji, r.author_id, r.author_name
     FROM comment_reactions r
     JOIN comment_messages m ON m.room_id = r.room_id AND m.message_id = r.message_id
     WHERE r.room_id = ? AND m.thread_id = ?`,
  );

  const stmtInsertReaction = db.prepare(
    `INSERT OR IGNORE INTO comment_reactions (room_id, message_id, emoji, author_id, author_name)
     VALUES (?, ?, ?, ?, ?)`,
  );

  const stmtDeleteReaction = db.prepare(
    "DELETE FROM comment_reactions WHERE room_id = ? AND message_id = ? AND emoji = ? AND author_id = ?",
  );

  const stmtDeleteMessageReactions = db.prepare(
    "DELETE FROM comment_reactions WHERE room_id = ? AND message_id = ?",
  );

  const stmtSelectAllAttachmentsMeta = db.prepare(
    `SELECT attachment_id, message_id, name, mime_type, width, height, byte_length
     FROM comment_attachments WHERE room_id = ? ORDER BY message_id ASC, position ASC`,
  );

  const stmtSelectThreadAttachmentsMeta = db.prepare(
    `SELECT a.attachment_id, a.message_id, a.name, a.mime_type, a.width, a.height, a.byte_length
     FROM comment_attachments a
     JOIN comment_messages m ON m.room_id = a.room_id AND m.message_id = a.message_id
     WHERE a.room_id = ? AND m.thread_id = ?
     ORDER BY a.message_id ASC, a.position ASC`,
  );

  const stmtSelectAttachmentBlob = db.prepare(
    `SELECT attachment_id, name, mime_type, byte_length, data
     FROM comment_attachments WHERE room_id = ? AND attachment_id = ?`,
  );

  const stmtInsertAttachment = db.prepare(
    `INSERT INTO comment_attachments
      (room_id, attachment_id, message_id, position, name, mime_type, width, height, byte_length, data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const stmtDeleteMessageAttachments = db.prepare(
    "DELETE FROM comment_attachments WHERE room_id = ? AND message_id = ?",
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

  const stmtPruneOldEvents = db.prepare(
    "DELETE FROM comment_events WHERE room_id = ? AND comment_seq <= ?",
  );

  const stmtSelectDedup = db.prepare(
    "SELECT comment_seq, payload_digest FROM comment_op_dedup WHERE room_id = ? AND client_id = ? AND op_seq = ?",
  );

  const stmtInsertDedup = db.prepare(
    "INSERT INTO comment_op_dedup (room_id, client_id, op_seq, comment_seq, payload_digest) VALUES (?, ?, ?, ?, ?)",
  );

  const insertThreadRowsTx = Effect.fn("commentStore.insertThreadRowsTx")(function* (
    roomId: string,
    thread: CommentThread,
  ) {
    const anchorJson = yield* decodeStorageSchema("encodeAnchor", encodeAnchor(thread.anchor));

    const resolvedByJson =
      thread.resolvedBy === undefined
        ? null
        : yield* decodeStorageSchema("encodeResolvedBy", encodeAuthor(thread.resolvedBy));

    const preparedMessages: {
      readonly message: CommentMessage;
      readonly position: number;
      readonly authorJson: string;
      readonly attachments: readonly DecodedAttachmentBinary[];
    }[] = [];

    for (let mIdx = 0; mIdx < thread.messages.length; mIdx += 1) {
      const msg = thread.messages[mIdx];

      if (msg === undefined) continue;
      const authorJson = yield* decodeStorageSchema("encodeMsgAuthor", encodeAuthor(msg.author));
      const decodedAtts: DecodedAttachmentBinary[] = [];

      for (const att of msg.attachments) {
        if (att.dataUrl === undefined) continue;
        decodedAtts.push(yield* decodeAttachmentToBinary(att));
      }

      preparedMessages.push({
        message: msg,
        position: mIdx,
        authorJson,
        attachments: decodedAtts,
      });
    }

    yield* sqlEffect("insertThreadTree", () => {
      stmtInsertThread.run(
        roomId,
        thread.id,
        anchorJson,
        thread.status,
        thread.createdAt,
        thread.updatedAt,
        thread.resolvedAt ?? null,
        resolvedByJson,
      );

      for (const entry of preparedMessages) {
        const msg = entry.message;

        stmtInsertMessage.run(
          roomId,
          thread.id,
          msg.id,
          entry.position,
          entry.authorJson,
          msg.body,
          msg.createdAt,
          msg.editedAt ?? null,
          msg.deleted === true ? 1 : 0,
        );

        for (const reaction of msg.reactions) {
          stmtInsertReaction.run(
            roomId,
            msg.id,
            reaction.emoji,
            reaction.authorId,
            reaction.authorName,
          );
        }

        for (let aIdx = 0; aIdx < entry.attachments.length; aIdx += 1) {
          const att = entry.attachments[aIdx];

          if (att === undefined) continue;

          stmtInsertAttachment.run(
            roomId,
            att.meta.id,
            msg.id,
            aIdx,
            att.meta.name,
            att.meta.mimeType,
            att.meta.width ?? null,
            att.meta.height ?? null,
            att.byteLength,
            att.data,
          );
        }
      }
    });
  });

  // Migrate any legacy single-blob comment_rooms table rows into normalized tables on open.
  const legacyTableExists = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'comment_rooms'")
    .get();

  if (legacyTableExists !== undefined) {
    const legacyRows = db
      .prepare("SELECT room_id, comment_seq, threads_json, updated_at FROM comment_rooms")
      .all();

    if (legacyRows.length > 0) {
      Effect.runSync(
        Effect.gen(function* () {
          yield* sqlEffect("beginLegacyMigrationTx", () => {
            db.exec("BEGIN IMMEDIATE");
          });

          const migrateBody = Effect.gen(function* () {
            for (const rawRow of legacyRows) {
              const row = yield* decodeStorageSchema(
                "decodeLegacyRoomRow",
                decodeLegacyCommentRoomRow(rawRow),
              );

              const alreadyMigrated = yield* sqlEffect("checkMigratedMeta", () =>
                stmtSelectRoomMeta.get(row.room_id),
              );

              if (alreadyMigrated !== undefined) continue;

              const threads = yield* decodeStorageSchema(
                "decodeLegacyThreads",
                decodeLegacyThreads(row.threads_json),
              );

              yield* sqlEffect("upsertMigratedMeta", () => {
                stmtUpsertRoomMeta.run(row.room_id, row.comment_seq, row.updated_at);
              });

              for (const thread of threads) {
                yield* insertThreadRowsTx(row.room_id, thread);
              }
            }

            yield* sqlEffect("clearLegacyCommentRooms", () => {
              db.exec("DELETE FROM comment_rooms");
            });
          });

          yield* migrateBody.pipe(
            Effect.tap(() =>
              sqlEffect("commitLegacyMigrationTx", () => {
                db.exec("COMMIT");
              }),
            ),
            Effect.onError(() =>
              Effect.sync(() => {
                if (db.isTransaction) db.exec("ROLLBACK");
              }),
            ),
          );
        }),
      );
    }
  }

  const requireRoom = Effect.fn("commentStore.requireRoom")(function* (roomId: RoomId) {
    const exists = yield* sqlEffect("selectRoomExists", () => stmtRoomExists.get(roomId));

    if (exists === undefined) return yield* new RoomNotFound({ roomId });

    return undefined;
  });

  const currentCommentSeq = Effect.fn("commentStore.currentCommentSeq")(function* (roomId: RoomId) {
    const raw = yield* sqlEffect("selectRoomMeta", () => stmtSelectRoomMeta.get(roomId));

    if (raw === undefined) return CommentSeq.make(0);
    const row = yield* decodeStorageSchema("decodeRoomMeta", decodeRoomMetaRow(raw));

    return CommentSeq.make(row.comment_seq);
  });

  const assembleThreads = Effect.fn("commentStore.assembleThreads")(function* (
    rawThreads: readonly unknown[],
    rawMessages: readonly unknown[],
    rawReactions: readonly unknown[],
    rawAttachments: readonly unknown[],
  ) {
    const reactionsByMsg = new Map<CommentMessageId, CommentReaction[]>();

    for (const raw of rawReactions) {
      const row = yield* decodeStorageSchema("decodeReactionRow", decodeReactionRow(raw));
      let list = reactionsByMsg.get(row.message_id);

      if (list === undefined) {
        list = [];
        reactionsByMsg.set(row.message_id, list);
      }

      list.push({
        emoji: row.emoji,
        authorId: row.author_id,
        authorName: row.author_name,
      });
    }

    const attachmentsByMsg = new Map<CommentMessageId, CommentAttachment[]>();

    for (const raw of rawAttachments) {
      const row = yield* decodeStorageSchema(
        "decodeAttachmentMetaRow",
        decodeAttachmentMetaRow(raw),
      );

      let list = attachmentsByMsg.get(row.message_id);

      if (list === undefined) {
        list = [];
        attachmentsByMsg.set(row.message_id, list);
      }

      list.push({
        id: row.attachment_id,
        name: row.name,
        mimeType: row.mime_type,
        byteLength: row.byte_length,
        ...(row.width !== null && { width: row.width }),
        ...(row.height !== null && { height: row.height }),
      });
    }

    const messagesByThread = new Map<CommentThreadId, CommentMessage[]>();

    for (const raw of rawMessages) {
      const row = yield* decodeStorageSchema("decodeMessageRow", decodeMessageRow(raw));

      const author = yield* decodeStorageSchema(
        "decodeMessageAuthor",
        decodeAuthor(row.author_json),
      );

      const msg: CommentMessage = {
        id: row.message_id,
        threadId: row.thread_id,
        author,
        body: row.body,
        attachments: attachmentsByMsg.get(row.message_id) ?? [],
        reactions: reactionsByMsg.get(row.message_id) ?? [],
        createdAt: row.created_at,
        ...(row.edited_at !== null && { editedAt: row.edited_at }),
        ...(row.deleted === 1 && { deleted: true }),
      };

      let list = messagesByThread.get(row.thread_id);

      if (list === undefined) {
        list = [];
        messagesByThread.set(row.thread_id, list);
      }

      list.push(msg);
    }

    const threads: CommentThread[] = [];

    for (const raw of rawThreads) {
      const row = yield* decodeStorageSchema("decodeThreadRow", decodeThreadRow(raw));

      const anchor = yield* decodeStorageSchema(
        "decodeThreadAnchor",
        decodeAnchor(row.anchor_json),
      );

      const resolvedBy =
        row.resolved_by_json === null
          ? undefined
          : yield* decodeStorageSchema(
              "decodeResolvedByAuthor",
              decodeAuthor(row.resolved_by_json),
            );

      const msgs = messagesByThread.get(row.thread_id);

      if (msgs === undefined || !Arr.isArrayNonEmpty(msgs)) continue;

      threads.push({
        id: row.thread_id,
        anchor,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        ...(row.resolved_at !== null && { resolvedAt: row.resolved_at }),
        ...(resolvedBy !== undefined && { resolvedBy }),
        messages: msgs,
      });
    }

    return threads;
  });

  const loadAllThreadsMetadata = Effect.fn("commentStore.loadAllThreadsMetadata")(function* (
    roomId: RoomId,
  ) {
    yield* requireRoom(roomId);
    const commentSeq = yield* currentCommentSeq(roomId);
    const rawThreads = yield* sqlEffect("selectAllThreads", () => stmtSelectAllThreads.all(roomId));

    if (rawThreads.length === 0) {
      const empty: readonly CommentThread[] = [];

      return { commentSeq, threads: empty };
    }

    const rawMessages = yield* sqlEffect("selectAllMessages", () =>
      stmtSelectAllMessages.all(roomId),
    );

    const rawReactions = yield* sqlEffect("selectAllReactions", () =>
      stmtSelectAllReactions.all(roomId),
    );

    const rawAttachments = yield* sqlEffect("selectAllAttachmentsMeta", () =>
      stmtSelectAllAttachmentsMeta.all(roomId),
    );

    const threads = yield* assembleThreads(rawThreads, rawMessages, rawReactions, rawAttachments);

    return { commentSeq, threads };
  });

  const loadSingleThread = Effect.fn("commentStore.loadSingleThread")(function* (
    roomId: RoomId,
    threadId: CommentThreadId,
  ) {
    const rawThread = yield* sqlEffect("selectOneThread", () =>
      stmtSelectOneThread.get(roomId, threadId),
    );

    if (rawThread === undefined) return undefined;

    const rawMessages = yield* sqlEffect("selectThreadMessages", () =>
      stmtSelectThreadMessages.all(roomId, threadId),
    );

    const rawReactions = yield* sqlEffect("selectThreadReactions", () =>
      stmtSelectThreadReactions.all(roomId, threadId),
    );

    const rawAttachments = yield* sqlEffect("selectThreadAttachmentsMeta", () =>
      stmtSelectThreadAttachmentsMeta.all(roomId, threadId),
    );

    const assembled = yield* assembleThreads(
      [rawThread],
      rawMessages,
      rawReactions,
      rawAttachments,
    );

    return assembled[0];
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
      yield* requireRoom(roomId);
      const existingSeq = yield* currentCommentSeq(roomId);

      const countRaw = yield* sqlEffect("countRoomThreadsForSeed", () =>
        stmtCountRoomThreads.get(roomId),
      );

      const countRow = yield* decodeStorageSchema(
        "decodeRoomThreadCount",
        decodeIntCount(countRaw),
      );

      if (countRow.count > 0 || existingSeq > 0) {
        return yield* new CommentInvalidError({
          reason: "Cannot seed comments into a room that already has comment history",
        });
      }

      if (threads.length > maxThreadsPerRoom) {
        return yield* new CommentLimitExceededError({
          reason: "This room allows up to " + String(maxThreadsPerRoom) + " comment threads.",
        });
      }

      let seedMessageCount = 0;

      for (const thread of threads) seedMessageCount += thread.messages.length;

      if (seedMessageCount > maxMessagesPerRoom) {
        return yield* new CommentLimitExceededError({
          reason: "This room allows up to " + String(maxMessagesPerRoom) + " comment messages.",
        });
      }

      const now = Date.now();

      yield* sqlEffect("upsertSeedRoomMeta", () => {
        stmtUpsertRoomMeta.run(roomId, 0, now);
      });

      for (const thread of threads) {
        yield* insertThreadRowsTx(roomId, thread);
      }

      const seededAttRaw = yield* sqlEffect("sumSeededAttachments", () =>
        stmtSumRoomAttachmentBytes.get(roomId),
      );

      const seededAtt = yield* decodeStorageSchema(
        "decodeSeededAttTotal",
        decodeIntTotal(seededAttRaw),
      );

      if (seededAtt.total > maxAttachmentBytesPerRoom) {
        return yield* new CommentLimitExceededError({
          reason:
            "Seeded comments exceed this room's attachment storage limit (" +
            String(maxAttachmentBytesPerRoom) +
            " bytes).",
        });
      }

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
    yield* requireRoom(roomId);
    const commentSeq = yield* currentCommentSeq(roomId);

    if (sinceSeq > 0 && sinceSeq <= commentSeq) {
      const rawEvents = yield* sqlEffect("selectCommentEventsAfter", () =>
        stmtSelectEventsAfter.all(roomId, sinceSeq),
      );

      const expectedCount = commentSeq - sinceSeq;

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
          commentSeq,
          threads: null,
          events,
        };
      }
    }

    const full = yield* loadAllThreadsMetadata(roomId);

    return {
      commentSeq: full.commentSeq,
      threads: full.threads,
      events: [],
    };
  });

  const listThreads = Effect.fn("commentStore.listThreads")(function* (roomId: RoomId) {
    const full = yield* loadAllThreadsMetadata(roomId);

    return full.threads;
  });

  const getAttachment = Effect.fn("commentStore.getAttachment")(function* (
    roomId: RoomId,
    attachmentId: CommentAttachmentId,
  ) {
    yield* requireRoom(roomId);

    const raw = yield* sqlEffect("selectAttachmentBlob", () =>
      stmtSelectAttachmentBlob.get(roomId, attachmentId),
    );

    if (raw === undefined) return undefined;
    const row = yield* decodeStorageSchema("decodeAttachmentBlob", decodeAttachmentBlobRow(raw));

    return {
      id: row.attachment_id,
      name: row.name,
      mimeType: row.mime_type,
      byteLength: row.byte_length,
      data: row.data,
    } satisfies StoredCommentAttachment;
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
      yield* requireRoom(roomId);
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

      // Load ONLY the single affected thread (O(1) per commit, never reading unrelated threads or BLOBs).
      const targetThreadId = mutation.action.threadId;
      const existingThread = yield* loadSingleThread(roomId, targetThreadId);

      const scopedThreads: readonly CommentThread[] =
        existingThread === undefined ? [] : [existingThread];

      const isDeletedThread = (): Effect.Effect<boolean, StorageError> =>
        sqlEffect(
          "selectDeletedThread",
          () => stmtIsThreadDeleted.get(roomId, targetThreadId) !== undefined,
        );

      yield* authorizeCommentAction(
        author.id,
        author.role,
        scopedThreads,
        mutation.action,
        author.canComment,
        author.identity,
      ).pipe(
        Effect.catchTag("CommentNotFoundError", (error) =>
          Effect.gen(function* () {
            if (yield* isDeletedThread()) {
              return yield* new CommentNotFoundError({
                reason: "This comment thread was deleted.",
              });
            }

            return yield* error;
          }),
        ),
      );

      if (Predicate.isTagged(mutation.action, "CreateThread") && (yield* isDeletedThread())) {
        return yield* new CommentInvalidError({
          reason: "This comment thread was deleted.",
        });
      }

      // Decode any uploaded attachments to binary BLOBs and strip dataUrl for wire/event storage.
      const decodedAttachments: DecodedAttachmentBinary[] = [];
      let addedAttachmentBytes = 0;

      if (
        Predicate.isTagged(mutation.action, "CreateThread") ||
        Predicate.isTagged(mutation.action, "AddReply")
      ) {
        for (const att of mutation.action.attachments) {
          const decoded = yield* decodeAttachmentToBinary(att);
          decodedAttachments.push(decoded);
          addedAttachmentBytes += decoded.byteLength;
        }
      }

      // Enforce per-room thread, message, and attachment storage limits before mutating.
      if (Predicate.isTagged(mutation.action, "CreateThread")) {
        const threadCountRaw = yield* sqlEffect("countRoomThreads", () =>
          stmtCountRoomThreads.get(roomId),
        );

        const threadCount = yield* decodeStorageSchema(
          "decodeThreadCount",
          decodeIntCount(threadCountRaw),
        );

        if (threadCount.count >= maxThreadsPerRoom) {
          return yield* new CommentLimitExceededError({
            reason:
              "This room has reached the limit of " +
              String(maxThreadsPerRoom) +
              " comment threads.",
          });
        }
      }

      if (
        Predicate.isTagged(mutation.action, "CreateThread") ||
        Predicate.isTagged(mutation.action, "AddReply")
      ) {
        const msgCountRaw = yield* sqlEffect("countRoomMessages", () =>
          stmtCountRoomMessages.get(roomId),
        );

        const msgCount = yield* decodeStorageSchema(
          "decodeMessageCount",
          decodeIntCount(msgCountRaw),
        );

        if (msgCount.count >= maxMessagesPerRoom) {
          return yield* new CommentLimitExceededError({
            reason:
              "This room has reached the limit of " +
              String(maxMessagesPerRoom) +
              " comment messages.",
          });
        }

        if (addedAttachmentBytes > 0) {
          const attTotalRaw = yield* sqlEffect("sumRoomAttachments", () =>
            stmtSumRoomAttachmentBytes.get(roomId),
          );

          const attTotal = yield* decodeStorageSchema(
            "decodeAttachmentTotal",
            decodeIntTotal(attTotalRaw),
          );

          if (attTotal.total + addedAttachmentBytes > maxAttachmentBytesPerRoom) {
            return yield* new CommentLimitExceededError({
              reason:
                "This room has reached its comment attachment storage limit (" +
                String(Math.max(1, Math.round(maxAttachmentBytesPerRoom / (1024 * 1024)))) +
                " MiB).",
            });
          }
        }
      }

      const strippedAttachments = decodedAttachments.map((item) => item.meta);
      const sanitizedAction = toMetadataOnlyAction(mutation.action, strippedAttachments);

      const now = Date.now();
      const snapshot = toAuthorSnapshot(author);

      const nextScoped = yield* applyCommentAction(
        scopedThreads,
        snapshot,
        now,
        sanitizedAction,
      ).pipe(
        Effect.catchTag("CommentNotFoundError", (error) =>
          Effect.gen(function* () {
            if (yield* isDeletedThread()) {
              return yield* new CommentNotFoundError({
                reason: "This comment thread was deleted.",
              });
            }

            return yield* error;
          }),
        ),
      );

      const nextThread = nextScoped[0];
      const currentSeq = yield* currentCommentSeq(roomId);
      const nextSeq = CommentSeq.make(currentSeq + 1);

      const event: ConfirmedCommentEvent = {
        seq: nextSeq,
        opId: mutation.opId,
        author: snapshot,
        timestamp: now,
        action: sanitizedAction,
      };

      const encodedEvent = yield* decodeStorageSchema("encodeCommentEvent", encodeEvent(event));
      const authorJson = yield* decodeStorageSchema("encodeSnapshotAuthor", encodeAuthor(snapshot));

      const anchorJson =
        nextThread === undefined
          ? null
          : yield* decodeStorageSchema("encodeNextAnchor", encodeAnchor(nextThread.anchor));

      const resolvedByJson =
        nextThread?.resolvedBy === undefined
          ? null
          : yield* decodeStorageSchema("encodeNextResolvedBy", encodeAuthor(nextThread.resolvedBy));

      yield* sqlEffect("applyNormalizedCommentWrite", () => {
        if (Predicate.isTagged(sanitizedAction, "CreateThread") && nextThread !== undefined) {
          const root = nextThread.messages[0];

          stmtInsertThread.run(
            roomId,
            nextThread.id,
            anchorJson,
            nextThread.status,
            nextThread.createdAt,
            nextThread.updatedAt,
            null,
            null,
          );

          stmtInsertMessage.run(
            roomId,
            nextThread.id,
            root.id,
            0,
            authorJson,
            root.body,
            root.createdAt,
            null,
            0,
          );

          for (let aIdx = 0; aIdx < decodedAttachments.length; aIdx += 1) {
            const att = decodedAttachments[aIdx];

            if (att === undefined) continue;

            stmtInsertAttachment.run(
              roomId,
              att.meta.id,
              root.id,
              aIdx,
              att.meta.name,
              att.meta.mimeType,
              att.meta.width ?? null,
              att.meta.height ?? null,
              att.byteLength,
              att.data,
            );
          }
        } else if (Predicate.isTagged(sanitizedAction, "AddReply") && nextThread !== undefined) {
          const position = nextThread.messages.length - 1;
          const reply = nextThread.messages[position];

          if (reply !== undefined) {
            stmtInsertMessage.run(
              roomId,
              nextThread.id,
              reply.id,
              position,
              authorJson,
              reply.body,
              reply.createdAt,
              null,
              0,
            );

            for (let aIdx = 0; aIdx < decodedAttachments.length; aIdx += 1) {
              const att = decodedAttachments[aIdx];

              if (att === undefined) continue;

              stmtInsertAttachment.run(
                roomId,
                att.meta.id,
                reply.id,
                aIdx,
                att.meta.name,
                att.meta.mimeType,
                att.meta.width ?? null,
                att.meta.height ?? null,
                att.byteLength,
                att.data,
              );
            }
          }

          stmtUpdateThreadUpdatedAt.run(nextThread.updatedAt, roomId, nextThread.id);
        } else if (Predicate.isTagged(sanitizedAction, "EditMessage") && nextThread !== undefined) {
          stmtUpdateMessageBody.run(sanitizedAction.body, now, roomId, sanitizedAction.messageId);
          stmtUpdateThreadUpdatedAt.run(nextThread.updatedAt, roomId, nextThread.id);
          stmtPurgeRoomEventsBefore.run(roomId, nextSeq);
        } else if (Predicate.isTagged(sanitizedAction, "DeleteMessage")) {
          if (nextThread === undefined) {
            stmtDeleteThread.run(roomId, sanitizedAction.threadId);
            stmtInsertDeletedThread.run(roomId, sanitizedAction.threadId, now);
          } else {
            const root = nextThread.messages[0];

            if (root.id === sanitizedAction.messageId && root.deleted === true) {
              stmtTombstoneMessage.run(now, roomId, sanitizedAction.messageId);
              stmtDeleteMessageReactions.run(roomId, sanitizedAction.messageId);
              stmtDeleteMessageAttachments.run(roomId, sanitizedAction.messageId);
            } else {
              stmtDeleteMessage.run(roomId, sanitizedAction.messageId);
            }

            stmtUpdateThreadUpdatedAt.run(nextThread.updatedAt, roomId, nextThread.id);
          }

          stmtPurgeRoomEventsBefore.run(roomId, nextSeq);
        } else if (Predicate.isTagged(sanitizedAction, "DeleteThread")) {
          stmtDeleteThread.run(roomId, sanitizedAction.threadId);
          stmtInsertDeletedThread.run(roomId, sanitizedAction.threadId, now);
          stmtPurgeRoomEventsBefore.run(roomId, nextSeq);
        } else if (
          Predicate.isTagged(sanitizedAction, "ToggleReaction") &&
          existingThread !== undefined
        ) {
          const prevMsg = existingThread.messages.find((m) => m.id === sanitizedAction.messageId);

          const existed =
            prevMsg?.reactions.some(
              (r) => r.emoji === sanitizedAction.emoji && r.authorId === snapshot.id,
            ) === true;

          if (existed) {
            stmtDeleteReaction.run(
              roomId,
              sanitizedAction.messageId,
              sanitizedAction.emoji,
              snapshot.id,
            );
          } else {
            stmtInsertReaction.run(
              roomId,
              sanitizedAction.messageId,
              sanitizedAction.emoji,
              snapshot.id,
              snapshot.name,
            );
          }
        } else if (
          Predicate.isTagged(sanitizedAction, "SetThreadStatus") &&
          nextThread !== undefined
        ) {
          stmtUpdateThreadStatus.run(
            nextThread.status,
            nextThread.updatedAt,
            nextThread.resolvedAt ?? null,
            resolvedByJson,
            roomId,
            nextThread.id,
          );
        } else if (
          Predicate.isTagged(sanitizedAction, "UpdateAnchorFallback") &&
          nextThread !== undefined
        ) {
          stmtUpdateThreadAnchor.run(anchorJson, roomId, nextThread.id);
        }

        stmtUpsertRoomMeta.run(roomId, nextSeq, now);

        // Do not store DeleteThread in the replay buffer: reconnecting clients (including older
        // clients without DeleteThread) receive a full sanitized snapshot instead, and no deleted
        // thread events remain in comment_events.
        if (!Predicate.isTagged(sanitizedAction, "DeleteThread")) {
          stmtInsertEvent.run(
            roomId,
            nextSeq,
            mutation.opId.clientId,
            mutation.opId.seq,
            encodedEvent,
            now,
          );
        }

        stmtInsertDedup.run(roomId, mutation.opId.clientId, mutation.opId.seq, nextSeq, digest);

        const pruneCutoff = nextSeq - maxEventLogSize;

        if (pruneCutoff > 0) {
          stmtPruneOldEvents.run(roomId, pruneCutoff);
        }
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

  const serverSystemAuthor: CommentAuthorSnapshot = {
    id: CommentAuthorId.make("system:server"),
    name: "Server",
    color: "#64748b",
  };

  const recordServerAnchorFallback = Effect.fn("commentStore.recordServerAnchorFallback")(
    function* (
      roomId: RoomId,
      threadId: CommentThreadId,
      fallbackPageId: PageId,
      fallbackX: number,
      fallbackY: number,
    ) {
      yield* sqlEffect("beginFallbackTx", () => {
        db.exec("BEGIN IMMEDIATE");
      });

      const body = Effect.gen(function* () {
        yield* requireRoom(roomId);
        const existingThread = yield* loadSingleThread(roomId, threadId);

        if (existingThread === undefined || existingThread.anchor.kind !== "layer") {
          return null;
        }

        if (
          existingThread.anchor.fallbackPageId === fallbackPageId &&
          Math.abs(existingThread.anchor.fallbackX - fallbackX) < 0.01 &&
          Math.abs(existingThread.anchor.fallbackY - fallbackY) < 0.01
        ) {
          return null;
        }

        const nextAnchor: CommentAnchor = {
          ...existingThread.anchor,
          fallbackPageId,
          fallbackX,
          fallbackY,
        };

        const anchorJson = yield* decodeStorageSchema(
          "encodeFallbackAnchor",
          encodeAnchor(nextAnchor),
        );

        const currentSeq = yield* currentCommentSeq(roomId);
        const nextSeq = CommentSeq.make(currentSeq + 1);
        const now = Date.now();

        const action = CommentAction.cases.UpdateAnchorFallback.make({
          threadId,
          fallbackPageId,
          fallbackX,
          fallbackY,
        });

        const opId = {
          clientId: ClientId.make("server"),
          seq: OperationSeq.make(nextSeq),
        };

        const event: ConfirmedCommentEvent = {
          seq: nextSeq,
          opId,
          author: serverSystemAuthor,
          timestamp: now,
          action,
        };

        const encodedEvent = yield* decodeStorageSchema("encodeFallbackEvent", encodeEvent(event));

        yield* sqlEffect("writeServerAnchorFallback", () => {
          stmtUpdateThreadAnchor.run(anchorJson, roomId, threadId);
          stmtUpsertRoomMeta.run(roomId, nextSeq, now);
          stmtInsertEvent.run(roomId, nextSeq, opId.clientId, opId.seq, encodedEvent, now);

          const pruneCutoff = nextSeq - maxEventLogSize;

          if (pruneCutoff > 0) stmtPruneOldEvents.run(roomId, pruneCutoff);
        });

        return event;
      });

      return yield* body.pipe(
        Effect.tap(() =>
          sqlEffect("commitFallbackTx", () => {
            db.exec("COMMIT");
          }),
        ),
        Effect.onError(() =>
          Effect.sync(() => {
            if (db.isTransaction) db.exec("ROLLBACK");
          }),
        ),
      );
    },
  );

  return {
    seedThreads: (roomId, threads) => roomStore.exclusive(seedThreads(roomId, threads)),
    loadComments: (roomId, sinceSeq) => roomStore.exclusive(loadComments(roomId, sinceSeq)),
    listThreads: (roomId) => roomStore.exclusive(listThreads(roomId)),
    getAttachment: (roomId, attachmentId) =>
      roomStore.exclusive(getAttachment(roomId, attachmentId)),
    commitComment: (roomId, author, mutation) =>
      roomStore.exclusive(commitComment(roomId, author, mutation)),
    recordServerAnchorFallback: (roomId, threadId, fallbackPageId, fallbackX, fallbackY) =>
      roomStore.exclusive(
        recordServerAnchorFallback(roomId, threadId, fallbackPageId, fallbackX, fallbackY),
      ),
  };
}
