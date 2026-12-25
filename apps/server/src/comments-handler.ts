import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Match, Option, Predicate, Schema } from "effect";
import {
  canEditRole,
  CommentAttachmentId,
  CommentAuthorSnapshot,
  CommentSeq,
  CommentThread,
  normalizeReplica,
  resolveCommentAnchor,
  RoomId,
  ServerMessage,
  type CommentMutation,
  type CommentRejectReason,
  type LayerId,
  type OpId,
  type Replica,
  type SyncPatch,
} from "@draftroom/core";
import type * as Access from "./access.ts";
import {
  attributeImportedThreads,
  resolveCommentAuthor,
  type CommentAuthor,
} from "./comments-author.ts";
import type { CommentStore } from "./comments-store.ts";
import { clientAddress, createRateLimiter, type SlidingWindowLimiter } from "./rate-limit.ts";
import type { StorageError } from "./storage.ts";

/** Per-room comment limits and dedicated comment rate-limit options. */
export interface CommentLimitsOptions {
  readonly maxThreadsPerRoom?: number;
  readonly maxMessagesPerRoom?: number;
  readonly maxAttachmentBytesPerRoom?: number;
  readonly maxCommentsPerWindow?: number;
  readonly commentWindowMs?: number;
}

/** Create the dedicated, stricter sliding-window rate limiter for comment mutations. */
export function createCommentRateLimiter(
  options?: CommentLimitsOptions,
  now?: () => number,
): SlidingWindowLimiter {
  return createRateLimiter({
    windowMs: options?.commentWindowMs ?? 10_000,
    maxRequests: options?.maxCommentsPerWindow ?? 15,
    ...(now !== undefined && { now }),
  });
}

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
  readonly authLimiter: SlidingWindowLimiter;
  readonly trustProxy: boolean;
  readonly readBody: (req: IncomingMessage, maxBytes: number) => Promise<string | null>;
  readonly maxPayloadBytes: number;
}

const decodeRoomId = Schema.decodeUnknownOption(RoomId);

const decodeAttachmentId = Schema.decodeUnknownOption(CommentAttachmentId);

const defaultAuthorColor = "#6346ed";

const SeedCommentsBody = Schema.Struct({
  threads: Schema.Array(CommentThread),
  authorColor: Schema.optionalKey(CommentAuthorSnapshot.fields.color),
});

const decodeSeedCommentsBody = Schema.decodeUnknownOption(Schema.fromJsonString(SeedCommentsBody), {
  onExcessProperty: "error",
});

function sendJson(res: ServerResponse, status: number, body: Schema.Json): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function accessDeniedStatus(code: Access.AccessDeniedCode): number {
  switch (code) {
    case "MissingCredentials":
    case "InvalidToken":
    case "TokenRevoked":
    case "TokenExpired":
      return 401;
    case "WrongRoom":
    case "TeamOnly":
    case "MemberRemoved":
      return 403;
    case "RateLimited":
      return 429;
  }

  return code satisfies never;
}

function sendCommentReject(
  transport: CommentTransport,
  opId: OpId,
  reason: CommentRejectReason,
  message?: string,
): void {
  transport.send(
    ServerMessage.cases.CommentRejected.make({
      opId,
      reason,
      ...(message !== undefined && { message }),
    }),
  );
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
    canComment: author.canComment,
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

/** True when a committed patch tombstones a layer or page that may orphan anchored pins. */
export function patchDeletesLayers(patch: SyncPatch): boolean {
  return patch.ops.some((op) => (op.op === "layer.alive" || op.op === "page.alive") && !op.value);
}

/**
 * Reconcile any layer-anchored comments whose anchored layer disappeared in `postReplica`,
 * computing each pin's exact last world coordinates from `preReplica` on the server so clients
 * cannot spoof or race over fallback coordinates.
 */
export async function reconcileDeletedLayerAnchors(
  commentStore: CommentStore,
  roomId: RoomId,
  preReplica: Replica,
  postReplica: Replica,
  broadcast: (message: ServerMessage) => void,
): Promise<void> {
  const threadsResult = await Effect.runPromise(
    commentStore.listThreads(roomId).pipe(
      Effect.match({
        onFailure: () => null,
        onSuccess: (threads) => threads,
      }),
    ),
  );

  if (threadsResult === null || threadsResult.length === 0) return;

  const layerThreads = threadsResult.filter((thread) => thread.anchor.kind === "layer");

  if (layerThreads.length === 0) return;

  const preDesign = normalizeReplica(preReplica);
  const postDesign = normalizeReplica(postReplica);
  const survivingLayers = new Set<LayerId>();

  for (const page of postDesign.pages) {
    for (const layer of page.layers) survivingLayers.add(layer.id);
  }

  const updates: {
    readonly threadId: CommentThread["id"];
    readonly pageId: (typeof preDesign.pages)[number]["id"];
    readonly x: number;
    readonly y: number;
  }[] = [];

  for (const thread of layerThreads) {
    if (thread.anchor.kind !== "layer") continue;

    if (survivingLayers.has(thread.anchor.layerId)) continue;

    const resolvedBefore = resolveCommentAnchor(preDesign.pages, thread.anchor);

    if (resolvedBefore.orphaned) continue;

    updates.push({
      threadId: thread.id,
      pageId: resolvedBefore.pageId,
      x: resolvedBefore.x,
      y: resolvedBefore.y,
    });
  }

  if (updates.length === 0) return;

  const events = await Effect.runPromise(
    Effect.forEach(updates, (update) =>
      commentStore
        .recordServerAnchorFallback(roomId, update.threadId, update.pageId, update.x, update.y)
        .pipe(Effect.orElseSucceed(() => null)),
    ),
  );

  for (const event of events) {
    if (event !== null) {
      broadcast(ServerMessage.cases.CommentAccepted.make({ event }));
    }
  }
}

/** Validate, rate-limit, authorize, persist, and broadcast one client comment mutation. */
export async function handlePushComment(
  commentStore: CommentStore,
  roomId: RoomId,
  author: CommentAuthor,
  mutation: CommentMutation,
  transport: CommentTransport,
  rateLimiter?: SlidingWindowLimiter,
): Promise<void> {
  if (Predicate.isTagged(mutation.action, "UpdateAnchorFallback")) {
    sendCommentReject(
      transport,
      mutation.opId,
      "Unauthorized",
      "Anchor fallback positions are computed by the server.",
    );

    return;
  }

  if (rateLimiter !== undefined) {
    const decision = rateLimiter.consume(roomId + ":" + author.id);

    if (!decision.allowed) {
      sendCommentReject(
        transport,
        mutation.opId,
        "RateLimited",
        "You are commenting too quickly. Please wait a few seconds and try again.",
      );

      return;
    }
  }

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
        CommentUnauthorizedError: (err) =>
          sendCommentReject(transport, mutation.opId, "Unauthorized", err.reason),
        CommentInvalidError: (err) =>
          sendCommentReject(transport, mutation.opId, "InvalidComment", err.reason),
        CommentLimitExceededError: (err) =>
          sendCommentReject(transport, mutation.opId, "LimitExceeded", err.reason),
        CommentNotFoundError: (err) =>
          sendCommentReject(transport, mutation.opId, "NotFound", err.reason),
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
        canComment: author.canComment,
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
 * Handle comment-specific HTTP endpoints under `/api/rooms/:roomId/comments/...`:
 * - `GET /api/rooms/:roomId/comments/attachments/:attachmentId` (lazy authorized image fetch)
 * - `POST /api/rooms/:roomId/comments/seed` (local-file-to-room promotion)
 */
export async function handleCommentsHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  ctx: CommentHttpContext,
): Promise<boolean> {
  // 1. GET /api/rooms/:roomId/comments/attachments/:attachmentId
  const attachmentMatch = /^\/api\/rooms\/([^/]+)\/comments\/attachments\/([^/]+)$/.exec(pathname);

  if (attachmentMatch !== null) {
    if (req.method !== "GET") {
      sendJson(res, 405, { error: "MethodNotAllowed" });

      return true;
    }

    // Never accept tokens in the URL query string.
    const parsedUrl = new URL(req.url ?? pathname, "http://127.0.0.1");

    if (parsedUrl.searchParams.has("token") || parsedUrl.searchParams.has("shareToken")) {
      sendJson(res, 400, {
        error: "TokenInUrlNotAllowed",
        message: "Pass room credentials in the Authorization header, never in the URL.",
      });

      return true;
    }

    const rawRoomId = decodeURIComponent(attachmentMatch[1] ?? "");
    const rawAttachmentId = decodeURIComponent(attachmentMatch[2] ?? "");
    const parsedRoomId = decodeRoomId(rawRoomId);
    const parsedAttachmentId = decodeAttachmentId(rawAttachmentId);

    if (Option.isNone(parsedRoomId) || Option.isNone(parsedAttachmentId)) {
      sendJson(res, 400, { error: "InvalidAttachmentPath" });

      return true;
    }

    const roomId = parsedRoomId.value;
    const attachmentId = parsedAttachmentId.value;
    const rateKey = clientAddress(req, ctx.trustProxy);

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
        const decision = ctx.authLimiter.consume(rateKey);

        if (!decision.allowed) {
          res.setHeader(
            "Retry-After",
            String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000))),
          );
          sendJson(res, 429, {
            error: "RateLimited",
            message: "Too many access attempts. Please wait and try again.",
          });

          return true;
        }

        sendJson(res, accessDeniedStatus(grantResult.error.code), {
          error: grantResult.error.code,
          message: grantResult.error.reason,
        });

        return true;
      }

      sendJson(res, 500, { error: "InternalError" });

      return true;
    }

    const fetched = await Effect.runPromise(
      ctx.commentStore.getAttachment(roomId, attachmentId).pipe(
        Effect.match({
          onFailure: (error) => ({ ok: false as const, error }),
          onSuccess: (attachment) => ({ ok: true as const, attachment }),
        }),
      ),
    );

    if (!fetched.ok) {
      if (Predicate.isTagged(fetched.error, "RoomNotFound")) {
        sendJson(res, 404, { error: "RoomNotFound" });

        return true;
      }

      sendJson(res, 500, { error: "InternalError" });

      return true;
    }

    if (fetched.attachment === undefined) {
      sendJson(res, 404, { error: "AttachmentNotFound" });

      return true;
    }

    res.writeHead(200, {
      "Content-Type": fetched.attachment.mimeType,
      "Content-Length": String(fetched.attachment.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Disposition": "inline",
    });
    res.end(Buffer.from(fetched.attachment.data));

    return true;
  }

  // 2. POST /api/rooms/:roomId/comments/seed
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
  const rateKey = clientAddress(req, ctx.trustProxy);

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
      const decision = ctx.authLimiter.consume(rateKey);

      if (!decision.allowed) {
        res.setHeader("Retry-After", String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000))));
        sendJson(res, 429, {
          error: "RateLimited",
          message: "Too many access attempts. Please wait and try again.",
        });

        return true;
      }

      sendJson(res, accessDeniedStatus(grantResult.error.code), {
        error: grantResult.error.code,
        message: grantResult.error.reason,
      });

      return true;
    }

    sendJson(res, 500, { error: "InternalError" });

    return true;
  }

  if (grantResult.grant.authSource.kind === "shareLink" || !canEditRole(grantResult.grant.role)) {
    sendJson(res, 403, {
      error: "Forbidden",
      message: "Only team editors or admins can seed comments into a room.",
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

  const uploader = resolveCommentAuthor({
    grant: grantResult.grant,
    presenceColor: parsedBody.value.authorColor ?? defaultAuthorColor,
  });

  const seeded = await Effect.runPromise(
    ctx.commentStore
      .seedThreads(roomId, attributeImportedThreads(parsedBody.value.threads, uploader))
      .pipe(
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
        CommentLimitExceededError: (err) =>
          sendJson(res, 400, { error: "LimitExceeded", message: err.reason }),
        StorageError: () => sendJson(res, 500, { error: "InternalError" }),
      }),
    );

    return true;
  }

  sendJson(res, 200, { ok: true, seeded: parsedBody.value.threads.length });

  return true;
}
