import { createHash, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Match, Option, Predicate, Schema, Semaphore, type Redacted } from "effect";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ToolSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  canEditRole,
  canonicalJson,
  ClientId,
  CommentAction,
  CommentAuthorId,
  CommentThreadNotFound,
  describeMcpToolSpec,
  diffReplica,
  EditCall,
  editTools,
  getCommentThread,
  listCommentThreadAuthors,
  listCommentThreads,
  UNTRUSTED_COMMENT_NOTICE,
  mcpInstructions,
  mcpServerInfo,
  normalizeReplica,
  PageId,
  ReadCall,
  sanitizeClientField,
  ServerMessage,
  ToolCall,
  toolResult,
  tools,
  type AccessRole,
  type AgentCredentialId,
  type CommentInvalidError,
  type CommentLimitExceededError,
  type CommentNotFoundError,
  type CommentStatus,
  type CommentThreadId,
  type CommentUnauthorizedError,
  type ConfirmedPatch,
  type LayerId,
  type MemberId,
  type PeerPresence,
  type RoomId,
} from "@draftroom/core";
import {
  roleRank,
  type AgentAuthGrant,
  type AgentCredentialRole,
  type AgentCredentialsStore,
} from "./agent-credentials.ts";
import { patchDeletesLayers, reconcileDeletedLayerAnchors } from "./comments-handler.ts";
import type { CommentStore } from "./comments-store.ts";
import { executeServerReadTool, planServerEditTool } from "./mcp-tools.ts";
import { clientAddress, type SlidingWindowLimiter } from "./rate-limit.ts";
import type { CommitResult, RoomNotFound, RoomStore, StorageError } from "./storage.ts";

const DEFAULT_MAX_MCP_BODY_BYTES = 2 * 1024 * 1024;

const DEFAULT_MAX_MCP_SESSIONS = 64;

const DEFAULT_MAX_SESSIONS_PER_CREDENTIAL = 4;

const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const AGENT_COLOR = "#10b981";

const FORBIDDEN_QUERY_CREDENTIAL_PARAMS = new Set([
  "token",
  "access_token",
  "api_key",
  "apikey",
  "key",
  "secret",
  "authorization",
]);

function describeTool(
  entry: (typeof tools)[number] | (typeof editTools)[number],
  readOnlyHint: boolean,
): Tool {
  return ToolSchema.parse(describeMcpToolSpec(entry, readOnlyHint));
}

/** Read-only MCP tool manifest derived directly from `@draftroom/core`. */
const remoteReadOnlyManifest: readonly Tool[] = tools.map((entry) => describeTool(entry, true));

/** Editable MCP tool manifest derived directly from `@draftroom/core`. */
const remoteEditableManifest: readonly Tool[] = [
  ...remoteReadOnlyManifest,
  ...editTools.map((entry) => describeTool(entry, false)),
];

const decodeReadCall = Schema.decodeUnknownEffect(ReadCall, { onExcessProperty: "error" });

const decodeToolCall = Schema.decodeUnknownEffect(ToolCall, { onExcessProperty: "error" });

const isEditCall = Schema.is(EditCall);

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const StoredToolResultSchema = Schema.fromJsonString(
  Schema.Struct({
    isError: Schema.Boolean,
    data: Schema.JsonObject,
  }),
);

const decodeStoredToolResult = Schema.decodeUnknownOption(StoredToolResultSchema);

const encodeStoredToolResult = Schema.encodeSync(StoredToolResultSchema);

type CommentToolError =
  | CommentThreadNotFound
  | CommentNotFoundError
  | CommentInvalidError
  | CommentLimitExceededError
  | CommentUnauthorizedError
  | RoomNotFound
  | StorageError;

function commentFailure(error: CommentToolError) {
  return Match.value(error).pipe(
    Match.tagsExhaustive({
      CommentThreadNotFound: ({ threadId }) =>
        toolResult(true, { code: "CommentThreadNotFound", threadId }),
      CommentNotFoundError: ({ reason }) =>
        toolResult(true, { code: "CommentStatusDenied", reason }),
      CommentInvalidError: ({ reason }) =>
        toolResult(true, { code: "CommentStatusDenied", reason }),
      CommentLimitExceededError: ({ reason }) =>
        toolResult(true, { code: "CommentStatusDenied", reason }),
      CommentUnauthorizedError: ({ reason }) =>
        toolResult(true, { code: "CommentStatusDenied", reason }),
      RoomNotFound: () =>
        toolResult(true, {
          code: "Unauthorized",
          message: "Invalid or unauthorized agent credential.",
        }),
      StorageError: () =>
        toolResult(true, { code: "InternalError", message: "Could not read or save comments." }),
    }),
  );
}

/** Dependencies wired from `server.ts` into the remote Streamable HTTP MCP handler. */
export interface McpHttpContext {
  readonly store: RoomStore;
  readonly commentStore: CommentStore;
  readonly agentCredentials: AgentCredentialsStore;
  readonly authLimiter: SlidingWindowLimiter;
  readonly publicUrl: string;
  readonly trustProxy: boolean;
  readonly now: () => number;
  readonly maxBodyBytes?: number;
  readonly maxSessions?: number;
  readonly maxSessionsPerCredential?: number;
  readonly sessionIdleTimeoutMs?: number;
  readonly isOriginAllowed: (origin: string | undefined, hasBearerAuth: boolean) => boolean;
  readonly parseBearer: (header: string | undefined) => Redacted.Redacted | undefined;
  readonly readBody: (req: IncomingMessage, maxBytes: number) => Promise<string | null>;
  readonly broadcastRoomMessage: (roomId: RoomId, message: ServerMessage) => void;
  /** Send a new change to everyone in the room, in the form that each app can read. */
  readonly broadcastPatch: (roomId: RoomId, committed: CommitResult) => void;
  readonly setRemoteAgentPresence: (
    roomId: RoomId,
    agentId: ClientId,
    presence: PeerPresence | null,
  ) => void;
  readonly onAfterCommitBeforeBroadcast?: (confirmed: ConfirmedPatch) => void;
}

type ActiveMcpSession = {
  readonly sessionId: string;
  readonly credentialId: AgentCredentialId;
  readonly createdByMemberId: MemberId;
  readonly roomId: RoomId;
  readonly role: AgentCredentialRole;
  readonly token: Redacted.Redacted;
  readonly agentClientId: ClientId;
  agentName: string;
  activePageId: PageId;
  readonly workingBoards: Set<LayerId>;
  readonly server: Server;
  readonly transport: StreamableHTTPServerTransport;
  lastActivityAt: number;
  expiresAt: number | null;
  closed: boolean;
};

/** Handle for routing `/mcp` requests and enforcing live revocation from sharing hooks. */
export interface RemoteMcpController {
  readonly handleRequest: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  readonly disconnectCredential: (credentialId: AgentCredentialId) => void;
  readonly disconnectCredentials: (credentialIds: readonly AgentCredentialId[]) => void;
  readonly disconnectMember: (memberId: MemberId) => void;
  readonly handleMemberRoleChanged: (memberId: MemberId, newRole: AccessRole) => void;
  readonly activeSessionCount: () => number;
  readonly close: () => Promise<void>;
}

const MetaIdempotencySchema = Schema.Struct({
  _meta: Schema.optionalKey(
    Schema.Struct({
      idempotencyKey: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(256))),
    }),
  ),
});

const decodeMetaIdempotency = Schema.decodeUnknownOption(MetaIdempotencySchema);

function isJsonArray(value: Schema.Json): value is Schema.JsonArray {
  return Array.isArray(value);
}

function isRecord(value: Schema.Json): value is { readonly [key: string]: Schema.Json } {
  return value !== null && !Array.isArray(value) && Predicate.isObject(value);
}

function isInitializeBody(body: Schema.Json): boolean {
  if (isJsonArray(body)) {
    return body.some((entry) => isRecord(entry) && entry.method === "initialize");
  }

  return isRecord(body) && body.method === "initialize";
}

function extractHeaderString(
  headers: Readonly<Record<string, string | string[] | undefined>> | undefined,
  name: string,
): string | undefined {
  if (headers === undefined) return undefined;
  const raw = headers[name];

  if (Predicate.isString(raw)) return raw;

  if (Array.isArray(raw)) return raw[0];

  return undefined;
}

function extractMetaIdempotencyKey(params: Schema.Json): string | undefined {
  const parsed = decodeMetaIdempotency(params);

  if (Option.isNone(parsed)) return undefined;
  const entries = new Map(Object.entries(parsed.value));
  const meta = entries.get("_meta");

  if (meta === undefined || !Predicate.isObject(meta)) return undefined;
  const metaEntries = new Map(Object.entries(meta));
  const candidate = metaEntries.get("idempotencyKey");

  if (!Predicate.isString(candidate)) return undefined;
  const trimmed = candidate.trim();

  return trimmed.length > 0 && trimmed.length <= 256 ? trimmed : undefined;
}

function sendRateLimited(res: ServerResponse, retryAfterMs: number): void {
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
  res.writeHead(429, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      error: "RateLimited",
      message: "Too many authentication attempts. Please wait and try again.",
    }),
  );
}

function computeRequestDigest(name: string, args: Schema.Json): string {
  return createHash("sha256")
    .update(canonicalJson({ name, arguments: args }), "utf8")
    .digest("hex");
}

function hasQueryCredential(rawUrl: string | undefined): boolean {
  if (rawUrl === undefined || !rawUrl.includes("?")) return false;
  const url = new URL(rawUrl, "http://127.0.0.1");

  for (const key of url.searchParams.keys()) {
    if (FORBIDDEN_QUERY_CREDENTIAL_PARAMS.has(key.toLowerCase())) return true;
  }

  return false;
}

/**
 * Create the remote Streamable HTTP MCP endpoint controller for the collaboration server.
 * Serves `/mcp` directly over SQLite replicas with no browser editor required.
 */
export function createRemoteMcpController(ctx: McpHttpContext): RemoteMcpController {
  const maxBodyBytes = ctx.maxBodyBytes ?? DEFAULT_MAX_MCP_BODY_BYTES;
  const maxSessions = ctx.maxSessions ?? DEFAULT_MAX_MCP_SESSIONS;

  const maxSessionsPerCredential =
    ctx.maxSessionsPerCredential ?? DEFAULT_MAX_SESSIONS_PER_CREDENTIAL;

  const sessionIdleTimeoutMs = ctx.sessionIdleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;

  const sessions = new Map<string, ActiveMcpSession>();
  const roomLocks = new Map<RoomId, Semaphore.Semaphore>();

  function roomLock(roomId: RoomId): Semaphore.Semaphore {
    let lock = roomLocks.get(roomId);

    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      roomLocks.set(roomId, lock);
    }

    return lock;
  }

  function resourceMetadataHeader(): string {
    const base = ctx.publicUrl.replace(/\/+$/, "");

    return 'Bearer resource_metadata="' + base + '/.well-known/oauth-protected-resource"';
  }

  function sendUnauthorized(res: ServerResponse): void {
    res.setHeader("WWW-Authenticate", resourceMetadataHeader());
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: "Unauthorized",
        message: "Invalid or unauthorized agent credential.",
      }),
    );
  }

  function publishPresence(session: ActiveMcpSession): void {
    if (session.closed) return;

    ctx.setRemoteAgentPresence(session.roomId, session.agentClientId, {
      clientId: session.agentClientId,
      name: session.agentName,
      color: AGENT_COLOR,
      kind: "mcp",
      pageId: session.activePageId,
      cursor: null,
      selection: [...session.workingBoards].slice(0, 256),
    });
  }

  function teardownSession(session: ActiveMcpSession): void {
    if (session.closed) return;
    session.closed = true;
    sessions.delete(session.sessionId);
    ctx.setRemoteAgentPresence(session.roomId, session.agentClientId, null);
    void session.transport.close().catch(() => undefined);
    void session.server.close().catch(() => undefined);
  }

  function disconnectCredential(credentialId: AgentCredentialId): void {
    for (const session of Array.from(sessions.values())) {
      if (session.credentialId === credentialId) teardownSession(session);
    }
  }

  function disconnectCredentials(credentialIds: readonly AgentCredentialId[]): void {
    const idSet = new Set<AgentCredentialId>(credentialIds);

    for (const session of Array.from(sessions.values())) {
      if (idSet.has(session.credentialId)) teardownSession(session);
    }
  }

  function disconnectMember(memberId: MemberId): void {
    for (const session of Array.from(sessions.values())) {
      if (session.createdByMemberId === memberId) teardownSession(session);
    }
  }

  function handleMemberRoleChanged(memberId: MemberId, newRole: AccessRole): void {
    for (const session of Array.from(sessions.values())) {
      if (session.createdByMemberId !== memberId) continue;

      if (roleRank(newRole) < roleRank(session.role) || !canEditRole(newRole)) {
        teardownSession(session);
      }
    }
  }

  const cleanupTimer = setInterval(
    () => {
      const ts = ctx.now();

      for (const session of Array.from(sessions.values())) {
        const idleExpired = ts - session.lastActivityAt > sessionIdleTimeoutMs;
        const credExpired = session.expiresAt !== null && session.expiresAt <= ts;

        if (idleExpired || credExpired) teardownSession(session);
      }
    },
    Math.max(100, Math.min(30_000, Math.floor(sessionIdleTimeoutMs / 2))),
  );

  cleanupTimer.unref();

  async function resolveDefaultPageId(roomId: RoomId): Promise<PageId> {
    return await Effect.runPromise(
      ctx.store.currentReplica(roomId).pipe(
        Effect.map((replica) => normalizeReplica(replica).activePageId),
        Effect.orElseSucceed(() => PageId.make("canvas")),
      ),
    );
  }

  /** Resolve or reopen one thread as the agent, so people can see who did it. */
  const setThreadStatus = Effect.fn("mcp.server.setThreadStatus")(function* (
    grant: AgentAuthGrant,
    args: { readonly threadId: CommentThreadId; readonly status: CommentStatus },
  ) {
    const existing = (yield* ctx.commentStore.listThreads(grant.roomId)).find(
      (thread) => thread.id === args.threadId,
    );

    if (existing === undefined) {
      return yield* new CommentThreadNotFound({ threadId: args.threadId });
    }

    const reply = (status: CommentStatus, updatedAt: number, resolvedAt: number | null) => ({
      untrustedUserContent: true,
      contentNotice: UNTRUSTED_COMMENT_NOTICE,
      threadId: args.threadId,
      status,
      previousStatus: existing.status,
      updatedAt,
      resolvedAt,
    });

    if (existing.status === args.status) {
      return reply(existing.status, existing.updatedAt, existing.resolvedAt ?? null);
    }

    const seq = yield* ctx.agentCredentials.allocateOpSeq(grant.credentialId);

    const { event } = yield* ctx.commentStore.commitComment(
      grant.roomId,
      {
        id: CommentAuthorId.make("agent:" + grant.credentialId),
        name: grant.name,
        color: AGENT_COLOR,
        role: grant.role,
        canComment: true,
        identity: "personal",
      },
      {
        opId: { clientId: ClientId.make("mcp:" + grant.credentialId), seq },
        action: CommentAction.cases.SetThreadStatus.make(args),
      },
    );

    if (event !== null) {
      ctx.broadcastRoomMessage(grant.roomId, ServerMessage.cases.CommentAccepted.make({ event }));
    }

    const updatedAt = event?.timestamp ?? existing.updatedAt;

    return reply(args.status, updatedAt, args.status === "resolved" ? updatedAt : null);
  });

  function attachHandlers(session: ActiveMcpSession): void {
    session.server.setRequestHandler(ListToolsRequestSchema, async () => {
      const auth = await Effect.runPromise(
        ctx.agentCredentials.authorizeToken(session.token, { touchLastUsed: false }).pipe(
          Effect.match({
            onFailure: () => null,
            onSuccess: (grant) => grant,
          }),
        ),
      );

      if (auth === null) {
        teardownSession(session);

        return { tools: [] };
      }

      session.expiresAt = auth.expiresAt;

      return {
        tools: canEditRole(auth.role) ? [...remoteEditableManifest] : [...remoteReadOnlyManifest],
      };
    });

    session.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const toolName = request.params.name;
      const rawArgs = request.params.arguments ?? {};

      const authResult = await Effect.runPromise(
        ctx.agentCredentials.authorizeToken(session.token).pipe(
          Effect.match({
            onFailure: () => null,
            onSuccess: (grant) => grant,
          }),
        ),
      );

      if (authResult === null) {
        teardownSession(session);

        return toolResult(true, {
          code: "Unauthorized",
          message: "Agent credential is no longer valid.",
        });
      }

      session.lastActivityAt = ctx.now();
      session.expiresAt = authResult.expiresAt;

      const peer = session.server.getClientVersion();
      const sanitizedPeerName = sanitizeClientField(peer?.name, 40);

      if (sanitizedPeerName !== undefined && !session.agentName.includes(sanitizedPeerName)) {
        session.agentName = (authResult.name + " (" + sanitizedPeerName + ")").slice(0, 80);
      }

      publishPresence(session);

      const allowEdits = canEditRole(authResult.role);

      const decoded = await Effect.runPromise(
        (allowEdits ? decodeToolCall : decodeReadCall)({
          name: toolName,
          arguments: rawArgs,
        }).pipe(
          Effect.match({
            onFailure: () => null,
            onSuccess: (call) => call,
          }),
        ),
      );

      if (decoded === null) {
        const parsedAsAny = await Effect.runPromise(
          decodeToolCall({ name: toolName, arguments: rawArgs }).pipe(
            Effect.match({
              onFailure: () => null,
              onSuccess: (call) => call,
            }),
          ),
        );

        if (parsedAsAny !== null && isEditCall(parsedAsAny) && !allowEdits) {
          return toolResult(true, {
            code: "ReadOnly",
            message: "This credential has Viewer (read-only) access and cannot edit this document.",
          });
        }

        return toolResult(true, { code: "InvalidArguments" });
      }

      if (
        decoded.name === "list_comment_threads" ||
        decoded.name === "get_comment_thread" ||
        decoded.name === "list_comment_thread_authors"
      ) {
        return await Effect.runPromise(
          Effect.gen(function* () {
            const replica = yield* ctx.store.currentReplica(authResult.roomId);
            const design = normalizeReplica(replica);
            const threads = yield* ctx.commentStore.listThreads(authResult.roomId);

            if (decoded.name === "list_comment_threads") {
              return listCommentThreads(design, threads, decoded.arguments);
            }

            if (decoded.name === "list_comment_thread_authors") {
              return listCommentThreadAuthors(design, threads, decoded.arguments);
            }

            return yield* getCommentThread(design, threads, decoded.arguments);
          }).pipe(
            Effect.match({
              onFailure: commentFailure,
              onSuccess: (data) => toolResult(false, data),
            }),
          ),
        );
      }

      if (decoded.name === "set_comment_thread_status") {
        return await Effect.runPromise(
          setThreadStatus(authResult, decoded.arguments).pipe(
            Effect.match({
              onFailure: commentFailure,
              onSuccess: (data) => toolResult(false, data),
            }),
          ),
        );
      }

      if (!isEditCall(decoded)) {
        return await Effect.runPromise(
          Effect.gen(function* () {
            const replica = yield* ctx.store.currentReplica(authResult.roomId);
            const design = normalizeReplica(replica);

            return yield* executeServerReadTool(decoded, design);
          }).pipe(
            Effect.match({
              onFailure: (error) =>
                Match.value(error).pipe(
                  Match.tagsExhaustive({
                    BrowserRequired: ({ tool, requires, message }) =>
                      toolResult(true, { code: "BrowserRequired", tool, requires, message }),
                    RemoteNodeNotFound: ({ nodeId }) =>
                      toolResult(true, { code: "NodeNotFound", nodeId }),
                    NoImageFill: ({ nodeId, reason }) =>
                      toolResult(true, { code: "NoImageFill", nodeId, reason }),
                    RemoteSearchScopeNotFound: () =>
                      toolResult(true, { code: "SearchScopeNotFound" }),
                    RoomNotFound: () =>
                      toolResult(true, {
                        code: "Unauthorized",
                        message: "Invalid or unauthorized agent credential.",
                      }),
                    StorageError: () =>
                      toolResult(true, {
                        code: "InternalError",
                        message: "Could not read document.",
                      }),
                  }),
                ),
              onSuccess: (res) => toolResult(false, res.data, res.attachment),
            }),
          ),
        );
      }

      // Mutating call: serialize per room, check idempotency, plan, diffReplica, commitPatch, broadcast.
      const headerKey = extractHeaderString(extra.requestInfo?.headers, "idempotency-key")?.trim();
      const paramsJson = Schema.decodeUnknownOption(Schema.Json)(request.params);

      const explicitKey =
        headerKey !== undefined && headerKey.length > 0 && headerKey.length <= 256
          ? headerKey
          : Option.isSome(paramsJson)
            ? extractMetaIdempotencyKey(paramsJson.value)
            : undefined;

      const idempotencyKey =
        explicitKey ??
        "session:" + (extra.sessionId ?? session.sessionId) + ":req:" + String(extra.requestId);

      const rawArgsJson = Schema.decodeUnknownOption(Schema.Json)(rawArgs);

      const requestDigest = computeRequestDigest(
        decoded.name,
        Option.isSome(rawArgsJson) ? rawArgsJson.value : {},
      );

      const lock = roomLock(authResult.roomId);

      return await Effect.runPromise(
        lock.withPermit(
          Effect.gen(function* () {
            const existing = yield* ctx.agentCredentials.lookupIdempotency(
              authResult.roomId,
              authResult.credentialId,
              idempotencyKey,
            );

            if (existing !== undefined) {
              if (existing.requestDigest !== requestDigest) {
                return toolResult(true, {
                  code: "IdempotencyConflict",
                  message: "Idempotency key was already used with different tool arguments.",
                });
              }

              const cached = decodeStoredToolResult(existing.responseJson);

              if (Option.isSome(cached)) {
                return toolResult(cached.value.isError, cached.value.data);
              }
            }

            // Re-verify live role under the room lock before applying.
            const liveAuth = yield* ctx.agentCredentials.authorizeToken(session.token, {
              touchLastUsed: false,
            });

            if (!canEditRole(liveAuth.role)) {
              return toolResult(true, {
                code: "ReadOnly",
                message:
                  "This credential has Viewer (read-only) access and cannot edit this document.",
              });
            }

            const replica = yield* ctx.store.currentReplica(authResult.roomId);
            const design = normalizeReplica(replica);
            const plan = yield* planServerEditTool(decoded, design);

            if (plan.kind === "noop") {
              if (plan.affectedBoards === null) {
                session.workingBoards.clear();
              } else if (plan.affectedBoards !== undefined) {
                for (const boardId of plan.affectedBoards) session.workingBoards.delete(boardId);
              }

              publishPresence(session);

              return toolResult(false, plan.data);
            }

            const opSeq = yield* ctx.agentCredentials.allocateOpSeq(authResult.credentialId);
            const opClientId = ClientId.make("mcp:" + authResult.credentialId);
            const patch = diffReplica(replica, plan.design, { clientId: opClientId, seq: opSeq });

            if (patch.ops.length > 0) {
              const committed = yield* ctx.store.commitPatch(authResult.roomId, patch, {
                alongside: (confirmed) =>
                  ctx.agentCredentials.recordIdempotency({
                    roomId: authResult.roomId,
                    credentialId: authResult.credentialId,
                    idempotencyKey,
                    requestDigest,
                    opClientId,
                    opSeq,
                    serverSeq: confirmed.serverSeq,
                    responseJson: encodeStoredToolResult({ isError: false, data: plan.data }),
                  }),
              });

              ctx.onAfterCommitBeforeBroadcast?.(committed.confirmed);

              if (!committed.deduplicated) {
                ctx.broadcastPatch(authResult.roomId, committed);

                // Comments pinned to a deleted layer keep their last place on the page.
                if (patchDeletesLayers(patch)) {
                  const after = yield* ctx.store.currentReplica(authResult.roomId);

                  yield* Effect.promise(() =>
                    reconcileDeletedLayerAnchors(
                      ctx.commentStore,
                      authResult.roomId,
                      replica,
                      after,
                      (message) => ctx.broadcastRoomMessage(authResult.roomId, message),
                    ),
                  );
                }
              }
            }

            session.activePageId = plan.activePageId;

            for (const boardId of plan.touchedBoards) session.workingBoards.add(boardId);
            publishPresence(session);

            return toolResult(false, plan.data);
          }).pipe(
            Effect.match({
              onFailure: (error) =>
                Match.value(error).pipe(
                  Match.tagsExhaustive({
                    BrowserRequired: ({ tool, requires, message }) =>
                      toolResult(true, { code: "BrowserRequired", tool, requires, message }),
                    RemoteInvalidEdit: ({ code, reason }) => toolResult(true, { code, reason }),
                    RemoteInvalidStyle: ({ property }) =>
                      toolResult(true, { code: "InvalidStyle", property }),
                    InvalidPatchError: ({ reason }) =>
                      toolResult(true, { code: "InvalidEdit", reason }),
                    SchemaError: () => toolResult(true, { code: "InvalidEdit" }),
                    AgentAuthDenied: () => {
                      teardownSession(session);

                      return toolResult(true, {
                        code: "Unauthorized",
                        message: "Agent credential is no longer valid.",
                      });
                    },
                    RoomNotFound: () =>
                      toolResult(true, {
                        code: "Unauthorized",
                        message: "Invalid or unauthorized agent credential.",
                      }),
                    StorageError: () =>
                      toolResult(true, {
                        code: "InternalError",
                        message: "Could not commit document edit.",
                      }),
                  }),
                ),
              onSuccess: (res) => res,
            }),
          ),
        ),
      );
    });
  }

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("Cache-Control", "no-store");

    // 1. Origin check (non-browser agents omit Origin; browser cross-origin must match allowedOrigins).
    if (req.headers.origin !== undefined && !ctx.isOriginAllowed(req.headers.origin, false)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "ForbiddenOrigin" }));

      return;
    }

    // 2. Method check.
    if (req.method !== "POST" && req.method !== "GET" && req.method !== "DELETE") {
      res.writeHead(405, { Allow: "GET, POST, DELETE" }).end();

      return;
    }

    const rateKey = clientAddress(req, ctx.trustProxy);

    // 3. Reject credentials passed in URL query strings.
    if (hasQueryCredential(req.url)) {
      const decision = ctx.authLimiter.consume(rateKey);

      if (!decision.allowed) {
        sendRateLimited(res, decision.retryAfterMs);

        return;
      }

      sendUnauthorized(res);

      return;
    }

    // 4. Require Authorization: Bearer <token>.
    const token = ctx.parseBearer(req.headers.authorization);

    if (token === undefined) {
      const decision = ctx.authLimiter.consume(rateKey);

      if (!decision.allowed) {
        sendRateLimited(res, decision.retryAfterMs);

        return;
      }

      sendUnauthorized(res);

      return;
    }

    // 5. Authenticate credential (uniform 401 without revealing room existence).
    const authResult = await Effect.runPromise(
      ctx.agentCredentials.authorizeToken(token).pipe(
        Effect.match({
          onFailure: (error) => ({ ok: false as const, error }),
          onSuccess: (grant) => ({ ok: true as const, grant }),
        }),
      ),
    );

    if (!authResult.ok) {
      if (Predicate.isTagged(authResult.error, "AgentAuthDenied")) {
        const decision = ctx.authLimiter.consume(rateKey);

        if (!decision.allowed) {
          sendRateLimited(res, decision.retryAfterMs);

          return;
        }

        sendUnauthorized(res);

        return;
      }

      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "InternalError" }));

      return;
    }

    const grant: AgentAuthGrant = authResult.grant;
    const rawSessionHeader = req.headers["mcp-session-id"];
    const sessionId = Predicate.isString(rawSessionHeader) ? rawSessionHeader.trim() : undefined;

    // 6. Existing session lookup for GET / DELETE / POST with Mcp-Session-Id.
    if (sessionId !== undefined && sessionId.length > 0) {
      const existing = sessions.get(sessionId);

      if (existing === undefined || existing.closed) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32001, message: "MCP session not found or closed." },
            id: null,
          }),
        );

        return;
      }

      if (existing.credentialId !== grant.credentialId) {
        sendUnauthorized(res);

        return;
      }

      if (roleRank(grant.role) < roleRank(existing.role)) {
        teardownSession(existing);
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32001, message: "Credential role was reduced; reconnect required." },
            id: null,
          }),
        );

        return;
      }

      existing.lastActivityAt = ctx.now();
      existing.expiresAt = grant.expiresAt;

      if (req.method === "POST") {
        const rawBody = await ctx.readBody(req, maxBodyBytes);

        if (rawBody === null) {
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "PayloadTooLarge" }));

          return;
        }

        const parsed = decodeJson(rawBody);

        if (Option.isNone(parsed)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              error: { code: -32700, message: "Parse error: invalid JSON" },
              id: null,
            }),
          );

          return;
        }

        await existing.transport.handleRequest(req, res, parsed.value);

        return;
      }

      await existing.transport.handleRequest(req, res);

      return;
    }

    // 7. No session ID: only POST initialize is allowed to start a new stateful session.
    if (req.method !== "POST") {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Missing Mcp-Session-Id header." },
          id: null,
        }),
      );

      return;
    }

    const rawBody = await ctx.readBody(req, maxBodyBytes);

    if (rawBody === null) {
      res.writeHead(413, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "PayloadTooLarge" }));

      return;
    }

    const parsedBody = decodeJson(rawBody);

    if (Option.isNone(parsedBody)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32700, message: "Parse error: invalid JSON" },
          id: null,
        }),
      );

      return;
    }

    if (!isInitializeBody(parsedBody.value)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Bad Request: session must be initialized first." },
          id: null,
        }),
      );

      return;
    }

    let credSessionCount = 0;

    for (const s of sessions.values()) {
      if (s.credentialId === grant.credentialId) credSessionCount += 1;
    }

    if (sessions.size >= maxSessions || credSessionCount >= maxSessionsPerCredential) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Too many active MCP sessions." },
          id: null,
        }),
      );

      return;
    }

    const newSessionId = randomUUID();
    const defaultPageId = await resolveDefaultPageId(grant.roomId);

    const server = new Server(mcpServerInfo, {
      capabilities: { tools: {} },
      instructions: mcpInstructions,
    });

    let activeSession: ActiveMcpSession | null = null;

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => newSessionId,
      maxRequestBodySize: maxBodyBytes,
      onsessioninitialized: () => {
        if (activeSession !== null) {
          sessions.set(activeSession.sessionId, activeSession);
          publishPresence(activeSession);
        }
      },
      onsessionclosed: () => {
        if (activeSession !== null) teardownSession(activeSession);
      },
    });

    const session: ActiveMcpSession = {
      sessionId: newSessionId,
      credentialId: grant.credentialId,
      createdByMemberId: grant.createdByMemberId,
      roomId: grant.roomId,
      role: grant.role,
      token,
      agentClientId: ClientId.make("mcp:" + newSessionId),
      agentName: grant.name,
      activePageId: defaultPageId,
      workingBoards: new Set(),
      server,
      transport,
      lastActivityAt: ctx.now(),
      expiresAt: grant.expiresAt,
      closed: false,
    };

    activeSession = session;
    attachHandlers(session);
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody.value);

    const peer = server.getClientVersion();
    const peerName = sanitizeClientField(peer?.name, 40);

    if (peerName !== undefined && !session.closed) {
      session.agentName = (grant.name + " (" + peerName + ")").slice(0, 80);
      publishPresence(session);
    }
  }

  return {
    handleRequest,
    disconnectCredential,
    disconnectCredentials,
    disconnectMember,
    handleMemberRoleChanged,
    activeSessionCount: () => sessions.size,
    close: async () => {
      clearInterval(cleanupTimer);
      const closing = Array.from(sessions.values());

      await Promise.all(
        closing.map(async (session) => {
          session.closed = true;
          sessions.delete(session.sessionId);
          ctx.setRemoteAgentPresence(session.roomId, session.agentClientId, null);
          await session.transport.close().catch(() => undefined);
          await session.server.close().catch(() => undefined);
        }),
      );
    },
  };
}
