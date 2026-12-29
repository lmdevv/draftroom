import { LayerId, newLayer, PageId, type DesignFile } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import type { Schema } from "effect";
import { button } from "./mcp-client.ts";

type Tool = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Schema.JsonObject;
  readonly annotations: { readonly readOnlyHint: boolean };
  readonly execute: (args: Schema.JsonObject) => Promise<Schema.JsonObject>;
};

declare global {
  interface Window {
    readonly agent: {
      list: () => Omit<Tool, "execute">[];
      invoke: (
        name: string,
        input: Schema.JsonObject,
        retained: boolean,
      ) => Promise<Schema.JsonObject>;
    };
  }
}

function installRegistry(variant: "navigator" | "document") {
  const tools = new Map<string, Tool>();
  const retained = new Map<string, Tool>();

  function registerTool(tool: Tool) {
    if (tools.has(tool.name)) throw new DOMException("Duplicate tool", "InvalidStateError");
    tools.set(tool.name, tool);
  }

  function unregisterTool(name: string) {
    const tool = tools.get(name);

    if (!tool) throw new DOMException("Unknown tool", "InvalidStateError");
    retained.set(name, tool);
    tools.delete(name);
  }

  if (variant === "navigator") {
    Object.defineProperty(navigator, "modelContext", {
      configurable: true,
      value: { registerTool, unregisterTool },
    });
  } else {
    let rejectOnce = true;
    Object.defineProperty(navigator, "modelContext", { value: undefined });
    Object.defineProperty(document, "modelContext", {
      value: {
        async registerTool(tool: Tool, { signal }: { signal: AbortSignal }) {
          if (rejectOnce && tool.name === "get_basic_info") {
            rejectOnce = false;
            throw new DOMException("Registration denied", "NotAllowedError");
          }

          registerTool(tool);
          signal.addEventListener("abort", () => unregisterTool(tool.name));
        },
      },
    });
  }

  const agent: Window["agent"] = {
    list: () =>
      Array.from(tools.values(), ({ name, description, inputSchema, annotations }) => ({
        name,
        description,
        inputSchema,
        annotations,
      })),
    invoke(name, input, stale) {
      const tool = (stale ? retained : tools).get(name);

      if (!tool) throw new Error("Tool unavailable " + name);

      return tool.execute(input);
    },
  };

  Object.defineProperty(window, "agent", { value: agent });
}

async function openDesign(page: Page, name: string) {
  const activePageId = PageId.make("planting");
  const frame = newLayer(LayerId.make("sprig"), "Frame", { x: 0, y: 0, width: 280, height: 160 });

  const design: DesignFile = {
    name,
    version: 2,
    activePageId,
    pages: [
      {
        id: activePageId,
        name: "Planting",
        layers: [{ ...frame, name: name + " card", fill: "#e0efcc" }],
      },
    ],
  };

  await page.getByLabel("Open file").setInputFiles({
    name: name + ".json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await expect(button(page, name + " card")).toBeVisible();
}

function discover(page: Page) {
  return page.evaluate(() => window.agent.list());
}

function invoke(page: Page, name: string, input: Schema.JsonObject = {}, retained = false) {
  return page.evaluate((args) => window.agent.invoke(args.name, args.input, args.retained), {
    name,
    input,
    retained,
  });
}

const revoked = { isError: true, structuredContent: { code: "EditorUnavailable" } };

test("Botany browser tools require consent and follow live edits, activity and undo", async ({
  page,
}, info) => {
  await page.addInitScript(installRegistry, "navigator" as const);
  await page.goto("/");
  await openDesign(page, "Botany");
  await button(page, "MCP connection").click();
  await button(page, "WebMCP").click();
  const edits = page.getByRole("checkbox", { name: "Allow edits to this file" });
  await expect(edits).not.toBeChecked();
  expect(await discover(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath("webmcp-consent.png") });
  await button(page, "Enable WebMCP").click();
  await expect(button(page, "Copy token")).toHaveCount(0);
  await expect(page.getByText("Read-only browser access")).toBeVisible();
  const reads = await discover(page);
  expect(reads.every((tool) => tool.annotations.readOnlyHint)).toBe(true);
  expect(reads.map((tool) => tool.name)).not.toContain("rename_nodes");
  expect(reads.map((tool) => tool.name)).not.toContain("list_files");
  expect(reads.find((tool) => tool.name === "get_node_info")).toMatchObject({
    description: expect.stringContaining("Inspect"),
    inputSchema: {
      type: "object",
      required: ["nodeIds"],
      properties: { nodeIds: { type: "array" } },
    },
  });

  const original = {
    isError: false,
    structuredContent: {
      document: { name: "Botany" },
      artboards: [{ id: "sprig", name: "Botany card" }],
    },
  };

  expect(await invoke(page, "get_basic_info")).toMatchObject(original);
  expect(await invoke(page, "get_node_info", { nodeIds: [] })).toMatchObject({
    isError: true,
    structuredContent: { code: "InvalidArguments" },
  });
  await button(page, "Disconnect WebMCP").click();
  expect(await discover(page)).toEqual([]);
  expect(await invoke(page, "get_basic_info", {}, true)).toMatchObject(revoked);

  await edits.check();
  await button(page, "Enable WebMCP edits").click();
  await page.screenshot({ path: info.outputPath("webmcp-editing.png") });
  const writable = await discover(page);
  expect(writable.find((tool) => tool.name === "rename_nodes")?.annotations.readOnlyHint).toBe(
    false,
  );
  expect(writable.map((tool) => tool.name)).not.toContain("list_files");
  // A page cannot parse JSX, so offering write_jsx here would only ever fail.
  expect(writable.map((tool) => tool.name)).toContain("write_html");
  expect(writable.map((tool) => tool.name)).not.toContain("write_jsx");
  expect(await invoke(page, "get_basic_info", {}, true)).toMatchObject(revoked);
  await page.keyboard.press("Escape");
  const change = { updates: [{ nodeId: "sprig", name: "Fern" }] };
  expect(await invoke(page, "rename_nodes", change)).toMatchObject({
    isError: false,
    structuredContent: { nodes: [{ name: "Fern" }], measured: true },
  });
  await expect(button(page, "Fern")).toBeVisible();
  const activity = page.getByRole("status", { name: "MCP editing Fern" });
  await expect(activity).toBeVisible();
  expect(await invoke(page, "get_basic_info")).toMatchObject({
    structuredContent: { artboards: [{ name: "Fern" }] },
  });
  expect(await invoke(page, "finish_working_on_nodes")).toMatchObject({ isError: false });
  await expect(activity).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(button(page, "Botany card")).toBeVisible();
  expect(await invoke(page, "get_basic_info")).toMatchObject(original);

  await invoke(page, "rename_nodes", change);
  await expect(activity).toBeVisible();
  await button(page, "MCP connection").click();
  await button(page, "Disconnect WebMCP").click();
  await expect(activity).toHaveCount(0);
  await expect(edits).not.toBeChecked();
  expect(await discover(page)).toEqual([]);
  expect(await invoke(page, "rename_nodes", change, true)).toMatchObject(revoked);
});

for (const mode of ["read-only", "editing"]) {
  test("switching files revokes " + mode + " tools even when IDs are reused", async ({ page }) => {
    await page.addInitScript(installRegistry, "navigator" as const);
    await page.goto("/");
    await openDesign(page, "Botany");
    await button(page, "MCP connection").click();

    await button(page, "WebMCP").click();

    if (mode === "editing") {
      await page.getByRole("checkbox", { name: "Allow edits to this file" }).check();
      await button(page, "Enable WebMCP edits").click();
    } else {
      await button(page, "Enable WebMCP").click();
    }

    await page.keyboard.press("Escape");
    expect(await invoke(page, "get_basic_info")).toMatchObject({
      structuredContent: { document: { name: "Botany" } },
    });
    await openDesign(page, "Orchids");
    expect(await discover(page)).toEqual([]);
    expect(await invoke(page, "get_basic_info", {}, true)).toMatchObject(revoked);
    await button(page, "MCP connection").click();
    await button(page, "Enable WebMCP").click();
    expect(await invoke(page, "get_basic_info")).toMatchObject({
      structuredContent: { document: { name: "Orchids" } },
    });
    expect(await invoke(page, "get_basic_info", {}, true)).toMatchObject(revoked);

    if (mode === "editing") {
      expect(
        await invoke(page, "rename_nodes", { updates: [{ nodeId: "sprig", name: "Fern" }] }, true),
      ).toMatchObject(revoked);
      await expect(button(page, "Orchids card")).toBeVisible();
    }

    await page.keyboard.press("Escape");
    await button(page, "Undo").click();
    await expect(button(page, "Botany card")).toBeVisible();
    expect(await discover(page)).toEqual([]);
  });
}

test("a rejected browser registration revokes partial tools and permits a fresh opt-in", async ({
  page,
}) => {
  await page.addInitScript(installRegistry, "document" as const);
  await page.goto("/");
  await button(page, "MCP connection").click();
  await button(page, "WebMCP").click();
  await button(page, "Enable WebMCP").click();
  await expect(page.getByRole("alert")).toHaveText("Could not register WebMCP tools. Try again.");
  expect(await discover(page)).toEqual([]);
  expect(await invoke(page, "get_selection", {}, true)).toMatchObject(revoked);
  await button(page, "Enable WebMCP").click();
  expect(await invoke(page, "get_basic_info")).toMatchObject({ isError: false });
  await button(page, "Disconnect WebMCP").click();
  expect(await discover(page)).toEqual([]);
});
