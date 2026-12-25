import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { Effect, Option, Predicate, Redacted, Schema, type Layer } from "effect";
import { WebSocket, WebSocketServer } from "ws";
import {
  ClientMessage,
  CommentThread,
  designSchema,
  RoomId,
  ServerMessage,
  type AccessRole,
  type ClientId,
  type ConfirmedPatch,
  type DesignFile,
  type OpId,
  type PatchRejectReason,
  type PeerPresence,
  type PresencePayload,
  type ServerErrorCode,
} from "@draftroom/core";
import * as Access from "./access.ts";
import { resolveCommentAuthor } from "./comments-author.ts";
import {
  handlePushComment,
  loadRoomCommentsMessage,
  syncRoomComments,
} from "./comments-handler.ts";
import { openCommentStore, type CommentStore } from "./comments-store.ts";
import { openRoomStore, type RoomStore } from "./storage.ts";

const decodeClientMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ClientMessage), {
  onExcessProperty: "error",
});

const encodeServerMessage = Schema.encodeSync(Schema.fromJsonString(ServerMessage));

const CreateRoomBody = Schema.Struct({
  roomId: Schema.optionalKey(RoomId),
  design: Schema.optionalKey(designSchema),
  comments: Schema.optionalKey(Schema.Array(CommentThread)),
});

const decodeCreateRoomBody = Schema.decodeUnknownOption(Schema.fromJsonString(CreateRoomBody), {
  onExcessProperty: "error",
});

const loopbackOriginPattern = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

/** Extension context passed to custom HTTP route hooks (comments, sharing, invitations). */
export interface ServerExtensionContext {
  readonly store: RoomStore;
  readonly commentStore: CommentStore;
  readonly access: Access.Interface;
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
  readonly heartbeatIntervalMs?: number;
  readonly peerTimeoutMs?: number;
  readonly handshakeTimeoutMs?: number;
  readonly accessLayer?: Layer.Layer<Access.Service>;
  /** Test hook invoked immediately after a patch commits to SQLite and before broadcast. */
  readonly onAfterCommitBeforeBroadcast?: (confirmed: ConfirmedPatch) => void;
  /** Extension hook for sibling HTTP routes (e.g. comments, share links, invitations). */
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
  readonly store: RoomStore;
  readonly commentStore: CommentStore;
  readonly access: Access.Interface;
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
  readonly role: AccessRole;
  readonly grant: Access.AccessGrant;
  presence: PeerPresence;
  readonly agents: Map<ClientId, PeerPresence>;
  lastSeenAt: number;
  backpressureActive: boolean;
  readonly patchBucket: RateBucket;
  readonly presenceBucket: RateBucket;
};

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

function toPeerPresence(clientId: ClientId, payload: PresencePayload): PeerPresence {
  return {
    clientId,
    name: payload.name,
    color: payload.color,
    kind: payload.kind,
    pageId: payload.pageId,
    cursor: payload.cursor,
    selection: payload.selection,
    ...(payload.viewport !== undefined && { viewport: payload.viewport }),
    ...(payload.chat !== undefined && { chat: payload.chat }),
  };
}

/**
 * Start a self-hostable Draftroom collaboration server backed by SQLite and WebSockets.
 * Binds to `127.0.0.1` by default, checks `Origin` on upgrade, enforces `Access` roles on every
 * patch, and caps payload size and message rate.
 */
export async function startCollabServer(options: CollabServerOptions): Promise<CollabServer> {
  const host = options.host ?? "127.0.0.1";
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

  const commentStore = openCommentStore(store);

  const accessLayer = options.accessLayer ?? Access.tokenAccessLayer(store);

  const access = await Effect.runPromise(
    Access.Service.useSync((service) => service).pipe(Effect.provide(accessLayer)),
  );

  const rooms = new Map<RoomId, Set<RoomClient>>();

  function roomClients(roomId: RoomId): Set<RoomClient> {
    let set = rooms.get(roomId);

    if (set === undefined) {
      set = new Set();
      rooms.set(roomId, set);
    }

    return set;
  }

  function broadcast(roomId: RoomId, message: ServerMessage, except?: RoomClient): void {
    const members = rooms.get(roomId);

    if (members === undefined) return;
    const encoded = encodeServerMessage(message);

    for (const member of members) {
      if (member === except || member.socket.readyState !== WebSocket.OPEN) continue;
      member.socket.send(encoded);
    }
  }

  function listPeers(roomId: RoomId, except?: RoomClient): PeerPresence[] {
    const members = rooms.get(roomId);

    if (members === undefined) return [];
    const peers: PeerPresence[] = [];

    for (const member of members) {
      if (member === except) continue;
      peers.push(member.presence);

      for (const agent of member.agents.values()) peers.push(agent);
    }

    return peers;
  }

  function removeClient(client: RoomClient): void {
    const members = rooms.get(client.roomId);

    if (members === undefined || !members.delete(client)) return;

    for (const agentId of client.agents.keys()) {
      broadcast(client.roomId, ServerMessage.cases.PeerLeft.make({ clientId: agentId }), client);
    }

    client.agents.clear();
    broadcast(
      client.roomId,
      ServerMessage.cases.PeerLeft.make({ clientId: client.clientId }),
      client,
    );

    if (members.size === 0) {
      rooms.delete(client.roomId);
      store.evictRoom(client.roomId);
    }
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: maxPayloadBytes });

  wss.on("connection", (socket: WebSocket, req: IncomingMessage) => {
    const headerToken = parseBearer(req.headers.authorization);
    let activeClient: RoomClient | null = null;
    let aborted = false;
    let queue: Promise<void> = Promise.resolve();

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
          Join: async ({ roomId, clientId, token, lastSeq, lastCommentSeq, presence }) => {
            clearTimeout(handshakeTimer);
            const effectiveToken = token !== undefined ? Redacted.make(token) : headerToken;

            const grantResult = await Effect.runPromise(
              access.authorize({ roomId, token: effectiveToken }).pipe(
                Effect.match({
                  onFailure: (error) => ({ ok: false as const, error }),
                  onSuccess: (grant) => ({ ok: true as const, grant }),
                }),
              ),
            );

            if (!grantResult.ok) {
              aborted = true;
              sendServerError(socket, "Unauthorized", "Invalid or missing room credentials", 4401);

              return;
            }

            const loadedResult = await Effect.runPromise(
              store.loadRoom(roomId, lastSeq).pipe(
                Effect.match({
                  onFailure: (error) => ({ ok: false as const, error }),
                  onSuccess: (loaded) => ({ ok: true as const, loaded }),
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
                "Room unavailable",
                code === "RoomNotFound" ? 4404 : 1011,
              );

              return;
            }

            const peerPresence = toPeerPresence(clientId, presence);

            const author = resolveCommentAuthor({
              clientId,
              presenceName: peerPresence.name,
              presenceColor: peerPresence.color,
              grant: grantResult.grant,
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
              role: grantResult.grant.role,
              grant: grantResult.grant,
              presence: peerPresence,
              agents: new Map(),
              lastSeenAt: now,
              backpressureActive: false,
              patchBucket: { tokens: maxPatchesPerSecond, lastRefill: now },
              presenceBucket: { tokens: maxPresencePerSecond, lastRefill: now },
            };

            activeClient = client;
            const members = roomClients(roomId);
            const peers = listPeers(roomId);
            members.add(client);

            sendJson(
              socket,
              ServerMessage.cases.Welcome.make({
                roomId,
                role: grantResult.grant.role,
                seq: loadedResult.loaded.seq,
                snapshot: loadedResult.loaded.snapshot,
                patches: [...loadedResult.loaded.patches],
                peers,
              }),
            );

            if (commentsSyncMessage !== null) sendJson(socket, commentsSyncMessage);

            broadcast(
              roomId,
              ServerMessage.cases.PresenceBroadcast.make({ peer: peerPresence }),
              client,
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
      client.lastSeenAt = Date.now();

      await ClientMessage.match(msg, {
        Join: async () => {
          sendServerError(socket, "InvalidMessage", "Already joined a room");
        },
        PushPatch: async ({ patch }) => {
          if (client.role !== "editor") {
            sendReject(socket, patch.opId, "Unauthorized");

            return;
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

          const committed = await Effect.runPromise(
            store.commitPatch(client.roomId, patch).pipe(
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

          const { deduplicated, confirmed } = committed.result;
          options.onAfterCommitBeforeBroadcast?.(confirmed);

          const accepted = ServerMessage.cases.PatchAccepted.make({ confirmed });

          if (deduplicated) {
            sendJson(socket, accepted);
          } else {
            broadcast(client.roomId, accepted);
          }
        },
        PushComment: async ({ mutation }) => {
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

          const author = resolveCommentAuthor({
            clientId: client.clientId,
            presenceName: client.presence.name,
            presenceColor: client.presence.color,
            grant: client.grant,
          });

          await handlePushComment(commentStore, client.roomId, author, mutation, {
            send: (message) => sendJson(socket, message),
            broadcast: (message) => broadcast(client.roomId, message),
            failInternal: (reason) => {
              aborted = true;
              sendServerError(socket, "InternalError", reason, 1011);
            },
          });
        },
        SyncComments: async ({ lastCommentSeq }) => {
          const author = resolveCommentAuthor({
            clientId: client.clientId,
            presenceName: client.presence.name,
            presenceColor: client.presence.color,
            grant: client.grant,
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
          client.presence = toPeerPresence(client.clientId, presence);

          broadcast(
            client.roomId,
            ServerMessage.cases.PresenceBroadcast.make({ peer: client.presence }),
            client,
          );
        },
        AgentPresence: async ({ agentId, presence }) => {
          if (!consumeRate(client.presenceBucket, maxPresencePerSecond, Date.now())) return;

          if (presence === null) {
            if (client.agents.delete(agentId)) {
              broadcast(
                client.roomId,
                ServerMessage.cases.PeerLeft.make({ clientId: agentId }),
                client,
              );
            }

            return;
          }

          const agentPeer = toPeerPresence(agentId, { ...presence, kind: "mcp" });
          client.agents.set(agentId, agentPeer);

          broadcast(
            client.roomId,
            ServerMessage.cases.PresenceBroadcast.make({ peer: agentPeer }),
            client,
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
        .catch(() => {
          aborted = true;
          sendServerError(socket, "InternalError", "Unexpected server failure", 1011);
        });
    });
  });

  const heartbeatTimer = setInterval(() => {
    const now = Date.now();

    for (const members of rooms.values()) {
      for (const client of members) {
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
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Vary", "Origin");

    return true;
  }

  const httpServer = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");

    if (!applyCors(req, res)) {
      res.writeHead(403).end();

      return;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204).end();

      return;
    }

    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;

    if (req.method === "GET" && pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));

      return;
    }

    if (req.method === "POST" && pathname === "/api/rooms") {
      void (async () => {
        const raw = await readBody(req, maxPayloadBytes);

        if (raw === null) {
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "PayloadTooLarge" }));

          return;
        }

        let roomId: RoomId | undefined;
        let design: DesignFile | undefined;
        let comments: readonly CommentThread[] | undefined;

        if (raw.trim().length > 0) {
          const parsed = decodeCreateRoomBody(raw);

          if (Option.isNone(parsed)) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "InvalidRoomPayload" }));

            return;
          }

          roomId = parsed.value.roomId;
          design = parsed.value.design;
          comments = parsed.value.comments;
        }

        const created = await createRoomProgram({
          ...(roomId !== undefined && { roomId }),
          ...(design !== undefined && { design }),
          ...(comments !== undefined && { comments }),
        });

        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            roomId: created.roomId,
            editorToken: Redacted.value(created.editorToken),
            viewerToken: Redacted.value(created.viewerToken),
          }),
        );
      })().catch(() => {
        if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "RoomCreationFailed" }));
      });

      return;
    }

    const customHandler = options.onHttpRequest;

    if (customHandler !== undefined) {
      void (async () => {
        const handled = await customHandler(req, res, { store, commentStore, access });

        if (!handled && !res.headersSent) res.writeHead(404).end();
      })().catch(() => {
        if (!res.headersSent) res.writeHead(500).end();
      });

      return;
    }

    res.writeHead(404).end();
  });

  httpServer.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;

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

  const url = "http://" + host + ":" + String(boundPort);
  const wsUrl = "ws://" + host + ":" + String(boundPort) + "/ws";

  return {
    host,
    port: boundPort,
    url,
    wsUrl,
    store,
    commentStore,
    access,
    createRoom: createRoomProgram,
    close: async () => {
      clearInterval(heartbeatTimer);

      for (const client of wss.clients) client.terminate();

      await new Promise<void>((resolve) => {
        wss.close(() => {
          httpServer.close(() => resolve());
        });
      });

      store.close();
    },
  };
}
