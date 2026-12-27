import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { join } from "node:path";
import { Effect, Option, Predicate, Redacted, Schema } from "effect";
import { WebSocket, WebSocketServer } from "ws";
import {
  isEditToolName,
  mcpPermissions,
  sanitizeClientField,
} from "@draftroom/editor/mcp-manifest";
import { prepareMcpCall } from "@draftroom/editor/server/mcp";
import type { BridgeCall, ClientInfo, Reply } from "@draftroom/editor/mcp-protocol";
import {
  RelayControlAction,
  RelayTabClientMessage,
  RelayTabHostMessage,
  type RelayAccessMode,
  type RelaySessionSummary,
  type RelayTrustedClient,
} from "@draftroom/editor/mcp-relay-protocol";
import { atomicWrite, prepareDirectory, readText, removeFile } from "./disk.ts";
import { disk } from "./window-state.ts";
import {
  enforcePrivateDirectory,
  verifyBearerToken,
  type OwnershipCheckOptions,
} from "./mcp-relay-security.ts";
import {
  HostToRelayMessage,
  RELAY_DISCOVERY_FILE,
  RELAY_MAX_PAYLOAD_BYTES,
  RELAY_REFUSED_CLOSE_CODE,
  RELAY_TAB_WS_PATH,
  RELAY_TRUST_FILE,
  RELAY_WS_PATH,
  RelayDiscoveryRecord,
  RelayToHostMessage,
  RelayTrustStore,
} from "./mcp-relay-wire.ts";

const decodeRelayMessage = Schema.decodeUnknownOption(Schema.fromJsonString(RelayToHostMessage), {
  onExcessProperty: "error",
});

const decodeTabMessage = Schema.decodeUnknownOption(Schema.fromJsonString(RelayTabClientMessage), {
  onExcessProperty: "error",
});

const decodeTrustStore = Schema.decodeUnknownOption(Schema.fromJsonString(RelayTrustStore), {
  onExcessProperty: "error",
});

const decodeDiscovery = Schema.decodeUnknownOption(Schema.fromJsonString(RelayDiscoveryRecord), {
  onExcessProperty: "error",
});

const decodeReadCall = Schema.decodeUnknownEffect(mcpPermissions["read-only"].schema, {
  onExcessProperty: "error",
});

const decodeEditCall = Schema.decodeUnknownEffect(mcpPermissions.editing.schema, {
  onExcessProperty: "error",
});

type RelaySession = {
  readonly socket: WebSocket;
  sessionId: string;
  client: ClientInfo;
  anonymous: boolean;
  mode: RelayAccessMode;
  trusted: boolean;
  editTabId: string | null;
  editFileToken: string | null;
  editFileName: string | null;
  readonly connectedAt: number;
  /** Running calls by the ID the relay gave them. */
  readonly calls: Map<string, AbortController>;
};

type PendingTabCall = {
  readonly isEdit: boolean;
  readonly resolve: (reply: Reply | undefined) => void;
};

type ConnectedTab = {
  readonly tabId: string;
  readonly socket: WebSocket;
  fileToken: string | null;
  fileName: string;
  readonly pending: Map<string, PendingTabCall>;
};

/** Configuration options for the local stdio MCP relay hub inside Draftroom Desktop. */
export type McpRelayHubOptions = OwnershipCheckOptions & {
  readonly cliPath?: string | undefined;
};

type RelayCallOutcome = {
  readonly isError: boolean;
  readonly data: Schema.JsonObject;
  readonly attachment?: Reply["attachment"];
  readonly attachments?: Reply["attachments"];
};

function isLoopbackAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function parseRelayTabId(rawUrl: string | undefined, host: string): string | undefined {
  if (rawUrl === undefined) return undefined;

  try {
    const parsed = new URL(rawUrl, "http://" + host);

    if (parsed.pathname !== RELAY_TAB_WS_PATH) return undefined;
    const id = parsed.searchParams.get("tab");

    if (id === null || id.length === 0) return "default";

    return /^[\w-]{1,64}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

function rejectUpgrade(socket: Duplex, status: 401 | 403) {
  const reason = status === 401 ? "Unauthorized" : "Forbidden";
  socket.write("HTTP/1.1 " + String(status) + " " + reason + "\r\nConnection: close\r\n\r\n");
  socket.destroy();
}

type SanitizedPeer = {
  readonly client: ClientInfo;
  readonly anonymous: boolean;
};

function sanitizePeer(client: ClientInfo, anonymous: boolean): SanitizedPeer {
  if (anonymous) return { client: { name: "MCP client" }, anonymous: true };
  const name = sanitizeClientField(client.name, 120);

  if (name === undefined) return { client: { name: "MCP client" }, anonymous: true };
  const version = sanitizeClientField(client.version, 60);

  return {
    client: version === undefined ? { name } : { name, version },
    anonymous: false,
  };
}

function sendJson(socket: WebSocket, payload: Schema.Json) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

/**
 * Coordinates local `draftroom mcp` stdio relays with open Draftroom Desktop tabs.
 *
 * Enforces user-only discovery files, zero-Origin WebSocket authentication, first-time
 * read-only approval, and file-scoped editing grants pinned to a specific tab and file token.
 */
export function createMcpRelayHub(profileDirectory: string, options: McpRelayHubOptions = {}) {
  const instanceId = randomUUID();
  const secret = Redacted.make(randomBytes(32).toString("base64url"));
  const discoveryPath = join(profileDirectory, RELAY_DISCOVERY_FILE);
  const trustPath = join(profileDirectory, RELAY_TRUST_FILE);

  const relaySockets = new WebSocketServer({
    noServer: true,
    maxPayload: RELAY_MAX_PAYLOAD_BYTES,
  });

  const tabSockets = new WebSocketServer({
    noServer: true,
    maxPayload: RELAY_MAX_PAYLOAD_BYTES,
  });

  const sessions = new Set<RelaySession>();
  const tabs = new Map<string, ConnectedTab>();
  let trustedClients: RelayTrustedClient[] = [];
  let trustStoreCorrupt = false;
  let boundHost = "";
  let activeTabId: string | null = null;
  let cliPath = options.cliPath ?? "";
  let started = false;
  let trustWriteQueue: Promise<void> = Promise.resolve();

  function isTrustedName(name: string): boolean {
    return trustedClients.some((entry) => entry.name === name);
  }

  function persistTrustStore() {
    if (trustStoreCorrupt) return;
    const snapshot = JSON.stringify({ version: 1, trusted: [...trustedClients] });

    trustWriteQueue = trustWriteQueue
      .then(async () => {
        await prepareDirectory(profileDirectory);
        await atomicWrite(trustPath, snapshot);

        return undefined;
      })
      .catch(() => {
        process.stderr.write("Draftroom could not persist mcp-relay-trust.json.\n");

        return undefined;
      });
  }

  function sendPermissions(session: RelaySession) {
    sendJson(
      session.socket,
      HostToRelayMessage.cases.Permissions.make({
        mode: session.mode,
        editFileName: session.editFileName,
      }),
    );
  }

  function summarizeSessions(): readonly RelaySessionSummary[] {
    return Array.from(sessions, (session) => ({
      sessionId: session.sessionId,
      client: session.client,
      anonymous: session.anonymous,
      mode: session.mode,
      trusted: session.trusted,
      editTabId: session.editTabId,
      editFileName: session.editFileName,
      connectedAt: session.connectedAt,
    }));
  }

  function broadcastState() {
    const message = RelayTabHostMessage.cases.RelayState.make({
      cliPath,
      sessions: [...summarizeSessions()],
      trustedClients: [...trustedClients],
      activeTabId,
    });

    for (const tab of tabs.values()) sendJson(tab.socket, message);
  }

  function downgradeSessionsForTab(tabId: string, expectedFileToken: string | null) {
    let changed = false;

    for (const session of sessions) {
      if (session.mode !== "editing" || session.editTabId !== tabId) continue;

      if (expectedFileToken !== null && session.editFileToken === expectedFileToken) continue;

      session.mode = "read-only";
      session.editTabId = null;
      session.editFileToken = null;
      session.editFileName = null;
      sendPermissions(session);
      changed = true;
    }

    if (changed) broadcastState();
  }

  function settleTabPending(tab: ConnectedTab) {
    for (const entry of tab.pending.values()) entry.resolve(undefined);
    tab.pending.clear();
  }

  function resolveTargetTab(session: RelaySession): ConnectedTab | undefined {
    if (session.mode === "editing") {
      if (session.editTabId === null) return undefined;
      const pinned = tabs.get(session.editTabId);

      if (pinned === undefined || pinned.fileToken !== session.editFileToken) {
        session.mode = "read-only";
        session.editTabId = null;
        session.editFileToken = null;
        session.editFileName = null;
        sendPermissions(session);
        broadcastState();

        return undefined;
      }

      return pinned;
    }

    if (activeTabId !== null) {
      const active = tabs.get(activeTabId);

      if (active !== undefined) return active;
    }

    const first = tabs.values().next().value;

    return first;
  }

  function invokeTab(
    tab: ConnectedTab,
    session: RelaySession,
    call: typeof BridgeCall.Type,
    isEdit: boolean,
  ): Effect.Effect<Reply | undefined> {
    let deadline: "60 seconds" | "45 seconds" | "15 seconds" = "15 seconds";

    if (call.name === "export") deadline = "60 seconds";
    else if (call.name === "export_combined_pdf") deadline = "45 seconds";

    return Effect.callback<Reply | undefined>((resume) => {
      if (tab.socket.readyState !== WebSocket.OPEN) {
        resume(Effect.undefined);

        return Effect.void;
      }

      const id = randomUUID();

      function finish(reply: Reply | undefined) {
        tab.pending.delete(id);
        resume(Effect.succeed(reply));
      }

      tab.pending.set(id, { isEdit, resolve: finish });

      const message = RelayTabHostMessage.cases.RelayCall.make({
        id,
        sessionId: session.sessionId,
        mode: session.mode === "editing" ? "editing" : "read-only",
        expectedFileToken: session.mode === "editing" ? session.editFileToken : null,
        call,
      });

      tab.socket.send(JSON.stringify(message), (error) => {
        if (error != null) finish(undefined);
      });

      // Interrupted by the agent or the deadline. The tab must stop working on it too.
      return Effect.sync(() => {
        tab.pending.delete(id);
        sendJson(tab.socket, RelayTabHostMessage.cases.RelayCancel.make({ id }));
      });
    }).pipe(
      Effect.timeoutOption(call.name === "generate_image" ? "150 seconds" : deadline),
      Effect.map((result) => Option.getOrUndefined(result)),
    );
  }

  function sendToolError(session: RelaySession, callId: string, data: Schema.JsonObject) {
    sendJson(
      session.socket,
      HostToRelayMessage.cases.Result.make({
        callId,
        isError: true,
        data,
      }),
    );
  }

  function handleRelayCall(
    session: RelaySession,
    callId: string,
    name: string,
    args: Schema.JsonObject,
  ) {
    if (session.mode === "pending") {
      sendToolError(session, callId, {
        code: "ApprovalRequired",
        message:
          "Waiting for user approval in Draftroom. Ask the user to open the MCP panel in Draftroom and approve access for " +
          session.client.name +
          ".",
      });

      return;
    }

    const isEdit = isEditToolName(name);

    if (isEdit && session.mode !== "editing") {
      sendToolError(session, callId, {
        code: "EditApprovalRequired",
        message:
          'Read-only access is active. Ask the user to click "Allow edits to this file" in Draftroom\'s MCP panel to grant edit access.',
      });

      return;
    }

    const decoder = session.mode === "editing" ? decodeEditCall : decodeReadCall;

    const workflow = decoder({ name, arguments: args }).pipe(
      Effect.flatMap(prepareMcpCall),
      Effect.flatMap((prepared): Effect.Effect<RelayCallOutcome> => {
        const target = resolveTargetTab(session);

        if (target === undefined) {
          return Effect.succeed<RelayCallOutcome>(
            session.mode === "editing"
              ? {
                  isError: true,
                  data: {
                    code: "EditApprovalRequired",
                    message:
                      "The approved file is no longer open. Ask the user to allow edits to the current file in Draftroom's MCP panel.",
                  },
                }
              : {
                  isError: true,
                  data: {
                    code: "NoOpenDocument",
                    message:
                      "No design file is open in Draftroom. Ask the user to open a file and try again.",
                  },
                },
          );
        }

        return invokeTab(target, session, prepared, isEdit).pipe(
          Effect.map((reply): RelayCallOutcome => {
            if (reply === undefined) {
              return isEdit
                ? {
                    isError: true,
                    data: {
                      code: "OutcomeUnknown",
                      message:
                        "The Draftroom tab closed or timed out while this edit was in flight. Check the document before repeating this edit.",
                    },
                  }
                : {
                    isError: true,
                    data: {
                      code: "EditorUnavailable",
                      message: "The Draftroom tab is unavailable. Try again.",
                    },
                  };
            }

            return {
              isError: reply.isError,
              data: reply.data,
              ...(reply.attachment !== undefined && { attachment: reply.attachment }),
              ...(reply.attachments !== undefined && { attachments: reply.attachments }),
            };
          }),
        );
      }),
      Effect.match({
        onFailure: (error): RelayCallOutcome => {
          if (Schema.isSchemaError(error)) {
            return {
              isError: true,
              data: { code: "InvalidArguments" },
            };
          }

          if (Predicate.isTagged(error, "InvalidJSX")) {
            return {
              isError: true,
              data: { code: "InvalidJSX", reason: error.reason },
            };
          }

          return {
            isError: true,
            data: { code: "EditorUnavailable" },
          };
        },
        onSuccess: (result): RelayCallOutcome => result,
      }),
      Effect.tap((result) =>
        Effect.sync(() => {
          const payload = HostToRelayMessage.cases.Result.make({
            callId,
            isError: result.isError,
            data: result.data,
            ...(result.attachment !== undefined && { attachment: result.attachment }),
            ...(result.attachments !== undefined && { attachments: result.attachments }),
          });

          sendJson(session.socket, payload);
        }),
      ),
    );

    const canceller = new AbortController();
    session.calls.set(callId, canceller);
    Effect.runFork(workflow, { signal: canceller.signal }).addObserver(() =>
      session.calls.delete(callId),
    );
  }

  function findSession(sessionId: string): RelaySession | undefined {
    for (const session of sessions) {
      if (session.sessionId === sessionId) return session;
    }

    return undefined;
  }

  function handleTabAction(tabId: string, action: RelayControlAction) {
    RelayControlAction.match(action, {
      ApproveReadOnly: ({ sessionId }) => {
        const session = findSession(sessionId);

        if (session === undefined) return;

        if (session.mode === "pending") {
          session.mode = "read-only";
        }

        if (!session.anonymous && !isTrustedName(session.client.name)) {
          trustedClients = [
            ...trustedClients,
            { name: session.client.name, approvedAt: Date.now() },
          ];
          persistTrustStore();
        }

        if (!session.anonymous) {
          for (const candidate of sessions) {
            if (!candidate.anonymous && candidate.client.name === session.client.name) {
              candidate.trusted = true;
            }
          }
        }

        sendPermissions(session);
        broadcastState();
      },
      ApproveEditing: ({ sessionId, fileToken, fileName }) => {
        const session = findSession(sessionId);
        const tab = tabs.get(tabId);

        if (session === undefined || tab === undefined || tab.fileToken !== fileToken) return;

        if (
          session.mode === "pending" &&
          !session.anonymous &&
          !isTrustedName(session.client.name)
        ) {
          trustedClients = [
            ...trustedClients,
            { name: session.client.name, approvedAt: Date.now() },
          ];
          session.trusted = true;
          persistTrustStore();
        }

        session.mode = "editing";
        session.editTabId = tabId;
        session.editFileToken = fileToken;
        session.editFileName = fileName;
        sendPermissions(session);
        broadcastState();
      },
      DowngradeReadOnly: ({ sessionId }) => {
        const session = findSession(sessionId);

        if (session === undefined) return;
        session.mode = "read-only";
        session.editTabId = null;
        session.editFileToken = null;
        session.editFileName = null;
        sendPermissions(session);
        broadcastState();
      },
      DenySession: ({ sessionId }) => {
        const session = findSession(sessionId);

        if (session === undefined) return;
        session.socket.close(RELAY_REFUSED_CLOSE_CODE, "Access denied");
      },
      DisconnectSession: ({ sessionId }) => {
        const session = findSession(sessionId);

        if (session === undefined) return;
        session.socket.close(RELAY_REFUSED_CLOSE_CODE, "Disconnected by user");
      },
      ForgetTrustedClient: ({ name }) => {
        trustedClients = trustedClients.filter((entry) => entry.name !== name);
        persistTrustStore();

        for (const session of sessions) {
          if (!session.anonymous && session.client.name === name) {
            session.trusted = false;
            session.mode = "pending";
            session.editTabId = null;
            session.editFileToken = null;
            session.editFileName = null;
            sendPermissions(session);
          }
        }

        broadcastState();
      },
    });
  }

  function upgradeRelay(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const rawUrl = req.url ?? "";
    const pathname = rawUrl.split("?")[0] ?? "";

    if (pathname !== RELAY_WS_PATH) return false;

    if (
      !started ||
      rawUrl !== RELAY_WS_PATH ||
      !isLoopbackAddress(req.socket.remoteAddress) ||
      req.headers.host !== boundHost ||
      req.headers.origin !== undefined
    ) {
      rejectUpgrade(socket, 403);

      return true;
    }

    if (!verifyBearerToken(req.headers.authorization, secret)) {
      rejectUpgrade(socket, 401);

      return true;
    }

    relaySockets.handleUpgrade(req, socket, head, (ws) => {
      const session: RelaySession = {
        socket: ws,
        sessionId: randomUUID(),
        client: { name: "MCP client" },
        anonymous: true,
        mode: "pending",
        trusted: false,
        editTabId: null,
        editFileToken: null,
        editFileName: null,
        connectedAt: Date.now(),
        calls: new Map(),
      };

      sessions.add(session);
      ws.on("error", () => ws.terminate());
      ws.once("close", () => {
        sessions.delete(session);

        for (const call of session.calls.values()) call.abort();
        broadcastState();
      });

      ws.on("message", (data, binary) => {
        if (binary || !Buffer.isBuffer(data)) return ws.terminate();
        const parsed = decodeRelayMessage(data.toString("utf8"));

        if (Option.isNone(parsed)) return ws.terminate();

        RelayToHostMessage.match(parsed.value, {
          Hello: ({ sessionId, client, anonymous }) => {
            const peer = sanitizePeer(client, anonymous);
            session.sessionId = sessionId;
            session.client = peer.client;
            session.anonymous = peer.anonymous;
            session.trusted = !peer.anonymous && isTrustedName(peer.client.name);
            session.mode = session.trusted ? "read-only" : "pending";
            session.editTabId = null;
            session.editFileToken = null;
            session.editFileName = null;
            sendPermissions(session);
            broadcastState();
          },
          Call: ({ callId, name, arguments: args }) => {
            handleRelayCall(session, callId, name, args);
          },
          Cancel: ({ callId }) => session.calls.get(callId)?.abort(),
          Ping: () => {
            sendJson(ws, HostToRelayMessage.cases.Pong.make({}));
          },
        });
      });

      broadcastState();
    });

    return true;
  }

  function upgradeTab(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const tabId = parseRelayTabId(req.url, boundHost);

    if (tabId === undefined) return false;

    tabSockets.handleUpgrade(req, socket, head, (ws) => {
      const previous = tabs.get(tabId);

      if (previous !== undefined) {
        settleTabPending(previous);
        previous.socket.terminate();
      }

      const tab: ConnectedTab = {
        tabId,
        socket: ws,
        fileToken: null,
        fileName: "Untitled",
        pending: new Map(),
      };

      tabs.set(tabId, tab);
      activeTabId ??= tabId;
      ws.on("error", () => ws.terminate());
      ws.once("close", () => {
        settleTabPending(tab);

        if (tabs.get(tabId) === tab) {
          tabs.delete(tabId);
          downgradeSessionsForTab(tabId, null);

          if (activeTabId === tabId) {
            activeTabId = tabs.keys().next().value ?? null;
          }

          broadcastState();
        }
      });

      ws.on("message", (data, binary) => {
        if (binary || !Buffer.isBuffer(data)) return ws.terminate();
        const parsed = decodeTabMessage(data.toString("utf8"));

        if (Option.isNone(parsed)) return ws.terminate();

        RelayTabClientMessage.match(parsed.value, {
          FileReady: ({ fileToken, fileName }) => {
            const changedFile = tab.fileToken !== null && tab.fileToken !== fileToken;
            tab.fileToken = fileToken;
            tab.fileName = fileName;

            if (changedFile) {
              downgradeSessionsForTab(tabId, fileToken);
            } else {
              let renamed = false;

              for (const session of sessions) {
                if (session.mode === "editing" && session.editTabId === tabId) {
                  session.editFileName = fileName;
                  sendPermissions(session);
                  renamed = true;
                }
              }

              if (renamed) broadcastState();
            }
          },
          RelayReply: ({ id, reply }) => {
            tab.pending.get(id)?.resolve(reply);
          },
          RelayAction: ({ action }) => {
            handleTabAction(tabId, action);
          },
        });
      });

      broadcastState();
    });

    return true;
  }

  const start = Effect.fn("relay.hub.start")(function* (port: number, hostHeader: string) {
    boundHost = hostHeader;
    yield* disk("Could not prepare Draftroom profile directory.", () =>
      prepareDirectory(profileDirectory),
    );

    const isPrivate = yield* enforcePrivateDirectory(profileDirectory, options).pipe(
      Effect.as(true),
      Effect.catchTag("RelaySecurityError", (error) =>
        Effect.sync(() => {
          process.stderr.write(
            "Draftroom turned off the command-line MCP relay. " + error.message + "\n",
          );

          return false;
        }),
      ),
    );

    // Without a private directory the secret would be readable by others, and the relay refuses it anyway.
    if (!isPrivate) return;

    const trustSource = yield* disk("Could not read mcp-relay-trust.json.", () =>
      readText(trustPath),
    ).pipe(Effect.orElseSucceed(() => null));

    if (trustSource !== null) {
      const parsedTrust = decodeTrustStore(trustSource);

      if (Option.isSome(parsedTrust)) {
        trustedClients = [...parsedTrust.value.trusted];
      } else {
        trustStoreCorrupt = true;
        process.stderr.write(
          "Draftroom ignored an unreadable mcp-relay-trust.json without overwriting it.\n",
        );
      }
    }

    const discoveryPayload = JSON.stringify({
      version: 1,
      instanceId,
      pid: process.pid,
      port,
      secret: Redacted.value(secret),
      startedAt: Date.now(),
    });

    yield* disk("Could not publish Draftroom relay discovery file.", () =>
      atomicWrite(discoveryPath, discoveryPayload),
    );

    started = true;
  });

  const close = Effect.fn("relay.hub.close")(function* () {
    for (const session of sessions) session.socket.terminate();
    sessions.clear();
    relaySockets.close();

    for (const tab of tabs.values()) {
      settleTabPending(tab);
      tab.socket.terminate();
    }

    tabs.clear();
    tabSockets.close();

    yield* Effect.promise(() => trustWriteQueue);

    if (started) {
      started = false;
      yield* Effect.tryPromise({
        try: async () => {
          const existing = await readText(discoveryPath);

          if (existing === null) return;
          const parsed = decodeDiscovery(existing);

          if (Option.isSome(parsed) && parsed.value.instanceId === instanceId) {
            await removeFile(discoveryPath);
          }
        },
        catch: () => undefined,
      }).pipe(Effect.orElseSucceed(() => undefined));
    }
  });

  return {
    start,
    close,
    upgradeRelay,
    upgradeTab,
    setActiveTab: (tabId: string | null) => {
      activeTabId = tabId;
      broadcastState();
    },
    setCliPath: (nextCliPath: string) => {
      cliPath = nextCliPath;
      broadcastState();
    },
    disposeTab: (tabId: string) => {
      const tab = tabs.get(tabId);

      if (tab !== undefined) {
        settleTabPending(tab);
        tabs.delete(tabId);
        tab.socket.terminate();
      }

      downgradeSessionsForTab(tabId, null);

      if (activeTabId === tabId) {
        activeTabId = tabs.keys().next().value ?? null;
      }

      broadcastState();
    },
    sessions: summarizeSessions,
  };
}
