import { Effect, Option, Redacted, Schema } from "effect";
import {
  AccessRole,
  AgentCredentialId,
  EmailAddress,
  InvitationId,
  LinkAccess,
  MemberId,
  PrincipalId,
  RoomId,
  ShareLinkId,
  TeamId,
  type DesignFile,
  type CommentMessage,
  type CommentThread,
  mapThreadMessages,
} from "@draftroom/core";
import { INSECURE_SERVER_MESSAGE, isAllowedServerTransport } from "./collab-config.ts";

const SESSIONS_STORAGE_KEY = "draftroom.collab.sessions.v1";

const SHARE_LINKS_STORAGE_KEY = "draftroom.collab.shareLinks.v1";

const TAB_AUTH_STORAGE_KEY = "draftroom.collab.tabAuth.v1";

/** Servers known for each room ID when offline edits were first saved with their server. */
const LEGACY_ROOMS_STORAGE_KEY = "draftroom.collab.legacyRooms.v1";

/** Typed HTTP error returned by the collaboration server's sharing and invitation endpoints. */
export class ShareApiError extends Schema.TaggedError<
  ShareApiError,
  { readonly brand: unique symbol }
>()("ShareApiError", {
  status: Schema.Int,
  code: Schema.String,
  message: Schema.String,
}) {}

/** Persisted team member session stored per collaboration server origin in `localStorage`. */
const StoredMemberSessionSchema = Schema.Struct({
  sessionToken: Schema.NonEmptyString,
  memberId: MemberId,
  principalId: PrincipalId,
  email: EmailAddress,
  displayName: Schema.NonEmptyString,
  role: AccessRole,
  teamId: TeamId,
});

const StoredSessionMapSchema = Schema.Record(Schema.String, StoredMemberSessionSchema);

const decodeStoredSessionMap = Schema.decodeUnknownOption(
  Schema.fromJsonString(StoredSessionMapSchema),
);

const StoredShareLinkMapSchema = Schema.Record(Schema.String, Schema.NonEmptyString);

const decodeStoredShareLinkMap = Schema.decodeUnknownOption(
  Schema.fromJsonString(StoredShareLinkMapSchema),
);

const StoredTabRoomAuthSchema = Schema.Struct({
  httpOrigin: Schema.NonEmptyString,
  roomId: RoomId,
  token: Schema.optionalKey(Schema.NonEmptyString),
  tokenKind: Schema.optionalKey(Schema.Literals(["member", "share", "link"])),
  shareToken: Schema.optionalKey(Schema.NonEmptyString),
  fromMember: Schema.optionalKey(Schema.Literal(true)),
});

const StoredTabRoomAuthMapSchema = Schema.Record(Schema.String, StoredTabRoomAuthSchema);

const decodeStoredTabRoomAuthMap = Schema.decodeUnknownOption(
  Schema.fromJsonString(StoredTabRoomAuthMapSchema),
);

const decodeLegacyRooms = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Array(Schema.String))),
);

/** Decoded per-tab desktop room auth record with secrets wrapped in `Redacted`. */
export interface SavedTabRoomAuth {
  readonly token?: Redacted.Redacted;
  readonly tokenKind?: "member" | "share" | "link";
  readonly shareToken?: Redacted.Redacted;
  readonly fromMember?: true;
}

/** Decoded saved team member session with secret token wrapped in `Redacted`. */
export interface SavedMemberSession {
  readonly sessionToken: Redacted.Redacted;
  readonly memberId: MemberId;
  readonly principalId: PrincipalId;
  readonly email: EmailAddress;
  readonly displayName: string;
  readonly role: AccessRole;
  readonly teamId: TeamId;
}

const ErrorBodySchema = Schema.Struct({
  error: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
});

const decodeErrorBody = Schema.decodeUnknownOption(ErrorBodySchema);

const ServerInfoResponseSchema = Schema.Struct({
  ok: Schema.Boolean,
  loopback: Schema.Boolean,
  requiresAdminTokenForCreate: Schema.Boolean,
  publicUrl: Schema.optionalKey(Schema.NonEmptyString),
  publicWsUrl: Schema.optionalKey(Schema.NonEmptyString),
});

const MemberSummarySchema = Schema.Struct({
  memberId: MemberId,
  principalId: PrincipalId,
  email: EmailAddress,
  displayName: Schema.String,
  role: AccessRole,
});

const ActiveShareLinkSchema = Schema.Struct({
  linkId: ShareLinkId,
  token: Schema.optionalKey(Schema.NonEmptyString),
  createdAt: Schema.Int,
  expiresAt: Schema.NullOr(Schema.Int),
});

const CreatedShareLinkSchema = Schema.Struct({
  linkId: ShareLinkId,
  token: Schema.NonEmptyString,
  createdAt: Schema.Int,
  expiresAt: Schema.NullOr(Schema.Int),
});

const CreateSharedRoomResponseSchema = Schema.Struct({
  roomId: RoomId,
  teamId: TeamId,
  linkAccess: LinkAccess,
  shareLink: CreatedShareLinkSchema,
  sessionToken: Schema.optionalKey(Schema.NonEmptyString),
  member: Schema.optionalKey(MemberSummarySchema),
});

const PendingInvitationSchema = Schema.Struct({
  invitationId: InvitationId,
  teamId: TeamId,
  roomId: Schema.NullOr(RoomId),
  email: EmailAddress,
  displayName: Schema.NullOr(Schema.String),
  role: AccessRole,
  status: Schema.Literals(["pending", "accepted", "revoked", "expired"]),
  createdAt: Schema.Int,
  expiresAt: Schema.Int,
});

const RoomSharingStateSchema = Schema.Struct({
  roomId: RoomId,
  teamId: Schema.NullOr(TeamId),
  teamName: Schema.NullOr(Schema.String),
  linkAccess: LinkAccess,
  publicWsUrl: Schema.optionalKey(Schema.NonEmptyString),
  activeShareLink: Schema.NullOr(ActiveShareLinkSchema),
  currentUser: Schema.Struct({
    principalId: PrincipalId,
    displayName: Schema.String,
    role: AccessRole,
    isAnonymous: Schema.Boolean,
    email: Schema.optionalKey(EmailAddress),
  }),
  members: Schema.Array(MemberSummarySchema),
  invitations: Schema.Array(PendingInvitationSchema),
});

const PatchSharingResponseSchema = Schema.Struct({
  roomId: RoomId,
  linkAccess: LinkAccess,
  activeShareLink: Schema.NullOr(ActiveShareLinkSchema),
  shareLink: Schema.optionalKey(CreatedShareLinkSchema),
});

const PatchMemberResponseSchema = Schema.Struct({
  member: MemberSummarySchema,
});

const SendInvitationsResponseSchema = Schema.Struct({
  created: Schema.Array(PendingInvitationSchema),
  skipped: Schema.Array(
    Schema.Struct({
      email: EmailAddress,
      reason: Schema.Literals(["duplicate_in_batch", "already_member", "already_invited"]),
    }),
  ),
  deliveryFailures: Schema.Array(
    Schema.Struct({
      email: EmailAddress,
      reason: Schema.String,
    }),
  ),
});

const InspectInvitationResponseSchema = Schema.Struct({
  invitationId: InvitationId,
  teamId: TeamId,
  teamName: Schema.String,
  roomId: Schema.NullOr(RoomId),
  email: EmailAddress,
  displayName: Schema.NullOr(Schema.String),
  role: AccessRole,
  expiresAt: Schema.Int,
});

const AcceptInvitationResponseSchema = Schema.Struct({
  invitationId: InvitationId,
  teamId: TeamId,
  teamName: Schema.String,
  roomId: Schema.NullOr(RoomId),
  sessionToken: Schema.NonEmptyString,
  member: MemberSummarySchema,
});

const AgentCredentialRoleSchema = Schema.Literals(["viewer", "editor"]);

const AgentCredentialSummarySchema = Schema.Struct({
  credentialId: AgentCredentialId,
  roomId: RoomId,
  name: Schema.String,
  role: AgentCredentialRoleSchema,
  grantedRole: AgentCredentialRoleSchema,
  createdByMemberId: MemberId,
  createdByName: Schema.String,
  createdAt: Schema.Int,
  expiresAt: Schema.NullOr(Schema.Int),
  lastUsedAt: Schema.NullOr(Schema.Int),
  revokedAt: Schema.NullOr(Schema.Int),
  status: Schema.Literals(["active", "revoked", "expired"]),
  canRevoke: Schema.Boolean,
});

const ListAgentCredentialsResponseSchema = Schema.Struct({
  roomId: RoomId,
  mcpUrl: Schema.NonEmptyString,
  credentials: Schema.Array(AgentCredentialSummarySchema),
});

const CreateAgentCredentialResponseSchema = Schema.Struct({
  mcpUrl: Schema.NonEmptyString,
  token: Schema.NonEmptyString,
  credential: AgentCredentialSummarySchema,
});

export type ServerInfo = typeof ServerInfoResponseSchema.Type;

export type RoomSharingState = typeof RoomSharingStateSchema.Type;

export type InvitationInspectPreview = typeof InspectInvitationResponseSchema.Type;

export type AgentCredentialItem = typeof AgentCredentialSummarySchema.Type;

function serverOriginKey(httpUrl: string): string {
  try {
    return new URL(httpUrl).origin;
  } catch {
    return httpUrl.trim();
  }
}

function readRawSessions(): Record<string, typeof StoredMemberSessionSchema.Type> {
  if (!("localStorage" in globalThis)) return {};

  try {
    const raw = globalThis.localStorage.getItem(SESSIONS_STORAGE_KEY);

    if (raw === null) return {};
    const parsed = decodeStoredSessionMap(raw);

    return Option.isSome(parsed) ? { ...parsed.value } : {};
  } catch {
    return {};
  }
}

/** Retrieve the saved team member session for a collaboration server origin, if any. */
export function getStoredMemberSession(httpUrl: string): SavedMemberSession | null {
  const key = serverOriginKey(httpUrl);
  const entry = readRawSessions()[key];

  if (entry === undefined) return null;

  return {
    sessionToken: Redacted.make(entry.sessionToken),
    memberId: entry.memberId,
    principalId: entry.principalId,
    email: entry.email,
    displayName: entry.displayName,
    role: entry.role,
    teamId: entry.teamId,
  };
}

/** Save a team member session token for a collaboration server origin in `localStorage`. */
function saveMemberSession(httpUrl: string, session: SavedMemberSession): void {
  if (!("localStorage" in globalThis)) return;

  try {
    const map = readRawSessions();

    map[serverOriginKey(httpUrl)] = {
      sessionToken: Redacted.value(session.sessionToken),
      memberId: session.memberId,
      principalId: session.principalId,
      email: session.email,
      displayName: session.displayName,
      role: session.role,
      teamId: session.teamId,
    };

    globalThis.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore browser storage errors (e.g. private browsing quota).
  }
}

function readRawShareLinks(): Record<string, string> {
  if (!("sessionStorage" in globalThis)) return {};

  try {
    const raw = globalThis.sessionStorage.getItem(SHARE_LINKS_STORAGE_KEY);

    if (raw === null) return {};
    const parsed = decodeStoredShareLinkMap(raw);

    return Option.isSome(parsed) ? { ...parsed.value } : {};
  } catch {
    return {};
  }
}

function shareLinkCacheKey(httpUrl: string, roomId: RoomId): string {
  return serverOriginKey(httpUrl) + "::" + roomId;
}

/** Cache a newly minted raw share link token in `sessionStorage` so "Copy link" works in this tab. */
function cacheRoomShareToken(httpUrl: string, roomId: RoomId, token: Redacted.Redacted): void {
  if (!("sessionStorage" in globalThis)) return;

  try {
    keepLegacyRooms();
    const map = readRawShareLinks();
    map[shareLinkCacheKey(httpUrl, roomId)] = Redacted.value(token);
    globalThis.sessionStorage.setItem(SHARE_LINKS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

/** Read a tab-cached raw share link token for `roomId`, if present. */
export function getCachedRoomShareToken(httpUrl: string, roomId: RoomId): Redacted.Redacted | null {
  const token = readRawShareLinks()[shareLinkCacheKey(httpUrl, roomId)];

  return token !== undefined && token.length > 0 ? Redacted.make(token) : null;
}

/** Remove the tab-cached share link token for `roomId` after revoking it. */
function clearCachedRoomShareToken(httpUrl: string, roomId: RoomId): void {
  if (!("sessionStorage" in globalThis)) return;

  try {
    const map = readRawShareLinks();
    delete map[shareLinkCacheKey(httpUrl, roomId)];
    globalThis.sessionStorage.setItem(SHARE_LINKS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

function readRawTabRoomAuth(): Record<string, typeof StoredTabRoomAuthSchema.Type> {
  if (!("localStorage" in globalThis)) return {};

  try {
    const raw = globalThis.localStorage.getItem(TAB_AUTH_STORAGE_KEY);

    if (raw === null) return {};
    const parsed = decodeStoredTabRoomAuthMap(raw);

    return Option.isSome(parsed) ? { ...parsed.value } : {};
  } catch {
    return {};
  }
}

/**
 * Persist a desktop tab's active room credential in Chromium `localStorage` (keyed by tab ID)
 * so two desktop tabs can hold separate identities in the same room and restore after quit.
 */
export function saveTabRoomAuth(
  tabId: string,
  input: {
    readonly httpUrl: string;
    readonly roomId: RoomId;
    readonly token?: Redacted.Redacted;
    readonly tokenKind?: "member" | "share" | "link";
    readonly shareToken?: Redacted.Redacted;
    readonly fromMember?: true;
  },
): void {
  if (!("localStorage" in globalThis)) return;

  try {
    keepLegacyRooms();
    const map = readRawTabRoomAuth();

    map[tabId] = {
      httpOrigin: serverOriginKey(input.httpUrl),
      roomId: input.roomId,
      ...(input.token !== undefined && { token: Redacted.value(input.token) }),
      ...(input.tokenKind !== undefined && { tokenKind: input.tokenKind }),
      ...(input.shareToken !== undefined && { shareToken: Redacted.value(input.shareToken) }),
      ...(input.fromMember === true && { fromMember: true as const }),
    };

    globalThis.localStorage.setItem(TAB_AUTH_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

/** Retrieve the saved per-tab room credential for a restored desktop room tab, if any. */
export function getTabRoomAuth(
  tabId: string,
  httpUrl: string,
  roomId: RoomId,
): SavedTabRoomAuth | null {
  const entry = readRawTabRoomAuth()[tabId];

  if (entry === undefined) return null;

  if (entry.httpOrigin !== serverOriginKey(httpUrl) || entry.roomId !== roomId) return null;

  return {
    ...(entry.token !== undefined && { token: Redacted.make(entry.token) }),
    ...(entry.tokenKind !== undefined && { tokenKind: entry.tokenKind }),
    ...(entry.shareToken !== undefined && { shareToken: Redacted.make(entry.shareToken) }),
    ...(entry.fromMember === true && { fromMember: true as const }),
  };
}

function legacyRooms(): Record<string, readonly string[]> {
  const servers = new Map<string, Set<string>>();

  const add = (roomId: string, server: string) => {
    servers.set(roomId, (servers.get(roomId) ?? new Set()).add(server));
  };

  for (const entry of Object.values(readRawTabRoomAuth())) add(entry.roomId, entry.httpOrigin);

  for (const key of Object.keys(readRawShareLinks())) {
    const split = key.lastIndexOf("::");

    if (split > 0) add(key.slice(split + 2), key.slice(0, split));
  }

  return Object.fromEntries([...servers].map(([roomId, known]) => [roomId, [...known]]));
}

/**
 * Write down which servers this browser used for each room, once and before any later room can
 * change the answer. Edits saved by earlier versions name only their room.
 */
function keepLegacyRooms(): void {
  if (globalThis.localStorage.getItem(LEGACY_ROOMS_STORAGE_KEY) !== null) return;
  globalThis.localStorage.setItem(LEGACY_ROOMS_STORAGE_KEY, JSON.stringify(legacyRooms()));
}

/** Servers this browser used for `roomId` before offline edits were saved with their server. */
export function legacyRoomServers(roomId: RoomId): readonly string[] {
  if (!("localStorage" in globalThis)) return [];

  try {
    keepLegacyRooms();
    const saved = globalThis.localStorage.getItem(LEGACY_ROOMS_STORAGE_KEY);

    const rooms = saved === null ? {} : Option.getOrElse(decodeLegacyRooms(saved), () => ({}));

    return Object.entries(rooms).find(([room]) => room === roomId)?.[1] ?? [];
  } catch {
    // Without a saved answer, the person decides where the old edits go.
    return [];
  }
}

/** Delete a desktop tab's saved room credential when leaving a room. */
export function clearTabRoomAuth(tabId: string): void {
  if (!("localStorage" in globalThis)) return;

  try {
    keepLegacyRooms();
    const map = readRawTabRoomAuth();

    if (!(tabId in map)) return;
    delete map[tabId];
    globalThis.localStorage.setItem(TAB_AUTH_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

/** Clear stored member sessions, tab room auth, and cached share tokens for a removed server. */
export function clearCollabAuthForServer(httpUrl: string): void {
  const origin = serverOriginKey(httpUrl);

  if ("localStorage" in globalThis) {
    try {
      keepLegacyRooms();
      const sessions = readRawSessions();

      if (origin in sessions) {
        delete sessions[origin];
        globalThis.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
      }

      const tabAuth = readRawTabRoomAuth();
      let changed = false;

      for (const [key, value] of Object.entries(tabAuth)) {
        if (value.httpOrigin === origin) {
          delete tabAuth[key];
          changed = true;
        }
      }

      if (changed) {
        globalThis.localStorage.setItem(TAB_AUTH_STORAGE_KEY, JSON.stringify(tabAuth));
      }
    } catch {
      // Ignore storage errors.
    }
  }

  if ("sessionStorage" in globalThis) {
    try {
      const shareLinks = readRawShareLinks();
      let changed = false;

      for (const key of Object.keys(shareLinks)) {
        if (key.startsWith(origin + "::")) {
          delete shareLinks[key];
          changed = true;
        }
      }

      if (changed) {
        globalThis.sessionStorage.setItem(SHARE_LINKS_STORAGE_KEY, JSON.stringify(shareLinks));
      }
    } catch {
      // Ignore storage errors.
    }
  }
}

async function requestJson<A, E>(
  url: string,
  init: RequestInit,
  schema: Schema.Codec<A, E>,
): Promise<
  { readonly ok: true; readonly data: A } | { readonly ok: false; readonly error: ShareApiError }
> {
  if (!isAllowedServerTransport(url)) {
    return {
      ok: false,
      error: new ShareApiError({
        status: 0,
        code: "InsecureTransport",
        message: INSECURE_SERVER_MESSAGE,
      }),
    };
  }

  return await Effect.runPromise(
    Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: () => fetch(url, init),
        catch: () =>
          new ShareApiError({
            status: 0,
            code: "NetworkError",
            message: "Could not reach the collaboration server at " + url + ".",
          }),
      });

      const rawText = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () =>
          new ShareApiError({
            status: response.status,
            code: "NetworkError",
            message: "Could not read response from server.",
          }),
      });

      let parsedJson: Schema.Json | undefined;

      if (rawText.trim().length > 0) {
        const jsonResult = Schema.decodeOption(Schema.fromJsonString(Schema.Json))(rawText);

        if (Option.isSome(jsonResult)) parsedJson = jsonResult.value;
      }

      if (!response.ok) {
        const errBody = parsedJson !== undefined ? decodeErrorBody(parsedJson) : Option.none();

        const code =
          Option.isSome(errBody) && errBody.value.error !== undefined
            ? errBody.value.error
            : "HttpError";

        const message =
          Option.isSome(errBody) && errBody.value.message !== undefined
            ? errBody.value.message
            : "Request failed with status " + String(response.status) + ".";

        return yield* new ShareApiError({ status: response.status, code, message });
      }

      const decoded = yield* Schema.decodeUnknownEffect(schema)(parsedJson).pipe(
        Effect.mapError(
          () =>
            new ShareApiError({
              status: response.status,
              code: "InvalidServerResponse",
              message: "Server returned an unexpected response.",
            }),
        ),
      );

      return decoded;
    }).pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, error }),
        onSuccess: (data) => ({ ok: true as const, data }),
      }),
    ),
  );
}

/** Query non-sensitive server capabilities (whether room creation needs a server admin token). */
export function fetchServerInfo(httpUrl: string) {
  return requestJson(
    serverOriginKey(httpUrl) + "/api/server-info",
    { method: "GET" },
    ServerInfoResponseSchema,
  );
}

/** Upload a local design document to create a new collaborative room on `httpUrl`. */
export async function createSharedRoom(input: {
  readonly httpUrl: string;
  readonly design: DesignFile;
  readonly teamName: string;
  readonly ownerName: string;
  readonly ownerEmail?: string;
  readonly linkAccess: LinkAccess;
  readonly authToken?: Redacted.Redacted;
}) {
  const headers = {
    "Content-Type": "application/json",
    ...(input.authToken !== undefined && {
      Authorization: "Bearer " + Redacted.value(input.authToken),
    }),
  };

  const result = await requestJson(
    serverOriginKey(input.httpUrl) + "/api/rooms",
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        design: input.design,
        teamName: input.teamName,
        ownerName: input.ownerName,
        ...(input.ownerEmail !== undefined &&
          input.ownerEmail.trim().length > 0 && { ownerEmail: input.ownerEmail.trim() }),
        linkAccess: input.linkAccess,
      }),
    },
    CreateSharedRoomResponseSchema,
  );

  if (!result.ok) return result;

  const shareToken = Redacted.make(result.data.shareLink.token);
  cacheRoomShareToken(input.httpUrl, result.data.roomId, shareToken);

  if (result.data.sessionToken !== undefined && result.data.member !== undefined) {
    saveMemberSession(input.httpUrl, {
      sessionToken: Redacted.make(result.data.sessionToken),
      memberId: result.data.member.memberId,
      principalId: result.data.member.principalId,
      email: result.data.member.email,
      displayName: result.data.member.displayName,
      role: result.data.member.role,
      teamId: result.data.teamId,
    });
  }

  return {
    ok: true as const,
    data: {
      roomId: result.data.roomId,
      teamId: result.data.teamId,
      linkAccess: result.data.linkAccess,
      shareToken,
      sessionToken:
        result.data.sessionToken !== undefined
          ? Redacted.make(result.data.sessionToken)
          : input.authToken,
      member: result.data.member,
    },
  };
}

const SeedCommentsResponseSchema = Schema.Struct({ ok: Schema.Boolean, seeded: Schema.Int });

/** Leave out images this copy doesn't have, because the server refuses comments that lack them. */
function withoutMissingImages(message: CommentMessage): CommentMessage {
  const attachments = message.attachments.filter((item) => item.dataUrl !== undefined);

  if (attachments.length === message.attachments.length) return message;
  const empty = attachments.length === 0 && message.body.trim().length === 0;

  return { ...message, attachments, ...(empty && { body: "(image not available)" }) };
}

/** Upload a local file's comments to the room just created from it. */
export function uploadLocalComments(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted | undefined;
  readonly threads: readonly CommentThread[];
  readonly authorColor: string;
}) {
  const threads = input.threads.map((thread) => mapThreadMessages(thread, withoutMissingImages));

  return requestJson(
    serverOriginKey(input.httpUrl) +
      "/api/rooms/" +
      encodeURIComponent(input.roomId) +
      "/comments/seed",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(input.token !== undefined && {
          Authorization: "Bearer " + Redacted.value(input.token),
        }),
      },
      body: JSON.stringify({ threads, authorColor: input.authorColor }),
    },
    SeedCommentsResponseSchema,
  );
}

/** Fetch current room sharing settings, team members, and (for admins) pending invitations. */
export function fetchRoomSharing(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token?: Redacted.Redacted;
  readonly shareToken?: Redacted.Redacted;
}) {
  const headers = {
    ...(input.token !== undefined && { Authorization: "Bearer " + Redacted.value(input.token) }),
    ...(input.shareToken !== undefined && {
      "X-Draftroom-Share-Token": Redacted.value(input.shareToken),
    }),
  };

  return requestJson(
    serverOriginKey(input.httpUrl) + "/api/rooms/" + encodeURIComponent(input.roomId) + "/sharing",
    { method: "GET", headers },
    RoomSharingStateSchema,
  );
}

/** Update link access mode or rotate/revoke the room's public share link (Admin only). */
export async function updateRoomSharing(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
  readonly linkAccess?: LinkAccess;
  readonly rotateShareLink?: boolean;
  readonly revokeShareLink?: boolean;
}) {
  const result = await requestJson(
    serverOriginKey(input.httpUrl) + "/api/rooms/" + encodeURIComponent(input.roomId) + "/sharing",
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + Redacted.value(input.token),
      },
      body: JSON.stringify({
        ...(input.linkAccess !== undefined && { linkAccess: input.linkAccess }),
        ...(input.rotateShareLink === true && { rotateShareLink: true }),
        ...(input.revokeShareLink === true && { revokeShareLink: true }),
      }),
    },
    PatchSharingResponseSchema,
  );

  if (!result.ok) return result;

  if (input.revokeShareLink === true) {
    clearCachedRoomShareToken(input.httpUrl, input.roomId);
  } else if (result.data.shareLink !== undefined) {
    cacheRoomShareToken(input.httpUrl, input.roomId, Redacted.make(result.data.shareLink.token));
  }

  return {
    ok: true as const,
    data: {
      roomId: result.data.roomId,
      linkAccess: result.data.linkAccess,
      activeShareLink: result.data.activeShareLink,
      newShareToken:
        result.data.shareLink !== undefined ? Redacted.make(result.data.shareLink.token) : null,
    },
  };
}

/** Change a team member's role (Admin only; enforced live on active sockets). */
export function updateTeamMemberRole(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
  readonly memberId: MemberId;
  readonly role: AccessRole;
}) {
  return requestJson(
    serverOriginKey(input.httpUrl) +
      "/api/rooms/" +
      encodeURIComponent(input.roomId) +
      "/members/" +
      encodeURIComponent(input.memberId),
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + Redacted.value(input.token),
      },
      body: JSON.stringify({ role: input.role }),
    },
    PatchMemberResponseSchema,
  );
}

/** Remove a team member and disconnect their live sessions immediately (Admin only). */
export function removeTeamMember(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
  readonly memberId: MemberId;
}) {
  return requestJson(
    serverOriginKey(input.httpUrl) +
      "/api/rooms/" +
      encodeURIComponent(input.roomId) +
      "/members/" +
      encodeURIComponent(input.memberId),
    {
      method: "DELETE",
      headers: {
        Authorization: "Bearer " + Redacted.value(input.token),
      },
    },
    Schema.Struct({ ok: Schema.Boolean, memberId: MemberId }),
  );
}

/** Send one or more deduplicated team invitations through the server's mail sink (Admin only). */
export function sendRoomInvitations(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
  readonly recipients: readonly {
    readonly email: EmailAddress;
    readonly displayName?: string;
    readonly role: AccessRole;
  }[];
  readonly editorBaseUrl: string;
}) {
  return requestJson(
    serverOriginKey(input.httpUrl) +
      "/api/rooms/" +
      encodeURIComponent(input.roomId) +
      "/invitations",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + Redacted.value(input.token),
      },
      body: JSON.stringify({
        recipients: input.recipients.map((item) => ({
          email: item.email,
          ...(item.displayName !== undefined && { displayName: item.displayName }),
          role: item.role,
        })),
        editorBaseUrl: input.editorBaseUrl,
      }),
    },
    SendInvitationsResponseSchema,
  );
}

/** Revoke a pending invitation so its one-time link can no longer be accepted (Admin only). */
export function revokeRoomInvitation(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
  readonly invitationId: InvitationId;
}) {
  return requestJson(
    serverOriginKey(input.httpUrl) +
      "/api/rooms/" +
      encodeURIComponent(input.roomId) +
      "/invitations/" +
      encodeURIComponent(input.invitationId),
    {
      method: "DELETE",
      headers: {
        Authorization: "Bearer " + Redacted.value(input.token),
      },
    },
    Schema.Struct({ ok: Schema.Boolean, invitationId: InvitationId }),
  );
}

/** Read-only inspection of a one-time invitation token (never consumes it). */
export function inspectInvitation(input: {
  readonly httpUrl: string;
  readonly inviteToken: Redacted.Redacted;
}) {
  return requestJson(
    serverOriginKey(input.httpUrl) + "/api/invitations/inspect",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + Redacted.value(input.inviteToken),
      },
    },
    InspectInvitationResponseSchema,
  );
}

/** Atomically redeem a one-time invitation token and persist the new member session locally. */
export async function acceptInvitation(input: {
  readonly httpUrl: string;
  readonly inviteToken: Redacted.Redacted;
  readonly displayName?: string;
}) {
  const result = await requestJson(
    serverOriginKey(input.httpUrl) + "/api/invitations/accept",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + Redacted.value(input.inviteToken),
      },
      body: JSON.stringify(
        input.displayName !== undefined && input.displayName.trim().length > 0
          ? { displayName: input.displayName.trim() }
          : {},
      ),
    },
    AcceptInvitationResponseSchema,
  );

  if (!result.ok) return result;

  const sessionToken = Redacted.make(result.data.sessionToken);

  saveMemberSession(input.httpUrl, {
    sessionToken,
    memberId: result.data.member.memberId,
    principalId: result.data.member.principalId,
    email: result.data.member.email,
    displayName: result.data.member.displayName,
    role: result.data.member.role,
    teamId: result.data.teamId,
  });

  return {
    ok: true as const,
    data: {
      invitationId: result.data.invitationId,
      teamId: result.data.teamId,
      teamName: result.data.teamName,
      roomId: result.data.roomId,
      sessionToken,
      member: result.data.member,
    },
  };
}

/** Fetch document-scoped remote MCP agent credentials. Viewers get only their own. */
export function fetchAgentCredentials(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
}) {
  return requestJson(
    serverOriginKey(input.httpUrl) +
      "/api/rooms/" +
      encodeURIComponent(input.roomId) +
      "/agent-credentials",
    {
      method: "GET",
      headers: {
        Authorization: "Bearer " + Redacted.value(input.token),
      },
    },
    ListAgentCredentialsResponseSchema,
  );
}

/** Create one document-scoped remote MCP agent credential (token returned once, wrapped in Redacted). */
export async function createAgentCredential(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
  readonly name: string;
  readonly role: "viewer" | "editor";
  readonly expiresInMs?: number | null;
}) {
  const result = await requestJson(
    serverOriginKey(input.httpUrl) +
      "/api/rooms/" +
      encodeURIComponent(input.roomId) +
      "/agent-credentials",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + Redacted.value(input.token),
      },
      body: JSON.stringify({
        name: input.name,
        role: input.role,
        ...(input.expiresInMs !== undefined && { expiresInMs: input.expiresInMs }),
      }),
    },
    CreateAgentCredentialResponseSchema,
  );

  if (!result.ok) return result;

  return {
    ok: true as const,
    data: {
      mcpUrl: result.data.mcpUrl,
      token: Redacted.make(result.data.token),
      credential: result.data.credential,
    },
  };
}

/** Get a one-use code for the page an MCP client opens to sign in. */
export async function createAgentSignInCode(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
}) {
  const result = await requestJson(
    serverOriginKey(input.httpUrl) +
      "/api/rooms/" +
      encodeURIComponent(input.roomId) +
      "/agent-credentials/sign-in-code",
    { method: "POST", headers: { Authorization: "Bearer " + Redacted.value(input.token) } },
    Schema.Struct({ code: Schema.NonEmptyString, expiresAt: Schema.Int }),
  );

  return result.ok ? { ok: true as const, code: Redacted.make(result.data.code) } : result;
}

/** Revoke a remote MCP agent credential immediately. */
export function revokeAgentCredential(input: {
  readonly httpUrl: string;
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
  readonly credentialId: AgentCredentialId;
}) {
  return requestJson(
    serverOriginKey(input.httpUrl) +
      "/api/rooms/" +
      encodeURIComponent(input.roomId) +
      "/agent-credentials/" +
      encodeURIComponent(input.credentialId),
    {
      method: "DELETE",
      headers: {
        Authorization: "Bearer " + Redacted.value(input.token),
      },
    },
    Schema.Struct({ ok: Schema.Boolean, credentialId: AgentCredentialId }),
  );
}
