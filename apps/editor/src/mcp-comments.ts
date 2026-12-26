import { Effect, Schema } from "effect";
import {
  CommentThreadNotFound,
  UNTRUSTED_COMMENT_NOTICE,
  type CommentStatus,
  type CommentThreadId,
} from "@draftroom/core";
import type { CommentStore } from "./comment-store.ts";

/** Returned when changing a comment thread status is denied (e.g. read-only room role). */
export class CommentStatusDenied extends Schema.TaggedError<
  CommentStatusDenied,
  { readonly brand: unique symbol }
>()("CommentStatusDenied", {
  reason: Schema.String,
}) {}

/**
 * Handle MCP `set_comment_thread_status` resolving or reopening a single thread without
 * modifying any other thread, message, or design undo history.
 */
export const setCommentThreadStatus = Effect.fn("mcp.setCommentThreadStatus")(function* (
  store: CommentStore,
  args: { readonly threadId: CommentThreadId; readonly status: CommentStatus },
): Effect.fn.Return<Schema.JsonObject, CommentThreadNotFound | CommentStatusDenied> {
  const existing = store.getSnapshot().threads.find((item) => item.id === args.threadId);

  if (existing === undefined) {
    return yield* new CommentThreadNotFound({ threadId: args.threadId });
  }

  const outcome = yield* Effect.promise(() =>
    store.setThreadStatusAsync(args.threadId, args.status),
  );

  if (!outcome.ok) {
    return yield* new CommentStatusDenied({ reason: outcome.reason });
  }

  const updated = store.getSnapshot().threads.find((item) => item.id === args.threadId);

  return {
    untrustedUserContent: true,
    contentNotice: UNTRUSTED_COMMENT_NOTICE,
    threadId: args.threadId,
    status: updated?.status ?? args.status,
    previousStatus: outcome.previousStatus,
    updatedAt: updated?.updatedAt ?? existing.updatedAt,
    resolvedAt: updated?.resolvedAt ?? null,
  };
});
