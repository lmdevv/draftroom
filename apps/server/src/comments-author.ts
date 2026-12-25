import { CommentAuthorId, type AccessRole, type CommentAuthorSnapshot } from "@draftroom/core";
import type { ConnectionIdentity } from "./access.ts";

/**
 * Resolved comment author identity for an authenticated room connection.
 *
 * Always derived from the server-verified `ConnectionIdentity` (`principalId`, `displayName`,
 * `role`, `isAnonymous`) — never from client-chosen `clientId` or presence name.
 */
export interface CommentAuthor {
  readonly id: CommentAuthorId;
  readonly name: string;
  readonly color: string;
  readonly role: AccessRole;
  readonly isAnonymous: boolean;
}

/** Inputs available on a joined WebSocket connection to build a `CommentAuthor`. */
export interface CommentAuthorContext {
  readonly identity: ConnectionIdentity;
  readonly presenceColor: string;
}

/** Resolve the current connection's `CommentAuthor` from its verified `ConnectionIdentity`. */
export function resolveCommentAuthor(ctx: CommentAuthorContext): CommentAuthor {
  return {
    id: CommentAuthorId.make(ctx.identity.principalId),
    name: ctx.identity.displayName,
    color: ctx.presenceColor,
    role: ctx.identity.role,
    isAnonymous: ctx.identity.isAnonymous,
  };
}

/** Convert a server-side `CommentAuthor` into the public snapshot persisted on messages. */
export function toAuthorSnapshot(author: CommentAuthor): CommentAuthorSnapshot {
  return {
    id: author.id,
    name: author.name,
    color: author.color,
  };
}
