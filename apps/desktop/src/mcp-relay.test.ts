import { randomBytes } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { join, resolve } from "node:path";
import { Effect, Exit, Option, Predicate, Redacted, Schema, Scope } from "effect";
import { expect, it } from "vitest";
import { WebSocket } from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { createMcpBridge } from "@draftroom/editor/server/mcp";
import {
  RelayControlAction,
  RelayTabClientMessage,
  RelayTabHostMessage,
} from "@draftroom/editor/mcp-relay-protocol";
import { chmodPath, readText } from "./disk.ts";
import { startDesktop } from "./host.ts";
import { fixture, makeSymlink, removeTree, tempDir } from "./host-fixture.ts";
import { createMcpRelayHub } from "./mcp-relay-hub.ts";
import { readVerifiedDiscovery } from "./mcp-relay-security.ts";
import { RELAY_DISCOVERY_FILE, RELAY_TAB_WS_PATH, RELAY_WS_PATH } from "./mcp-relay-wire.ts";
import { installRelayCli } from "./relay-install.ts";

const relayBundlePath = resolve(import.meta.dirname, "../dist/mcp-relay.mjs");

const decodeTabHostMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(RelayTabHostMessage),
  {
    onExcessProperty: "error",
  },
);

type RelayStatePayload = Extract<RelayTabHostMessage, { readonly _tag: "RelayState" }>;

type RelayCallPayload = Extract<RelayTabHostMessage, { readonly _tag: "RelayCall" }>;

async function waitFor<T>(check: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const value = await check();

  if (value !== undefined) return value;
  await new Promise((done) => setTimeout(done, 25));

  return await waitFor(check);
}

async function startHost(root: string, dist: string, extra?: Parameters<typeof startDesktop>[2]) {
  const scope = Scope.makeUnsafe();

  const host = await Effect.runPromise(
    Scope.provide(startDesktop(root, dist, { preferredPort: 0, ...extra }), scope),
  );

  return {
    host,
    url: new URL(Redacted.value(host.url)),
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
}

function connectRelayTab(
  url: URL,
  tabId: string,
  fileToken: string,
  fileName: string,
  onCall: (call: RelayCallPayload) => Promise<{
    readonly isError: boolean;
    readonly data: Schema.JsonObject;
    readonly attachment?: {
      readonly mimeType: "image/png" | "application/pdf";
      readonly data: string;
    };
  }>,
) {
  const ws = new WebSocket(
    "ws://" + url.host + RELAY_TAB_WS_PATH + "?tab=" + encodeURIComponent(tabId),
    url.hash.slice(1),
    { origin: url.origin },
  );

  let latestState: RelayStatePayload | undefined;
  const cancelled: string[] = [];

  const opened = new Promise<void>((done, reject) => {
    ws.once("open", () => {
      ws.send(
        JSON.stringify(
          RelayTabClientMessage.cases.FileReady.make({
            fileToken,
            fileName,
          }),
        ),
      );
      done();
    });
    ws.once("error", reject);
  });

  ws.on("message", (raw) => {
    if (!Buffer.isBuffer(raw)) return;
    const parsed = decodeTabHostMessage(raw.toString("utf8"));

    if (Option.isNone(parsed)) return;

    RelayTabHostMessage.match(parsed.value, {
      RelayState: (state) => {
        latestState = state;
      },
      RelayCancel: ({ id }) => {
        cancelled.push(id);
      },
      RelayCall: (incoming) => {
        void onCall(incoming).then((result) => {
          if (ws.readyState !== WebSocket.OPEN) return undefined;

          const reply =
            result.attachment !== undefined
              ? {
                  id: incoming.id,
                  isError: result.isError,
                  data: result.data,
                  attachment: result.attachment,
                }
              : {
                  id: incoming.id,
                  isError: result.isError,
                  data: result.data,
                };

          ws.send(
            JSON.stringify(
              RelayTabClientMessage.cases.RelayReply.make({
                id: incoming.id,
                reply,
              }),
            ),
          );

          return undefined;
        });
      },
    });
  });

  return {
    opened,
    cancelled,
    state: () => latestState,
    sendFileReady: (nextToken: string, nextName: string) => {
      ws.send(
        JSON.stringify(
          RelayTabClientMessage.cases.FileReady.make({
            fileToken: nextToken,
            fileName: nextName,
          }),
        ),
      );
    },
    sendAction: (action: RelayControlAction) => {
      ws.send(JSON.stringify(RelayTabClientMessage.cases.RelayAction.make({ action })));
    },
    close: () =>
      new Promise<void>((done) => {
        if (ws.readyState === WebSocket.CLOSED) return done();
        ws.once("close", () => done());
        ws.close();
      }),
  };
}

async function connectStdioAgent(options: {
  readonly command: string;
  readonly args: readonly string[];
  readonly name: string;
  readonly version?: string;
  readonly env?: Readonly<Record<string, string>>;
}) {
  const stderrLines: string[] = [];

  const transport = new StdioClientTransport(
    options.env === undefined
      ? {
          command: options.command,
          args: [...options.args],
          stderr: "pipe",
          maxBufferSize: 64 * 1024 * 1024,
        }
      : {
          command: options.command,
          args: [...options.args],
          env: { ...options.env },
          stderr: "pipe",
          maxBufferSize: 64 * 1024 * 1024,
        },
  );

  transport.stderr?.on("data", (chunk: Buffer) => {
    stderrLines.push(chunk.toString("utf8"));
  });

  const client = new Client({
    name: options.name,
    version: options.version ?? "1.0.0",
  });

  let listChangedCount = 0;

  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    listChangedCount += 1;
  });

  await client.connect(transport);

  return {
    client,
    transport,
    listChangedCount: () => listChangedCount,
    stderr: () => stderrLines.join(""),
    close: async () => {
      await client.close();
      await transport.close();
    },
  };
}

function rejectUpgradeStatus(
  port: number,
  path: string,
  headers: Readonly<Record<string, string>>,
): Promise<number> {
  return new Promise((done, reject) => {
    const ws = new WebSocket("ws://127.0.0.1:" + String(port) + path, {
      headers: { ...headers },
    });

    ws.once("unexpected-response", (_req, res) => {
      done(res.statusCode ?? 0);
      ws.terminate();
    });
    ws.once("open", () => {
      ws.terminate();
      done(101);
    });
    ws.once("error", (error) => {
      if (error.message.includes("Unexpected server response")) return;
      reject(error);
    });
  });
}

it("keeps HTTP bridge and stdio relay tools and instructions identical with zero Electron dependency", async () => {
  const bundleSource = await readText(relayBundlePath);
  expect(bundleSource).not.toBeNull();
  expect(bundleSource ?? "").not.toMatch(/from\s+["']electron["']|require\(["']electron["']\)/);

  const temp = await fixture();
  const bridge = createMcpBridge();
  const httpServer = createHttpServer((req, res) => bridge.request(req, res));
  httpServer.on("upgrade", bridge.upgrade);

  await new Promise<void>((done) => {
    httpServer.listen(0, "127.0.0.1", done);
  });

  const address = httpServer.address();

  if (address === null || Predicate.isString(address)) {
    throw new Error("Expected TCP address");
  }

  const httpPort = address.port;
  const origin = "http://127.0.0.1:" + String(httpPort);

  async function inspectHttpMode(path: "/mcp/editor" | "/mcp/editor/edit") {
    const ws = new WebSocket("ws://127.0.0.1:" + String(httpPort) + path, { origin });

    const greeting = await new Promise<string>((done, reject) => {
      ws.once("message", (data) => {
        if (Buffer.isBuffer(data)) done(data.toString("utf8"));
        else reject(new Error("Expected greeting"));
      });
      ws.once("error", reject);
    });

    const token = Schema.decodeSync(
      Schema.fromJsonString(Schema.Struct({ token: Schema.NonEmptyString })),
    )(greeting).token;

    const httpClient = new Client({ name: "http-drift-check", version: "1" });

    const httpTransport = new StreamableHTTPClientTransport(new URL("/mcp", origin), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    });

    await httpClient.connect(httpTransport);
    const listed = await httpClient.listTools();
    const instructions = httpClient.getInstructions();

    await httpClient.close();
    ws.close();

    return { tools: listed.tools, instructions };
  }

  const stdioAgent = await connectStdioAgent({
    command: process.execPath,
    args: [relayBundlePath, "mcp"],
    name: "drift-check-agent",
    env: {
      PATH: process.env.PATH ?? "",
      DRAFTROOM_PROFILE: temp.root,
    },
  });

  let hostHandle: Awaited<ReturnType<typeof startHost>> | undefined;

  try {
    const httpReadOnly = await inspectHttpMode("/mcp/editor");
    const stdioClosed = await stdioAgent.client.listTools();
    expect(stdioAgent.client.getInstructions()).toBe(httpReadOnly.instructions);
    expect(stdioClosed.tools).toEqual(httpReadOnly.tools);

    hostHandle = await startHost(temp.root, temp.dist);

    const tab = connectRelayTab(hostHandle.url, "tab-1", "file-a", "Alpha", async () => ({
      isError: false,
      data: { ok: true },
    }));

    await tab.opened;

    const pendingSession = await waitFor(() =>
      hostHandle?.host.relaySessions().find((s) => s.client.name === "drift-check-agent"),
    );

    const beforeChanged = stdioAgent.listChangedCount();
    tab.sendAction(
      RelayControlAction.cases.ApproveEditing.make({
        sessionId: pendingSession.sessionId,
        fileToken: "file-a",
        fileName: "Alpha",
      }),
    );

    await waitFor(() => (stdioAgent.listChangedCount() > beforeChanged ? true : undefined));

    const httpEditable = await inspectHttpMode("/mcp/editor/edit");
    const stdioEditable = await stdioAgent.client.listTools();
    expect(stdioEditable.tools).toEqual(httpEditable.tools);

    await tab.close();
  } finally {
    await stdioAgent.close();
    await hostHandle?.close();
    bridge.close();
    await new Promise<void>((done) => httpServer.close(() => done()));
    await temp.remove();
  }
});

it("handles closed app, launcher with spaces, approval, editing, port changes, in-flight errors, two agents, large results, and clean exit", async () => {
  const spacedParent = await tempDir("draftroom relay with spaces ");
  const profileDir = join(spacedParent, "profile dir");
  const temp = await fixture();

  const installed = await Effect.runPromise(
    installRelayCli({
      profileDirectory: profileDir,
      relayBundleSource: relayBundlePath,
      nodeBinary: process.execPath,
    }),
  );

  expect(installed.cliPath).toContain(" ");

  const agentOne = await connectStdioAgent({
    command: installed.cliPath,
    args: ["mcp"],
    name: "agent-alpha",
    version: "2.1",
    env: { PATH: "/usr/bin:/bin" },
  });

  let firstHost: Awaited<ReturnType<typeof startHost>> | undefined;
  let secondHost: Awaited<ReturnType<typeof startHost>> | undefined;
  let agentTwo: Awaited<ReturnType<typeof connectStdioAgent>> | undefined;

  try {
    // 1. App closed: tools/list works, tool call tells agent to ask user to open Draftroom.
    const closedCall = await agentOne.client.callTool({ name: "get_basic_info", arguments: {} });
    expect(closedCall.isError).toBe(true);
    expect(closedCall.structuredContent).toMatchObject({ code: "AppNotRunning" });

    // 2. Start Desktop host on an ephemeral port and connect two tabs.
    firstHost = await startHost(profileDir, temp.dist, { relayCliPath: installed.cliPath });
    const firstPort = firstHost.host.port;
    const executedEdits: string[] = [];
    let releaseInFlightEdit: (() => void) | undefined;
    let inFlightEditArrived: (() => void) | undefined;

    const inFlightArrivedPromise = new Promise<void>((done) => {
      inFlightEditArrived = done;
    });

    const largePngBase64 = randomBytes(3 * 1024 * 1024).toString("base64");

    const tabA = connectRelayTab(firstHost.url, "tab-a", "tok-a1", "Poster", async (incoming) => {
      if (incoming.call.name === "get_basic_info") {
        return { isError: false, data: { file: "Poster", tab: "tab-a" } };
      }

      if (incoming.call.name === "get_screenshot") {
        return {
          isError: false,
          data: { width: 1200, height: 800 },
          attachment: { mimeType: "image/png", data: largePngBase64 },
        };
      }

      if (incoming.call.name === "rename_nodes") {
        const nextName = incoming.call.arguments.updates[0].name;
        executedEdits.push(nextName);

        if (nextName === "HoldInFlight") {
          inFlightEditArrived?.();
          await new Promise<void>((done) => {
            releaseInFlightEdit = done;
          });
        }

        return { isError: false, data: { renamed: executedEdits.length } };
      }

      return { isError: false, data: { tab: "tab-a" } };
    });

    const tabB = connectRelayTab(firstHost.url, "tab-b", "tok-b1", "Deck", async () => ({
      isError: false,
      data: { file: "Deck", tab: "tab-b" },
    }));

    await Promise.all([tabA.opened, tabB.opened]);
    firstHost.host.setActiveTab("tab-a");

    // 3. First-time connection starts pending and rejects calls until approved.
    const alphaSession = await waitFor(() =>
      firstHost?.host.relaySessions().find((s) => s.client.name === "agent-alpha"),
    );

    expect(alphaSession.mode).toBe("pending");

    const pendingResult = await agentOne.client.callTool({ name: "get_basic_info", arguments: {} });
    expect(pendingResult.isError).toBe(true);
    expect(pendingResult.structuredContent).toMatchObject({ code: "ApprovalRequired" });

    // 4. Approve read-only: reads work, edits still rejected.
    tabA.sendAction(
      RelayControlAction.cases.ApproveReadOnly.make({ sessionId: alphaSession.sessionId }),
    );
    await waitFor(() =>
      firstHost?.host
        .relaySessions()
        .find((s) => s.sessionId === alphaSession.sessionId && s.mode === "read-only"),
    );

    const readOk = await agentOne.client.callTool({ name: "get_basic_info", arguments: {} });
    expect(readOk.isError).toBe(false);
    expect(readOk.structuredContent).toEqual({ file: "Poster", tab: "tab-a" });

    const editDenied = await agentOne.client.callTool({
      name: "rename_nodes",
      arguments: { updates: [{ nodeId: "layer-1", name: "Denied" }] },
    });

    expect(editDenied.isError).toBe(true);
    expect(editDenied.structuredContent).toMatchObject({ code: "EditApprovalRequired" });
    expect(executedEdits).toEqual([]);

    // 5. Large result (> 4 MiB base64 PNG) passes intact over WebSocket + stdio pipes.
    const bigShot = await agentOne.client.callTool({
      name: "get_screenshot",
      arguments: { nodeId: "layer-1" },
    });

    expect(bigShot.isError).toBe(false);
    expect(bigShot.content).toEqual([
      { type: "image", mimeType: "image/png", data: largePngBase64 },
    ]);

    // 6. Connect a second agent at the same time; approve edits for agent-alpha on tab-a only.
    agentTwo = await connectStdioAgent({
      command: installed.cliPath,
      args: ["mcp"],
      name: "agent-beta",
      env: { PATH: "/usr/bin:/bin" },
    });

    const betaSession = await waitFor(() =>
      firstHost?.host.relaySessions().find((s) => s.client.name === "agent-beta"),
    );

    tabA.sendAction(
      RelayControlAction.cases.ApproveReadOnly.make({ sessionId: betaSession.sessionId }),
    );
    tabA.sendAction(
      RelayControlAction.cases.ApproveEditing.make({
        sessionId: alphaSession.sessionId,
        fileToken: "tok-a1",
        fileName: "Poster",
      }),
    );

    await waitFor(() =>
      firstHost?.host
        .relaySessions()
        .find((s) => s.sessionId === alphaSession.sessionId && s.mode === "editing"),
    );

    // Switch active tab to tab-b: agent-alpha edits STILL target tab-a; agent-beta reads follow tab-b.
    firstHost.host.setActiveTab("tab-b");

    const [alphaEdit, betaRead, betaEditDenied] = await Promise.all([
      agentOne.client.callTool({
        name: "rename_nodes",
        arguments: { updates: [{ nodeId: "layer-1", name: "UpdatedPoster" }] },
      }),
      agentTwo.client.callTool({ name: "get_basic_info", arguments: {} }),
      agentTwo.client.callTool({
        name: "rename_nodes",
        arguments: { updates: [{ nodeId: "layer-1", name: "BetaBlocked" }] },
      }),
    ]);

    expect(alphaEdit.isError).toBe(false);
    expect(executedEdits).toEqual(["UpdatedPoster"]);
    expect(betaRead.isError).toBe(false);
    expect(betaRead.structuredContent).toEqual({ file: "Deck", tab: "tab-b" });
    expect(betaEditDenied.isError).toBe(true);
    expect(betaEditDenied.structuredContent).toMatchObject({ code: "EditApprovalRequired" });

    // 7. Close agent-beta and confirm its session disappears from the desktop host.
    await agentTwo.close();
    agentTwo = undefined;
    await waitFor(() => {
      const stillPresent =
        firstHost?.host.relaySessions().some((s) => s.client.name === "agent-beta") ?? false;

      return stillPresent ? undefined : true;
    });

    // 8. In-flight edit when the app closes ends with OutcomeUnknown, never hangs or retries.
    const inFlightPromise = agentOne.client.callTool({
      name: "rename_nodes",
      arguments: { updates: [{ nodeId: "layer-1", name: "HoldInFlight" }] },
    });

    await inFlightArrivedPromise;
    await firstHost.close();
    firstHost = undefined;
    releaseInFlightEdit?.();

    const inFlightResult = await inFlightPromise;
    expect(inFlightResult.isError).toBe(true);
    expect(inFlightResult.structuredContent).toMatchObject({ code: "OutcomeUnknown" });
    expect(executedEdits).toEqual(["UpdatedPoster", "HoldInFlight"]);

    // 9. Restart Desktop on a DIFFERENT port (occupy firstPort temporarily so it picks another).
    const blocker = createHttpServer();

    await new Promise<void>((done) => {
      blocker.listen(firstPort, "127.0.0.1", done);
    });

    try {
      secondHost = await startHost(profileDir, temp.dist, { relayCliPath: installed.cliPath });
      const secondPort = secondHost.host.port;
      expect(secondPort).not.toBe(firstPort);

      const reopenedTab = connectRelayTab(
        secondHost.url,
        "tab-reopened",
        "tok-r1",
        "Reopened",
        async () => ({ isError: false, data: { file: "Reopened", port: secondPort } }),
      );

      await reopenedTab.opened;
      secondHost.host.setActiveTab("tab-reopened");

      // Remembered read-only agent reconnects automatically in read-only (never silent editing).
      const reconnected = await waitFor(() =>
        secondHost?.host.relaySessions().find((s) => s.client.name === "agent-alpha"),
      );

      expect(reconnected.mode).toBe("read-only");

      const readAfterReopen = await agentOne.client.callTool({
        name: "get_basic_info",
        arguments: {},
      });

      expect(readAfterReopen.isError).toBe(false);
      expect(readAfterReopen.structuredContent).toEqual({
        file: "Reopened",
        port: secondPort,
      });

      const editAfterReopen = await agentOne.client.callTool({
        name: "rename_nodes",
        arguments: { updates: [{ nodeId: "layer-1", name: "MustReapprove" }] },
      });

      expect(editAfterReopen.isError).toBe(true);
      expect(editAfterReopen.structuredContent).toMatchObject({ code: "EditApprovalRequired" });

      await reopenedTab.close();
    } finally {
      await new Promise<void>((done) => blocker.close(() => done()));
    }
  } finally {
    await agentTwo?.close().catch(() => undefined);
    await agentOne.close().catch(() => undefined);
    await firstHost?.close();
    await secondHost?.close();
    await temp.remove();
    await removeTree(spacedParent);
  }
  // Starts several real processes, so it needs longer than the default on a busy machine.
}, 30_000);

it("passes a cancelled call and a closed agent on to the tab", async () => {
  const profileDir = await tempDir("draftroom-relay-cancel-");
  const temp = await fixture();
  const running = await startHost(profileDir, temp.dist);
  const received: string[] = [];

  const tab = connectRelayTab(running.url, "tab-a", "tok-a", "Poster", (incoming) => {
    received.push(incoming.id);

    return new Promise(() => undefined);
  });

  const agent = await connectStdioAgent({
    command: process.execPath,
    args: [relayBundlePath, "mcp"],
    name: "agent-cancel",
    env: { DRAFTROOM_PROFILE: profileDir, PATH: "/usr/bin:/bin" },
  });

  try {
    await tab.opened;

    const session = await waitFor(() =>
      running.host.relaySessions().find((entry) => entry.client.name === "agent-cancel"),
    );

    tab.sendAction(RelayControlAction.cases.ApproveReadOnly.make({ sessionId: session.sessionId }));
    await waitFor(() => running.host.relaySessions().find((entry) => entry.mode === "read-only"));

    const call = (signal?: AbortSignal) =>
      agent.client
        .callTool(
          { name: "get_basic_info", arguments: {} },
          undefined,
          signal === undefined ? {} : { signal },
        )
        .catch(() => undefined);

    const abort = new AbortController();
    const dropped = call(abort.signal);
    await waitFor(() => (received.length === 1 ? true : undefined));
    abort.abort();
    await dropped;
    await waitFor(() => (tab.cancelled.length === 1 ? true : undefined));
    expect(tab.cancelled).toEqual(received);

    const orphaned = call();
    await waitFor(() => (received.length === 2 ? true : undefined));
    await agent.close();
    await orphaned;
    await waitFor(() => (tab.cancelled.length === 2 ? true : undefined));
    expect(tab.cancelled).toEqual(received);
  } finally {
    await agent.close();
    await tab.close();
    await running.close();
    await removeTree(profileDir);
    await temp.remove();
  }
});

it("stays away after the user denies or disconnects it, until Draftroom or the agent restarts", async () => {
  const profileDir = await tempDir("draftroom-relay-deny");
  const temp = await fixture();
  const first = await startHost(profileDir, temp.dist);
  let second: Awaited<ReturnType<typeof startHost>> | undefined;

  const agentOptions = {
    command: process.execPath,
    args: [relayBundlePath, "mcp"],
    name: "agent-denied",
    env: { DRAFTROOM_PROFILE: profileDir, PATH: "/usr/bin:/bin" },
  };

  const agent = await connectStdioAgent(agentOptions);

  try {
    const tab = connectRelayTab(first.url, "tab-a", "tok-a", "Poster", () =>
      Promise.resolve({ isError: false, data: {} }),
    );

    await tab.opened;

    const session = await waitFor(() =>
      first.host.relaySessions().find((entry) => entry.client.name === "agent-denied"),
    );

    tab.sendAction(RelayControlAction.cases.DenySession.make({ sessionId: session.sessionId }));
    await waitFor(() => (first.host.relaySessions().length === 0 ? true : undefined));

    // Longer than the reconnect poll: the request must not come back by itself or on a call.
    await new Promise((done) => setTimeout(done, 1200));
    expect(first.host.relaySessions()).toEqual([]);
    const denied = await agent.client.callTool({ name: "get_basic_info", arguments: {} });
    expect(denied.isError).toBe(true);
    expect(denied.structuredContent).toMatchObject({ code: "AccessDenied" });
    expect(first.host.relaySessions()).toEqual([]);

    // Disconnecting an approved agent holds as well, even though its name is remembered.
    const other = await connectStdioAgent({ ...agentOptions, name: "agent-approved" });

    const approved = await waitFor(() =>
      first.host.relaySessions().find((entry) => entry.client.name === "agent-approved"),
    );

    const { sessionId } = approved;
    tab.sendAction(RelayControlAction.cases.ApproveReadOnly.make({ sessionId }));
    await waitFor(() => first.host.relaySessions().find((entry) => entry.mode === "read-only"));
    tab.sendAction(RelayControlAction.cases.DisconnectSession.make({ sessionId }));
    await waitFor(() => (first.host.relaySessions().length === 0 ? true : undefined));
    await new Promise((done) => setTimeout(done, 1200));
    expect(first.host.relaySessions()).toEqual([]);
    await other.close();

    // Reopening Draftroom is a fresh start, so the agent may ask again.
    await tab.close();
    await first.close();
    second = await startHost(profileDir, temp.dist);
    const reopened = second;
    await waitFor(() =>
      reopened.host.relaySessions().find((entry) => entry.client.name === "agent-denied"),
    );
  } finally {
    await agent.close();
    await first.close();
    await second?.close();
    await removeTree(profileDir);
    await temp.remove();
  }
}, 30_000);

it("does not write the relay secret into a profile directory it cannot keep private", async () => {
  const directory = await tempDir("draftroom-relay-owner-");

  try {
    const hub = createMcpRelayHub(directory, { getUid: () => (process.getuid?.() ?? 1000) + 1 });
    await Effect.runPromise(hub.start(41_999, "127.0.0.1:41999"));
    expect(await readText(join(directory, RELAY_DISCOVERY_FILE))).toBe(null);
    await Effect.runPromise(hub.close());
  } finally {
    await removeTree(directory);
  }
});

it("rejects wrong local user, insecure permissions, symlinks, and forged or cross-origin relay requests", async () => {
  const temp = await fixture();
  const hostHandle = await startHost(temp.root, temp.dist);

  try {
    const discoveryPath = join(temp.root, RELAY_DISCOVERY_FILE);
    const parsed = await Effect.runPromise(readVerifiedDiscovery(temp.root));
    expect(Option.isSome(parsed)).toBe(true);

    if (Option.isNone(parsed)) throw new Error("Expected discovery");
    const secret = Redacted.value(parsed.value.secret);
    const port = parsed.value.port;

    // Wrong local OS user is rejected.
    const currentUid = process.getuid?.() ?? 1000;

    const wrongOwner = await Effect.runPromise(
      readVerifiedDiscovery(temp.root, { getUid: () => currentUid + 1 }).pipe(
        Effect.match({
          onFailure: (error) => error.reason,
          onSuccess: () => "ok" as const,
        }),
      ),
    );

    expect(wrongOwner).toBe("WrongOwner");

    // Forged requests to /mcp/relay are rejected.
    expect(await rejectUpgradeStatus(port, RELAY_WS_PATH, {})).toBe(401);
    expect(
      await rejectUpgradeStatus(port, RELAY_WS_PATH, { Authorization: "Bearer wrong-secret" }),
    ).toBe(401);
    expect(
      await rejectUpgradeStatus(port, RELAY_WS_PATH + "?secret=" + secret, {
        Authorization: "Bearer " + secret,
      }),
    ).toBe(403);
    expect(
      await rejectUpgradeStatus(port, RELAY_WS_PATH, {
        Authorization: "Bearer " + secret,
        Origin: "https://evil.example",
      }),
    ).toBe(403);
    expect(
      await rejectUpgradeStatus(port, RELAY_WS_PATH, {
        Authorization: "Bearer " + secret,
        Origin: "http://127.0.0.1:" + String(port),
      }),
    ).toBe(403);
    expect(
      await rejectUpgradeStatus(port, RELAY_WS_PATH, {
        Authorization: "Bearer " + secret,
        Host: "evil.example",
      }),
    ).toBe(403);

    // Group/world-readable discovery file is rejected.
    await chmodPath(discoveryPath, 0o644);

    const loose = await Effect.runPromise(
      readVerifiedDiscovery(temp.root).pipe(
        Effect.match({
          onFailure: (error) => error.reason,
          onSuccess: () => "ok" as const,
        }),
      ),
    );

    expect(loose).toBe("InsecurePermissions");

    await chmodPath(discoveryPath, 0o600);

    // Symlink discovery file is rejected.
    const decoyDir = await tempDir("draftroom-symlink-");

    try {
      await chmodPath(decoyDir, 0o700);
      await makeSymlink(discoveryPath, join(decoyDir, RELAY_DISCOVERY_FILE));

      const symResult = await Effect.runPromise(
        readVerifiedDiscovery(decoyDir).pipe(
          Effect.match({
            onFailure: (error) => error.reason,
            onSuccess: () => "ok" as const,
          }),
        ),
      );

      expect(symResult).toBe("SymlinkRejected");
    } finally {
      await removeTree(decoyDir);
    }
  } finally {
    await hostHandle.close();
    await temp.remove();
  }
});
