import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Match, Option, Predicate, Redacted, Schema } from "effect";
import {
  AccessRole,
  AgentCredentialId,
  canEditRole,
  canManageAccessRole,
  designSchema,
  EmailAddress,
  InvitationId,
  LinkAccess,
  MemberId,
  parseEmailAddress,
  RoomId,
  type PrincipalId,
  type ServerErrorCode,
  type TeamId,
} from "@draftroom/core";
import type * as Access from "./access.ts";
import { AgentCredentialRole, roleRank, type AgentCredentialsStore } from "./agent-credentials.ts";
import type { InvitationStore } from "./invitations.ts";
import type { MailSenderInterface } from "./mail-sink.ts";
import type { SignInCodes } from "./sign-in-codes.ts";
import type { ActiveShareLinkInfo, MembersStore } from "./members.ts";
import { clientAddress, type SlidingWindowLimiter } from "./rate-limit.ts";
import type { RoomStore } from "./storage.ts";

const decodeRoomId = Schema.decodeUnknownOption(RoomId);

const decodeMemberId = Schema.decodeUnknownOption(MemberId);

const decodeInvitationId = Schema.decodeUnknownOption(InvitationId);

const decodeAgentCredentialId = Schema.decodeUnknownOption(AgentCredentialId);

const CreateAgentCredentialBody = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isMaxLength(80)),
  role: AccessRole,
  expiresInMs: Schema.optionalKey(
    Schema.NullOr(
      Schema.Int.check(
        Schema.isGreaterThanOrEqualTo(1_000),
        Schema.isLessThanOrEqualTo(365 * 86_400_000),
      ),
    ),
  ),
});

const decodeCreateAgentCredentialBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(CreateAgentCredentialBody),
  { onExcessProperty: "error" },
);

const decodeAgentRole = Schema.decodeUnknownOption(AgentCredentialRole);

const CreateRoomBody = Schema.Struct({
  roomId: Schema.optionalKey(RoomId),
  design: Schema.optionalKey(designSchema),
  teamName: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(120))),
  ownerName: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(80))),
  ownerEmail: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(254))),
  linkAccess: Schema.optionalKey(LinkAccess),
  shareLinkExpiresInMs: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  ),
});

const PatchSharingBody = Schema.Struct({
  linkAccess: Schema.optionalKey(LinkAccess),
  rotateShareLink: Schema.optionalKey(Schema.Boolean),
  revokeShareLink: Schema.optionalKey(Schema.Boolean),
  shareLinkExpiresInMs: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  ),
});

const PatchMemberBody = Schema.Struct({
  role: AccessRole,
});

const CreateInvitationsBody = Schema.Struct({
  recipients: Schema.NonEmptyArray(
    Schema.Struct({
      email: Schema.NonEmptyString.check(Schema.isMaxLength(254)),
      displayName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(80))),
      role: AccessRole,
    }),
  ).check(Schema.isMaxLength(100)),
  expiresInMs: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1_000),
      Schema.isLessThanOrEqualTo(30 * 86_400_000),
    ),
  ),
  editorBaseUrl: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(512))),
});

const AcceptInvitationBody = Schema.Struct({
  displayName: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(80))),
});

const decodeCreateRoomBody = Schema.decodeUnknownOption(Schema.fromJsonString(CreateRoomBody), {
  onExcessProperty: "error",
});

const decodePatchSharingBody = Schema.decodeUnknownOption(Schema.fromJsonString(PatchSharingBody), {
  onExcessProperty: "error",
});

const decodePatchMemberBody = Schema.decodeUnknownOption(Schema.fromJsonString(PatchMemberBody), {
  onExcessProperty: "error",
});

const decodeCreateInvitationsBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(CreateInvitationsBody),
  { onExcessProperty: "error" },
);

const decodeAcceptInvitationBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(AcceptInvitationBody),
  { onExcessProperty: "error" },
);

/** Live WebSocket enforcement hooks invoked immediately after sharing/member commits. */
export interface LiveAccessEnforcer {
  readonly notifyMemberRoleChanged: (
    roomIds: readonly RoomId[],
    memberId: MemberId,
    role: AccessRole,
    reason: string,
  ) => void;
  readonly disconnectMember: (
    roomIds: readonly RoomId[],
    memberId: MemberId,
    code: ServerErrorCode,
    message: string,
    closeCode: number,
  ) => void;
  readonly disconnectShareLinks: (
    roomId: RoomId,
    linkIds: ReadonlySet<string>,
    code: ServerErrorCode,
    message: string,
    closeCode: number,
  ) => void;
  readonly disconnectAnonymousVisitors: (
    roomId: RoomId,
    code: ServerErrorCode,
    message: string,
    closeCode: number,
  ) => void;
  readonly disconnectSession: (
    sessionHash: string,
    code: ServerErrorCode,
    message: string,
    closeCode: number,
  ) => void;
  readonly disconnectAgentCredential: (credentialId: AgentCredentialId) => void;
  readonly disconnectMemberAgentCredentials: (memberId: MemberId) => void;
  readonly handleMemberRoleChangedForAgents: (memberId: MemberId, newRole: AccessRole) => void;
}

/** Shared runtime dependencies passed from `server.ts` into the sharing HTTP handler. */
export interface SharingHttpContext {
  readonly store: RoomStore;
  readonly access: Access.Interface;
  readonly members: MembersStore;
  readonly invitations: InvitationStore;
  readonly agentCredentials: AgentCredentialsStore;
  readonly signInCodes: SignInCodes;
  readonly mailSender: MailSenderInterface;
  readonly authLimiter: SlidingWindowLimiter;
  readonly inviteLimiter: SlidingWindowLimiter;
  readonly maxPayloadBytes: number;
  readonly publicUrl: string;
  readonly publicWsUrl: string;
  readonly trustProxy: boolean;
  readonly isLoopbackHost: boolean;
  readonly allowLoopbackCreate: boolean;
  readonly isOriginAllowed: (origin: string | undefined, hasBearerAuth: boolean) => boolean;
  readonly parseBearer: (header: string | undefined) => Redacted.Redacted | undefined;
  readonly readBody: (req: IncomingMessage, maxBytes: number) => Promise<string | null>;
  readonly enforcer: LiveAccessEnforcer;
}

const loopbackRemoteAddresses = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const loopbackOriginPattern = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

const wildcardHostnames = new Set(["0.0.0.0", "::", "[::]"]);

const loopbackHostnames = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function validateInvitePublicUrl(publicWsUrl: string, editorBaseUrl: string): string | null {
  try {
    const parsedWs = new URL(publicWsUrl);
    const parsedEditor = new URL(editorBaseUrl);
    const wsHost = parsedWs.hostname.toLowerCase();
    const editorHost = parsedEditor.hostname.toLowerCase();

    if (wildcardHostnames.has(wsHost) || wildcardHostnames.has(editorHost)) {
      return "Configure PUBLIC_URL before sending invitations. Wildcard bind addresses cannot be opened by recipients.";
    }

    if (loopbackHostnames.has(wsHost) && !loopbackHostnames.has(editorHost)) {
      return "Configure PUBLIC_URL before sending invitations from a non-loopback editor URL.";
    }

    return null;
  } catch {
    return "Invalid public server URL configuration.";
  }
}

function serializeActiveShareLink(
  link: ActiveShareLinkInfo | null,
  includeViewOnlyToken: boolean,
): Schema.Json {
  if (link === null) return null;

  return {
    linkId: link.linkId,
    ...(includeViewOnlyToken && link.token !== undefined && { token: Redacted.value(link.token) }),
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
  };
}

function safeDecodeUriSegment(raw: string | undefined): string | null {
  if (raw === undefined) return null;

  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function sendJsonResponse(res: ServerResponse, status: number, body: Schema.Json): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendRateLimited(res: ServerResponse, retryAfterMs: number): void {
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
  sendJsonResponse(res, 429, {
    error: "RateLimited",
    message: "Too many attempts. Please wait and try again.",
    retryAfterMs,
  });
}

function parseOptionalHeaderToken(
  req: IncomingMessage,
  headerName: string,
): Redacted.Redacted | undefined {
  const value = req.headers[headerName];

  if (!Predicate.isString(value)) return undefined;
  const trimmed = value.trim();

  return trimmed.length > 0 ? Redacted.make(trimmed) : undefined;
}

function accessDeniedHttpStatus(code: Access.AccessDeniedCode): number {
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

function resolveSafeEditorBaseUrl(
  candidate: string | undefined,
  req: IncomingMessage,
  ctx: SharingHttpContext,
): string | null {
  const chosen = candidate ?? req.headers.origin ?? "http://127.0.0.1:4175";

  try {
    const parsed = new URL(chosen);

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

    if (!ctx.isOriginAllowed(parsed.origin, false)) return null;

    return parsed.origin + parsed.pathname;
  } catch {
    return null;
  }
}

async function authorizeRoomHttp(
  req: IncomingMessage,
  res: ServerResponse,
  roomId: RoomId,
  ctx: SharingHttpContext,
): Promise<Access.AccessGrant | null> {
  const rateKey = clientAddress(req, ctx.trustProxy);
  const token = ctx.parseBearer(req.headers.authorization);
  const shareToken = parseOptionalHeaderToken(req, "x-draftroom-share-token");

  const result = await Effect.runPromise(
    ctx.access
      .authorize({
        roomId,
        token,
        ...(shareToken !== undefined && { shareToken }),
      })
      .pipe(
        Effect.match({
          onFailure: (error) => ({ ok: false as const, error }),
          onSuccess: (grant) => ({ ok: true as const, grant }),
        }),
      ),
  );

  if (!result.ok) {
    if (Predicate.isTagged(result.error, "AccessDenied")) {
      const decision = ctx.authLimiter.consume(rateKey);

      if (!decision.allowed) {
        sendRateLimited(res, decision.retryAfterMs);

        return null;
      }

      sendJsonResponse(res, accessDeniedHttpStatus(result.error.code), {
        error: result.error.code,
        message: result.error.reason,
      });

      return null;
    }

    sendJsonResponse(res, 500, { error: "InternalError", message: "Authorization check failed." });

    return null;
  }

  return result.grant;
}

/**
 * Handle self-hosted sharing, room creation, team member, and invitation HTTP endpoints.
 * Returns `true` if the request matched a sharing route (handled), or `false` to fall through
 * to sibling extension handlers such as `onHttpRequest` (e.g. canvas comments).
 */
export async function handleSharingHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  ctx: SharingHttpContext,
): Promise<boolean> {
  // GET /api/server-info — non-sensitive discovery for the Share dialog.
  if (req.method === "GET" && pathname === "/api/server-info") {
    const isLoopbackClient = loopbackRemoteAddresses.has(clientAddress(req, ctx.trustProxy));

    const canCreateWithoutAdminToken =
      ctx.allowLoopbackCreate && ctx.isLoopbackHost && isLoopbackClient;

    sendJsonResponse(res, 200, {
      ok: true,
      loopback: ctx.isLoopbackHost,
      requiresAdminTokenForCreate: !canCreateWithoutAdminToken,
      publicUrl: ctx.publicUrl,
      publicWsUrl: ctx.publicWsUrl,
    });

    return true;
  }

  // POST /api/rooms — protected by server admin credential or active team Admin session
  // (with optional opt-in loopback convenience for local-only servers).
  if (req.method === "POST" && pathname === "/api/rooms") {
    const rateKey = clientAddress(req, ctx.trustProxy);
    const token = ctx.parseBearer(req.headers.authorization);

    let existingAdminMember: { readonly teamId: TeamId; readonly principalId: PrincipalId } | null =
      null;

    let authorized = false;

    if (token !== undefined) {
      const isServerAdmin = await Effect.runPromise(ctx.members.verifyServerAdminCredential(token));

      if (isServerAdmin) {
        authorized = true;
      } else {
        const session = await Effect.runPromise(ctx.members.lookupSession(token));

        if (
          session !== undefined &&
          session.status === "active" &&
          canManageAccessRole(session.member.role)
        ) {
          authorized = true;
          existingAdminMember = {
            teamId: session.member.teamId,
            principalId: session.member.principalId,
          };
        }
      }
    } else {
      const origin = req.headers.origin;
      const isLoopbackClient = loopbackRemoteAddresses.has(rateKey);
      const isLoopbackOrigin = origin === undefined || loopbackOriginPattern.test(origin);

      if (ctx.allowLoopbackCreate && ctx.isLoopbackHost && isLoopbackClient && isLoopbackOrigin) {
        authorized = true;
      }
    }

    if (!authorized) {
      const decision = ctx.authLimiter.consume(rateKey);

      if (!decision.allowed) {
        sendRateLimited(res, decision.retryAfterMs);

        return true;
      }

      sendJsonResponse(res, 401, {
        error: "AdminCredentialsRequired",
        message: "Server admin credentials are required to create a shared room.",
      });

      return true;
    }

    const raw = await ctx.readBody(req, ctx.maxPayloadBytes);

    if (raw === null) {
      sendJsonResponse(res, 413, { error: "PayloadTooLarge" });

      return true;
    }

    let body: typeof CreateRoomBody.Type = {};

    if (raw.trim().length > 0) {
      const parsed = decodeCreateRoomBody(raw);

      if (Option.isNone(parsed)) {
        sendJsonResponse(res, 400, { error: "InvalidRoomPayload" });

        return true;
      }

      body = parsed.value;
    }

    const roomId = body.roomId ?? RoomId.make(randomBytes(12).toString("base64url"));
    const linkAccess = body.linkAccess ?? "team";

    const parsedOwnerEmail =
      body.ownerEmail !== undefined ? parseEmailAddress(body.ownerEmail) : null;

    if (body.ownerEmail !== undefined && parsedOwnerEmail === null) {
      sendJsonResponse(res, 400, {
        error: "InvalidOwnerEmail",
        message: "Owner email address is malformed.",
      });

      return true;
    }

    const ownerEmail = parsedOwnerEmail ?? EmailAddress.make("owner@example.test");
    const ownerName = body.ownerName ?? "Owner";
    const teamName = body.teamName ?? body.design?.name ?? "Draftroom Team";

    const created = await Effect.runPromise(
      Effect.gen(function* () {
        yield* ctx.store.createRoom(roomId, body.design);

        if (existingAdminMember !== null) {
          const shareLink = yield* ctx.members.attachRoomToTeam({
            roomId,
            teamId: existingAdminMember.teamId,
            linkAccess,
            createdBy: existingAdminMember.principalId,
            ...(body.shareLinkExpiresInMs !== undefined && {
              shareLinkExpiresInMs: body.shareLinkExpiresInMs,
            }),
          });

          return {
            roomId,
            teamId: existingAdminMember.teamId,
            linkAccess,
            shareLink: {
              linkId: shareLink.linkId,
              token: Redacted.value(shareLink.shareToken),
              createdAt: shareLink.createdAt,
              expiresAt: shareLink.expiresAt,
            },
          };
        }

        const teamOwner = yield* ctx.members.createTeamWithOwner({
          teamName,
          ownerEmail,
          ownerName,
        });

        const shareLink = yield* ctx.members.attachRoomToTeam({
          roomId,
          teamId: teamOwner.teamId,
          linkAccess,
          createdBy: teamOwner.member.principalId,
          ...(body.shareLinkExpiresInMs !== undefined && {
            shareLinkExpiresInMs: body.shareLinkExpiresInMs,
          }),
        });

        return {
          roomId,
          teamId: teamOwner.teamId,
          linkAccess,
          shareLink: {
            linkId: shareLink.linkId,
            token: Redacted.value(shareLink.shareToken),
            createdAt: shareLink.createdAt,
            expiresAt: shareLink.expiresAt,
          },
          sessionToken: Redacted.value(teamOwner.sessionToken),
          member: {
            memberId: teamOwner.member.memberId,
            principalId: teamOwner.member.principalId,
            email: teamOwner.member.email,
            displayName: teamOwner.member.displayName,
            role: teamOwner.member.role,
          },
        };
      }),
    );

    sendJsonResponse(res, 201, created);

    return true;
  }

  // POST /api/invitations/inspect — read-only preview without consuming the one-time token.
  if (req.method === "POST" && pathname === "/api/invitations/inspect") {
    const rateKey = clientAddress(req, ctx.trustProxy);
    const token = ctx.parseBearer(req.headers.authorization);

    if (token === undefined) {
      const decision = ctx.authLimiter.consume(rateKey);

      if (!decision.allowed) {
        sendRateLimited(res, decision.retryAfterMs);

        return true;
      }

      sendJsonResponse(res, 401, {
        error: "InvalidInvitation",
        message: "Missing invitation token.",
      });

      return true;
    }

    const result = await Effect.runPromise(
      ctx.invitations.inspectInvitation(token).pipe(
        Effect.match({
          onFailure: (error) => ({ ok: false as const, error }),
          onSuccess: (preview) => ({ ok: true as const, preview }),
        }),
      ),
    );

    if (!result.ok) {
      if (Predicate.isTagged(result.error, "InvalidInvitation")) {
        const decision = ctx.authLimiter.consume(rateKey);

        if (!decision.allowed) {
          sendRateLimited(res, decision.retryAfterMs);

          return true;
        }
      }

      const mapped = Match.value(result.error).pipe(
        Match.tagsExhaustive({
          InvalidInvitation: (err) => ({
            status: 401,
            error: "InvalidInvitation",
            message: err.reason,
          }),
          InvitationAlreadyUsed: () => ({
            status: 410,
            error: "InvitationAlreadyUsed",
            message: "This invitation has already been used.",
          }),
          InvitationRevoked: () => ({
            status: 410,
            error: "InvitationRevoked",
            message: "This invitation has been revoked.",
          }),
          InvitationExpired: () => ({
            status: 410,
            error: "InvitationExpired",
            message: "This invitation has expired.",
          }),
          StorageError: () => ({
            status: 500,
            error: "InternalError",
            message: "Could not inspect invitation.",
          }),
        }),
      );

      sendJsonResponse(res, mapped.status, { error: mapped.error, message: mapped.message });

      return true;
    }

    sendJsonResponse(res, 200, { ...result.preview });

    return true;
  }

  // POST /api/invitations/accept — atomic one-time redemption creating a member session.
  if (req.method === "POST" && pathname === "/api/invitations/accept") {
    const rateKey = clientAddress(req, ctx.trustProxy);
    const token = ctx.parseBearer(req.headers.authorization);

    if (token === undefined) {
      const decision = ctx.authLimiter.consume(rateKey);

      if (!decision.allowed) {
        sendRateLimited(res, decision.retryAfterMs);

        return true;
      }

      sendJsonResponse(res, 401, {
        error: "InvalidInvitation",
        message: "Missing invitation token.",
      });

      return true;
    }

    const raw = await ctx.readBody(req, 16 * 1024);

    if (raw === null) {
      sendJsonResponse(res, 413, { error: "PayloadTooLarge" });

      return true;
    }

    let displayName: string | undefined;

    if (raw.trim().length > 0) {
      const parsed = decodeAcceptInvitationBody(raw);

      if (Option.isNone(parsed)) {
        sendJsonResponse(res, 400, { error: "InvalidAcceptPayload" });

        return true;
      }

      displayName = parsed.value.displayName;
    }

    const result = await Effect.runPromise(
      ctx.invitations
        .acceptInvitation(token, displayName !== undefined ? { displayName } : undefined)
        .pipe(
          Effect.match({
            onFailure: (error) => ({ ok: false as const, error }),
            onSuccess: (accepted) => ({ ok: true as const, accepted }),
          }),
        ),
    );

    if (!result.ok) {
      if (Predicate.isTagged(result.error, "InvalidInvitation")) {
        const decision = ctx.authLimiter.consume(rateKey);

        if (!decision.allowed) {
          sendRateLimited(res, decision.retryAfterMs);

          return true;
        }
      }

      const mapped = Match.value(result.error).pipe(
        Match.tagsExhaustive({
          InvalidInvitation: (err) => ({
            status: 401,
            error: "InvalidInvitation",
            message: err.reason,
          }),
          InvitationAlreadyUsed: () => ({
            status: 410,
            error: "InvitationAlreadyUsed",
            message: "This invitation has already been used.",
          }),
          InvitationRevoked: () => ({
            status: 410,
            error: "InvitationRevoked",
            message: "This invitation has been revoked.",
          }),
          InvitationExpired: () => ({
            status: 410,
            error: "InvitationExpired",
            message: "This invitation has expired.",
          }),
          StorageError: () => ({
            status: 500,
            error: "InternalError",
            message: "Could not accept invitation.",
          }),
        }),
      );

      sendJsonResponse(res, mapped.status, { error: mapped.error, message: mapped.message });

      return true;
    }

    sendJsonResponse(res, 200, {
      invitationId: result.accepted.invitationId,
      teamId: result.accepted.teamId,
      teamName: result.accepted.teamName,
      roomId: result.accepted.roomId,
      sessionToken: Redacted.value(result.accepted.sessionToken),
      member: {
        memberId: result.accepted.member.memberId,
        principalId: result.accepted.member.principalId,
        email: result.accepted.member.email,
        displayName: result.accepted.member.displayName,
        role: result.accepted.member.role,
      },
    });

    return true;
  }

  // POST /api/sessions/logout — revoke the caller's own member session.
  if (req.method === "POST" && pathname === "/api/sessions/logout") {
    const token = ctx.parseBearer(req.headers.authorization);

    if (token === undefined) {
      sendJsonResponse(res, 401, { error: "MissingCredentials" });

      return true;
    }

    const revoked = await Effect.runPromise(ctx.members.revokeSession(token));

    if (revoked.revoked) {
      ctx.enforcer.disconnectSession(
        revoked.sessionHash,
        "AccessRevoked",
        "You signed out of this session.",
        4401,
      );
    }

    sendJsonResponse(res, 200, { ok: true, revoked: revoked.revoked });

    return true;
  }

  // Room-scoped sharing routes: /api/rooms/:roomId/...
  const roomMatch = /^\/api\/rooms\/([^/]+)\/(.+)$/.exec(pathname);

  if (roomMatch === null) return false;

  const rawRoomId = safeDecodeUriSegment(roomMatch[1]);

  if (rawRoomId === null) {
    sendJsonResponse(res, 400, {
      error: "InvalidPathEncoding",
      message: "Malformed percent-encoding in URL path.",
    });

    return true;
  }

  const subpath = roomMatch[2] ?? "";
  const parsedRoomId = decodeRoomId(rawRoomId);

  if (Option.isNone(parsedRoomId)) return false;
  const roomId = parsedRoomId.value;

  // Only claim paths we own so sibling modules (e.g. /api/rooms/:id/comments) fall through cleanly.
  const isSharingPath = subpath === "sharing";
  const memberMatch = /^members\/([^/]+)$/.exec(subpath);
  const isInvitationsRoot = subpath === "invitations";
  const invitationItemMatch = /^invitations\/([^/]+)$/.exec(subpath);
  const isAgentCredentialsRoot = subpath === "agent-credentials";
  const agentCredentialItemMatch = /^agent-credentials\/([^/]+)$/.exec(subpath);

  if (
    !isSharingPath &&
    memberMatch === null &&
    !isInvitationsRoot &&
    invitationItemMatch === null &&
    !isAgentCredentialsRoot &&
    agentCredentialItemMatch === null
  ) {
    return false;
  }

  const grant = await authorizeRoomHttp(req, res, roomId, ctx);

  if (grant === null) return true;

  const sharing = await Effect.runPromise(ctx.members.getRoomSharing(roomId));

  // GET /api/rooms/:roomId/sharing
  if (isSharingPath && req.method === "GET") {
    if (sharing === undefined) {
      sendJsonResponse(res, 200, {
        roomId,
        teamId: null,
        teamName: null,
        linkAccess: "team",
        publicWsUrl: ctx.publicWsUrl,
        activeShareLink: null,
        currentUser: {
          principalId: grant.principalId,
          displayName: grant.displayName,
          role: grant.role,
          isAnonymous: grant.isAnonymous,
          ...(grant.email !== undefined && { email: grant.email }),
        },
        members: [],
        invitations: [],
      });

      return true;
    }

    // Never expose team member email addresses to anonymous/outside visitors.
    const isTeamMember = grant.authSource.kind === "member" && grant.teamId === sharing.teamId;

    const members = isTeamMember
      ? await Effect.runPromise(ctx.members.listTeamMembers(sharing.teamId))
      : [];

    const invitations =
      isTeamMember && canManageAccessRole(grant.role)
        ? await Effect.runPromise(ctx.invitations.listPendingInvitations(sharing.teamId))
        : [];

    sendJsonResponse(res, 200, {
      roomId: sharing.roomId,
      teamId: sharing.teamId,
      teamName: sharing.teamName,
      linkAccess: sharing.linkAccess,
      publicWsUrl: ctx.publicWsUrl,
      activeShareLink: serializeActiveShareLink(
        sharing.activeShareLink,
        isTeamMember && sharing.linkAccess === "anyone",
      ),
      currentUser: {
        principalId: grant.principalId,
        displayName: grant.displayName,
        role: grant.role,
        isAnonymous: grant.isAnonymous,
        ...(grant.email !== undefined && { email: grant.email }),
      },
      members: members.map((member) => ({
        memberId: member.memberId,
        principalId: member.principalId,
        email: member.email,
        displayName: member.displayName,
        role: member.role,
      })),
      invitations: invitations.map((item) => ({
        invitationId: item.invitationId,
        teamId: item.teamId,
        roomId: item.roomId,
        email: item.email,
        displayName: item.displayName,
        role: item.role,
        status: item.status,
        createdAt: item.createdAt,
        expiresAt: item.expiresAt,
      })),
    });

    return true;
  }

  // Agent credentials routes: /api/rooms/:roomId/agent-credentials[/:credentialId]
  // Editors and Admins may list and create credentials (with role <= their own).
  // Every member may see and revoke their own, so a downgraded Editor can still stop their agents.
  if (isAgentCredentialsRoot || agentCredentialItemMatch !== null) {
    if (
      sharing === undefined ||
      grant.authSource.kind !== "member" ||
      grant.teamId !== sharing.teamId ||
      (req.method === "POST" && !canEditRole(grant.role))
    ) {
      sendJsonResponse(res, 403, {
        error: "EditorRequired",
        message: "Only team Editors and Admins can manage agent credentials for this document.",
      });

      return true;
    }

    const callerMemberId = grant.authSource.memberId;
    const callerIsAdmin = canManageAccessRole(grant.role);
    const mcpUrl = ctx.publicUrl.replace(/\/+$/, "") + "/mcp";

    // GET /api/rooms/:roomId/agent-credentials
    if (isAgentCredentialsRoot && req.method === "GET") {
      const all = await Effect.runPromise(ctx.agentCredentials.listRoomCredentials(roomId));

      const credentials = canEditRole(grant.role)
        ? all
        : all.filter((item) => item.createdByMemberId === callerMemberId);

      sendJsonResponse(res, 200, {
        roomId,
        mcpUrl,
        credentials: credentials.map((item) => ({
          credentialId: item.credentialId,
          roomId: item.roomId,
          name: item.name,
          role: item.role,
          grantedRole: item.grantedRole,
          createdByMemberId: item.createdByMemberId,
          createdByName: item.createdByName,
          createdAt: item.createdAt,
          expiresAt: item.expiresAt,
          lastUsedAt: item.lastUsedAt,
          revokedAt: item.revokedAt,
          status: item.status,
          canRevoke: callerIsAdmin || item.createdByMemberId === callerMemberId,
        })),
      });

      return true;
    }

    // POST /api/rooms/:roomId/agent-credentials
    if (isAgentCredentialsRoot && req.method === "POST") {
      const raw = await ctx.readBody(req, 16 * 1024);

      if (raw === null) {
        sendJsonResponse(res, 413, { error: "PayloadTooLarge" });

        return true;
      }

      const parsed = decodeCreateAgentCredentialBody(raw);

      if (Option.isNone(parsed)) {
        sendJsonResponse(res, 400, {
          error: "InvalidAgentCredentialPayload",
          message: "Provide a non-empty name, valid role, and optional expiry.",
        });

        return true;
      }

      const cleanName = parsed.value.name.trim();

      if (cleanName.length === 0) {
        sendJsonResponse(res, 400, {
          error: "InvalidAgentCredentialPayload",
          message: "Agent credential name cannot be blank.",
        });

        return true;
      }

      const agentRole = decodeAgentRole(parsed.value.role);

      if (Option.isNone(agentRole)) {
        sendJsonResponse(res, 403, {
          error: "RoleNotAllowed",
          message: "Agent credentials may only be granted Viewer or Editor access.",
        });

        return true;
      }

      if (roleRank(agentRole.value) > roleRank(grant.role)) {
        sendJsonResponse(res, 403, {
          error: "RoleExceedsCaller",
          message: "You cannot create an agent credential with a role higher than your own.",
        });

        return true;
      }

      const created = await Effect.runPromise(
        ctx.agentCredentials.createCredential({
          roomId,
          teamId: sharing.teamId,
          name: cleanName,
          role: agentRole.value,
          createdByMemberId: callerMemberId,
          ...(parsed.value.expiresInMs !== undefined && { expiresInMs: parsed.value.expiresInMs }),
        }),
      );

      sendJsonResponse(res, 201, {
        mcpUrl,
        token: Redacted.value(created.token),
        credential: {
          credentialId: created.credential.credentialId,
          roomId: created.credential.roomId,
          name: created.credential.name,
          role: created.credential.role,
          grantedRole: created.credential.grantedRole,
          createdByMemberId: created.credential.createdByMemberId,
          createdByName: created.credential.createdByName,
          createdAt: created.credential.createdAt,
          expiresAt: created.credential.expiresAt,
          lastUsedAt: created.credential.lastUsedAt,
          revokedAt: created.credential.revokedAt,
          status: created.credential.status,
          canRevoke: true,
        },
      });

      return true;
    }

    // POST /api/rooms/:roomId/agent-credentials/sign-in-code
    if (agentCredentialItemMatch?.[1] === "sign-in-code" && req.method === "POST") {
      const sessionToken = ctx.parseBearer(req.headers.authorization);

      if (sessionToken === undefined) {
        sendJsonResponse(res, 401, { error: "Unauthorized" });

        return true;
      }

      const issued = ctx.signInCodes.issue({ memberId: callerMemberId, sessionToken, roomId });
      sendJsonResponse(res, 201, {
        code: Redacted.value(issued.code),
        expiresAt: issued.expiresAt,
      });

      return true;
    }

    // DELETE /api/rooms/:roomId/agent-credentials/:credentialId
    if (agentCredentialItemMatch !== null && req.method === "DELETE") {
      const decodedSegment = safeDecodeUriSegment(agentCredentialItemMatch[1]);

      const parsedCredId =
        decodedSegment !== null ? decodeAgentCredentialId(decodedSegment) : Option.none();

      if (Option.isNone(parsedCredId)) {
        sendJsonResponse(res, 400, { error: "InvalidCredentialId" });

        return true;
      }

      const meta = await Effect.runPromise(
        ctx.agentCredentials.getCredentialMeta(roomId, parsedCredId.value),
      );

      if (meta === undefined) {
        sendJsonResponse(res, 404, {
          error: "CredentialNotFound",
          message: "Agent credential not found.",
        });

        return true;
      }

      if (!callerIsAdmin && meta.createdByMemberId !== callerMemberId) {
        sendJsonResponse(res, 403, {
          error: "Forbidden",
          message: "You can only revoke agent credentials you created unless you are an Admin.",
        });

        return true;
      }

      await Effect.runPromise(ctx.agentCredentials.revokeCredential(roomId, parsedCredId.value));

      ctx.enforcer.disconnectAgentCredential(parsedCredId.value);
      sendJsonResponse(res, 200, { ok: true, credentialId: parsedCredId.value });

      return true;
    }

    sendJsonResponse(res, 405, { error: "MethodNotAllowed" });

    return true;
  }

  // All mutating sharing/member/invitation routes require team Admin role.
  if (
    sharing === undefined ||
    grant.authSource.kind !== "member" ||
    grant.teamId !== sharing.teamId ||
    !canManageAccessRole(grant.role)
  ) {
    sendJsonResponse(res, 403, {
      error: "AdminRequired",
      message: "Only team Admins can change sharing settings, roles, or invitations.",
    });

    return true;
  }

  // PATCH /api/rooms/:roomId/sharing
  if (isSharingPath && req.method === "PATCH") {
    const raw = await ctx.readBody(req, 16 * 1024);

    if (raw === null) {
      sendJsonResponse(res, 413, { error: "PayloadTooLarge" });

      return true;
    }

    const parsed = decodePatchSharingBody(raw);

    if (Option.isNone(parsed)) {
      sendJsonResponse(res, 400, { error: "InvalidSharingPayload" });

      return true;
    }

    const body = parsed.value;
    let nextLinkAccess = sharing.linkAccess;

    let newShareLink: {
      readonly linkId: string;
      readonly token: string;
      readonly createdAt: number;
      readonly expiresAt: number | null;
    } | null = null;

    if (body.linkAccess !== undefined) {
      const updated = await Effect.runPromise(
        ctx.members.updateRoomLinkAccess({
          roomId,
          linkAccess: body.linkAccess,
          actor: grant.principalId,
        }),
      );

      nextLinkAccess = updated.linkAccess;

      if (updated.createdShareLink !== null) {
        newShareLink = {
          linkId: updated.createdShareLink.linkId,
          token: Redacted.value(updated.createdShareLink.token),
          createdAt: updated.createdShareLink.createdAt,
          expiresAt: updated.createdShareLink.expiresAt,
        };
      }

      if (body.linkAccess === "team") {
        ctx.enforcer.disconnectAnonymousVisitors(
          roomId,
          "TeamOnly",
          "Access was restricted to team members only.",
          4403,
        );
      }
    }

    if (body.revokeShareLink === true) {
      const revokedIds = await Effect.runPromise(ctx.members.revokeShareLinks(roomId));

      if (revokedIds.length > 0) {
        ctx.enforcer.disconnectShareLinks(
          roomId,
          new Set(revokedIds),
          "LinkRevoked",
          "This share link has been revoked.",
          4401,
        );
      }
    } else if (body.rotateShareLink === true) {
      const rotated = await Effect.runPromise(
        ctx.members.rotateShareLink({
          roomId,
          actor: grant.principalId,
          ...(body.shareLinkExpiresInMs !== undefined && {
            expiresInMs: body.shareLinkExpiresInMs,
          }),
        }),
      );

      if (rotated.revokedLinkIds.length > 0) {
        ctx.enforcer.disconnectShareLinks(
          roomId,
          new Set(rotated.revokedLinkIds),
          "LinkRevoked",
          "This share link has been revoked.",
          4401,
        );
      }

      newShareLink = {
        linkId: rotated.linkId,
        token: Redacted.value(rotated.token),
        createdAt: rotated.createdAt,
        expiresAt: rotated.expiresAt,
      };
    }

    const refreshed = await Effect.runPromise(ctx.members.getRoomSharing(roomId));

    const activeLink = refreshed?.activeShareLink ?? null;
    const effectiveLinkAccess = refreshed?.linkAccess ?? nextLinkAccess;

    sendJsonResponse(res, 200, {
      roomId,
      linkAccess: effectiveLinkAccess,
      activeShareLink: serializeActiveShareLink(activeLink, effectiveLinkAccess === "anyone"),
      ...(newShareLink !== null && { shareLink: newShareLink }),
    });

    return true;
  }

  // PATCH /api/rooms/:roomId/members/:memberId
  if (memberMatch !== null && req.method === "PATCH") {
    const decodedMemberSegment = safeDecodeUriSegment(memberMatch[1]);

    const parsedMemberId =
      decodedMemberSegment !== null ? decodeMemberId(decodedMemberSegment) : Option.none();

    if (Option.isNone(parsedMemberId)) {
      sendJsonResponse(res, 400, { error: "InvalidMemberId" });

      return true;
    }

    const raw = await ctx.readBody(req, 16 * 1024);

    if (raw === null) {
      sendJsonResponse(res, 413, { error: "PayloadTooLarge" });

      return true;
    }

    const parsed = decodePatchMemberBody(raw);

    if (Option.isNone(parsed)) {
      sendJsonResponse(res, 400, { error: "InvalidMemberPayload" });

      return true;
    }

    const updated = await Effect.runPromise(
      ctx.members
        .updateMemberRole({
          teamId: sharing.teamId,
          memberId: parsedMemberId.value,
          role: parsed.value.role,
        })
        .pipe(
          Effect.match({
            onFailure: (error) => ({ ok: false as const, error }),
            onSuccess: (member) => ({ ok: true as const, member }),
          }),
        ),
    );

    if (!updated.ok) {
      const mapped = Match.value(updated.error).pipe(
        Match.tagsExhaustive({
          MemberNotFound: () => ({
            status: 404,
            error: "MemberNotFound",
            message: "Team member not found.",
          }),
          LastAdminRequired: () => ({
            status: 409,
            error: "LastAdminRequired",
            message: "A team must keep at least one Admin.",
          }),
          StorageError: () => ({
            status: 500,
            error: "InternalError",
            message: "Could not update member role.",
          }),
        }),
      );

      sendJsonResponse(res, mapped.status, { error: mapped.error, message: mapped.message });

      return true;
    }

    if (!canManageAccessRole(updated.member.role)) {
      await Effect.runPromise(
        ctx.invitations.revokePendingInvitationsByActor({
          teamId: sharing.teamId,
          invitedBy: updated.member.principalId,
        }),
      );
    }

    const teamRooms = await Effect.runPromise(ctx.members.listTeamRooms(sharing.teamId));

    const roleLabel = Match.value(updated.member.role).pipe(
      Match.when("admin", () => "Admin"),
      Match.when("editor", () => "Editor"),
      Match.when("viewer", () => "Viewer"),
      Match.exhaustive,
    );

    ctx.enforcer.notifyMemberRoleChanged(
      teamRooms,
      updated.member.memberId,
      updated.member.role,
      "Your role was changed to " + roleLabel + ".",
    );

    ctx.enforcer.handleMemberRoleChangedForAgents(updated.member.memberId, updated.member.role);

    sendJsonResponse(res, 200, {
      member: {
        memberId: updated.member.memberId,
        principalId: updated.member.principalId,
        email: updated.member.email,
        displayName: updated.member.displayName,
        role: updated.member.role,
      },
    });

    return true;
  }

  // DELETE /api/rooms/:roomId/members/:memberId
  if (memberMatch !== null && req.method === "DELETE") {
    const decodedMemberSegment = safeDecodeUriSegment(memberMatch[1]);

    const parsedMemberId =
      decodedMemberSegment !== null ? decodeMemberId(decodedMemberSegment) : Option.none();

    if (Option.isNone(parsedMemberId)) {
      sendJsonResponse(res, 400, { error: "InvalidMemberId" });

      return true;
    }

    const removed = await Effect.runPromise(
      ctx.members
        .removeMember({
          teamId: sharing.teamId,
          memberId: parsedMemberId.value,
        })
        .pipe(
          Effect.match({
            onFailure: (error) => ({ ok: false as const, error }),
            onSuccess: (value) => ({ ok: true as const, value }),
          }),
        ),
    );

    if (!removed.ok) {
      const mapped = Match.value(removed.error).pipe(
        Match.tagsExhaustive({
          MemberNotFound: () => ({
            status: 404,
            error: "MemberNotFound",
            message: "Team member not found.",
          }),
          LastAdminRequired: () => ({
            status: 409,
            error: "LastAdminRequired",
            message: "A team must keep at least one Admin.",
          }),
          StorageError: () => ({
            status: 500,
            error: "InternalError",
            message: "Could not remove member.",
          }),
        }),
      );

      sendJsonResponse(res, mapped.status, { error: mapped.error, message: mapped.message });

      return true;
    }

    await Effect.runPromise(
      ctx.invitations.revokePendingInvitationsByActor({
        teamId: sharing.teamId,
        invitedBy: removed.value.principalId,
      }),
    );

    const teamRooms = await Effect.runPromise(ctx.members.listTeamRooms(sharing.teamId));

    await Effect.runPromise(ctx.agentCredentials.revokeMemberCredentials(removed.value.memberId));

    ctx.enforcer.disconnectMember(
      teamRooms,
      removed.value.memberId,
      "AccessRevoked",
      "You were removed from this team.",
      4403,
    );

    ctx.enforcer.disconnectMemberAgentCredentials(removed.value.memberId);

    sendJsonResponse(res, 200, { ok: true, memberId: removed.value.memberId });

    return true;
  }

  // POST /api/rooms/:roomId/invitations
  if (isInvitationsRoot && req.method === "POST") {
    const raw = await ctx.readBody(req, 64 * 1024);

    if (raw === null) {
      sendJsonResponse(res, 413, { error: "PayloadTooLarge" });

      return true;
    }

    const parsed = decodeCreateInvitationsBody(raw);

    if (Option.isNone(parsed)) {
      sendJsonResponse(res, 400, {
        error: "InvalidInvitationsPayload",
        message: "Provide 1 to 100 invitation recipients with valid roles.",
      });

      return true;
    }

    const inviteRateKey = clientAddress(req, ctx.trustProxy) + ":" + sharing.teamId;
    const rateDecision = ctx.inviteLimiter.consume(inviteRateKey, parsed.value.recipients.length);

    if (!rateDecision.allowed) {
      sendRateLimited(res, rateDecision.retryAfterMs);

      return true;
    }

    const editorBaseUrl = resolveSafeEditorBaseUrl(parsed.value.editorBaseUrl, req, ctx);

    if (editorBaseUrl === null) {
      sendJsonResponse(res, 400, {
        error: "InvalidEditorBaseUrl",
        message: "Editor URL must match an allowed origin.",
      });

      return true;
    }

    const publicUrlError = validateInvitePublicUrl(ctx.publicWsUrl, editorBaseUrl);

    if (publicUrlError !== null) {
      sendJsonResponse(res, 400, {
        error: "InvalidPublicUrl",
        message: publicUrlError,
      });

      return true;
    }

    const normalizedRecipients: {
      readonly email: EmailAddress;
      readonly displayName?: string;
      readonly role: AccessRole;
    }[] = [];

    for (const item of parsed.value.recipients) {
      const email = parseEmailAddress(item.email);

      if (email === null) {
        sendJsonResponse(res, 400, {
          error: "InvalidRecipientEmail",
          message: "Malformed email address: " + item.email,
        });

        return true;
      }

      normalizedRecipients.push(
        item.displayName !== undefined
          ? { email, displayName: item.displayName, role: item.role }
          : { email, role: item.role },
      );
    }

    const outcome = await Effect.runPromise(
      ctx.invitations.createInvitations({
        teamId: sharing.teamId,
        roomId,
        invitedBy: grant.principalId,
        recipients: normalizedRecipients,
        ...(parsed.value.expiresInMs !== undefined && { expiresInMs: parsed.value.expiresInMs }),
        editorBaseUrl,
        wsUrl: ctx.publicWsUrl,
        mailSender: ctx.mailSender,
      }),
    );

    sendJsonResponse(res, 201, {
      created: outcome.created.map((item) => ({
        invitationId: item.invitationId,
        teamId: item.teamId,
        roomId: item.roomId,
        email: item.email,
        displayName: item.displayName,
        role: item.role,
        status: item.status,
        createdAt: item.createdAt,
        expiresAt: item.expiresAt,
      })),
      skipped: outcome.skipped.map((item) => ({
        email: item.email,
        reason: item.reason,
      })),
      deliveryFailures: outcome.deliveryFailures.map((item) => ({
        email: item.email,
        reason: item.reason,
      })),
    });

    return true;
  }

  // DELETE /api/rooms/:roomId/invitations/:invitationId
  if (invitationItemMatch !== null && req.method === "DELETE") {
    const decodedInvSegment = safeDecodeUriSegment(invitationItemMatch[1]);

    const parsedInvId =
      decodedInvSegment !== null ? decodeInvitationId(decodedInvSegment) : Option.none();

    if (Option.isNone(parsedInvId)) {
      sendJsonResponse(res, 400, { error: "InvalidInvitationId" });

      return true;
    }

    const result = await Effect.runPromise(
      ctx.invitations
        .revokeInvitation({
          teamId: sharing.teamId,
          invitationId: parsedInvId.value,
        })
        .pipe(
          Effect.match({
            onFailure: (error) => ({ ok: false as const, error }),
            onSuccess: () => ({ ok: true as const }),
          }),
        ),
    );

    if (!result.ok) {
      const status = Predicate.isTagged(result.error, "InvitationNotFound") ? 404 : 500;

      sendJsonResponse(res, status, {
        error: Predicate.isTagged(result.error, "InvitationNotFound")
          ? "InvitationNotFound"
          : "InternalError",
        message: Predicate.isTagged(result.error, "InvitationNotFound")
          ? "Pending invitation not found."
          : "Could not revoke invitation.",
      });

      return true;
    }

    sendJsonResponse(res, 200, { ok: true, invitationId: parsedInvId.value });

    return true;
  }

  sendJsonResponse(res, 405, { error: "MethodNotAllowed" });

  return true;
}
