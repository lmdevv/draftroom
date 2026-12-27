import { Array as Arr, Effect, Predicate, Schema } from "effect";
import { LayerId, PageId, type Layer } from "./model.ts";
import { applyMatrix, invertOrthogonal, layerMatrix } from "./transforms.ts";

/** Maximum character length for a single plain-text comment body. */
export const MAX_COMMENT_BODY_LENGTH = 4000;

/** Maximum number of image attachments allowed on a single comment message. */
export const MAX_ATTACHMENTS_PER_MESSAGE = 4;

/** Maximum decoded binary size (2 MiB) allowed for a single comment attachment. */
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;

/** Maximum filename length for a comment attachment. */
export const MAX_ATTACHMENT_NAME_LENGTH = 160;

/** Maximum length for an emoji reaction token. */
export const MAX_REACTION_EMOJI_LENGTH = 16;

/** Default per-room limit on comment threads on a collaboration server. */
export const DEFAULT_MAX_ROOM_COMMENT_THREADS = 500;

/** Default per-room limit on total comment messages across all threads. */
export const DEFAULT_MAX_ROOM_COMMENT_MESSAGES = 5000;

/** Default per-room limit on total decoded attachment bytes (50 MiB). */
export const DEFAULT_MAX_ROOM_COMMENT_ATTACHMENT_BYTES = 50 * 1024 * 1024;

/** Default per-local-file limit on comment threads (sized for browser storage). */
export const DEFAULT_MAX_LOCAL_COMMENT_THREADS = 100;

/** Default per-local-file limit on comment messages (sized for browser storage). */
export const DEFAULT_MAX_LOCAL_COMMENT_MESSAGES = 500;

/** Default per-local-file limit on total attachment bytes (2 MiB, sized for browser storage). */
export const DEFAULT_MAX_LOCAL_COMMENT_ATTACHMENT_BYTES = 2 * 1024 * 1024;

/** Quick-pick reaction emojis offered in the comment thread UI. */
export const DEFAULT_COMMENT_REACTIONS = ["👍", "❤️", "👀", "🎉", "🔥", "✅"] as const;

/** Stable branded identifier for a canvas comment thread. */
export const CommentThreadId = Schema.NonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("CommentThreadId"),
);

export type CommentThreadId = typeof CommentThreadId.Type;

/** Stable branded identifier for a single message (root or reply) inside a thread. */
export const CommentMessageId = Schema.NonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("CommentMessageId"),
);

export type CommentMessageId = typeof CommentMessageId.Type;

/** Stable branded identifier for an image attachment on a comment message. */
export const CommentAttachmentId = Schema.NonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("CommentAttachmentId"),
);

export type CommentAttachmentId = typeof CommentAttachmentId.Type;

/** Stable branded identifier for the author of a comment message or reaction. */
export const CommentAuthorId = Schema.NonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("CommentAuthorId"),
);

export type CommentAuthorId = typeof CommentAuthorId.Type;

/** Author of comments written in a local file, before the file has members. */
export const LOCAL_COMMENT_AUTHOR_ID = CommentAuthorId.make("local-author");

/** Monotonic server-assigned sequence number for comment events in a room. */
export const CommentSeq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.brand("CommentSeq"),
);

export type CommentSeq = typeof CommentSeq.Type;

/** Supported raster image MIME types for comment attachments (SVG is explicitly excluded). */
export const CommentAttachmentMime = Schema.Literals([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

export type CommentAttachmentMime = typeof CommentAttachmentMime.Type;

const attachmentMagicPrefixes: Readonly<Record<CommentAttachmentMime, readonly string[]>> = {
  "image/png": ["data:image/png;base64,iVBORw0KGgo"],
  "image/jpeg": ["data:image/jpeg;base64,/9j/"],
  "image/webp": ["data:image/webp;base64,UklGR"],
  "image/gif": ["data:image/gif;base64,R0lGODdh", "data:image/gif;base64,R0lGODlh"],
};

const base64BodyPattern = /^[A-Za-z0-9+/]+={0,2}$/;

/** Compute the exact decoded byte length of a validated base64 string. */
export function decodedBase64Bytes(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;

  return Math.floor((base64.length * 3) / 4) - padding;
}

/**
 * Validate a raster image data URL for a comment attachment, verifying MIME prefix,
 * base64 magic-byte signature, base64 syntax, and decoded size limit.
 */
export function isValidCommentAttachmentDataUrl(
  mimeType: CommentAttachmentMime,
  dataUrl: string,
): boolean {
  const prefixes = attachmentMagicPrefixes[mimeType];

  if (!prefixes.some((prefix) => dataUrl.startsWith(prefix))) return false;
  const comma = dataUrl.indexOf(",");

  if (comma < 0) return false;
  const payload = dataUrl.slice(comma + 1);

  if (payload.length === 0 || payload.length % 4 !== 0 || !base64BodyPattern.test(payload))
    return false;
  const bytes = decodedBase64Bytes(payload);

  return bytes > 0 && bytes <= MAX_ATTACHMENT_BYTES;
}

const positiveInt = Schema.Int.check(Schema.isGreaterThan(0));

const nonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** Validated raster image attachment embedded in a comment message or referenced lazily from a room. */
export const CommentAttachment = Schema.Struct({
  id: CommentAttachmentId,
  name: Schema.NonEmptyString.check(Schema.isMaxLength(MAX_ATTACHMENT_NAME_LENGTH)),
  mimeType: CommentAttachmentMime,
  dataUrl: Schema.optionalKey(Schema.NonEmptyString),
  byteLength: Schema.optionalKey(positiveInt),
  width: Schema.optionalKey(positiveInt),
  height: Schema.optionalKey(positiveInt),
}).check(
  Schema.makeFilter(
    (attachment) =>
      attachment.dataUrl === undefined ||
      isValidCommentAttachmentDataUrl(attachment.mimeType, attachment.dataUrl),
  ),
);

export type CommentAttachment = typeof CommentAttachment.Type;

/** Snapshot of an author's display identity captured on a comment message or resolution. */
export const CommentAuthorSnapshot = Schema.Struct({
  id: CommentAuthorId,
  name: Schema.NonEmptyString.check(Schema.isMaxLength(80)),
  color: Schema.NonEmptyString.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/)),
});

export type CommentAuthorSnapshot = typeof CommentAuthorSnapshot.Type;

function hasControlChars(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;

    if (code < 32 || code === 127) return true;
  }

  return false;
}

/** Bounded emoji token for a comment reaction. */
export const CommentReactionEmoji = Schema.NonEmptyString.check(
  Schema.isMaxLength(MAX_REACTION_EMOJI_LENGTH),
  Schema.makeFilter((value) => value === value.trim() && !hasControlChars(value)),
);

export type CommentReactionEmoji = typeof CommentReactionEmoji.Type;

/** Single author's emoji reaction on a comment message. */
export const CommentReaction = Schema.Struct({
  emoji: CommentReactionEmoji,
  authorId: CommentAuthorId,
  authorName: CommentAuthorSnapshot.fields.name,
});

export type CommentReaction = typeof CommentReaction.Type;

/**
 * Spatial anchor for a comment pin: either a fixed page world point or a normalized local
 * offset on a layer with fallback coordinates retained if the layer is deleted.
 */
export const CommentAnchor = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("page"),
    pageId: PageId,
    x: Schema.Finite,
    y: Schema.Finite,
  }),
  Schema.Struct({
    kind: Schema.Literal("layer"),
    layerId: LayerId,
    offsetX: Schema.Finite,
    offsetY: Schema.Finite,
    fallbackPageId: PageId,
    fallbackX: Schema.Finite,
    fallbackY: Schema.Finite,
    layerName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(160))),
  }),
]);

export type CommentAnchor = typeof CommentAnchor.Type;

/** Open vs. resolved lifecycle status of a comment thread. */
export const CommentStatus = Schema.Literals(["open", "resolved"]);

export type CommentStatus = typeof CommentStatus.Type;

const commentBody = Schema.String.check(Schema.isMaxLength(MAX_COMMENT_BODY_LENGTH));

const commentAttachments = Schema.Array(CommentAttachment).check(
  Schema.isMaxLength(MAX_ATTACHMENTS_PER_MESSAGE),
);

/** Single root comment or reply inside a thread. */
export const CommentMessage = Schema.Struct({
  id: CommentMessageId,
  threadId: CommentThreadId,
  author: CommentAuthorSnapshot,
  body: commentBody,
  attachments: commentAttachments,
  reactions: Schema.Array(CommentReaction),
  createdAt: nonNegativeInt,
  editedAt: Schema.optionalKey(nonNegativeInt),
  deleted: Schema.optionalKey(Schema.Boolean),
}).check(
  Schema.makeFilter(
    (msg) => msg.deleted === true || msg.body.trim().length > 0 || msg.attachments.length > 0,
  ),
);

export type CommentMessage = typeof CommentMessage.Type;

/** Validated anchored discussion thread containing at least one message. */
export const CommentThread = Schema.Struct({
  id: CommentThreadId,
  anchor: CommentAnchor,
  status: CommentStatus,
  createdAt: nonNegativeInt,
  updatedAt: nonNegativeInt,
  resolvedAt: Schema.optionalKey(nonNegativeInt),
  resolvedBy: Schema.optionalKey(CommentAuthorSnapshot),
  messages: Schema.NonEmptyArray(CommentMessage),
}).check(
  Schema.makeFilter((thread) => {
    const ids = new Set<CommentMessageId>();

    for (const msg of thread.messages) {
      if (msg.threadId !== thread.id || ids.has(msg.id)) return false;
      ids.add(msg.id);
    }

    return true;
  }),
);

export type CommentThread = typeof CommentThread.Type;

/** Copy a thread with every message changed by `change`. */
export function mapThreadMessages(
  thread: CommentThread,
  change: (message: CommentMessage) => CommentMessage,
): CommentThread {
  const [first, ...rest] = thread.messages;

  return { ...thread, messages: [change(first), ...rest.map(change)] };
}

/** Typed reason a server rejected a comment mutation. */
export const CommentRejectReason = Schema.Literals([
  "Unauthorized",
  "InvalidComment",
  "NotFound",
  "RateLimited",
  "PayloadTooLarge",
  "LimitExceeded",
]);

export type CommentRejectReason = typeof CommentRejectReason.Type;

/** Atomic comment mutation action applied deterministically on server and client. */
export const CommentAction = Schema.TaggedUnion({
  CreateThread: {
    threadId: CommentThreadId,
    messageId: CommentMessageId,
    anchor: CommentAnchor,
    body: commentBody,
    attachments: commentAttachments,
  },
  AddReply: {
    threadId: CommentThreadId,
    messageId: CommentMessageId,
    body: commentBody,
    attachments: commentAttachments,
  },
  EditMessage: {
    threadId: CommentThreadId,
    messageId: CommentMessageId,
    body: Schema.NonEmptyString.check(
      Schema.isMaxLength(MAX_COMMENT_BODY_LENGTH),
      Schema.makeFilter((value) => value.trim().length > 0),
    ),
  },
  DeleteMessage: {
    threadId: CommentThreadId,
    messageId: CommentMessageId,
  },
  DeleteThread: {
    threadId: CommentThreadId,
  },
  ToggleReaction: {
    threadId: CommentThreadId,
    messageId: CommentMessageId,
    emoji: CommentReactionEmoji,
  },
  SetThreadStatus: {
    threadId: CommentThreadId,
    status: CommentStatus,
  },
  UpdateAnchorFallback: {
    threadId: CommentThreadId,
    fallbackPageId: PageId,
    fallbackX: Schema.Finite,
    fallbackY: Schema.Finite,
  },
});

export type CommentAction = typeof CommentAction.Type;

/** Returned when a comment action targets a missing thread or message. */
export class CommentNotFoundError extends Schema.TaggedError<
  CommentNotFoundError,
  { readonly brand: unique symbol }
>()("CommentNotFoundError", {
  reason: Schema.String,
}) {}

/** Returned when a comment action violates domain invariants or size/content rules. */
export class CommentInvalidError extends Schema.TaggedError<
  CommentInvalidError,
  { readonly brand: unique symbol }
>()("CommentInvalidError", {
  reason: Schema.String,
}) {}

/** Returned when a user lacks permission to perform a comment mutation. */
export class CommentUnauthorizedError extends Schema.TaggedError<
  CommentUnauthorizedError,
  { readonly brand: unique symbol }
>()("CommentUnauthorizedError", {
  reason: Schema.String,
}) {}

/** Returned when a room or local file reaches a configured thread, message, or attachment limit. */
export class CommentLimitExceededError extends Schema.TaggedError<
  CommentLimitExceededError,
  { readonly brand: unique symbol }
>()("CommentLimitExceededError", {
  reason: Schema.String,
}) {}

/** Role union accepted by pure comment authorization checks. */
export type CommentAccessRole = "viewer" | "editor" | "admin";

/** Whether an author ID belongs to one person or to everyone who joined with the same room token. */
export const CommentIdentity = Schema.Literals(["personal", "shared"]);

export type CommentIdentity = typeof CommentIdentity.Type;

/**
 * True when the author may delete the whole thread. An admin always may. The author of the first
 * message may too, except that a shared identity cannot delete replies that others may have written.
 */
export function canDeleteCommentThread(
  thread: CommentThread,
  authorId: CommentAuthorId,
  role: CommentAccessRole,
  canComment = true,
  identity: CommentIdentity = "personal",
): boolean {
  if (!canComment) return false;

  if (role === "admin") return true;

  if (thread.messages[0].author.id !== authorId) return false;

  return identity === "personal" || thread.messages.length === 1;
}

/**
 * Pure server-and-client authorization policy for comment mutations.
 *
 * - Share-link visitors (`canComment === false`, including anonymous visitors and members of
 *   other teams visiting via a public link) are read-only and may not mutate comments.
 * - Authenticated room members (`viewer`, `editor`, `admin`) may create threads, reply, react,
 *   edit or delete their own messages, and delete threads whose first message they authored.
 * - People who joined with one room token share an author ID, so they may only delete a thread
 *   without replies.
 * - `editor` and `admin` may resolve or reopen threads (`SetThreadStatus`).
 * - `admin` may also delete any message or thread (but cannot edit another author's message).
 */
export function authorizeCommentAction(
  authorId: CommentAuthorId,
  role: CommentAccessRole,
  threads: readonly CommentThread[],
  action: CommentAction,
  canComment = true,
  identity: CommentIdentity = "personal",
): Effect.Effect<void, CommentUnauthorizedError | CommentNotFoundError> {
  if (!canComment) {
    return Effect.fail(
      new CommentUnauthorizedError({
        reason: "Only team members can comment on this document",
      }),
    );
  }

  return CommentAction.match(action, {
    CreateThread: () => Effect.void,
    AddReply: () => Effect.void,
    ToggleReaction: () => Effect.void,
    UpdateAnchorFallback: () =>
      role === "editor" || role === "admin"
        ? Effect.void
        : Effect.fail(
            new CommentUnauthorizedError({
              reason: "Only editors and admins can update comment anchor fallbacks",
            }),
          ),
    SetThreadStatus: () =>
      role === "editor" || role === "admin"
        ? Effect.void
        : Effect.fail(
            new CommentUnauthorizedError({
              reason: "Only editors and admins can resolve or reopen comment threads",
            }),
          ),
    EditMessage: ({ threadId, messageId }) => {
      const thread = threads.find((item) => item.id === threadId);

      if (thread === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }));
      }

      const msg = thread.messages.find((item) => item.id === messageId);

      if (msg === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment message not found" }));
      }

      if (msg.author.id !== authorId) {
        return Effect.fail(
          new CommentUnauthorizedError({ reason: "Authors can only edit their own messages" }),
        );
      }

      return Effect.void;
    },
    DeleteMessage: ({ threadId, messageId }) => {
      const thread = threads.find((item) => item.id === threadId);

      if (thread === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }));
      }

      const msg = thread.messages.find((item) => item.id === messageId);

      if (msg === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment message not found" }));
      }

      if (msg.author.id !== authorId && role !== "admin") {
        return Effect.fail(
          new CommentUnauthorizedError({
            reason: "Only message authors or admins can delete comments",
          }),
        );
      }

      return Effect.void;
    },
    DeleteThread: ({ threadId }) => {
      const thread = threads.find((item) => item.id === threadId);

      if (thread === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }));
      }

      if (!canDeleteCommentThread(thread, authorId, role, canComment, identity)) {
        return Effect.fail(
          new CommentUnauthorizedError({
            reason:
              thread.messages[0].author.id === authorId
                ? "Only an admin can delete a thread with replies in a room joined with a shared link"
                : "Only the thread author or an admin can delete this comment thread",
          }),
        );
      }

      return Effect.void;
    },
  });
}

function updateThread(
  threads: readonly CommentThread[],
  threadId: CommentThreadId,
  transform: (thread: CommentThread) => CommentThread | null,
): readonly CommentThread[] | undefined {
  let found = false;
  const next: CommentThread[] = [];

  for (const thread of threads) {
    if (thread.id !== threadId) {
      next.push(thread);
      continue;
    }

    found = true;
    const updated = transform(thread);

    if (updated !== null) next.push(updated);
  }

  return found ? next : undefined;
}

/**
 * Pure deterministic reducer applying a validated `CommentAction` onto a thread list.
 * Never mutates input arrays or thread objects.
 */
export function applyCommentAction(
  threads: readonly CommentThread[],
  author: CommentAuthorSnapshot,
  timestamp: number,
  action: CommentAction,
): Effect.Effect<readonly CommentThread[], CommentInvalidError | CommentNotFoundError> {
  const safeTime = Math.max(0, Math.floor(timestamp));

  return CommentAction.match(action, {
    CreateThread: ({ threadId, messageId, anchor, body, attachments }) => {
      if (body.trim().length === 0 && attachments.length === 0) {
        return Effect.fail(
          new CommentInvalidError({ reason: "Comment must include text or an image attachment" }),
        );
      }

      if (threads.some((item) => item.id === threadId)) {
        return Effect.fail(
          new CommentInvalidError({ reason: "Comment thread already exists: " + threadId }),
        );
      }

      const root: CommentMessage = {
        id: messageId,
        threadId,
        author,
        body,
        attachments,
        reactions: [],
        createdAt: safeTime,
      };

      const created: CommentThread = {
        id: threadId,
        anchor,
        status: "open",
        createdAt: safeTime,
        updatedAt: safeTime,
        messages: [root],
      };

      return Effect.succeed([...threads, created]);
    },

    AddReply: ({ threadId, messageId, body, attachments }) => {
      if (body.trim().length === 0 && attachments.length === 0) {
        return Effect.fail(
          new CommentInvalidError({ reason: "Reply must include text or an image attachment" }),
        );
      }

      const existing = threads.find((item) => item.id === threadId);

      if (existing === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }));
      }

      if (existing.messages.some((item) => item.id === messageId)) {
        return Effect.fail(
          new CommentInvalidError({ reason: "Comment message already exists: " + messageId }),
        );
      }

      const reply: CommentMessage = {
        id: messageId,
        threadId,
        author,
        body,
        attachments,
        reactions: [],
        createdAt: safeTime,
      };

      const next = updateThread(threads, threadId, (thread) => ({
        ...thread,
        updatedAt: Math.max(thread.updatedAt, safeTime),
        messages: [...thread.messages, reply],
      }));

      return next === undefined
        ? Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }))
        : Effect.succeed(next);
    },

    EditMessage: ({ threadId, messageId, body }) => {
      if (body.trim().length === 0) {
        return Effect.fail(new CommentInvalidError({ reason: "Edited comment cannot be empty" }));
      }

      const existing = threads.find((item) => item.id === threadId);

      if (existing === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }));
      }

      const target = existing.messages.find((item) => item.id === messageId);

      if (target === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment message not found" }));
      }

      if (target.deleted === true) {
        return Effect.fail(new CommentInvalidError({ reason: "Cannot edit a deleted message" }));
      }

      const next = updateThread(threads, threadId, (thread) => ({
        ...thread,
        updatedAt: Math.max(thread.updatedAt, safeTime),
        messages: Arr.map(thread.messages, (msg) =>
          msg.id === messageId ? { ...msg, body, editedAt: safeTime } : msg,
        ),
      }));

      return next === undefined
        ? Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }))
        : Effect.succeed(next);
    },

    DeleteMessage: ({ threadId, messageId }) => {
      const existing = threads.find((item) => item.id === threadId);

      if (existing === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }));
      }

      const idx = existing.messages.findIndex((item) => item.id === messageId);

      if (idx < 0) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment message not found" }));
      }

      const target = existing.messages[idx];

      if (target?.deleted === true) {
        return Effect.fail(new CommentInvalidError({ reason: "Message is already deleted" }));
      }

      const next = updateThread(threads, threadId, (thread) => {
        if (idx === 0) {
          if (thread.messages.length === 1) return null;

          return {
            ...thread,
            updatedAt: Math.max(thread.updatedAt, safeTime),
            messages: Arr.map(thread.messages, (msg, i) =>
              i === 0
                ? {
                    ...msg,
                    body: "",
                    attachments: [],
                    reactions: [],
                    deleted: true,
                    editedAt: safeTime,
                  }
                : msg,
            ),
          };
        }

        const remaining = thread.messages.filter((msg) => msg.id !== messageId);

        if (!Arr.isArrayNonEmpty(remaining)) return null;

        return {
          ...thread,
          updatedAt: Math.max(thread.updatedAt, safeTime),
          messages: remaining,
        };
      });

      return next === undefined
        ? Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }))
        : Effect.succeed(next);
    },

    DeleteThread: ({ threadId }) => {
      const next = updateThread(threads, threadId, () => null);

      return next === undefined
        ? Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }))
        : Effect.succeed(next);
    },

    ToggleReaction: ({ threadId, messageId, emoji }) => {
      const existing = threads.find((item) => item.id === threadId);

      if (existing === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }));
      }

      const target = existing.messages.find((item) => item.id === messageId);

      if (target === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment message not found" }));
      }

      if (target.deleted === true) {
        return Effect.fail(
          new CommentInvalidError({ reason: "Cannot react to a deleted message" }),
        );
      }

      const next = updateThread(threads, threadId, (thread) => ({
        ...thread,
        messages: Arr.map(thread.messages, (msg) => {
          if (msg.id !== messageId) return msg;

          const exists = msg.reactions.some(
            (reaction) => reaction.emoji === emoji && reaction.authorId === author.id,
          );

          const reactions = exists
            ? msg.reactions.filter(
                (reaction) => !(reaction.emoji === emoji && reaction.authorId === author.id),
              )
            : [...msg.reactions, { emoji, authorId: author.id, authorName: author.name }];

          return { ...msg, reactions };
        }),
      }));

      return next === undefined
        ? Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }))
        : Effect.succeed(next);
    },

    SetThreadStatus: ({ threadId, status }) => {
      const existing = threads.find((item) => item.id === threadId);

      if (existing === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }));
      }

      const next = updateThread(threads, threadId, (thread) => {
        if (status === "resolved") {
          return {
            ...thread,
            status: "resolved",
            updatedAt: Math.max(thread.updatedAt, safeTime),
            resolvedAt: safeTime,
            resolvedBy: author,
          };
        }

        const { resolvedAt: _resolvedAt, resolvedBy: _resolvedBy, ...rest } = thread;

        return {
          ...rest,
          status: "open",
          updatedAt: Math.max(thread.updatedAt, safeTime),
        };
      });

      return next === undefined
        ? Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }))
        : Effect.succeed(next);
    },

    UpdateAnchorFallback: ({ threadId, fallbackPageId, fallbackX, fallbackY }) => {
      const existing = threads.find((item) => item.id === threadId);

      if (existing === undefined) {
        return Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }));
      }

      if (existing.anchor.kind !== "layer") {
        return Effect.fail(
          new CommentInvalidError({
            reason: "Only layer-anchored threads support fallback updates",
          }),
        );
      }

      const next = updateThread(threads, threadId, (thread) => {
        if (thread.anchor.kind !== "layer") return thread;

        return {
          ...thread,
          anchor: {
            ...thread.anchor,
            fallbackPageId,
            fallbackX,
            fallbackY,
          },
        };
      });

      return next === undefined
        ? Effect.fail(new CommentNotFoundError({ reason: "Comment thread not found" }))
        : Effect.succeed(next);
    },
  });
}

/** 2D point used by pure comment anchor geometry helpers. */
export type CommentPoint = { readonly x: number; readonly y: number };

/** Minimal page view needed to resolve comment anchors without importing full document codecs. */
export type CommentPageLike = {
  readonly id: PageId;
  readonly name?: string;
  readonly layers: readonly Layer[];
};

/** Optional rendered layout overrides (for flex/grid children and scrolled frames). */
export type CommentPageSceneOverride = {
  readonly pageId: PageId;
  readonly byId: ReadonlyMap<LayerId, Layer>;
  readonly contentOffsetOf?: (layer: Layer) => CommentPoint;
};

/** Resolved canvas position and anchor state of a comment pin. */
export type ResolvedCommentAnchor = {
  readonly pageId: PageId;
  readonly x: number;
  readonly y: number;
  readonly layerId: LayerId | null;
  readonly layerName: string | null;
  readonly orphaned: boolean;
};

function defaultContentOffset(layer: Layer): CommentPoint {
  if (layer.border === undefined || layer.border.width <= 0) return { x: 0, y: 0 };

  if (layer.border.placement === "outside") return { x: 0, y: 0 };
  const inset = layer.border.placement === "center" ? layer.border.width / 2 : layer.border.width;

  return { x: -inset, y: -inset };
}

/** Transform a point from a layer's local box space into its parent's content space (including rotation and flips). */
export function layerLocalToParent(
  layer: Pick<Layer, "x" | "y" | "width" | "height" | "rotation" | "flipX" | "flipY">,
  local: CommentPoint,
): CommentPoint {
  if (layer.rotation === 0 && layer.flipX !== true && layer.flipY !== true) {
    return { x: local.x + layer.x, y: local.y + layer.y };
  }

  const halfWidth = layer.width / 2;
  const halfHeight = layer.height / 2;

  const mapped = applyMatrix(layerMatrix(layer), {
    x: local.x - halfWidth,
    y: local.y - halfHeight,
  });

  return {
    x: mapped.x + layer.x + halfWidth,
    y: mapped.y + layer.y + halfHeight,
  };
}

/** Transform a point from a layer's parent content space into the layer's local box space (including rotation and flips). */
export function parentToLayerLocal(
  layer: Pick<Layer, "x" | "y" | "width" | "height" | "rotation" | "flipX" | "flipY">,
  parentPoint: CommentPoint,
): CommentPoint {
  if (layer.rotation === 0 && layer.flipX !== true && layer.flipY !== true) {
    return { x: parentPoint.x - layer.x, y: parentPoint.y - layer.y };
  }

  const halfWidth = layer.width / 2;
  const halfHeight = layer.height / 2;

  const mapped = applyMatrix(invertOrthogonal(layerMatrix(layer)), {
    x: parentPoint.x - (layer.x + halfWidth),
    y: parentPoint.y - (layer.y + halfHeight),
  });

  return {
    x: mapped.x + halfWidth,
    y: mapped.y + halfHeight,
  };
}

function ancestorChain(layersById: ReadonlyMap<LayerId, Layer>, layerId: LayerId): Layer[] {
  const chain: Layer[] = [];
  const seen = new Set<LayerId>();
  let current = layersById.get(layerId);

  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    current = current.parent === null ? undefined : layersById.get(current.parent);
  }

  return chain;
}

/** Transform a point in a layer's local box space into world canvas coordinates. */
export function layerLocalToWorld(
  layersById: ReadonlyMap<LayerId, Layer>,
  layerId: LayerId,
  local: CommentPoint,
  contentOffsetOf: (layer: Layer) => CommentPoint = defaultContentOffset,
): CommentPoint | undefined {
  const chain = ancestorChain(layersById, layerId);

  if (chain.length === 0) return undefined;
  let point = local;

  for (let i = 0; i < chain.length; i += 1) {
    const node = chain[i];

    if (node === undefined) continue;
    point = layerLocalToParent(node, point);
    const parent = chain[i + 1];

    if (parent !== undefined) {
      const offset = contentOffsetOf(parent);
      point = { x: point.x - offset.x, y: point.y - offset.y };
    }
  }

  return point;
}

/** Transform a world canvas point into a target layer's local box space. */
export function worldToLayerLocal(
  layersById: ReadonlyMap<LayerId, Layer>,
  layerId: LayerId,
  world: CommentPoint,
  contentOffsetOf: (layer: Layer) => CommentPoint = defaultContentOffset,
): CommentPoint | undefined {
  const chain = ancestorChain(layersById, layerId);

  if (chain.length === 0) return undefined;
  let point = world;

  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const node = chain[i];

    if (node === undefined) continue;
    point = parentToLayerLocal(node, point);

    if (i > 0) {
      const offset = contentOffsetOf(node);
      point = { x: point.x + offset.x, y: point.y + offset.y };
    }
  }

  return point;
}

function indexLayers(layers: readonly Layer[]): Map<LayerId, Layer> {
  const map = new Map<LayerId, Layer>();

  for (const layer of layers) map.set(layer.id, layer);

  return map;
}

/** Create a layer-anchored `CommentAnchor` from a clicked world coordinate on a target layer. */
export function createLayerCommentAnchor(
  pages: readonly CommentPageLike[],
  pageId: PageId,
  layerId: LayerId,
  worldPoint: CommentPoint,
  sceneOverride?: CommentPageSceneOverride,
): CommentAnchor {
  const page = pages.find((item) => item.id === pageId);

  const byId =
    sceneOverride !== undefined && sceneOverride.pageId === pageId
      ? sceneOverride.byId
      : page === undefined
        ? new Map<LayerId, Layer>()
        : indexLayers(page.layers);

  const target = byId.get(layerId);

  if (target === undefined) {
    return { kind: "page", pageId, x: worldPoint.x, y: worldPoint.y };
  }

  const local = worldToLayerLocal(
    byId,
    layerId,
    worldPoint,
    sceneOverride?.pageId === pageId ? sceneOverride.contentOffsetOf : defaultContentOffset,
  );

  if (local === undefined || target.width <= 0 || target.height <= 0) {
    return { kind: "page", pageId, x: worldPoint.x, y: worldPoint.y };
  }

  return {
    kind: "layer",
    layerId,
    offsetX: local.x / target.width,
    offsetY: local.y / target.height,
    fallbackPageId: pageId,
    fallbackX: worldPoint.x,
    fallbackY: worldPoint.y,
    layerName: target.name.slice(0, 160),
  };
}

/**
 * Resolve any `CommentAnchor` against the current document pages.
 * Tracks layer moves, resizes, rotations, and cross-page transfers, and falls back to the
 * last known position with `orphaned: true` if the anchored layer was deleted.
 */
export function resolveCommentAnchor(
  pages: readonly CommentPageLike[],
  anchor: CommentAnchor,
  sceneOverride?: CommentPageSceneOverride,
): ResolvedCommentAnchor {
  if (anchor.kind === "page") {
    return {
      pageId: anchor.pageId,
      x: anchor.x,
      y: anchor.y,
      layerId: null,
      layerName: null,
      orphaned: false,
    };
  }

  for (const page of pages) {
    const useOverride = sceneOverride !== undefined && sceneOverride.pageId === page.id;
    const byId = useOverride ? sceneOverride.byId : indexLayers(page.layers);
    const layer = byId.get(anchor.layerId);

    if (layer === undefined) continue;

    const world = layerLocalToWorld(
      byId,
      anchor.layerId,
      {
        x: anchor.offsetX * layer.width,
        y: anchor.offsetY * layer.height,
      },
      useOverride ? sceneOverride.contentOffsetOf : defaultContentOffset,
    );

    if (world !== undefined) {
      return {
        pageId: page.id,
        x: world.x,
        y: world.y,
        layerId: layer.id,
        layerName: layer.name,
        orphaned: false,
      };
    }
  }

  return {
    pageId: anchor.fallbackPageId,
    x: anchor.fallbackX,
    y: anchor.fallbackY,
    layerId: anchor.layerId,
    layerName: anchor.layerName ?? null,
    orphaned: true,
  };
}

/** Sort modes for the comments panel and queries. */
export const CommentSortMode = Schema.Literals(["newest", "oldest", "page"]);

export type CommentSortMode = typeof CommentSortMode.Type;

/** Filter and sort criteria shared between the comments panel and MCP tools. */
export type CommentThreadFilter = {
  readonly search?: string;
  readonly author?: string;
  readonly pageId?: PageId;
  readonly status?: CommentStatus | "all";
  readonly sort?: CommentSortMode;
};

/** Thread paired with its resolved canvas anchor for display or query output. */
export type ResolvedCommentThread = {
  readonly thread: CommentThread;
  readonly resolved: ResolvedCommentAnchor;
};

/** Filter and sort comment threads deterministically by page, author, status, search, and sort mode. */
export function filterAndSortCommentThreads(
  threads: readonly CommentThread[],
  pages: readonly CommentPageLike[],
  filter: CommentThreadFilter,
  sceneOverride?: CommentPageSceneOverride,
): readonly ResolvedCommentThread[] {
  const statusFilter = filter.status ?? "all";
  const searchNeedle = filter.search?.trim().toLowerCase() ?? "";
  const authorNeedle = filter.author?.trim().toLowerCase() ?? "";

  const matched: ResolvedCommentThread[] = [];

  for (const thread of threads) {
    if (statusFilter !== "all" && thread.status !== statusFilter) continue;

    const resolved = resolveCommentAnchor(pages, thread.anchor, sceneOverride);

    if (filter.pageId !== undefined && resolved.pageId !== filter.pageId) continue;

    if (authorNeedle.length > 0) {
      const hasAuthor = thread.messages.some(
        (msg) =>
          msg.author.id.toLowerCase() === authorNeedle ||
          msg.author.name.toLowerCase().includes(authorNeedle),
      );

      if (!hasAuthor) continue;
    }

    if (searchNeedle.length > 0) {
      const hasSearch =
        (resolved.layerName?.toLowerCase().includes(searchNeedle) ?? false) ||
        thread.messages.some(
          (msg) =>
            msg.body.toLowerCase().includes(searchNeedle) ||
            msg.author.name.toLowerCase().includes(searchNeedle),
        );

      if (!hasSearch) continue;
    }

    matched.push({ thread, resolved });
  }

  const sort = filter.sort ?? "newest";
  const pageIndex = new Map<PageId, number>();

  for (const [index, page] of pages.entries()) pageIndex.set(page.id, index);

  return matched.toSorted((a, b) => {
    if (sort === "oldest") {
      return a.thread.createdAt - b.thread.createdAt || a.thread.id.localeCompare(b.thread.id);
    }

    if (sort === "page") {
      const pa = pageIndex.get(a.resolved.pageId) ?? Number.MAX_SAFE_INTEGER;
      const pb = pageIndex.get(b.resolved.pageId) ?? Number.MAX_SAFE_INTEGER;

      if (pa !== pb) return pa - pb;

      return b.thread.updatedAt - a.thread.updatedAt || a.thread.id.localeCompare(b.thread.id);
    }

    return (
      b.thread.updatedAt - a.thread.updatedAt ||
      b.thread.createdAt - a.thread.createdAt ||
      a.thread.id.localeCompare(b.thread.id)
    );
  });
}

/** Per-thread read state combining the last-read timestamp with an explicit manual unread mark. */
export type CommentThreadReadState = {
  readonly lastReadAt: number;
  readonly markedUnread: boolean;
};

/**
 * Check whether a thread is unread for `selfAuthorId`.
 * A manual unread mark always wins, even when the thread only contains `selfAuthorId`'s own
 * messages. Otherwise a thread is unread when another author posted a non-deleted message
 * after `lastReadAt`.
 */
export function isCommentThreadUnread(
  thread: CommentThread,
  readState: number | CommentThreadReadState | undefined,
  selfAuthorId: CommentAuthorId | null,
): boolean {
  if (readState !== undefined && !Predicate.isNumber(readState) && readState.markedUnread) {
    return true;
  }

  const seen =
    readState === undefined ? 0 : Predicate.isNumber(readState) ? readState : readState.lastReadAt;

  for (const msg of thread.messages) {
    if (msg.deleted === true) continue;

    if (selfAuthorId !== null && msg.author.id === selfAuthorId) continue;

    if (msg.createdAt > seen) return true;
  }

  return false;
}
