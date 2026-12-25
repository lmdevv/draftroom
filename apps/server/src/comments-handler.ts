import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Match, Option, Predicate, Schema } from "effect";
import {
  canEditRole,
  CommentSeq,
  CommentThread,
  RoomId,
  ServerMessage,
  type CommentMutation,
  type CommentRejectReason,
  type OpId,
} from "@draftroom/core";
import type * as Access from "./access.ts";
import type { CommentAuthor } from "./comments-author.ts";
import type { CommentStore } from "./comments-store.ts";
import type { StorageError } from "./storage.ts";

/** Transport callbacks supplied by `server.ts` so comment protocol logic stays decoupled. */
export interface CommentTransport {
  readonly send: (message: ServerMessage) => void;
  readonly broadcast: (message: ServerMessage) => void;
  readonly failInternal: (message: string) => void;
}

/** HTTP route dependencies passed from `server.ts` into the comments HTTP handler. */
export interface CommentHttpContext {
  readonly commentStore: CommentStore;
  readonly authorizeRequest: (
    req: IncomingMessage,
    roomId: RoomId,
  ) => Effect.Effect<Access.AccessGrant, Access.AccessDenied | StorageError>;
  readonly readBody: (req: IncomingMessage, maxBytes: number) => Promise<string | null>;
  readonly maxPayloadBytes: number;
}

const decodeRoomId = Schema.decodeUnknownOption(RoomId);

const SeedCommentsBody = Schema.Struct({
  threads: Schema.Array(CommentThread),
});

const decodeSeedCommentsBody = Schema.decodeUnknownOption(Schema.fromJsonString(SeedCommentsBody), {
  onExcessProperty: "error",
});

function sendJson(res: ServerResponse, status: number, body: Schema.Json): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendCommentReject(
  transport: CommentTransport,
  opId: OpId,
  reason: CommentRejectReason,
): void {
  transport.send(ServerMessage.cases.CommentRejected.make({ opId, reason }));
}

/** Load room comments before sending `Welcome` so `Join` never yields after `Welcome`. */
export async function loadRoomCommentsMessage(
  commentStore: CommentStore,
  roomId: RoomId,
  author: CommentAuthor,
  sinceSeq: CommentSeq,
): Promise<ServerMessage | null> {
  const result = await Effect.runPromise(
    commentStore.loadComments(roomId, sinceSeq).pipe(
      Effect.match({
        onFailure: () => ({ ok: false as const }),
        onSuccess: (loaded) => ({ ok: true as const, loaded }),
      }),
    ),
  );

  if (!result.ok) return null;

  return ServerMessage.cases.CommentsSync.make({
    selfAuthorId: author.id,
    commentSeq: result.loaded.commentSeq,
    threads: result.loaded.threads === null ? null : [...result.loaded.threads],
    events: [...result.loaded.events],
  });
}

/** Send initial or incremental comment state to a resyncing client. */
export async function syncRoomComments(
  commentStore: CommentStore,
  roomId: RoomId,
  author: CommentAuthor,
  sinceSeq: CommentSeq | undefined,
  transport: CommentTransport,
): Promise<boolean> {
  const message = await loadRoomCommentsMessage(
    commentStore,
    roomId,
    author,
    sinceSeq ?? CommentSeq.make(0),
  );

  if (message === null) {
    transport.failInternal("Could not load room comments");

    return false;
  }

  transport.send(message);

  return true;
}

/** Validate, authorize, persist, and broadcast one client comment mutation. */
export async function handlePushComment(
  commentStore: CommentStore,
  roomId: RoomId,
  author: CommentAuthor,
  mutation: CommentMutation,
  transport: CommentTransport,
): Promise<void> {
  const outcome = await Effect.runPromise(
    commentStore.commitComment(roomId, author, mutation).pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, error }),
        onSuccess: (committed) => ({ ok: true as const, committed }),
      }),
    ),
  );

  if (!outcome.ok) {
    Match.value(outcome.error).pipe(
      Match.tagsExhaustive({
        CommentUnauthorizedError: () => sendCommentReject(transport, mutation.opId, "Unauthorized"),
        CommentInvalidError: () => sendCommentReject(transport, mutation.opId, "InvalidComment"),
        CommentNotFoundError: () => sendCommentReject(transport, mutation.opId, "NotFound"),
        RoomNotFound: () => sendCommentReject(transport, mutation.opId, "NotFound"),
        StorageError: () => transport.failInternal("Could not persist comment"),
      }),
    );

    return;
  }

  if (outcome.committed.event === null) {
    // Deduplicated retry of a purged (edited/deleted) or pruned event: send current sanitized state.
    const synced = await Effect.runPromise(
      commentStore.loadComments(roomId, CommentSeq.make(0)).pipe(
        Effect.match({
          onFailure: () => ({ ok: false as const }),
          onSuccess: (loaded) => ({ ok: true as const, loaded }),
        }),
      ),
    );

    if (!synced.ok) {
      transport.failInternal("Could not load room comments");

      return;
    }

    transport.send(
      ServerMessage.cases.CommentsSync.make({
        selfAuthorId: author.id,
        commentSeq: synced.loaded.commentSeq,
        threads: synced.loaded.threads === null ? [] : [...synced.loaded.threads],
        events: [],
        ackedOpId: mutation.opId,
      }),
    );

    return;
  }

  const accepted = ServerMessage.cases.CommentAccepted.make({ event: outcome.committed.event });

  if (outcome.committed.deduplicated) {
    transport.send(accepted);
  } else {
    transport.broadcast(accepted);
  }
}

/**
 * Handle comment-specific HTTP endpoints under `/api/rooms/:roomId/comments/...`.
 * Returns `true` when handled, or `false` to fall through to custom `onHttpRequest` hooks.
 */
export async function handleCommentsHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  ctx: CommentHttpContext,
): Promise<boolean> {
  const seedMatch = /^\/api\/rooms\/([^/]+)\/comments\/seed$/.exec(pathname);

  if (seedMatch === null) return false;

  if (req.method !== "POST") {
    sendJson(res, 405, { error: "MethodNotAllowed" });

    return true;
  }

  const rawRoomId = decodeURIComponent(seedMatch[1] ?? "");
  const parsedRoomId = decodeRoomId(rawRoomId);

  if (Option.isNone(parsedRoomId)) {
    sendJson(res, 400, { error: "InvalidRoomId" });

    return true;
  }

  const roomId = parsedRoomId.value;

  const grantResult = await Effect.runPromise(
    ctx.authorizeRequest(req, roomId).pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, error }),
        onSuccess: (grant) => ({ ok: true as const, grant }),
      }),
    ),
  );

  if (!grantResult.ok) {
    if (Predicate.isTagged(grantResult.error, "AccessDenied")) {
      sendJson(res, 401, {
        error: grantResult.error.code,
        message: grantResult.error.reason,
      });

      return true;
    }

    sendJson(res, 500, { error: "InternalError" });

    return true;
  }

  if (grantResult.grant.isAnonymous || !canEditRole(grantResult.grant.role)) {
    sendJson(res, 403, {
      error: "Forbidden",
      message: "Only editors or admins can seed comments into a room.",
    });

    return true;
  }

  const raw = await ctx.readBody(req, ctx.maxPayloadBytes);

  if (raw === null) {
    sendJson(res, 413, { error: "PayloadTooLarge" });

    return true;
  }

  const parsedBody = decodeSeedCommentsBody(raw);

  if (Option.isNone(parsedBody)) {
    sendJson(res, 400, { error: "InvalidCommentsPayload" });

    return true;
  }

  const seeded = await Effect.runPromise(
    ctx.commentStore.seedThreads(roomId, parsedBody.value.threads).pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, error }),
        onSuccess: () => ({ ok: true as const }),
      }),
    ),
  );

  if (!seeded.ok) {
    Match.value(seeded.error).pipe(
      Match.tagsExhaustive({
        RoomNotFound: () => sendJson(res, 404, { error: "RoomNotFound" }),
        CommentInvalidError: (err) =>
          sendJson(res, 400, { error: "InvalidCommentsPayload", message: err.reason }),
        StorageError: () => sendJson(res, 500, { error: "InternalError" }),
      }),
    );

    return true;
  }

  sendJson(res, 200, { ok: true, seeded: parsedBody.value.threads.length });

  return true;
}
