import { CommentAuthorId, type AccessRole, type CommentAuthorSnapshot } from "@draftroom/core";
import type { AccessGrant } from "./access.ts";

/**
 * Resolved comment author identity for an authenticated room connection.
 *
 * Always derived from the connection's own verified `AccessGrant` (`principalId`, `displayName`,
 * `role`, `authSource`) — never from client-chosen `clientId`, presence name, or
 * `getConnectionIdentity(roomId, clientId)`.
 */
export interface CommentAuthor {
  readonly id: CommentAuthorId;
  readonly name: string;
  readonly color: string;
  readonly role: AccessRole;
  /** True for team members and legacy room-token holders; false for all `shareLink` visitors. */
  readonly canComment: boolean;
}

/** Inputs available on a joined WebSocket connection to build a `CommentAuthor`. */
export interface CommentAuthorContext {
  readonly grant: AccessGrant;
  readonly presenceColor: string;
}

/** Resolve the current connection's `CommentAuthor` from its own verified `AccessGrant`. */
export function resolveCommentAuthor(ctx: CommentAuthorContext): CommentAuthor {
  const canComment =
    ctx.grant.authSource.kind === "member" || ctx.grant.authSource.kind === "roomToken";

  return {
    id: CommentAuthorId.make(ctx.grant.principalId),
    name: ctx.grant.displayName,
    color: ctx.presenceColor,
    role: ctx.grant.role,
    canComment,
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
