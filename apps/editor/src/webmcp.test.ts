import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { editTools, fileTools, tools, type ToolCall } from "./mcp-protocol.ts";
import { registerWebMcp } from "./webmcp.ts";

type Registry = Parameters<typeof registerWebMcp>[0];

type Tool = Parameters<Registry["registerTool"]>[0];

function registry() {
  const entries = new Map<string, Tool>();
  const removed: string[] = [];

  const context: Registry = {
    registerTool(tool) {
      if (entries.has(tool.name)) throw new Error("Already registered");
      entries.set(tool.name, tool);
    },
    unregisterTool(name) {
      removed.push(name);

      if (!entries.delete(name)) throw new Error("Already removed");
    },
  };

  function get(name: string) {
    const entry = entries.get(name);

    if (entry === undefined) throw new Error("Missing tool " + name);

    return entry;
  }

  return { entries, context, get, removed };
}

function session(mode: "read-only" | "editing") {
  const calls: ToolCall[] = [];

  return {
    mode,
    calls,
    isCurrent: () => true,
    onFailure: () => expect.fail("Registration failed"),
    answer: (call: ToolCall) => {
      calls.push(call);

      return Effect.succeed({ id: call.name, isError: false, data: { name: call.name } });
    },
  };
}

const unavailable = { isError: true, structuredContent: { code: "EditorUnavailable" } };

it("advertises exactly the read tools and checks even calls that bypass discovery schemas", async () => {
  const { context, entries, get } = registry();
  const reader = session("read-only");
  const disconnect = registerWebMcp(context, reader);
  expect([...entries.keys()]).toEqual(tools.map((tool) => tool.name));

  for (const { name, args } of tools) {
    const { schema } = Schema.toJsonSchemaDocument(args, { onExcessProperty: "error" });
    expect(get(name).description.length).toBeGreaterThan(0);
    expect(get(name)).toMatchObject({
      annotations: { readOnlyHint: true },
      inputSchema: schema,
    });
  }

  const info = get("get_node_info");
  const invalid = { isError: true, structuredContent: { code: "InvalidArguments" } };
  expect(await info.execute({ nodeIds: [] })).toMatchObject(invalid);
  expect(await info.execute({ nodeIds: ["sprig"], extra: 4 })).toMatchObject(invalid);
  expect(await get("get_selection").execute({ name: "delete_nodes" })).toMatchObject(invalid);
  expect(await get("find_nodes").execute({})).toMatchObject(invalid);
  expect(reader.calls).toEqual([]);
  expect(await info.execute({ nodeIds: ["sprig"] })).toEqual({
    isError: false,
    structuredContent: { name: "get_node_info" },
    content: [{ type: "text", text: '{"name":"get_node_info"}' }],
  });
  expect(reader.calls).toEqual([{ name: "get_node_info", arguments: { nodeIds: ["sprig"] } }]);
  disconnect();
});

it("adds only canvas edits, rejects server-only JSX and revokes callbacks before re-enabling", async () => {
  const { context, entries, get, removed } = registry();
  const writer = session("editing");
  const disconnect = registerWebMcp(context, writer);
  const edits = editTools.map((tool) => tool.name).filter((name) => name !== "write_jsx");
  const names = [...tools.map((tool) => tool.name), ...edits];
  expect([...entries.keys()]).toEqual(names);
  expect(entries.has("write_jsx")).toBe(false);

  for (const name of edits) expect(get(name).annotations.readOnlyHint).toBe(false);

  for (const { name } of fileTools) expect(entries.has(name)).toBe(false);
  const insert = get("write_html");
  const args = { targetNodeId: "sprig", mode: "insert-children", html: "<div>Leaf</div>" };
  expect(await insert.execute({ ...args, format: "jsx" })).toMatchObject({ isError: true });
  expect(writer.calls).toEqual([]);
  expect(await insert.execute(args)).toMatchObject({ isError: false });

  entries.delete("get_basic_info");
  disconnect();
  disconnect();
  expect(removed).toEqual(names);
  expect(entries.size).toBe(0);
  const close = registerWebMcp(context, writer);
  expect(await insert.execute(args)).toMatchObject(unavailable);
  expect(writer.calls).toHaveLength(1);
  close();
});

it("checks the file on entry and again before publishing a completed result", async () => {
  const { context, get } = registry();
  const reader = session("read-only");
  let current = true;
  const close = registerWebMcp(context, { ...reader, isCurrent: () => current });
  const info = get("get_basic_info");
  const pending = info.execute({});
  current = false;
  expect(await pending).toMatchObject(unavailable);
  expect(await info.execute({})).toMatchObject(unavailable);
  expect(reader.calls).toHaveLength(1);
  close();
});

it("interrupts pending work and removes registrations on a signal-only browser", async () => {
  const active = new Map<string, Tool>();
  const started = Promise.withResolvers<void>();
  let interrupted = false;

  const close = registerWebMcp(
    {
      async registerTool(tool, { signal }) {
        active.set(tool.name, tool);
        signal.addEventListener("abort", () => active.delete(tool.name));
      },
    },
    {
      ...session("read-only"),
      answer: () =>
        Effect.callback<never>(() => {
          started.resolve();

          return Effect.sync(() => {
            interrupted = true;
          });
        }),
    },
  );

  const pending = active.get("get_screenshot")?.execute({ nodeId: "sprig" });
  expect(pending).toBeDefined();
  await started.promise;
  close();
  expect(active.size).toBe(0);
  expect(await pending).toMatchObject(unavailable);
  expect(interrupted).toBe(true);
});

it("rolls back partial registration without disturbing tools owned by another client", async () => {
  const { context, entries, get } = registry();
  const first = registerWebMcp(context, session("read-only"));
  const other = get("get_basic_info");
  entries.clear();
  entries.set(other.name, other);
  const failure = Promise.withResolvers<void>();
  registerWebMcp(context, { ...session("editing"), onFailure: failure.resolve });
  await failure.promise;
  expect([...entries.values()]).toEqual([other]);
  expect(await other.execute({})).toMatchObject({ isError: false });
  first();
});

it("returns isolated structured data and MCP attachment blocks", async () => {
  const { context, get } = registry();
  const data = { document: { name: "Botany" } };

  const close = registerWebMcp(context, {
    ...session("read-only"),
    answer: (call) =>
      Effect.succeed({
        id: call.name,
        isError: false,
        data,
        attachment: {
          mimeType: call.name === "get_screenshot" ? "image/png" : "application/pdf",
          data: "abc",
        },
      }),
  });

  const image = await get("get_screenshot").execute({ nodeId: "sprig" });
  expect(image.structuredContent.document).not.toBe(data.document);
  expect(image.content).toEqual([{ type: "image", mimeType: "image/png", data: "abc" }]);
  expect(await get("export_combined_pdf").execute({})).toMatchObject({
    content: [{ type: "resource", resource: { mimeType: "application/pdf", blob: "abc" } }],
  });
  close();
});
