import { Effect, Match } from "effect";
import {
  CommentSeq,
  ServerMessage,
  type CommentMutation,
  type CommentRejectReason,
  type OpId,
  type RoomId,
} from "@draftroom/core";
import type { CommentAuthor } from "./comments-author.ts";
import type { CommentStore } from "./comments-store.ts";

/** Transport callbacks supplied by `server.ts` so comment protocol logic stays decoupled. */
export interface CommentTransport {
  readonly send: (message: ServerMessage) => void;
  readonly broadcast: (message: ServerMessage) => void;
  readonly failInternal: (message: string) => void;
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

  const accepted = ServerMessage.cases.CommentAccepted.make({ event: outcome.committed.event });

  if (outcome.committed.deduplicated) {
    transport.send(accepted);
  } else {
    transport.broadcast(accepted);
  }
}
