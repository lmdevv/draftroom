import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Predicate, Schema } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { WebSocket } from "ws";
import { McpServerMessage, mcpPaths } from "@draftroom/core";
import { createMcpBridge } from "./mcp.ts";

const decodeGreeting = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ token: Schema.NonEmptyString })),
);

const decodeMessage = Schema.decodeSync(Schema.fromJsonString(McpServerMessage));

/** A real bridge with one tab that receives calls and answers none of them. */
async function openTab() {
  const bridge = createMcpBridge();
  const http = createServer((req, res) => bridge.request(req, res));
  http.on("upgrade", bridge.upgrade);
  await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
  const address = http.address();

  if (address === null || Predicate.isString(address)) throw new Error("Expected a TCP address");
  const host = "127.0.0.1:" + String(address.port);
  const origin = "http://" + host;
  const socket = new WebSocket("ws://" + host + mcpPaths.editing, { origin });
  const calls: string[] = [];
  const cancelled: string[] = [];

  const token = await new Promise<string>((done, reject) => {
    socket.once("error", reject);
    socket.once("message", (data) => {
      if (Buffer.isBuffer(data)) done(decodeGreeting(data.toString("utf8")).token);
    });
  });

  socket.on("message", (data) => {
    if (!Buffer.isBuffer(data)) return;
    const message = decodeMessage(data.toString("utf8"));

    if (!("kind" in message)) calls.push(message.id);
    else if (message.kind === "cancel") cancelled.push(message.id);
  });

  onTestFinished(() => {
    bridge.close();
    http.closeAllConnections();
    http.close();
  });

  async function connect() {
    const client = new Client({ name: "cancel-check", version: "1" });

    const transport = new StreamableHTTPClientTransport(new URL("/mcp", origin), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    });

    await client.connect(transport);

    return client;
  }

  return { calls, cancelled, connect };
}

const shot = { name: "get_screenshot", arguments: { nodeId: "card" } };

const settled = (call: Promise<unknown>) =>
  call.then(
    () => "answered",
    () => "failed",
  );

it("tells the tab when one agent cancels, and leaves another agent's call alone", async () => {
  const tab = await openTab();
  const [first, second] = [await tab.connect(), await tab.connect()];
  const abort = new AbortController();

  // Both clients number their requests alike, so these two calls share a request ID.
  const kept = settled(second.callTool(shot));
  await vi.waitFor(() => expect(tab.calls).toHaveLength(1));
  const dropped = settled(first.callTool(shot, undefined, { signal: abort.signal }));
  await vi.waitFor(() => expect(tab.calls).toHaveLength(2));

  abort.abort();
  expect(await dropped).toBe("failed");
  await vi.waitFor(() => expect(tab.cancelled).toEqual([tab.calls[1]]));

  await second.close();
  expect(await kept).toBe("failed");
  await vi.waitFor(() => expect(tab.cancelled).toEqual([tab.calls[1], tab.calls[0]]));
  await first.close();
});
