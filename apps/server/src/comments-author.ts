import { createHash } from "node:crypto";
import {
  CommentAuthorId,
  LOCAL_COMMENT_AUTHOR_ID,
  mapThreadMessages,
  type AccessRole,
  type CommentAuthorSnapshot,
  type CommentIdentity,
  type CommentMessage,
  type CommentThread,
} from "@draftroom/core";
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
  readonly identity: CommentIdentity;
}

/** Inputs available on a joined WebSocket connection to build a `CommentAuthor`. */
export interface CommentAuthorContext {
  readonly grant: AccessGrant;
  readonly presenceColor: string;
}

/** Everyone who joins with the same room token gets the same principal. */
export function commentIdentityOf(grant: AccessGrant): CommentIdentity {
  return grant.authSource.kind === "roomToken" ? "shared" : "personal";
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
    identity: commentIdentityOf(ctx.grant),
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

const importedSuffix = " (imported)";

/**
 * Attribute comments uploaded with a local file. The uploader owns the ones they wrote. The server
 * can't check who wrote the others, so they are marked as imported and belong to no member.
 */
export function attributeImportedThreads(
  threads: readonly CommentThread[],
  uploader: CommentAuthor,
): readonly CommentThread[] {
  const self = toAuthorSnapshot(uploader);

  const attribute = (author: CommentAuthorSnapshot): CommentAuthorSnapshot => {
    if (author.id === LOCAL_COMMENT_AUTHOR_ID || author.id === self.id) return self;

    const name = author.name.endsWith(importedSuffix)
      ? author.name.slice(0, -importedSuffix.length)
      : author.name;

    return {
      id: CommentAuthorId.make(
        "imported:" + createHash("sha256").update(author.id, "utf8").digest("hex").slice(0, 32),
      ),
      name: name.slice(0, 80 - importedSuffix.length) + importedSuffix,
      color: author.color,
    };
  };

  const attributeMessage = (message: CommentMessage): CommentMessage => ({
    ...message,
    author: attribute(message.author),
    reactions: message.reactions.map((reaction) => {
      const author = attribute({
        id: reaction.authorId,
        name: reaction.authorName,
        color: self.color,
      });

      return { emoji: reaction.emoji, authorId: author.id, authorName: author.name };
    }),
  });

  return threads.map((thread) => {
    const attributed = mapThreadMessages(thread, attributeMessage);

    return thread.resolvedBy === undefined
      ? attributed
      : { ...attributed, resolvedBy: attribute(thread.resolvedBy) };
  });
}
