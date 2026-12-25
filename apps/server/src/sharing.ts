import { Effect, Layer } from "effect";
import { PrincipalId } from "@draftroom/core";
import * as Access from "./access.ts";
import type { MembersStore } from "./members.ts";
import type { RoomStore } from "./storage.ts";

/**
 * Create the sharing-backed `Access` service implementation.
 *
 * Resolution order:
 * 1. Team member session token (`member_sessions`) -> grants team role when the room belongs
 *    to the member's team, or falls back to view-only access if a valid public `shareToken`
 *    is also presented for an external room.
 * 2. Room share link token (`share_links`) -> grants anonymous `"viewer"` access only when the
 *    link matches `roomId`, is active/unexpired, and the room's `linkAccess` is `"anyone"`.
 * 3. Legacy direct room tokens (`room_tokens`) -> preserved for existing room databases and
 *    direct token workflows.
 */
export function makeSharingAccess(store: RoomStore, members: MembersStore): Access.Interface {
  const legacyAccess = Access.makeTokenAccess(store);

  const authorize = Effect.fn("Access.sharing.authorize")(function* (input: Access.AuthorizeInput) {
    const primaryToken = input.token ?? input.shareToken;

    if (primaryToken === undefined) {
      return yield* new Access.AccessDenied({
        code: "MissingCredentials",
        reason: "Missing room credentials",
      });
    }

    // 1. Try member session token first.
    const session = yield* members.lookupSession(primaryToken);

    if (session !== undefined) {
      if (session.status !== "active") {
        if (session.status === "revoked") {
          return yield* new Access.AccessDenied({
            code: "TokenRevoked",
            reason: "Your session has been revoked.",
          });
        }

        if (session.status === "expired") {
          return yield* new Access.AccessDenied({
            code: "TokenExpired",
            reason: "Your session has expired.",
          });
        }

        return yield* new Access.AccessDenied({
          code: "MemberRemoved",
          reason: "You are no longer a member of this team.",
        });
      }

      const roomSharing = yield* members.getRoomSharing(input.roomId);

      if (roomSharing !== undefined && roomSharing.teamId === session.member.teamId) {
        return {
          roomId: input.roomId,
          teamId: roomSharing.teamId,
          principalId: session.member.principalId,
          displayName: session.member.displayName,
          email: session.member.email,
          role: session.member.role,
          isAnonymous: false,
          expiresAt: session.expiresAt,
          authSource: {
            kind: "member",
            memberId: session.member.memberId,
            sessionHash: session.sessionHash,
          },
        } satisfies Access.AccessGrant;
      }

      // Signed-in member of a different team visiting a room via a public share link -> view-only!
      if (input.shareToken !== undefined) {
        const externalLink = yield* members.lookupShareLink(input.shareToken);

        if (externalLink !== undefined) {
          if (externalLink.roomId !== input.roomId) {
            return yield* new Access.AccessDenied({
              code: "WrongRoom",
              reason: "This share link does not match this document.",
            });
          }

          if (externalLink.status !== "active") {
            if (externalLink.status === "revoked") {
              return yield* new Access.AccessDenied({
                code: "TokenRevoked",
                reason: "This share link has been revoked.",
              });
            }

            return yield* new Access.AccessDenied({
              code: "TokenExpired",
              reason: "This share link has expired.",
            });
          }

          if (externalLink.linkAccess !== "anyone") {
            return yield* new Access.AccessDenied({
              code: "TeamOnly",
              reason: "Only team members can access this document.",
            });
          }

          const effectiveExpiresAt =
            externalLink.expiresAt !== null
              ? Math.min(session.expiresAt, externalLink.expiresAt)
              : session.expiresAt;

          return {
            roomId: input.roomId,
            teamId: externalLink.teamId,
            principalId: session.member.principalId,
            displayName: session.member.displayName,
            email: session.member.email,
            role: "viewer",
            isAnonymous: false,
            expiresAt: effectiveExpiresAt,
            authSource: { kind: "shareLink", linkId: externalLink.linkId },
          } satisfies Access.AccessGrant;
        }
      }

      return yield* new Access.AccessDenied({
        code: "TeamOnly",
        reason: "Only team members can access this document.",
      });
    }

    // 2. Try revocable room share link token.
    const link = yield* members.lookupShareLink(primaryToken);

    if (link !== undefined) {
      if (link.roomId !== input.roomId) {
        return yield* new Access.AccessDenied({
          code: "WrongRoom",
          reason: "This share link is for a different document.",
        });
      }

      if (link.status !== "active") {
        if (link.status === "revoked") {
          return yield* new Access.AccessDenied({
            code: "TokenRevoked",
            reason: "This share link has been revoked.",
          });
        }

        return yield* new Access.AccessDenied({
          code: "TokenExpired",
          reason: "This share link has expired.",
        });
      }

      if (link.linkAccess !== "anyone") {
        return yield* new Access.AccessDenied({
          code: "TeamOnly",
          reason: "Only team members can access this document.",
        });
      }

      const safeClientSuffix =
        input.clientId !== undefined && /^[A-Za-z0-9_.:-]+$/.test(input.clientId)
          ? input.clientId
          : link.linkId;

      const displayName =
        input.fallbackName !== undefined && input.fallbackName.trim().length > 0
          ? input.fallbackName.trim().slice(0, 80)
          : "Guest";

      return {
        roomId: input.roomId,
        teamId: link.teamId,
        principalId: PrincipalId.make("anon:" + safeClientSuffix),
        displayName,
        role: "viewer",
        isAnonymous: true,
        expiresAt: link.expiresAt,
        authSource: { kind: "shareLink", linkId: link.linkId },
      } satisfies Access.AccessGrant;
    }

    // 3. Fall back to legacy direct room tokens for pre-existing room databases.
    return yield* legacyAccess.authorize(input);
  });

  return Access.Service.of({
    authorize,
    issueToken: legacyAccess.issueToken,
    revokeToken: legacyAccess.revokeToken,
  });
}

/** Layer providing the sharing-backed `Access` service. */
export function sharingAccessLayer(
  store: RoomStore,
  members: MembersStore,
): Layer.Layer<Access.Service> {
  return Layer.succeed(Access.Service, makeSharingAccess(store, members));
}
