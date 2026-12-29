import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { Effect, Option, Redacted, Schema } from "effect";
import { WebSocket } from "ws";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  editableManifest,
  isEditToolName,
  mcpInstructions,
  mcpServerInfo,
  readOnlyManifest,
  sanitizeClientField,
} from "@draftroom/editor/mcp-manifest";
import { toolResult, type ClientInfo } from "@draftroom/editor/mcp-protocol";
import type { RelayAccessMode } from "@draftroom/editor/mcp-relay-protocol";
import { watchDirectory } from "./disk.ts";
import { readVerifiedDiscovery, type OwnershipCheckOptions } from "./mcp-relay-security.ts";
import {
  HostToRelayMessage,
  RELAY_DISCOVERY_FILE,
  RELAY_MAX_PAYLOAD_BYTES,
  RELAY_REFUSED_CLOSE_CODE,
  RELAY_WS_PATH,
  RelayToHostMessage,
  type RelayDiscoveryRecord,
} from "./mcp-relay-wire.ts";

const decodeHostMessage = Schema.decodeUnknownOption(Schema.fromJsonString(HostToRelayMessage), {
  onExcessProperty: "error",
});

const decodeJsonObject = Schema.decodeUnknownOption(Schema.JsonObject);

type RelayMode = "closed" | RelayAccessMode;

type ToolResultPayload = ReturnType<typeof toolResult>;

type PendingCall = {
  readonly isEdit: boolean;
  readonly finish: (result: ToolResultPayload) => void;
};

/** Options configuring the stdio MCP relay server. */
export type McpRelayServerOptions = OwnershipCheckOptions & {
  readonly profileDirectory: string;
  readonly pollIntervalMs?: number;
  readonly connectTimeoutMs?: number;
  readonly onStderr?: (line: string) => void;
};

/**
 * Stdio MCP relay server sitting between an AI agent and Draftroom Desktop.
 *
 * Answers `initialize`, `tools/list`, and server `instructions` even while Draftroom is closed,
 * reconnects automatically across app restarts and port changes, and settles in-flight calls
 * with explicit errors without ever silently retrying mutations.
 */
export function createMcpRelayServer(options: McpRelayServerOptions) {
  const profileDirectory = resolve(options.profileDirectory);
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  const connectTimeoutMs = options.connectTimeoutMs ?? 2000;

  const logStderr =
    options.onStderr ??
    ((line: string) => {
      process.stderr.write(line + "\n");
    });

  const server = new Server(mcpServerInfo, {
    capabilities: { tools: { listChanged: true } },
    instructions: mcpInstructions,
  });

  const pendingCalls = new Map<string, PendingCall>();
  let sessionId = randomUUID();
  let currentMode: RelayMode = "closed";
  let initialized = false;
  let helloSentOnSocket = false;
  let clientInfo: ClientInfo = { name: "MCP client" };
  let clientAnonymous = true;
  let socket: WebSocket | null = null;
  let connecting: Promise<boolean> | null = null;
  let permissionsWaiter: (() => void) | null = null;
  let stopProfileWatch: (() => void) | null = null;
  let stopParentWatch: (() => void) | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let lastSecurityMessage = "";
  let refusedInstanceId: string | null = null;
  let refused = false;
  let closed = false;

  function notifyToolsChanged() {
    if (!initialized || closed) return;
    void server.sendToolListChanged().catch(() => undefined);
  }

  function sendHelloIfReady(ws: WebSocket) {
    if (!initialized || helloSentOnSocket || ws.readyState !== WebSocket.OPEN) return;
    helloSentOnSocket = true;
    ws.send(
      JSON.stringify(
        RelayToHostMessage.cases.Hello.make({
          sessionId,
          client: clientInfo,
          anonymous: clientAnonymous,
        }),
      ),
    );
  }

  function settleAllPendingOnDisconnect() {
    for (const [callId, entry] of pendingCalls) {
      pendingCalls.delete(callId);
      entry.finish(
        entry.isEdit
          ? toolResult(true, {
              code: "OutcomeUnknown",
              message:
                "Draftroom closed or disconnected while this edit was in flight. Check the document before repeating this edit.",
            })
          : toolResult(true, {
              code: "AppDisconnected",
              message:
                "Draftroom closed or disconnected before completing the request. Ask the user to open Draftroom and try again.",
            }),
      );
    }
  }

  function handleSocketDisconnect(ws: WebSocket) {
    if (socket !== ws) return;
    socket = null;
    helloSentOnSocket = false;

    if (permissionsWaiter !== null) {
      const done = permissionsWaiter;
      permissionsWaiter = null;
      done();
    }

    settleAllPendingOnDisconnect();
    const wasEditable = currentMode === "editing";
    currentMode = "closed";

    if (wasEditable) notifyToolsChanged();
  }

  function openSocket({ port, secret, instanceId }: RelayDiscoveryRecord): Promise<boolean> {
    return new Promise((done) => {
      if (closed) {
        done(false);

        return;
      }

      const url = "ws://127.0.0.1:" + String(port) + RELAY_WS_PATH;

      const ws = new WebSocket(url, {
        headers: {
          Authorization: "Bearer " + Redacted.value(secret),
        },
        maxPayload: RELAY_MAX_PAYLOAD_BYTES,
        handshakeTimeout: connectTimeoutMs,
      });

      let settled = false;

      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        done(ok);
      };

      const timer = setTimeout(() => {
        ws.terminate();
        finish(false);
      }, connectTimeoutMs);

      ws.once("open", () => {
        if (closed) {
          ws.terminate();
          finish(false);

          return;
        }

        socket = ws;
        helloSentOnSocket = false;
        sessionId = randomUUID();
        lastSecurityMessage = "";

        if (initialized) {
          permissionsWaiter = () => finish(true);
          sendHelloIfReady(ws);
        } else {
          finish(true);
        }
      });

      ws.on("message", (data, binary) => {
        if (binary || !Buffer.isBuffer(data)) {
          ws.terminate();

          return;
        }

        const parsed = decodeHostMessage(data.toString("utf8"));

        if (Option.isNone(parsed)) {
          ws.terminate();

          return;
        }

        HostToRelayMessage.match(parsed.value, {
          Permissions: ({ mode }) => {
            const wasClosed = currentMode === "closed";
            const wasEditable = currentMode === "editing";
            const nowEditable = mode === "editing";
            currentMode = mode;

            if (permissionsWaiter !== null) {
              const ready = permissionsWaiter;
              permissionsWaiter = null;
              ready();
            }

            if (wasClosed || wasEditable !== nowEditable) {
              notifyToolsChanged();
            }
          },
          Result: ({ callId, isError, data: payload, attachment, attachments }) => {
            const entry = pendingCalls.get(callId);

            if (entry === undefined) return;
            pendingCalls.delete(callId);
            entry.finish(toolResult(isError, payload, attachment, attachments));
          },
          Pong: () => undefined,
        });
      });

      ws.once("error", () => {
        finish(false);
      });

      ws.once("close", (code) => {
        // The user turned this agent away. Stay away until Draftroom itself restarts.
        if (code === RELAY_REFUSED_CLOSE_CODE) refusedInstanceId = instanceId;
        finish(false);
        handleSocketDisconnect(ws);
      });
    });
  }

  async function connectFromDiscovery(): Promise<boolean> {
    const discovery = await Effect.runPromise(
      readVerifiedDiscovery(profileDirectory, options).pipe(
        Effect.match({
          onFailure: (error) => {
            if (error.message !== lastSecurityMessage) {
              lastSecurityMessage = error.message;
              logStderr("Draftroom MCP relay refused discovery file: " + error.message);
            }

            return Option.none();
          },
          onSuccess: (found) => found,
        }),
      ),
    );

    refused =
      Option.isSome(discovery) &&
      refusedInstanceId !== null &&
      discovery.value.instanceId === refusedInstanceId;

    if (Option.isNone(discovery) || refused) return false;

    return await openSocket(discovery.value);
  }

  function tryConnectOnce(): Promise<boolean> {
    if (closed) return Promise.resolve(false);

    if (socket !== null && socket.readyState === WebSocket.OPEN) {
      sendHelloIfReady(socket);

      return Promise.resolve(true);
    }

    if (connecting !== null) return connecting;

    connecting = connectFromDiscovery().finally(() => {
      connecting = null;
    });

    return connecting;
  }

  function ensureProfileWatch() {
    if (closed || stopProfileWatch !== null) return;

    stopProfileWatch = watchDirectory(
      profileDirectory,
      (filename) => {
        if (filename === null || filename === RELAY_DISCOVERY_FILE) {
          void tryConnectOnce();
        }
      },
      () => {
        stopProfileWatch?.();
        stopProfileWatch = null;
      },
    );
  }

  function startWatchers() {
    ensureProfileWatch();
    const parent = dirname(profileDirectory);

    stopParentWatch = watchDirectory(
      parent,
      () => {
        ensureProfileWatch();
        void tryConnectOnce();
      },
      () => {
        stopParentWatch?.();
        stopParentWatch = null;
      },
    );

    pollTimer = setInterval(() => {
      if (closed) return;
      ensureProfileWatch();

      if (socket === null || socket.readyState !== WebSocket.OPEN) {
        void tryConnectOnce();
      }
    }, pollIntervalMs);
    pollTimer.unref();
  }

  server.oninitialized = () => {
    initialized = true;
    const rawPeer = server.getClientVersion();
    const cleanName = sanitizeClientField(rawPeer?.name, 120);
    const cleanVersion = sanitizeClientField(rawPeer?.version, 60);

    if (cleanName !== undefined) {
      clientAnonymous = false;
      clientInfo =
        cleanVersion === undefined
          ? { name: cleanName }
          : { name: cleanName, version: cleanVersion };
    } else {
      clientAnonymous = true;
      clientInfo = { name: "MCP client" };
    }

    if (socket !== null && socket.readyState === WebSocket.OPEN) {
      sendHelloIfReady(socket);
    } else {
      void tryConnectOnce();
    }
  };

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...(currentMode === "editing" ? editableManifest : readOnlyManifest)],
  }));

  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    const connected = await tryConnectOnce();
    const activeSocket = socket;

    if (!connected || activeSocket === null || activeSocket.readyState !== WebSocket.OPEN) {
      if (refused)
        return toolResult(true, {
          code: "AccessDenied",
          message:
            "The user refused or disconnected this agent in Draftroom. Do not try again unless they ask. Restarting this agent lets it request access again.",
        });

      return toolResult(true, {
        code: "AppNotRunning",
        message:
          "Draftroom Desktop is not running. Ask the user to open Draftroom, then try again.",
      });
    }

    const decodedArgs = decodeJsonObject(params.arguments ?? {});

    if (Option.isNone(decodedArgs)) {
      return toolResult(true, { code: "InvalidArguments" });
    }

    const callId = randomUUID();
    const isEdit = isEditToolName(params.name);

    return await new Promise<ToolResultPayload>((resolveCall) => {
      if (signal.aborted) {
        resolveCall(toolResult(true, { code: "Cancelled", message: "Request cancelled." }));

        return;
      }

      const onAbort = () => {
        if (!pendingCalls.delete(callId)) return;

        if (activeSocket.readyState === WebSocket.OPEN)
          activeSocket.send(JSON.stringify(RelayToHostMessage.cases.Cancel.make({ callId })));
        resolveCall(
          isEdit
            ? toolResult(true, {
                code: "OutcomeUnknown",
                message:
                  "The edit request was cancelled while in flight. Check the document before repeating this edit.",
              })
            : toolResult(true, { code: "Cancelled", message: "Request cancelled." }),
        );
      };

      signal.addEventListener("abort", onAbort, { once: true });

      const finish = (result: ToolResultPayload) => {
        signal.removeEventListener("abort", onAbort);
        resolveCall(result);
      };

      pendingCalls.set(callId, { isEdit, finish });

      const message = RelayToHostMessage.cases.Call.make({
        callId,
        name: params.name,
        arguments: decodedArgs.value,
      });

      activeSocket.send(JSON.stringify(message), (error) => {
        if (error != null && pendingCalls.delete(callId)) {
          finish(
            isEdit
              ? toolResult(true, {
                  code: "OutcomeUnknown",
                  message:
                    "Draftroom closed or disconnected while this edit was in flight. Check the document before repeating this edit.",
                })
              : toolResult(true, {
                  code: "AppDisconnected",
                  message:
                    "Draftroom closed or disconnected before completing the request. Ask the user to open Draftroom and try again.",
                }),
          );
        }
      });
    });
  });

  async function connect(transport: Transport): Promise<void> {
    startWatchers();
    await server.connect(transport);
    void tryConnectOnce();
  }

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;

    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }

    stopProfileWatch?.();
    stopProfileWatch = null;
    stopParentWatch?.();
    stopParentWatch = null;

    if (socket !== null) {
      const active = socket;
      socket = null;
      active.close(1000, "Agent exited");
    }

    settleAllPendingOnDisconnect();
    await server.close().catch(() => undefined);
  }

  return {
    connect,
    close,
    mode: (): RelayMode => currentMode,
  };
}
