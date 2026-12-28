import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { Effect, Option, Predicate, Redacted, Schema, type Layer } from "effect";
import { WebSocket, WebSocketServer } from "ws";
import {
  applyPatch,
  canEditRole,
  canReadCommentAction,
  canReadPatch,
  ClientMessage,
  colorLinkVersion,
  CommentSeq,
  CONTENT_SLOTS_ROOM_VERSION,
  explicitPatch,
  hasContentSlots,
  hasInstanceSizeOverrides,
  hasNewColorLinksInReplica,
  hasSvgGroupStylesInReplica,
  instanceSizeVersion,
  namesContentSlots,
  namesInstanceSizeOverrides,
  namesNewColorLinks,
  namesSvgGroupStyles,
  parseRoomVersion,
  patchForOlderApp,
  replicaForOlderApp,
  ROOM_VERSION,
  RoomId,
  roomVersionParameter,
  ServerMessage,
  ServerSeq,
  shaderLinkVersion,
  svgPanelsVersion,
  UNSTATED_ROOM_VERSION,
  withoutDeletedColorLinks,
  withoutDeletedInstanceSizeOverrides,
  withoutDeletedSlots,
  type AccessRole,
  type ClientId,
  type CommentThread,
  type ConfirmedPatch,
  type DesignFile,
  type MemberId,
  type OpId,
  type PatchRejectReason,
  type PeerPresence,
  type PresencePayload,
  type Replica,
  type RoomVersion,
  type ServerErrorCode,
  type SyncPatch,
} from "@draftroom/core";
import * as Access from "./access.ts";
import { openAgentCredentialsStore, type AgentCredentialsStore } from "./agent-credentials.ts";
import { commentIdentityOf, resolveCommentAuthor } from "./comments-author.ts";
import {
  createCommentRateLimiter,
  handleCommentsHttpRequest,
  handlePushComment,
  loadRoomCommentsMessage,
  patchDeletesLayers,
  reconcileDeletedLayerAnchors,
  syncRoomComments,
  type CommentLimitsOptions,
} from "./comments-handler.ts";
import { openCommentStore, type CommentStore } from "./comments-store.ts";
import { defaultMailSinkDir } from "./file-io.ts";
import { openInvitationStore, type InvitationStore } from "./invitations.ts";
import { makeFileMailSink, type MailSenderInterface } from "./mail-sink.ts";
import { createRemoteMcpController } from "./mcp-http.ts";
import { openMembersStore, type MembersStore } from "./members.ts";
import { openOAuthStore, type OAuthStore } from "./oauth.ts";
import { createOAuthHttpHandler } from "./oauth-http.ts";
import { clientAddress, createRateLimiter } from "./rate-limit.ts";
import { makeSignInCodes } from "./sign-in-codes.ts";
import { sharingAccessLayer } from "./sharing.ts";
import { handleSharingHttpRequest, type LiveAccessEnforcer } from "./sharing-http.ts";
import { openRoomStore, type NewCommit, type RoomStore, type StorageError } from "./storage.ts";

const decodeClientMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ClientMessage), {
  onExcessProperty: "error",
});

const encodeServerMessage = Schema.encodeSync(Schema.fromJsonString(ServerMessage));

const loopbackOriginPattern = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1"]);

/** Extension context passed to custom HTTP route hooks (e.g. canvas comments). */
export interface ServerExtensionContext {
  readonly store: RoomStore;
  readonly commentStore: CommentStore;
  readonly access: Access.Interface;
  /** Parse `Authorization: Bearer <token>` and resolve the room's `AccessGrant` / identity. */
  readonly authorizeRequest: (
    req: IncomingMessage,
    roomId: RoomId,
  ) => Effect.Effect<Access.AccessGrant, Access.AccessDenied | StorageError>;
  /** Look up the live `ConnectionIdentity` for a currently connected WebSocket peer. */
  readonly getConnectionIdentity: (
    roomId: RoomId,
    clientId: ClientId,
  ) => Access.ConnectionIdentity | undefined;
}

/** Optional rate-limit overrides for authentication failures and invitation creation. */
export interface CollabRateLimitOptions {
  readonly authWindowMs?: number;
  readonly maxAuthFailures?: number;
  readonly inviteWindowMs?: number;
  readonly maxInvites?: number;
}

/** Configuration options for the self-hostable collaboration server. */
export interface CollabServerOptions {
  readonly host?: string;
  readonly port?: number;
  readonly dbPath: string;
  readonly allowedOrigins?: readonly string[];
  readonly maxPayloadBytes?: number;
  readonly maxPreJoinPayloadBytes?: number;
  readonly maxPatchesPerSecond?: number;
  readonly maxPresencePerSecond?: number;
  readonly compactionThreshold?: number;
  readonly commentEventLogLimit?: number;
  readonly commentLimits?: CommentLimitsOptions;
  readonly heartbeatIntervalMs?: number;
  readonly peerTimeoutMs?: number;
  readonly handshakeTimeoutMs?: number;
  /** Maximum HTTP request body bytes accepted by `/mcp` (defaults to 2 MiB). */
  readonly maxMcpBodyBytes?: number;
  /** Maximum concurrent remote MCP sessions across the server (defaults to 64). */
  readonly maxMcpSessions?: number;
  /** Maximum concurrent remote MCP sessions per agent credential (defaults to 4). */
  readonly maxMcpSessionsPerCredential?: number;
  /** Idle timeout in ms before a remote MCP session is evicted (defaults to 30 minutes). */
  readonly mcpSessionIdleTimeoutMs?: number;
  /** OAuth 2.1 authorization code lifetime in ms (defaults to 60 seconds). */
  readonly oauthCodeTtlMs?: number;
  /** Public external HTTP(S) origin used for share and invitation links (e.g. behind HTTPS proxy). */
  readonly publicUrl?: string;
  /** Read the client IP from the last `X-Forwarded-For` entry, added by a configured reverse proxy. */
  readonly trustProxy?: boolean;
  /** Pre-configured server admin credential for `POST /api/rooms` (hashed in SQLite). */
  readonly adminToken?: Redacted.Redacted;
  /** Allow loopback-only `POST /api/rooms` without an admin token when bound to loopback. */
  readonly allowLoopbackCreate?: boolean;
  /** Directory for the default local file mail sink (defaults to `<dirname(dbPath)>/mail-sink`). */
  readonly mailSinkDir?: string;
  /** Injectable mail transport for invitations (defaults to the local file mail sink). */
  readonly mailSender?: MailSenderInterface;
  readonly rateLimits?: CollabRateLimitOptions;
  /** Injectable clock for deterministic expiry and rate-limit tests. */
  readonly now?: () => number;
  readonly accessLayer?: Layer.Layer<Access.Service>;
  /** Test hook invoked immediately after a patch commits to SQLite and before broadcast. */
  readonly onAfterCommitBeforeBroadcast?: (confirmed: ConfirmedPatch) => void;
  /** Test hook invoked during Join right before `store.loadRoom` resolves. */
  readonly onBeforeLoadRoom?: (roomId: RoomId) => void | Promise<void>;
  /** Extension hook for sibling HTTP routes (e.g. canvas comments). */
  readonly onHttpRequest?: (
    req: IncomingMessage,
    res: ServerResponse,
    ctx: ServerExtensionContext,
  ) => boolean | Promise<boolean>;
}

export interface CreatedRoom {
  readonly roomId: RoomId;
  readonly editorToken: Redacted.Redacted;
  readonly viewerToken: Redacted.Redacted;
}

export interface CollabServer {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly wsUrl: string;
  readonly mcpUrl: string;
  readonly publicUrl: string;
  readonly publicWsUrl: string;
  readonly publicMcpUrl: string;
  readonly store: RoomStore;
  readonly commentStore: CommentStore;
  readonly access: Access.Interface;
  readonly members: MembersStore;
  readonly invitations: InvitationStore;
  readonly agentCredentials: AgentCredentialsStore;
  readonly oauth: OAuthStore;
  readonly mailSinkDir: string;
  readonly mailSender: MailSenderInterface;
  /** Freshly generated or configured server admin token (`null` when reopening an existing DB). */
  readonly adminToken: Redacted.Redacted | null;
  readonly createRoom: (input?: {
    readonly roomId?: RoomId;
    readonly design?: DesignFile;
    readonly comments?: readonly CommentThread[];
  }) => Promise<CreatedRoom>;
  readonly close: () => Promise<void>;
}

type RateBucket = {
  tokens: number;
  lastRefill: number;
};

function consumeRate(bucket: RateBucket, perSecond: number, now: number): boolean {
  const elapsedSeconds = Math.max(0, (now - bucket.lastRefill) / 1000);
  bucket.tokens = Math.min(perSecond, bucket.tokens + elapsedSeconds * perSecond);
  bucket.lastRefill = now;

  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;

  return true;
}

/**
 * Reserve one patch token under back-pressure, returning how many milliseconds the serial queue
 * must wait (with the socket paused) before committing the patch. Valid edits are never dropped.
 */
function reservePatchDelayMs(bucket: RateBucket, perSecond: number, now: number): number {
  const elapsedSeconds = Math.max(0, (now - bucket.lastRefill) / 1000);
  bucket.tokens = Math.min(perSecond, bucket.tokens + elapsedSeconds * perSecond);
  bucket.lastRefill = now;

  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;

    return 0;
  }

  const deficit = 1 - bucket.tokens;
  const delayMs = Math.ceil((deficit / perSecond) * 1000);
  bucket.tokens = 0;
  bucket.lastRefill = now + delayMs;

  return delayMs;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

type RoomClient = {
  readonly socket: WebSocket;
  readonly roomId: RoomId;
  readonly clientId: ClientId;
  readonly roomVersion: RoomVersion;
  role: AccessRole;
  identity: Access.ConnectionIdentity;
  grant: Access.AccessGrant;
  readonly authSource: Access.AuthSource;
  readonly authCredentials: {
    readonly token?: Redacted.Redacted;
    readonly shareToken?: Redacted.Redacted;
  };
  expiresAt: number | null;
  pendingJoin: boolean;
  revoked: boolean;
  roleVersion: number;
  presence: PeerPresence;
  readonly agents: Map<ClientId, PeerPresence>;
  lastSeenAt: number;
  backpressureActive: boolean;
  readonly patchBucket: RateBucket;
  readonly presenceBucket: RateBucket;
};

type UpdateReason =
  | "component slots"
  | "color token links"
  | "instance size overrides"
  | "SVG styles";

/** Messages sent to a room after a joiner's copy was loaded and before its `Welcome`. */
type JoinBacklog = {
  readonly roomId: RoomId;
  readonly roomVersion: RoomVersion;
  readonly messages: string[];
  /** A comment changed in a way the joiner's version cannot read, so it needs the comments again. */
  staleComments: boolean;
  /** A design patch used features the joiner's version cannot safely read or normalize. */
  requiresUpdate: UpdateReason | undefined;
};

type WsAccessRejection = {
  readonly code: ServerErrorCode;
  readonly closeCode: number;
  readonly message: string;
};

function mapAccessDeniedToWs(error: Access.AccessDenied): WsAccessRejection {
  switch (error.code) {
    case "MissingCredentials":
    case "InvalidToken":
    case "WrongRoom":
      return { code: "InvalidLink", closeCode: 4401, message: error.reason };
    case "TokenRevoked":
    case "MemberRemoved":
      return { code: "LinkRevoked", closeCode: 4401, message: error.reason };
    case "TokenExpired":
      return { code: "LinkExpired", closeCode: 4401, message: error.reason };
    case "TeamOnly":
      return { code: "TeamOnly", closeCode: 4403, message: error.reason };
    case "RateLimited":
      return { code: "RateLimited", closeCode: 4429, message: error.reason };
  }

  return error.code satisfies never;
}

/** Address of a request, or null when its target is malformed (`//` is not a valid URL, for example). */
function requestUrl(req: IncomingMessage): URL | null {
  const base = "http://127.0.0.1";
  const target = req.url ?? "/";

  return URL.canParse(target, base) ? new URL(target, base) : null;
}

function parseBearer(header: string | undefined): Redacted.Redacted | undefined {
  if (header === undefined) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  const token = match?.[1];

  return token !== undefined && token.length > 0 ? Redacted.make(token) : undefined;
}

function isOriginAllowed(
  origin: string | undefined,
  allowedOrigins: readonly string[] | undefined,
  hasBearerAuth: boolean,
): boolean {
  if (origin === undefined) return hasBearerAuth;

  if (allowedOrigins !== undefined) return allowedOrigins.includes(origin);

  return loopbackOriginPattern.test(origin);
}

function formatHostForUrl(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? "[" + host + "]" : host;
}

function resolvePublicUrls(
  configuredPublicUrl: string | undefined,
  boundHost: string,
  boundPort: number,
) {
  const hostForUrl = formatHostForUrl(boundHost);

  if (configuredPublicUrl === undefined || configuredPublicUrl.trim().length === 0) {
    return {
      publicUrl: "http://" + hostForUrl + ":" + String(boundPort),
      publicWsUrl: "ws://" + hostForUrl + ":" + String(boundPort) + "/ws",
    };
  }

  let parsed: URL;

  try {
    parsed = new URL(configuredPublicUrl.trim());
  } catch {
    throw new Error("Invalid PUBLIC_URL: must be a valid http:// or https:// URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Invalid PUBLIC_URL: protocol must be http: or https:");
  }

  const basePath = parsed.pathname.replace(/\/+$/, "");
  const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";

  return {
    publicUrl: parsed.origin + basePath,
    publicWsUrl: wsProtocol + "//" + parsed.host + basePath + "/ws",
  };
}

function sendJson(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(encodeServerMessage(message));
}

function sendReject(socket: WebSocket, opId: OpId, reason: PatchRejectReason): void {
  sendJson(socket, ServerMessage.cases.PatchRejected.make({ opId, reason }));
}

function sendServerError(
  socket: WebSocket,
  code: ServerErrorCode,
  message: string,
  closeCode?: number,
): void {
  sendJson(socket, ServerMessage.cases.ServerError.make({ code, message }));

  if (closeCode !== undefined) socket.close(closeCode, code);
}

function readBody(req: IncomingMessage, maxBytes: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let failed = false;

    req.on("data", (chunk: Buffer) => {
      if (failed) return;
      total += chunk.length;

      if (total > maxBytes) {
        failed = true;
        resolve(null);

        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => {
      if (!failed) resolve(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", () => {
      if (!failed) {
        failed = true;
        resolve(null);
      }
    });
  });
}

function toPeerPresence(
  clientId: ClientId,
  payload: PresencePayload,
  verified?: {
    readonly identity: Access.ConnectionIdentity;
    readonly authSource: Access.AuthSource;
  },
): PeerPresence {
  let name = payload.name;
  let isGuest = false;

  if (verified !== undefined) {
    if (verified.authSource.kind === "member") {
      name = verified.identity.displayName;
      isGuest = false;
    } else if (verified.authSource.kind === "shareLink") {
      isGuest = true;

      if (!verified.identity.isAnonymous) {
        name = verified.identity.displayName;
      } else {
        const trimmed = payload.name.trim().slice(0, 80);
        name = trimmed.length > 0 ? trimmed : "Guest";
      }
    }
  }

  return {
    clientId,
    name,
    color: payload.color,
    kind: payload.kind,
    ...(isGuest && { isGuest: true }),
    pageId: payload.pageId,
    cursor: payload.cursor,
    selection: payload.selection,
    ...(payload.viewport !== undefined && { viewport: payload.viewport }),
    ...(payload.chat !== undefined && { chat: payload.chat }),
  };
}

/** Why an app of `version` cannot stay in the room after `committed`, or undefined when it can. */
function updateReasonForCommit(
  version: RoomVersion,
  { confirmed, change }: NewCommit,
): UpdateReason | undefined {
  if (
    version < CONTENT_SLOTS_ROOM_VERSION &&
    (namesContentSlots(confirmed.patch) || hasContentSlots(change.after))
  )
    return "component slots";

  if (
    version < colorLinkVersion &&
    (namesNewColorLinks(confirmed.patch, () => change.after) ||
      hasNewColorLinksInReplica(change.after))
  )
    return "color token links";

  if (
    version < instanceSizeVersion &&
    (namesInstanceSizeOverrides(confirmed.patch) || hasInstanceSizeOverrides(change.after))
  )
    return "instance size overrides";

  if (
    version < svgPanelsVersion &&
    (namesSvgGroupStyles(confirmed.patch, () => change.after) ||
      hasSvgGroupStylesInReplica(change.after))
  )
    return "SVG styles";

  return undefined;
}

/** Why an app of `version` cannot open `replica`, or undefined when it can. */
function updateReasonForReplica(version: RoomVersion, replica: Replica): UpdateReason | undefined {
  if (version < CONTENT_SLOTS_ROOM_VERSION && hasContentSlots(replica)) return "component slots";

  if (version < colorLinkVersion && hasNewColorLinksInReplica(replica)) return "color token links";

  if (version < instanceSizeVersion && hasInstanceSizeOverrides(replica))
    return "instance size overrides";

  if (version < svgPanelsVersion && hasSvgGroupStylesInReplica(replica)) return "SVG styles";

  return undefined;
}

/** Read a backlog's update requirement without narrowing away concurrent async mutations. */
function backlogUpdateReason(backlog: {
  readonly requiresUpdate?: UpdateReason | undefined;
}): UpdateReason | undefined {
  return backlog.requiresUpdate;
}

function updateErrorText(
  reason: UpdateReason,
  action: "open it" | "continue editing",
  now = false,
): string {
  return (
    "This room" + (now ? " now" : "") + " uses " + reason + ". Update Draftroom to " + action + "."
  );
}

/**
 * Start a self-hostable Draftroom collaboration server backed by SQLite and WebSockets.
 * Binds to `127.0.0.1` by default, checks `Origin` on upgrade, enforces `Access` roles on every
 * patch, and caps payload size and message rate.
 */
export async function startCollabServer(options: CollabServerOptions): Promise<CollabServer> {
  const host = options.host ?? "127.0.0.1";
  const trustProxy = options.trustProxy ?? false;
  const requestedPort = options.port ?? 4176;
  const maxPayloadBytes = options.maxPayloadBytes ?? 64 * 1024 * 1024;
  const maxPreJoinPayloadBytes = options.maxPreJoinPayloadBytes ?? 64 * 1024;
  const maxPatchesPerSecond = options.maxPatchesPerSecond ?? 60;
  const maxPresencePerSecond = options.maxPresencePerSecond ?? 60;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 10_000;
  const peerTimeoutMs = options.peerTimeoutMs ?? 25_000;
  const handshakeTimeoutMs = options.handshakeTimeoutMs ?? 5_000;

  const store = openRoomStore({
    dbPath: options.dbPath,
    ...(options.compactionThreshold !== undefined && {
      compactionThreshold: options.compactionThreshold,
    }),
  });

  const commentStore = openCommentStore(store, {
    ...(options.commentEventLogLimit !== undefined && {
      maxEventLogSize: options.commentEventLogLimit,
    }),
    ...(options.commentLimits?.maxThreadsPerRoom !== undefined && {
      maxThreadsPerRoom: options.commentLimits.maxThreadsPerRoom,
    }),
    ...(options.commentLimits?.maxMessagesPerRoom !== undefined && {
      maxMessagesPerRoom: options.commentLimits.maxMessagesPerRoom,
    }),
    ...(options.commentLimits?.maxAttachmentBytesPerRoom !== undefined && {
      maxAttachmentBytesPerRoom: options.commentLimits.maxAttachmentBytesPerRoom,
    }),
  });

  const clock = options.now ?? (() => Date.now());
  const commentLimiter = createCommentRateLimiter(options.commentLimits, clock);
  const memberStore = openMembersStore(store, clock);
  const invitations = openInvitationStore(store, memberStore, clock);
  const agentCredentials = openAgentCredentialsStore(store, clock);

  const oauthStore = openOAuthStore(store, agentCredentials, {
    now: clock,
    ...(options.oauthCodeTtlMs !== undefined && { codeTtlMs: options.oauthCodeTtlMs }),
  });

  const mailSinkDir = options.mailSinkDir ?? defaultMailSinkDir(options.dbPath);
  const mailSender = options.mailSender ?? makeFileMailSink(mailSinkDir);

  const authLimiter = createRateLimiter({
    windowMs: options.rateLimits?.authWindowMs ?? 60_000,
    maxRequests: options.rateLimits?.maxAuthFailures ?? 20,
    now: clock,
  });

  const inviteLimiter = createRateLimiter({
    windowMs: options.rateLimits?.inviteWindowMs ?? 60_000,
    maxRequests: options.rateLimits?.maxInvites ?? 50,
    now: clock,
  });

  const { createdToken: adminToken } = await Effect.runPromise(
    memberStore.ensureServerAdminCredential(options.adminToken),
  );

  const accessLayer = options.accessLayer ?? sharingAccessLayer(store, memberStore);

  const access = await Effect.runPromise(
    Access.Service.useSync((service) => service).pipe(Effect.provide(accessLayer)),
  );

  const rooms = new Map<RoomId, Set<RoomClient>>();
  const remoteAgents = new Map<RoomId, Map<ClientId, PeerPresence>>();
  const joinBacklogs = new Set<JoinBacklog>();

  function roomClients(roomId: RoomId): Set<RoomClient> {
    let set = rooms.get(roomId);

    if (set === undefined) {
      set = new Set();
      rooms.set(roomId, set);
    }

    return set;
  }

  /**
   * Load a room in the form that an app of this version can read.
   *
   * @returns The room, or `undefined` when it has content slots that the app cannot read. An older
   *   app gets a room without its shader color links and without the slots and color links of
   *   deleted items, as a full copy.
   */
  const loadRoomFor = Effect.fn("server.loadRoomFor")(function* (
    version: RoomVersion,
    roomId: RoomId,
    lastSeq: ServerSeq,
  ) {
    if (version >= svgPanelsVersion) return yield* store.loadRoom(roomId, lastSeq);
    const loaded = yield* store.loadRoom(roomId, ServerSeq.make(0));

    if (loaded.snapshot === null) return loaded;

    let replica = loaded.snapshot;
    let endsLinks = false;

    for (const { patch, serverSeq } of loaded.patches) {
      endsLinks ||= explicitPatch(replica, patch) !== patch;
      replica = applyPatch(replica, patch, serverSeq);
    }

    const room = replica;

    const reason = updateReasonForReplica(version, replica);

    if (reason !== undefined) return { requiresUpdate: reason } as const;
    const withoutSizes = withoutDeletedInstanceSizeOverrides(replica);

    const plain =
      version >= CONTENT_SLOTS_ROOM_VERSION ? withoutSizes : withoutDeletedSlots(withoutSizes);

    const unlinked = version >= colorLinkVersion ? plain : withoutDeletedColorLinks(plain);
    const readable = version >= shaderLinkVersion ? unlinked : replicaForOlderApp(unlinked);

    if (
      readable === replica &&
      !endsLinks &&
      loaded.patches.every(({ patch }) => canReadPatch(version, patch, () => room))
    )
      return yield* store.loadRoom(roomId, lastSeq);

    // The changes since its last visit can name what it cannot read, and do not say which linked
    // colors they gave a new value or which links ended with their token.
    return { ...loaded, snapshot: readable, patches: [] };
  });

  /** Send every comment again to a client that cannot read a single change. */
  async function resendComments(client: RoomClient): Promise<void> {
    const message = await loadRoomCommentsMessage(
      commentStore,
      client.roomId,
      resolveCommentAuthor({ grant: client.grant, presenceColor: client.presence.color }),
      CommentSeq.make(0),
    );

    // Reconnecting loads the comments again.
    if (message === null) {
      sendServerError(client.socket, "InternalError", "Could not load room comments", 1011);
    } else if (!client.revoked) sendJson(client.socket, message);
  }

  /**
   * Send a patch to the room. Apps that do not know what else ends with a color token are told, and
   * an app from before shader color links gets the colors instead.
   */
  function broadcastPatch(roomId: RoomId, committed: NewCommit): void {
    const { confirmed, change } = committed;
    const { serverSeq, patch } = confirmed;
    let spelledOut: SyncPatch | undefined;
    const explicit = () => (spelledOut ??= explicitPatch(change.before, patch));

    broadcast(roomId, ServerMessage.cases.PatchAccepted.make({ confirmed }), {
      updateReason: (version) => updateReasonForCommit(version, committed),
      older: (version) => {
        if (version >= colorLinkVersion) return undefined;

        const readable =
          version >= shaderLinkVersion ? explicit() : patchForOlderApp(explicit(), change);

        return readable === patch
          ? undefined
          : ServerMessage.cases.PatchAccepted.make({ confirmed: { serverSeq, patch: readable } });
      },
    });
  }

  type BroadcastOptions = {
    readonly except?: RoomClient;
    /** An app of a version that this flags leaves the room, because it would miss a change. */
    readonly updateReason?: (version: RoomVersion) => UpdateReason | undefined;
    /** The message for an app of an older version, when it differs. */
    readonly older?: (version: RoomVersion) => ServerMessage | undefined;
  };

  function broadcast(
    roomId: RoomId,
    message: ServerMessage,
    { except, updateReason, older }: BroadcastOptions = {},
  ): void {
    const encoded = encodeServerMessage(message);
    const encodedByVersion = new Map<RoomVersion, string>();

    const encodedFor = (version: RoomVersion): string => {
      const known = encodedByVersion.get(version);

      if (known !== undefined) return known;
      const differs = older?.(version);
      const text = differs === undefined ? encoded : encodeServerMessage(differs);
      encodedByVersion.set(version, text);

      return text;
    };

    const canReadComment = (version: RoomVersion): boolean =>
      !Predicate.isTagged(message, "CommentAccepted") ||
      canReadCommentAction(version, message.event.action);

    // `Welcome` lists the current peers, so a joiner only needs the other messages it missed.
    if (
      !Predicate.isTagged(message, "PresenceBroadcast") &&
      !Predicate.isTagged(message, "PeerLeft")
    ) {
      for (const backlog of joinBacklogs) {
        if (backlog.roomId !== roomId) continue;
        const reason = updateReason?.(backlog.roomVersion);

        if (reason !== undefined) backlog.requiresUpdate = reason;
        else if (canReadComment(backlog.roomVersion))
          backlog.messages.push(encodedFor(backlog.roomVersion));
        else backlog.staleComments = true;
      }
    }

    const members = rooms.get(roomId);

    if (members === undefined) return;

    for (const member of Array.from(members)) {
      if (member === except || member.pendingJoin || member.socket.readyState !== WebSocket.OPEN) {
        continue;
      }

      const reason = updateReason?.(member.roomVersion);

      if (reason !== undefined) {
        member.revoked = true;
        members.delete(member);
        sendServerError(
          member.socket,
          "Unauthorized",
          updateErrorText(reason, "continue editing", true),
          4403,
        );
        broadcast(roomId, ServerMessage.cases.PeerLeft.make({ clientId: member.clientId }), {
          except: member,
        });
        continue;
      }

      if (canReadComment(member.roomVersion)) member.socket.send(encodedFor(member.roomVersion));
      else void resendComments(member);
    }
  }

  function listPeers(roomId: RoomId, except?: RoomClient): PeerPresence[] {
    const members = rooms.get(roomId);
    const peers: PeerPresence[] = [];

    if (members !== undefined) {
      for (const member of members) {
        if (member === except || member.pendingJoin) continue;
        peers.push(member.presence);

        for (const agent of member.agents.values()) peers.push(agent);
      }
    }

    const remote = remoteAgents.get(roomId);

    if (remote !== undefined) {
      for (const agent of remote.values()) peers.push(agent);
    }

    return peers;
  }

  function setRemoteAgentPresence(
    roomId: RoomId,
    agentId: ClientId,
    presence: PeerPresence | null,
  ): void {
    if (presence === null) {
      const set = remoteAgents.get(roomId);

      if (set === undefined || !set.delete(agentId)) return;

      if (set.size === 0) remoteAgents.delete(roomId);
      broadcast(roomId, ServerMessage.cases.PeerLeft.make({ clientId: agentId }));

      return;
    }

    let set = remoteAgents.get(roomId);

    if (set === undefined) {
      set = new Map();
      remoteAgents.set(roomId, set);
    }

    set.set(agentId, presence);
    broadcast(roomId, ServerMessage.cases.PresenceBroadcast.make({ peer: presence }));
  }

  function removeClient(client: RoomClient): void {
    const members = rooms.get(client.roomId);

    if (members === undefined || !members.delete(client)) return;

    if (!client.pendingJoin) {
      for (const agentId of client.agents.keys()) {
        broadcast(client.roomId, ServerMessage.cases.PeerLeft.make({ clientId: agentId }), {
          except: client,
        });
      }

      client.agents.clear();
      broadcast(client.roomId, ServerMessage.cases.PeerLeft.make({ clientId: client.clientId }), {
        except: client,
      });
    }

    if (members.size === 0) {
      rooms.delete(client.roomId);
      store.evictRoom(client.roomId);
    }
  }

  function isClientExpired(client: RoomClient): boolean {
    return client.expiresAt !== null && client.expiresAt <= clock();
  }

  function expireClient(client: RoomClient): void {
    if (client.revoked) return;
    client.revoked = true;

    const message =
      client.authSource.kind === "member"
        ? "Your session has expired."
        : "This share link has expired.";

    sendServerError(client.socket, "LinkExpired", message, 4401);
  }

  function findClientsById(roomId: RoomId, clientId: ClientId): RoomClient[] {
    const connected = rooms.get(roomId);

    if (connected === undefined) return [];
    const matches: RoomClient[] = [];

    for (const member of connected) {
      if (member.clientId === clientId && !member.revoked) matches.push(member);
    }

    return matches;
  }

  function canSupersedeClient(
    existing: RoomClient,
    incoming: {
      readonly identity: Access.ConnectionIdentity;
      readonly authSource: Access.AuthSource;
    },
  ): boolean {
    if (existing.authSource.kind === "member" && incoming.authSource.kind === "member") {
      return existing.identity.principalId === incoming.identity.principalId;
    }

    if (existing.authSource.kind === "roomToken" && incoming.authSource.kind === "roomToken") {
      return (
        existing.authSource.tokenHash === incoming.authSource.tokenHash &&
        existing.identity.principalId === incoming.identity.principalId
      );
    }

    return false;
  }

  function supersedeClient(existing: RoomClient): void {
    existing.revoked = true;
    const members = rooms.get(existing.roomId);
    members?.delete(existing);

    for (const agentId of existing.agents.keys()) {
      broadcast(existing.roomId, ServerMessage.cases.PeerLeft.make({ clientId: agentId }), {
        except: existing,
      });
    }

    existing.agents.clear();

    if (existing.socket.readyState === WebSocket.OPEN) {
      existing.socket.close(4000, "Superseded");
    }
  }

  function getConnectionIdentity(
    roomId: RoomId,
    clientId: ClientId,
  ): Access.ConnectionIdentity | undefined {
    const membersSet = rooms.get(roomId);

    if (membersSet === undefined) return undefined;

    for (const member of membersSet) {
      if (!member.pendingJoin && !member.revoked && member.clientId === clientId) {
        return member.identity;
      }
    }

    return undefined;
  }

  const enforcer: LiveAccessEnforcer = {
    notifyMemberRoleChanged: (roomIds, memberId: MemberId, role, reason) => {
      for (const roomId of roomIds) {
        const connected = rooms.get(roomId);

        if (connected === undefined) continue;

        for (const client of connected) {
          if (client.authSource.kind === "member" && client.authSource.memberId === memberId) {
            client.role = role;
            client.identity = { ...client.identity, role };
            client.grant = { ...client.grant, role };
            client.roleVersion += 1;

            if (!client.pendingJoin) {
              sendJson(client.socket, ServerMessage.cases.RoleChanged.make({ role, reason }));
            }
          }
        }
      }
    },
    disconnectMember: (roomIds, memberId: MemberId, code, message, closeCode) => {
      for (const roomId of roomIds) {
        const connected = rooms.get(roomId);

        if (connected === undefined) continue;

        for (const client of Array.from(connected)) {
          if (client.authSource.kind === "member" && client.authSource.memberId === memberId) {
            client.revoked = true;
            sendServerError(client.socket, code, message, closeCode);
          }
        }
      }
    },
    disconnectShareLinks: (roomId, linkIds, code, message, closeCode) => {
      const connected = rooms.get(roomId);

      if (connected === undefined) return;

      for (const client of Array.from(connected)) {
        if (client.authSource.kind === "shareLink" && linkIds.has(client.authSource.linkId)) {
          client.revoked = true;
          sendServerError(client.socket, code, message, closeCode);
        }
      }
    },
    disconnectAnonymousVisitors: (roomId, code, message, closeCode) => {
      const connected = rooms.get(roomId);

      if (connected === undefined) return;

      for (const client of Array.from(connected)) {
        if (client.authSource.kind === "shareLink") {
          client.revoked = true;
          sendServerError(client.socket, code, message, closeCode);
        }
      }
    },
    disconnectSession: (sessionHash, code, message, closeCode) => {
      for (const connected of rooms.values()) {
        for (const client of Array.from(connected)) {
          if (
            client.authSource.kind === "member" &&
            client.authSource.sessionHash === sessionHash
          ) {
            client.revoked = true;
            sendServerError(client.socket, code, message, closeCode);
          }
        }
      }
    },
    disconnectAgentCredential: (credentialId) => {
      remoteMcp.disconnectCredential(credentialId);
    },
    disconnectMemberAgentCredentials: (memberId) => {
      remoteMcp.disconnectMember(memberId);
    },
    handleMemberRoleChangedForAgents: (memberId, newRole) => {
      remoteMcp.handleMemberRoleChanged(memberId, newRole);
    },
  };

  const wss = new WebSocketServer({ noServer: true, maxPayload: maxPayloadBytes });

  wss.on("connection", (socket: WebSocket, req: IncomingMessage) => {
    const headerToken = parseBearer(req.headers.authorization);
    const statedVersion = requestUrl(req)?.searchParams.get(roomVersionParameter) ?? null;
    const roomVersion = parseRoomVersion(statedVersion);
    let activeClient: RoomClient | null = null;
    let aborted = false;
    let queue: Promise<void> = Promise.resolve();
    let joinBacklog: JoinBacklog | null = null;

    function isSocketDead(): boolean {
      return aborted || socket.readyState !== WebSocket.OPEN;
    }

    const handshakeTimer = setTimeout(() => {
      if (activeClient === null && socket.readyState === WebSocket.OPEN) {
        aborted = true;
        sendServerError(socket, "Unauthorized", "Join handshake timed out", 4401);
      }
    }, handshakeTimeoutMs);

    socket.on("pong", () => {
      if (activeClient !== null) activeClient.lastSeenAt = Date.now();
    });

    socket.on("error", () => {
      aborted = true;
      socket.terminate();
    });

    socket.on("close", () => {
      aborted = true;
      clearTimeout(handshakeTimer);

      if (activeClient !== null) {
        removeClient(activeClient);
        activeClient = null;
      }
    });

    const isClientClosed = (target: RoomClient): boolean =>
      target.revoked || aborted || socket.readyState !== WebSocket.OPEN;

    const handleMessage = async (raw: string, byteLength: number): Promise<void> => {
      if (aborted || socket.readyState !== WebSocket.OPEN) return;

      if (activeClient === null && byteLength > maxPreJoinPayloadBytes) {
        aborted = true;
        sendServerError(socket, "InvalidMessage", "Pre-join message exceeds size limit", 1009);

        return;
      }

      const decoded = decodeClientMessage(raw);

      if (Option.isNone(decoded)) {
        aborted = true;
        sendServerError(socket, "InvalidMessage", "Malformed collaboration message", 4400);

        return;
      }

      const msg = decoded.value;

      if (activeClient === null) {
        await ClientMessage.match(msg, {
          Join: async ({
            roomId,
            clientId,
            token,
            shareToken,
            lastSeq,
            lastCommentSeq,
            presence,
          }) => {
            clearTimeout(handshakeTimer);
            const rateKey = clientAddress(req, trustProxy);
            const effectiveToken = token !== undefined ? Redacted.make(token) : headerToken;
            const effectiveShare = shareToken !== undefined ? Redacted.make(shareToken) : undefined;

            const grantResult = await Effect.runPromise(
              access
                .authorize({
                  roomId,
                  token: effectiveToken,
                  ...(effectiveShare !== undefined && { shareToken: effectiveShare }),
                  clientId,
                  fallbackName: presence.name,
                })
                .pipe(
                  Effect.match({
                    onFailure: (error) => ({ ok: false as const, error }),
                    onSuccess: (grant) => ({ ok: true as const, grant }),
                  }),
                ),
            );

            if (!grantResult.ok) {
              aborted = true;

              if (Predicate.isTagged(grantResult.error, "AccessDenied")) {
                const decision = authLimiter.consume(rateKey);

                if (!decision.allowed) {
                  sendServerError(
                    socket,
                    "RateLimited",
                    "Too many access attempts. Please wait and try again.",
                    4429,
                  );

                  return;
                }

                const mapped = mapAccessDeniedToWs(grantResult.error);
                sendServerError(socket, mapped.code, mapped.message, mapped.closeCode);

                return;
              }

              sendServerError(socket, "InternalError", "Could not verify room credentials", 1011);

              return;
            }

            const preExistingConflicts = findClientsById(roomId, clientId).filter(
              (existing) =>
                !canSupersedeClient(existing, {
                  identity: grantResult.grant,
                  authSource: grantResult.grant.authSource,
                }),
            );

            if (preExistingConflicts.length > 0) {
              aborted = true;
              sendServerError(
                socket,
                "ClientIdInUse",
                "Client ID is already in use by another collaborator.",
                4409,
              );

              return;
            }

            if (options.onBeforeLoadRoom !== undefined) {
              await options.onBeforeLoadRoom(roomId);
            }

            joinBacklog = {
              roomId,
              roomVersion,
              messages: [],
              staleComments: false,
              requiresUpdate: undefined,
            };
            joinBacklogs.add(joinBacklog);

            const loadedResult = await Effect.runPromise(
              loadRoomFor(roomVersion, roomId, lastSeq).pipe(
                Effect.match({
                  onFailure: (error) => ({ ok: false as const, error }),
                  onSuccess: (room) => ({ ok: true as const, loaded: room }),
                }),
              ),
            );

            if (!loadedResult.ok) {
              aborted = true;

              const code: ServerErrorCode = Predicate.isTagged(loadedResult.error, "RoomNotFound")
                ? "RoomNotFound"
                : "InternalError";

              sendServerError(
                socket,
                code,
                code === "RoomNotFound"
                  ? "This document room was not found or is no longer available."
                  : "Room unavailable",
                code === "RoomNotFound" ? 4404 : 1011,
              );

              return;
            }

            const { loaded } = loadedResult;

            if ("requiresUpdate" in loaded) {
              aborted = true;
              sendServerError(
                socket,
                "Unauthorized",
                updateErrorText(loaded.requiresUpdate, "open it"),
                4403,
              );

              return;
            }

            const backlogReasonBeforeRecheck = backlogUpdateReason(joinBacklog);

            if (backlogReasonBeforeRecheck !== undefined) {
              aborted = true;
              sendServerError(
                socket,
                "Unauthorized",
                updateErrorText(backlogReasonBeforeRecheck, "open it"),
                4403,
              );

              return;
            }

            const grant = grantResult.grant;

            const identity: Access.ConnectionIdentity = {
              principalId: grant.principalId,
              displayName: grant.displayName,
              role: grant.role,
              isAnonymous: grant.isAnonymous,
              ...(grant.email !== undefined && { email: grant.email }),
            };

            const postLoadConflicts = findClientsById(roomId, clientId).filter(
              (existing) =>
                !canSupersedeClient(existing, { identity, authSource: grant.authSource }),
            );

            if (postLoadConflicts.length > 0) {
              aborted = true;
              sendServerError(
                socket,
                "ClientIdInUse",
                "Client ID is already in use by another collaborator.",
                4409,
              );

              return;
            }

            const peerPresence = toPeerPresence(clientId, presence, {
              identity,
              authSource: grant.authSource,
            });

            const author = resolveCommentAuthor({
              grant,
              presenceColor: peerPresence.color,
            });

            const commentsSyncMessage =
              lastCommentSeq === undefined
                ? null
                : await loadRoomCommentsMessage(commentStore, roomId, author, lastCommentSeq);

            if (lastCommentSeq !== undefined && commentsSyncMessage === null) {
              aborted = true;
              sendServerError(socket, "InternalError", "Could not load room comments", 1011);

              return;
            }

            if (aborted || socket.readyState !== WebSocket.OPEN) return;

            const now = Date.now();

            const client: RoomClient = {
              socket,
              roomId,
              clientId,
              roomVersion,
              role: grant.role,
              identity,
              grant,
              authSource: grant.authSource,
              authCredentials: {
                ...(effectiveToken !== undefined && { token: effectiveToken }),
                ...(effectiveShare !== undefined && { shareToken: effectiveShare }),
              },
              expiresAt: grant.expiresAt ?? null,
              pendingJoin: true,
              revoked: false,
              roleVersion: 0,
              presence: peerPresence,
              agents: new Map(),
              lastSeenAt: now,
              backpressureActive: false,
              patchBucket: { tokens: maxPatchesPerSecond, lastRefill: now },
              presenceBucket: { tokens: maxPresencePerSecond, lastRefill: now },
            };

            // Register before re-checking authorization so LiveAccessEnforcer sees any concurrent
            // removal, downgrade, link revocation, or team-only change from this point onward.
            activeClient = client;
            const membersSet = roomClients(roomId);
            membersSet.add(client);
            const roleVersionBeforeRecheck = client.roleVersion;

            const recheckResult = await Effect.runPromise(
              access
                .authorize({
                  roomId,
                  token: effectiveToken,
                  ...(effectiveShare !== undefined && { shareToken: effectiveShare }),
                  clientId,
                  fallbackName: presence.name,
                })
                .pipe(
                  Effect.match({
                    onFailure: (error) => ({ ok: false as const, error }),
                    onSuccess: (refreshedGrant) => ({ ok: true as const, grant: refreshedGrant }),
                  }),
                ),
            );

            if (client.revoked || isSocketDead()) {
              removeClient(client);
              activeClient = null;

              return;
            }

            if (!recheckResult.ok) {
              removeClient(client);
              activeClient = null;
              aborted = true;

              if (Predicate.isTagged(recheckResult.error, "AccessDenied")) {
                const mapped = mapAccessDeniedToWs(recheckResult.error);
                sendServerError(socket, mapped.code, mapped.message, mapped.closeCode);

                return;
              }

              sendServerError(socket, "InternalError", "Could not verify room credentials", 1011);

              return;
            }

            const refreshed = recheckResult.grant;

            if (client.roleVersion === roleVersionBeforeRecheck) {
              client.role = refreshed.role;
              client.identity = {
                ...client.identity,
                role: refreshed.role,
                displayName: refreshed.displayName,
              };
            }

            client.grant = { ...refreshed, role: client.role };

            client.expiresAt = refreshed.expiresAt ?? null;
            client.presence = toPeerPresence(clientId, presence, {
              identity: client.identity,
              authSource: client.authSource,
            });

            if (isClientExpired(client)) {
              removeClient(client);
              activeClient = null;
              aborted = true;
              expireClient(client);

              return;
            }

            const existingSameId = findClientsById(roomId, clientId).filter(
              (other) => other !== client,
            );

            if (
              existingSameId.some(
                (other) =>
                  !canSupersedeClient(other, {
                    identity: client.identity,
                    authSource: client.authSource,
                  }),
              )
            ) {
              removeClient(client);
              activeClient = null;
              aborted = true;
              sendServerError(
                socket,
                "ClientIdInUse",
                "Client ID is already in use by another collaborator.",
                4409,
              );

              return;
            }

            for (const stale of existingSameId) supersedeClient(stale);

            const backlogReason = backlogUpdateReason(joinBacklog);

            if (backlogReason !== undefined) {
              aborted = true;
              sendServerError(
                socket,
                "Unauthorized",
                updateErrorText(backlogReason, "open it", true),
                4403,
              );

              return;
            }

            client.pendingJoin = false;
            const peers = listPeers(roomId, client);

            sendJson(
              socket,
              ServerMessage.cases.Welcome.make({
                roomId,
                role: client.role,
                principalId: client.identity.principalId,
                displayName: client.identity.displayName,
                isAnonymous: client.identity.isAnonymous,
                seq: loaded.seq,
                snapshot: loaded.snapshot,
                patches: [...loaded.patches],
                peers,
                ...(roomVersion > UNSTATED_ROOM_VERSION && {
                  roomVersion: ROOM_VERSION,
                  commentIdentity: commentIdentityOf(client.grant),
                }),
              }),
            );

            if (commentsSyncMessage !== null) sendJson(socket, commentsSyncMessage);

            // Clients ignore edits and comment events already included in `Welcome` / `CommentsSync`.
            for (const encoded of joinBacklog.messages) socket.send(encoded);

            if (joinBacklog.staleComments) void resendComments(client);

            broadcast(
              roomId,
              ServerMessage.cases.PresenceBroadcast.make({ peer: client.presence }),
              { except: client },
            );
          },
          PushPatch: async () => {
            aborted = true;
            sendServerError(socket, "Unauthorized", "Join a room before sending patches", 4401);
          },
          PushComment: async () => {
            aborted = true;
            sendServerError(socket, "Unauthorized", "Join a room before sending comments", 4401);
          },
          SyncComments: async () => {
            aborted = true;
            sendServerError(socket, "Unauthorized", "Join a room before syncing comments", 4401);
          },
          PresenceUpdate: async () => {
            aborted = true;
            sendServerError(socket, "Unauthorized", "Join a room before sending presence", 4401);
          },
          AgentPresence: async () => {
            aborted = true;
            sendServerError(
              socket,
              "Unauthorized",
              "Join a room before sending agent presence",
              4401,
            );
          },
          Ping: async ({ t }) => {
            sendJson(socket, ServerMessage.cases.Pong.make({ t }));
          },
        });

        return;
      }

      const client = activeClient;

      if (isClientExpired(client)) {
        aborted = true;
        expireClient(client);

        return;
      }

      client.lastSeenAt = Date.now();

      await ClientMessage.match(msg, {
        Join: async () => {
          sendServerError(socket, "InvalidMessage", "Already joined a room");
        },
        PushPatch: async ({ patch }) => {
          if (!canEditRole(client.role)) {
            sendReject(socket, patch.opId, "Unauthorized");

            return;
          }

          if (client.roomVersion < svgPanelsVersion) {
            const currentRep = await Effect.runPromise(
              Effect.option(store.currentReplica(client.roomId)),
            );

            const afterPatch = () =>
              Option.match(currentRep, {
                onNone: () => null,
                onSome: (current) => applyPatch(current, patch),
              });

            const reason: UpdateReason | undefined =
              client.roomVersion < CONTENT_SLOTS_ROOM_VERSION &&
              (namesContentSlots(patch) ||
                (Option.isSome(currentRep) && hasContentSlots(currentRep.value)))
                ? "component slots"
                : client.roomVersion < colorLinkVersion &&
                    (namesNewColorLinks(patch, afterPatch) ||
                      (Option.isSome(currentRep) && hasNewColorLinksInReplica(currentRep.value)))
                  ? "color token links"
                  : client.roomVersion < instanceSizeVersion &&
                      (namesInstanceSizeOverrides(patch) ||
                        (Option.isSome(currentRep) && hasInstanceSizeOverrides(currentRep.value)))
                    ? "instance size overrides"
                    : namesSvgGroupStyles(patch, afterPatch) ||
                        (Option.isSome(currentRep) && hasSvgGroupStylesInReplica(currentRep.value))
                      ? "SVG styles"
                      : undefined;

            if (reason !== undefined) {
              // A rejection would make the app drop this edit. Without one it offers all its unsent
              // edits as a copy, and keeps them for when it is up to date.
              aborted = true;
              client.revoked = true;
              sendServerError(
                socket,
                "Unauthorized",
                updateErrorText(reason, "continue editing"),
                4403,
              );

              return;
            }
          }

          const delayMs = reservePatchDelayMs(client.patchBucket, maxPatchesPerSecond, Date.now());

          if (delayMs > 0) {
            client.backpressureActive = true;
            socket.pause();

            try {
              await sleepMs(delayMs);
            } finally {
              client.backpressureActive = false;
              client.lastSeenAt = Date.now();

              if (socket.readyState === WebSocket.OPEN) socket.resume();
            }

            if (aborted || socket.readyState !== WebSocket.OPEN) return;
          }

          const needsAnchorReconcile = patchDeletesLayers(patch);

          const preReplicaOption = needsAnchorReconcile
            ? await Effect.runPromise(Effect.option(store.currentReplica(client.roomId)))
            : Option.none();

          const committed = await Effect.runPromise(
            store.commitPatch(client.roomId, patch, { sender: client.roomVersion }).pipe(
              Effect.match({
                onFailure: (error) => ({ ok: false as const, error }),
                onSuccess: (result) => ({ ok: true as const, result }),
              }),
            ),
          );

          if (!committed.ok) {
            if (Predicate.isTagged(committed.error, "InvalidPatchError")) {
              sendReject(socket, patch.opId, "InvalidPatch");

              return;
            }

            aborted = true;
            sendServerError(socket, "InternalError", "Could not persist patch", 1011);

            return;
          }

          const { result } = committed;
          options.onAfterCommitBeforeBroadcast?.(result.confirmed);

          if (result.deduplicated) {
            sendJson(
              socket,
              ServerMessage.cases.PatchAccepted.make({ confirmed: result.confirmed }),
            );
          } else {
            broadcastPatch(client.roomId, result);

            if (Option.isSome(preReplicaOption)) {
              const postReplicaOption = await Effect.runPromise(
                Effect.option(store.currentReplica(client.roomId)),
              );

              if (Option.isSome(postReplicaOption)) {
                await reconcileDeletedLayerAnchors(
                  commentStore,
                  client.roomId,
                  preReplicaOption.value,
                  postReplicaOption.value,
                  (message) => broadcast(client.roomId, message),
                );
              }
            }
          }
        },
        PushComment: async ({ mutation }) => {
          if (isClientClosed(client)) return;

          // Re-verify live membership and role from the Access service before committing.
          const roleVersion = client.roleVersion;

          const liveAuth = await Effect.runPromise(
            access
              .authorize({
                roomId: client.roomId,
                token: client.authCredentials.token,
                ...(client.authCredentials.shareToken !== undefined && {
                  shareToken: client.authCredentials.shareToken,
                }),
                clientId: client.clientId,
                fallbackName: client.identity.displayName,
              })
              .pipe(
                Effect.match({
                  onFailure: (error) => ({ ok: false as const, error }),
                  onSuccess: (grant) => ({ ok: true as const, grant }),
                }),
              ),
          );

          if (!liveAuth.ok) {
            if (Predicate.isTagged(liveAuth.error, "AccessDenied")) {
              client.revoked = true;
              aborted = true;
              sendJson(
                socket,
                ServerMessage.cases.CommentRejected.make({
                  opId: mutation.opId,
                  reason: "Unauthorized",
                }),
              );
              const mapped = mapAccessDeniedToWs(liveAuth.error);
              sendServerError(socket, mapped.code, mapped.message, mapped.closeCode);

              return;
            }

            aborted = true;
            sendServerError(socket, "InternalError", "Could not verify room credentials", 1011);

            return;
          }

          if (isClientClosed(client)) return;

          // A role change that arrived during the check is newer than the checked role.
          const liveGrant =
            client.roleVersion === roleVersion
              ? liveAuth.grant
              : { ...liveAuth.grant, role: client.role };

          client.role = liveGrant.role;
          client.grant = liveGrant;
          client.identity = {
            principalId: liveGrant.principalId,
            displayName: liveGrant.displayName,
            role: liveGrant.role,
            isAnonymous: liveGrant.isAnonymous,
            ...(liveGrant.email !== undefined && { email: liveGrant.email }),
          };

          const author = resolveCommentAuthor({
            grant: liveGrant,
            presenceColor: client.presence.color,
          });

          await handlePushComment(
            commentStore,
            client.roomId,
            author,
            mutation,
            {
              send: (message) => sendJson(socket, message),
              broadcast: (message) => broadcast(client.roomId, message),
              failInternal: (reason) => {
                aborted = true;
                sendServerError(socket, "InternalError", reason, 1011);
              },
            },
            commentLimiter,
          );
        },
        SyncComments: async ({ lastCommentSeq }) => {
          if (client.revoked || aborted || socket.readyState !== WebSocket.OPEN) return;

          const author = resolveCommentAuthor({
            grant: client.grant,
            presenceColor: client.presence.color,
          });

          await syncRoomComments(commentStore, client.roomId, author, lastCommentSeq, {
            send: (message) => sendJson(socket, message),
            broadcast: (message) => broadcast(client.roomId, message),
            failInternal: (reason) => {
              aborted = true;
              sendServerError(socket, "InternalError", reason, 1011);
            },
          });
        },
        PresenceUpdate: async ({ presence }) => {
          if (!consumeRate(client.presenceBucket, maxPresencePerSecond, Date.now())) return;
          client.presence = toPeerPresence(client.clientId, presence, {
            identity: client.identity,
            authSource: client.authSource,
          });

          broadcast(
            client.roomId,
            ServerMessage.cases.PresenceBroadcast.make({ peer: client.presence }),
            { except: client },
          );
        },
        AgentPresence: async ({ agentId, presence }) => {
          if (!consumeRate(client.presenceBucket, maxPresencePerSecond, Date.now())) return;

          if (findClientsById(client.roomId, agentId).length > 0) return;

          if (presence === null) {
            if (client.agents.delete(agentId)) {
              broadcast(client.roomId, ServerMessage.cases.PeerLeft.make({ clientId: agentId }), {
                except: client,
              });
            }

            return;
          }

          const agentPeer = toPeerPresence(
            agentId,
            { ...presence, kind: "mcp" },
            client.authSource.kind === "shareLink"
              ? { identity: client.identity, authSource: client.authSource }
              : undefined,
          );

          client.agents.set(agentId, agentPeer);

          broadcast(
            client.roomId,
            ServerMessage.cases.PresenceBroadcast.make({ peer: agentPeer }),
            { except: client },
          );
        },
        Ping: async ({ t }) => {
          sendJson(socket, ServerMessage.cases.Pong.make({ t }));
        },
      });
    };

    socket.on("message", (data, isBinary) => {
      if (aborted) return;

      if (isBinary || !Buffer.isBuffer(data)) {
        aborted = true;
        sendServerError(socket, "InvalidMessage", "Text JSON frames required", 4400);

        return;
      }

      if (activeClient === null && data.byteLength > maxPreJoinPayloadBytes) {
        aborted = true;
        sendServerError(socket, "InvalidMessage", "Pre-join message exceeds size limit", 1009);

        return;
      }

      const byteLength = data.byteLength;
      const text = data.toString("utf8");

      queue = queue
        .then(() => handleMessage(text, byteLength))
        .finally(() => {
          if (joinBacklog !== null) joinBacklogs.delete(joinBacklog);
          joinBacklog = null;
        })
        .catch(() => {
          aborted = true;
          sendServerError(socket, "InternalError", "Unexpected server failure", 1011);
        });
    });
  });

  const heartbeatTimer = setInterval(() => {
    const now = Date.now();

    for (const members of rooms.values()) {
      for (const client of Array.from(members)) {
        if (isClientExpired(client)) {
          expireClient(client);
          continue;
        }

        if (client.backpressureActive) continue;

        if (now - client.lastSeenAt > peerTimeoutMs) {
          removeClient(client);
          client.socket.terminate();
          continue;
        }

        if (client.socket.readyState === WebSocket.OPEN) client.socket.ping();
      }
    }
  }, heartbeatIntervalMs);

  heartbeatTimer.unref();

  async function createRoomProgram(input?: {
    readonly roomId?: RoomId;
    readonly design?: DesignFile;
    readonly comments?: readonly CommentThread[];
  }): Promise<CreatedRoom> {
    const roomId = input?.roomId ?? RoomId.make(randomBytes(12).toString("base64url"));

    return await Effect.runPromise(
      Effect.gen(function* () {
        yield* store.createRoom(roomId, input?.design);

        if (input?.comments !== undefined && input.comments.length > 0) {
          yield* commentStore.seedThreads(roomId, input.comments);
        }

        const editorToken = yield* access.issueToken({ roomId, role: "editor" });
        const viewerToken = yield* access.issueToken({ roomId, role: "viewer" });

        return { roomId, editorToken, viewerToken };
      }),
    );
  }

  function applyCors(req: IncomingMessage, res: ServerResponse): boolean {
    const origin = req.headers.origin;

    if (origin === undefined) return true;

    if (!isOriginAllowed(origin, options.allowedOrigins, false)) return false;
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Draftroom-Share-Token, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID, Idempotency-Key",
    );
    res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
    res.setHeader("Vary", "Origin");

    return true;
  }

  let resolvedPublic = resolvePublicUrls(options.publicUrl, host, requestedPort);
  const isLoopbackHost = loopbackHosts.has(host);

  const remoteMcp = createRemoteMcpController({
    store,
    commentStore,
    agentCredentials,
    authLimiter,
    get publicUrl() {
      return resolvedPublic.publicUrl;
    },
    trustProxy,
    now: clock,
    ...(options.maxMcpBodyBytes !== undefined && { maxBodyBytes: options.maxMcpBodyBytes }),
    ...(options.maxMcpSessions !== undefined && { maxSessions: options.maxMcpSessions }),
    ...(options.maxMcpSessionsPerCredential !== undefined && {
      maxSessionsPerCredential: options.maxMcpSessionsPerCredential,
    }),
    ...(options.mcpSessionIdleTimeoutMs !== undefined && {
      sessionIdleTimeoutMs: options.mcpSessionIdleTimeoutMs,
    }),
    isOriginAllowed: (origin, hasBearer) =>
      isOriginAllowed(origin, options.allowedOrigins, hasBearer),
    parseBearer,
    readBody,
    broadcastRoomMessage: (roomId, message) => broadcast(roomId, message),
    broadcastPatch,
    setRemoteAgentPresence,
    ...(options.onAfterCommitBeforeBroadcast !== undefined && {
      onAfterCommitBeforeBroadcast: options.onAfterCommitBeforeBroadcast,
    }),
  });

  const signInCodes = makeSignInCodes(clock);

  const oauthHttp = createOAuthHttpHandler({
    store,
    members: memberStore,
    oauth: oauthStore,
    authLimiter,
    get publicUrl() {
      return resolvedPublic.publicUrl;
    },
    trustProxy,
    now: clock,
    signInCodes,
    readBody,
    disconnectAgentCredentials: (ids) => remoteMcp.disconnectCredentials(ids),
  });

  const authorizeRequest: ServerExtensionContext["authorizeRequest"] = (req, roomId) => {
    const rawShareHeader = req.headers["x-draftroom-share-token"];

    const shareToken =
      Predicate.isString(rawShareHeader) && rawShareHeader.trim().length > 0
        ? Redacted.make(rawShareHeader.trim())
        : undefined;

    return access.authorize({
      roomId,
      token: parseBearer(req.headers.authorization),
      ...(shareToken !== undefined && { shareToken }),
    });
  };

  const httpServer = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");

    const pathname = requestUrl(req)?.pathname;

    if (pathname === undefined) {
      res.writeHead(400).end();

      return;
    }

    // The sign-in page posts to its own server, which need not be an allowed editor origin.
    if (pathname !== "/oauth/authorize" && !applyCors(req, res)) {
      res.writeHead(403).end();

      return;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204).end();

      return;
    }

    if (req.method === "GET" && pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));

      return;
    }

    void (async () => {
      if (pathname === "/mcp") {
        await remoteMcp.handleRequest(req, res);

        return;
      }

      const handledByOAuth = await oauthHttp.handleRequest(req, res, pathname);

      if (handledByOAuth) return;

      const handledBySharing = await handleSharingHttpRequest(req, res, pathname, {
        store,
        access,
        members: memberStore,
        invitations,
        agentCredentials,
        signInCodes,
        mailSender,
        authLimiter,
        inviteLimiter,
        maxPayloadBytes,
        publicUrl: resolvedPublic.publicUrl,
        publicWsUrl: resolvedPublic.publicWsUrl,
        trustProxy,
        isLoopbackHost,
        allowLoopbackCreate: options.allowLoopbackCreate ?? false,
        isOriginAllowed: (origin, hasBearer) =>
          isOriginAllowed(origin, options.allowedOrigins, hasBearer),
        parseBearer,
        readBody,
        enforcer,
      });

      if (handledBySharing) return;

      const handledByComments = await handleCommentsHttpRequest(req, res, pathname, {
        commentStore,
        authorizeRequest,
        authLimiter,
        trustProxy,
        readBody,
        maxPayloadBytes,
      });

      if (handledByComments) return;

      const customHandler = options.onHttpRequest;

      if (customHandler !== undefined) {
        const handled = await customHandler(req, res, {
          store,
          commentStore,
          access,
          authorizeRequest,
          getConnectionIdentity,
        });

        if (handled || res.headersSent) return;
      }

      if (!res.headersSent) res.writeHead(404).end();
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "InternalError" }));
    });
  });

  let closing = false;
  let closePromise: Promise<void> | null = null;

  httpServer.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (closing) {
      socket.destroy();

      return;
    }

    const pathname = requestUrl(req)?.pathname;

    if (pathname !== "/ws" && pathname !== "/collab") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();

      return;
    }

    const hasBearer = parseBearer(req.headers.authorization) !== undefined;

    if (!isOriginAllowed(req.headers.origin, options.allowedOrigins, hasBearer)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();

      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(requestedPort, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const addr = httpServer.address();

  const boundPort = addr !== null && !Predicate.isString(addr) ? addr.port : requestedPort;

  const hostForUrl = formatHostForUrl(host);
  const url = "http://" + hostForUrl + ":" + String(boundPort);
  const wsUrl = "ws://" + hostForUrl + ":" + String(boundPort) + "/ws";
  const mcpUrl = url + "/mcp";
  resolvedPublic = resolvePublicUrls(options.publicUrl, host, boundPort);
  const publicMcpUrl = resolvedPublic.publicUrl.replace(/\/+$/, "") + "/mcp";

  return {
    host,
    port: boundPort,
    url,
    wsUrl,
    mcpUrl,
    publicUrl: resolvedPublic.publicUrl,
    publicWsUrl: resolvedPublic.publicWsUrl,
    publicMcpUrl,
    store,
    commentStore,
    access,
    members: memberStore,
    invitations,
    agentCredentials,
    oauth: oauthStore,
    mailSinkDir,
    mailSender,
    adminToken,
    createRoom: createRoomProgram,
    close: () => {
      if (closePromise !== null) return closePromise;
      closing = true;
      closePromise = (async () => {
        clearInterval(heartbeatTimer);
        await remoteMcp.close();

        for (const client of wss.clients) client.terminate();

        await new Promise<void>((resolve) => {
          wss.close(() => {
            httpServer.close(() => resolve());
            httpServer.closeAllConnections();
          });
        });

        store.close();
      })();

      return closePromise;
    },
  };
}
