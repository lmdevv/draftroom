import {
  CommentAuthorId,
  type AccessRole,
  type ClientId,
  type CommentAuthorSnapshot,
} from "@draftroom/core";
import type { AccessGrant } from "./access.ts";

/**
 * Resolved comment author identity for an authenticated room connection.
 *
 * Single integration seam with sharing/identity: until accounts and invitations supply a
 * permanent principal and profile, this derives identity from `AccessGrant.principalId` (or the
 * tab's `clientId`), presence name/color, and `AccessGrant.role`.
 */
export interface CommentAuthor {
  readonly id: CommentAuthorId;
  readonly name: string;
  readonly color: string;
  readonly role: AccessRole;
}

/** Inputs available on a joined WebSocket connection to build a `CommentAuthor`. */
export interface CommentAuthorContext {
  readonly clientId: ClientId;
  readonly presenceName: string;
  readonly presenceColor: string;
  readonly grant: AccessGrant;
}

/** Resolve the current connection's `CommentAuthor` from its grant and presence identity. */
export function resolveCommentAuthor(ctx: CommentAuthorContext): CommentAuthor {
  const rawId = ctx.grant.principalId ?? ctx.clientId;

  return {
    id: CommentAuthorId.make(rawId),
    name: ctx.presenceName,
    color: ctx.presenceColor,
    role: ctx.grant.role,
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
