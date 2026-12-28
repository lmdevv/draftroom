import { buffer } from "node:stream/consumers";
import {
  LayerId,
  newLayer,
  PageId,
  ThemeModeId,
  ColorTokenId,
  NumberVariableId,
  TypographyTokenId,
  typographyOf,
  type DesignFile,
} from "@draftroom/core";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { button, enable, invoke } from "./mcp-client.ts";
import { expect, test } from "@playwright/test";
import { Redacted, Schema } from "effect";
import { transformWithOxc } from "vite";
import { zoomBy } from "./zoom.ts";
import { chooseLayer, showTab } from "./menu.ts";

test("MCP reads live nested layers, measured styles, selection and viewport across document changes", async ({
  page,
}, info) => {
  await page.goto("/");
  const { client } = await enable(page);

  try {
    await page.screenshot({ path: info.outputPath("mcp.png") });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    const tools = await client.listTools();
    expect(tools.tools.every((item) => item.annotations?.readOnlyHint === true)).toBe(true);

    const denied = await client.callTool({
      name: "delete_nodes",
      arguments: { nodeIds: ["poster"] },
    });

    expect(denied.isError).toBe(true);
    expect(tools.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "get_basic_info",
        "get_tokens",
        "get_selection",
        "get_node_info",
        "get_children",
        "get_tree_summary",
        "get_computed_styles",
        "get_screenshot",
        "get_jsx",
      ]),
    );

    const get = async (name: string, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).not.toBe(true);

      return result.structuredContent;
    };

    expect(await get("get_basic_info")).toMatchObject({
      document: { name: "Forma • Poster study" },
      artboards: [{ id: "poster", name: "Poster 01" }],
    });
    expect(await get("get_tokens")).toMatchObject({
      document: { themeMode: null, themeModes: [] },
      colorTokens: [],
      numberVariables: [],
      typographyTokens: [],
    });
    expect(await get("get_selection")).toMatchObject({ selection: [], viewport: { zoom: 1 } });
    await button(page, "New document").click();
    expect(await get("get_basic_info")).toMatchObject({
      document: { name: expect.stringMatching(/^[A-Z][a-z]+ [a-z]+$/) },
      artboards: [],
    });

    const missing = await client.callTool({
      name: "get_node_info",
      arguments: { nodeIds: ["poster"] },
    });

    expect(missing.isError).toBe(true);
    expect(missing.structuredContent).toMatchObject({ code: "NodeNotFound", nodeId: "poster" });

    const markup =
      '<article layer-name="Agenda" style="display:flex;width:348px;height:100px;padding:20px;flex-wrap:wrap;align-content:start;gap:16px 8px"><div layer-name="Badge" style="background:#128866;width:100px;height:40px"></div><p layer-name="Talk" style="flex:1;font-size:20px;color:#223344;filter:blur(1px);backdrop-filter:blur(3px);mix-blend-mode:screen;box-shadow:inset 1px 2px 3px rgba(10,20,30,.5)">New tools</p></article>';

    await page
      .getByLabel("Open file")
      .setInputFiles({ name: "agenda.html", mimeType: "text/html", buffer: Buffer.from(markup) });
    const talk = page.locator('[data-name="Talk"]');
    await expect(talk).toHaveCSS("width", "200px");
    const talkId = await talk.getAttribute("data-id");
    const root = await page.locator('[data-name="Agenda"]').getAttribute("data-id");

    if (talkId === null || root === null) throw new Error("Missing imported layer");
    const infoArgs = { nodeIds: [root] };
    expect(await get("get_computed_styles", infoArgs)).toMatchObject({
      nodes: [
        {
          id: root,
          styles: {
            boxShadow: "none",
            flexWrap: "wrap",
            alignContent: "start",
            rowGap: "16px",
            columnGap: "8px",
          },
        },
      ],
    });
    expect(await get("get_children", infoArgs)).toMatchObject({
      nodes: [{ id: root, children: [{ name: "Badge" }, { name: "Talk" }] }],
    });
    expect(await get("get_tree_summary", { ...infoArgs, depth: 1 })).toMatchObject({
      nodes: [{ id: root, children: [{ name: "Badge" }, { name: "Talk" }] }],
    });
    expect(await get("get_node_info", infoArgs)).toMatchObject({
      nodes: [
        {
          id: root,
          children: [
            { name: "Badge" },
            { id: talkId, text: "New tools", geometry: { x: 128, width: 200 } },
          ],
        },
      ],
    });
    await button(page, "Talk").click();
    await zoomBy(page, 1.25);
    expect(await get("get_selection")).toMatchObject({
      selection: [{ id: talkId, name: "Talk" }],
      viewport: { zoom: expect.closeTo(1.25) },
    });
    const args = { nodeIds: [talkId] };
    expect(await get("get_computed_styles", args)).toMatchObject({
      nodes: [
        {
          id: talkId,
          styles: {
            filter: "blur(1px)",
            backdropFilter: "blur(3px)",
            mixBlendMode: "screen",
            boxShadow: "rgba(10, 20, 30, 0.5) 1px 2px 3px 0px inset",
            fontSize: "20px",
            width: "200px",
            color: "rgb(34, 51, 68)",
          },
        },
      ],
    });
    const shallow = await get("get_tree_summary", { ...infoArgs, depth: 0 });
    expect(shallow).toMatchObject({ nodes: [{ id: root, childCount: 2 }] });
    expect(shallow).not.toMatchObject({ nodes: [{ children: expect.anything() }] });
    await page.keyboard.press("Control+Shift+h");
    await expect(talk).toHaveCount(0);
    expect(await get("get_node_info", args)).toMatchObject({
      nodes: [{ id: talkId, hidden: true, rendered: false, text: "New tools" }],
    });
    expect(await get("get_computed_styles", args)).toMatchObject({
      nodes: [{ id: talkId, styles: null }],
    });
    await button(page, "Undo").click();
    await talk.dblclick();
    const input = page.getByLabel("Edit on canvas");
    await input.fill("Evolving tools");
    await input.press("Escape");
    expect(await get("get_node_info", args)).toMatchObject({ nodes: [{ text: "Evolving tools" }] });
    await button(page, "Undo").click();
    expect(await get("get_node_info", args)).toMatchObject({ nodes: [{ text: "New tools" }] });
    const bad = await client.callTool({ name: "get_node_info", arguments: { nodeIds: [] } });
    expect(bad.isError).toBe(true);

    const unknown = await client.callTool({
      name: "get_selection",
      arguments: { fileId: "other" },
    });

    expect(unknown.isError).toBe(true);
    expect(await get("get_selection")).toMatchObject({ selection: [{ id: talkId }] });
    await page.keyboard.press("Shift+Escape");
    expect(await get("get_selection")).toMatchObject({ selection: [] });
  } finally {
    await client.close();
  }
});

test("MCP authorizes one tab, rejects foreign origins and revokes its token on disconnect", async ({
  page,
  request,
  context,
}) => {
  await page.goto("/");
  const endpoint = new URL("/mcp", page.url()).href;
  expect((await request.post(endpoint)).status()).toBe(401);
  const first = await enable(page);

  try {
    const headers = { Authorization: "Bearer " + Redacted.value(first.secret) };
    expect(
      (
        await request.post(endpoint, { headers: { ...headers, Origin: "https://fixture.invalid" } })
      ).status(),
    ).toBe(403);
    await page.keyboard.press("Escape");
    const other = await context.newPage();
    await other.goto("/");
    await button(other, "New document").click();
    const second = await enable(other);

    try {
      const [a, b] = await Promise.all([
        first.client.callTool({ name: "get_basic_info" }),
        second.client.callTool({ name: "get_basic_info" }),
      ]);

      expect(a.structuredContent).toMatchObject({ document: { name: "Forma • Poster study" } });
      expect(b.structuredContent).toMatchObject({
        document: { name: expect.stringMatching(/^[A-Z][a-z]+ [a-z]+$/) },
      });
      await button(other, "Disconnect MCP").click();
      await expect
        .poll(async () =>
          (
            await request.post(endpoint, {
              headers: { Authorization: "Bearer " + Redacted.value(second.secret) },
            })
          ).status(),
        )
        .toBe(401);
      expect(
        (await first.client.callTool({ name: "get_selection" })).structuredContent,
      ).toMatchObject({ selection: [] });
      await page.reload();
      await expect.poll(async () => (await request.post(endpoint, { headers })).status()).toBe(401);
    } finally {
      await second.client.close();
    }
  } finally {
    await first.client.close();
  }
});

async function capture(client: Client, nodeId: string, params = {}) {
  const response = await client.callTool({
    name: "get_screenshot",
    arguments: { nodeId, ...params },
  });

  expect(response.isError, JSON.stringify(response.structuredContent)).toBe(false);

  const block = Schema.decodeUnknownSync(
    Schema.Struct({
      content: Schema.Array(
        Schema.Struct({
          type: Schema.Literal("image"),
          mimeType: Schema.Literal("image/png"),
          data: Schema.String,
        }),
      ),
    }),
  )(response).content.at(0);

  if (block === undefined) throw new Error("Missing MCP image");

  return Buffer.from(block.data, "base64");
}

test("MCP returns a rendered PNG and inline JSX for the same live branch", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();

  const artwork =
    '<article layer-name="Day pass" style="display:flex;width:320px;height:96px;padding:16px;gap:12px;background:#103240"><div layer-name="Chip" style="width:64px;height:64px;background:#f5aa22"></div><p layer-name="Time" style="flex:1;font-size:24px;color:white">Gate 7</p></article>';

  await page.getByLabel("Open file").setInputFiles({
    name: "day-pass.html",
    mimeType: "text/html",
    buffer: Buffer.from(artwork),
  });
  const card = page.locator('[data-name="Day pass"]');
  const label = page.locator('[data-name="Time"]');
  const nodeId = await card.getAttribute("data-id");
  const labelId = await label.getAttribute("data-id");
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    await page.locator(".stage").click({ position: { x: 40, y: 60 } });
    await page.mouse.move(4, 4);
    await page.evaluate(() => document.fonts.ready);
    const source = await card.screenshot({ path: info.outputPath("pass-live.png") });

    if (nodeId === null || labelId === null) throw new Error("Missing pass layers");
    const png = await capture(client, nodeId);

    expect(png.readUInt32BE(16)).toBe(320);
    expect(png.readUInt32BE(20)).toBe(96);

    const output = await page.context().newPage();

    try {
      await output.goto("data:image/png;base64," + png.toString("base64"));

      const actual = await output
        .locator("img")
        .screenshot({ path: info.outputPath("pass-mcp.png") });

      expect(actual.equals(source)).toBe(true);
    } finally {
      await output.close();
    }

    const outOfBounds = await client.callTool({
      name: "get_screenshot",
      arguments: { nodeId, region: { x: 304, y: 0, width: 32, height: 12 } },
    });

    expect(outOfBounds.structuredContent).toMatchObject({ code: "InvalidRegion" });

    const oversized = await client.callTool({
      name: "get_screenshot",
      arguments: { nodeId, scale: 1000 },
    });

    expect(oversized.structuredContent).toMatchObject({ code: "ImageTooLarge" });

    const crop = await capture(client, nodeId, {
      region: { x: 16, y: 16, width: 64, height: 64 },
      scale: 2,
    });

    expect(crop.readUInt32BE(16)).toBe(128);
    expect(crop.readUInt32BE(20)).toBe(128);
    const chip = await page.locator('[data-name="Chip"]').getAttribute("data-id");

    if (chip === null) throw new Error("Missing chip");
    const chipPng = await capture(client, chip, { scale: 2 });
    expect(crop.equals(chipPng)).toBe(true);
    const code = await client.callTool({ name: "get_jsx", arguments: { nodeId } });
    expect(code.structuredContent).toMatchObject({ jsx: expect.stringContaining("Gate 7") });
    const nested = await capture(client, labelId, { scale: 2 });
    expect(nested.readUInt32BE(16)).toBe(424);
    await label.dblclick();
    const input = page.getByLabel("Edit on canvas");
    await input.fill('Entry {"B"} </script> & <span>');
    await input.press("Escape");

    const updated = await client.callTool({
      name: "get_jsx",
      arguments: { nodeId, styles: "inline" },
    });

    const { jsx } = Schema.decodeUnknownSync(Schema.Struct({ jsx: Schema.String }))(
      updated.structuredContent,
    );

    expect(jsx).not.toContain("</script>");
    expect(jsx).toContain(labelId);

    const component = await transformWithOxc("export default () => (" + jsx + ")", "pass.tsx", {
      jsx: { runtime: "classic" },
    });

    expect(component.code).toContain("React.createElement");
    expect(component.code).toContain("Entry");
    expect(component.code).not.toContain("Gate 7");
    expect(component.code).toContain("fontSize");

    const tailwind = await client.callTool({
      name: "get_jsx",
      arguments: { nodeId, styles: "tailwind" },
    });

    expect(tailwind.isError).toBe(false);

    const markup = Schema.decodeUnknownSync(Schema.Struct({ jsx: Schema.String }))(
      tailwind.structuredContent,
    );

    expect(markup.jsx).toContain("className=");
    expect(markup.jsx).toContain("flex-row");
    expect(markup.jsx).toContain(labelId);
    expect(markup.jsx).toContain("Entry");
    expect(markup.jsx).not.toContain("style={");

    const invalid = await client.callTool({
      name: "get_jsx",
      arguments: { nodeId, styles: "other" },
    });

    expect(invalid.structuredContent).toMatchObject({ code: "InvalidArguments" });
    expect((await capture(client, nodeId)).equals(png)).toBe(false);
    await button(page, "Day pass").click();
    await page.keyboard.press("Control+Shift+h");
    await expect(card).toHaveCount(0);

    await Promise.all(
      ["get_screenshot", "get_jsx"].map(async (name) => {
        const hidden = await client.callTool({ name, arguments: { nodeId: labelId } });
        expect(hidden.isError).toBe(true);
        expect(hidden.structuredContent).toMatchObject({ code: "NodeHidden" });
        const missing = await client.callTool({ name, arguments: { nodeId: "absent" } });
        expect(missing.structuredContent).toMatchObject({ code: "NodeNotFound" });
      }),
    );
  } finally {
    await client.close();
  }
});

test("MCP images reflect the current scroll position without changing it", async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();

  const design =
    '<section layer-name="Stops" style="display:flex;flex-direction:column;overflow:scroll;width:100px;height:80px"><div style="width:100px;height:80px;background:#ff0000"></div><div style="width:100px;height:80px;background:#0000ff"></div></section>';

  await page.getByLabel("Open file").setInputFiles({
    name: "stops.html",
    mimeType: "text/html",
    buffer: Buffer.from(design),
  });
  const root = page.locator('[data-name="Stops"]');
  const contents = root.locator(":scope > .contents");
  const id = await root.getAttribute("data-id");

  if (id === null) throw new Error("Missing stack");
  const { client } = await enable(page);

  try {
    const before = await capture(client, id);
    await contents.evaluate((node) => {
      node.scrollTop = 80;
    });
    expect(await contents.evaluate((node) => node.scrollTop)).toBe(80);
    const after = await capture(client, id);

    const colors = await page.evaluate(
      async (pair) => {
        return await Promise.all(
          pair.map(async (data) => {
            const img = new Image();
            img.src = "data:image/png;base64," + data;
            await img.decode();
            const context = document.createElement("canvas").getContext("2d");

            if (context === null) throw new Error("Missing canvas");
            context.drawImage(img, 0, 0);

            return Array.from(context.getImageData(50, 40, 1, 1).data);
          }),
        );
      },
      [before.toString("base64"), after.toString("base64")],
    );

    expect(colors).toEqual([
      [255, 0, 0, 255],
      [0, 0, 255, 255],
    ]);
    expect(await contents.evaluate((node) => node.scrollTop)).toBe(80);
  } finally {
    await client.close();
  }
});

const changedIds = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString })),
    measured: Schema.Literal(true),
  }),
);

test("MCP edits an artboard, reports rendered bounds and undoes each batch in one step", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();
  const { client } = await enable(page, true);

  try {
    await page.screenshot({ path: info.outputPath("editing-mcp.png") });
    await page.keyboard.press("Escape");
    const { tools } = await client.listTools();
    expect(
      tools.filter((item) => item.annotations?.readOnlyHint === false).map((item) => item.name),
    ).toEqual(
      expect.arrayContaining([
        "create_artboard",
        "write_html",
        "rename_nodes",
        "set_text_content",
        "move_nodes",
        "update_styles",
        "delete_nodes",
      ]),
    );

    const created = await invoke(client, "create_artboard", {
      name: "Harbor",
      styles: { width: "348px", height: "100px", backgroundColor: "#f6eaca" },
    });

    expect(created).toMatchObject({
      nodes: [{ name: "Harbor", kind: "Frame", geometry: { x: 0, y: 0, width: 348, height: 100 } }],
    });
    const artboard = changedIds(created).nodes[0]?.id;

    if (artboard === undefined) throw new Error("Missing artboard");

    const branch = await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: artboard,
      html: '<article layer-name="Timetable" style="display:flex;width:348px;height:100px;padding:20px;gap:8px;align-items:center"><div layer-name="Route" style="background:#128866;width:100px;height:40px"></div><p layer-name="Time" style="flex:1;font-size:20px;color:#223344">Morning</p></article>',
    });

    const [stack, badge, label] = changedIds(branch).nodes;

    if (stack === undefined || badge === undefined || label === undefined)
      throw new Error("Missing children");
    expect(branch).toMatchObject({
      nodes: [
        { parent: artboard },
        { parent: stack.id, geometry: { x: 20, width: 100 } },
        { parent: stack.id, geometry: { x: 128, width: 200 } },
      ],
    });
    const time = page.locator('[data-name="Time"]');
    await expect(time).toHaveCSS("width", "200px");
    const updates = [{ nodeId: label.id, html: "Dock &amp; pier<br>08:00" }];
    await invoke(client, "set_text_content", { updates });
    await expect(time.locator(".copy")).toHaveText("Dock & pier\n08:00");
    await invoke(client, "rename_nodes", {
      updates: [
        { nodeId: badge.id, name: "Flag" },
        { nodeId: stack.id, name: "Departure" },
      ],
    });
    await expect(button(page, "Flag")).toBeVisible();
    const flag = page.locator('[data-name="Flag"]');
    await invoke(client, "update_styles", {
      updates: [
        {
          nodeIds: [badge.id],
          styles: { width: 64, backgroundColor: "#ed6335", "border-radius": "12px" },
        },
        { nodeIds: [label.id], styles: { fontSize: "22px", color: "#124532" } },
      ],
    });
    await expect(flag).toHaveCSS("width", "64px");
    await expect(flag).toHaveCSS("background-color", "rgb(237, 99, 53)");
    await expect(time).toHaveCSS("width", "236px");
    await expect(time.locator(".copy")).toHaveCSS("font-size", "22px");
    await page.keyboard.press("Control+z");
    await expect(flag).toHaveCSS("width", "100px");
    await expect(time.locator(".copy")).toHaveCSS("font-size", "20px");
    await page.keyboard.press("Control+Shift+z");
    await expect(flag).toHaveCSS("width", "64px");
    await invoke(client, "update_styles", {
      updates: [
        {
          nodeIds: [badge.id],
          styles: { borderTopLeftRadius: 0, "border-bottom-right-radius": "6px" },
        },
      ],
    });
    await expect(flag).toHaveCSS("border-radius", "0px 12px 6px");
    await page.keyboard.press("Control+z");
    await expect(flag).toHaveCSS("border-radius", "12px");
    await page.screenshot({ path: info.outputPath("mcp-timetable.png") });

    const moved = await invoke(client, "move_nodes", {
      moves: [{ nodeId: badge.id, after: label.id }],
    });

    expect(moved).toMatchObject({
      measured: true,
      nodes: [{ id: badge.id, geometry: { x: 264, width: 64 } }],
    });

    const relocated = await invoke(client, "move_nodes", {
      moves: [{ nodeId: badge.id, parentId: artboard, index: 0 }],
    });

    expect(relocated).toMatchObject({ nodes: [{ parent: artboard }] });

    const rejoined = await invoke(client, "move_nodes", {
      moves: [{ nodeId: badge.id, parentId: stack.id, index: 0 }],
    });

    expect(rejoined).toMatchObject({
      measured: true,
      nodes: [{ id: badge.id, parent: stack.id, geometry: { x: 20, width: 64 } }],
    });
    await expect(flag).toHaveCSS("position", "relative");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");

    const replacement = await invoke(client, "write_html", {
      targetNodeId: label.id,
      mode: "replace",
      html: '<p layer-name="Evening">18:00</p>',
    });

    expect(replacement).toMatchObject({
      removed: [label.id],
      nodes: [{ name: "Evening", parent: stack.id }],
    });
    await expect(time).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(time).toBeVisible();
    const deleted = await invoke(client, "delete_nodes", { nodeIds: [stack.id] });
    expect(deleted).toMatchObject({ removed: [stack.id, label.id, badge.id] });
    await expect(flag).toHaveCount(0);
    await expect(time).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(flag).toBeVisible();
    await page.reload();
    await expect(time).toHaveCSS("width", "236px");
    await expect(flag).toHaveCSS("border-radius", "12px");
  } finally {
    await client.close();
  }
});

test("MCP scopes an edit to the selected text and rejects partial writes", async ({ page }) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const before = await invoke(client, "get_node_info", { nodeIds: ["poster"] });
    const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
    const original = await saved();

    async function invalid(name: string, args: Schema.JsonObject) {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).toBe(true);
      expect(await saved()).toBe(original);
      await expect(button(page, "Undo")).toBeDisabled();
    }

    await invalid("update_styles", {
      updates: [
        { nodeIds: ["ring0"], styles: { width: 17 } },
        { nodeIds: ["ring1"], styles: { backgroundColor: "#aa33gg" } },
      ],
    });
    await invalid("write_html", {
      targetNodeId: "FORMA",
      mode: "replace",
      html: '<section><x-paper-clone node-id="ring0"></x-paper-clone><x-paper-clone node-id="absent"></x-paper-clone></section>',
    });
    await invalid("create_artboard", {
      name: "Invalid",
      styles: { width: "-5px", height: "10px" },
    });
    await invalid("rename_nodes", {
      updates: [
        { nodeId: "poster", name: "Other" },
        { nodeId: "absent", name: "Missing" },
      ],
    });
    await invalid("move_nodes", {
      moves: [
        { nodeId: "ring0", before: "FORMA" },
        { nodeId: "ring1", parentId: "missing" },
      ],
    });
    await invalid("move_nodes", { moves: [{ nodeId: "poster", parentId: "poster" }] });
    await invalid("delete_nodes", { nodeIds: ["ring0", "missing"] });
    await invalid("set_text_content", {
      updates: [
        { nodeId: "FORMA", html: "One" },
        { nodeId: "ring0", html: "Two" },
      ],
    });
    await invalid("set_text_content", {
      updates: [{ nodeId: "FORMA", html: "<strong>Rich</strong>" }],
    });
    await invalid("delete_nodes", { nodeIds: ["ring0"], extra: true });
    expect(await invoke(client, "get_node_info", { nodeIds: ["poster"] })).toEqual(before);

    const extra = await invoke(client, "create_artboard", {
      name: "Other",
      styles: { width: 200, height: 120 },
    });

    const other = changedIds(extra).nodes[0];

    if (other === undefined) throw new Error("Missing adjacent artboard");

    const insert = await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: other.id,
      html: '<p layer-name="Destination">Lisbon</p>',
    });

    const text = changedIds(insert).nodes[0];

    if (text === undefined) throw new Error("Missing destination");
    expect(await invoke(client, "get_selection")).toMatchObject({
      page: { name: "Canvas" },
      selection: [],
      viewport: { zoom: 1 },
    });
    const unaffected = await invoke(client, "get_node_info", { nodeIds: ["poster"] });
    await button(page, "Destination").click();
    const selected = await invoke(client, "get_selection");
    expect(selected).toMatchObject({ selection: [{ id: text.id, name: "Destination" }] });

    const selection = Schema.decodeUnknownSync(
      Schema.Struct({ selection: Schema.Array(Schema.Struct({ id: Schema.String })) }),
    )(selected);

    await invoke(client, "set_text_content", {
      updates: selection.selection.map((node) => ({ nodeId: node.id, html: "Porto" })),
    });
    await expect(page.locator('[data-name="Destination"] .copy')).toHaveText("Porto");
    expect(await invoke(client, "get_node_info", { nodeIds: ["poster"] })).toEqual(unaffected);
    await page.keyboard.press("Shift+Escape");
    expect(await invoke(client, "get_selection")).toMatchObject({ selection: [] });
  } finally {
    await client.close();
  }
});

test("editing credentials expire on document changes including undo and redo", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const url = new URL("/mcp", page.url()).href;

  async function crossBoundary(change: () => Promise<void>) {
    const { client, secret } = await enable(page, true);

    try {
      await page.keyboard.press("Escape");
      await change();
      await expect
        .poll(async () =>
          (
            await request.post(url, {
              headers: { Authorization: "Bearer " + Redacted.value(secret) },
            })
          ).status(),
        )
        .toBe(401);
    } finally {
      await client.close();
    }
  }

  await crossBoundary(() => button(page, "New document").click());
  await crossBoundary(() => button(page, "Undo").click());
  await crossBoundary(() => button(page, "Redo").click());
  await crossBoundary(() =>
    page.getByLabel("Open file").setInputFiles({
      name: "harbor.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, name: "Harbor", layers: [] })),
    }),
  );
});

test("MCP respects active edits, locked descendants and surviving selections", async ({ page }) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const label = page.locator('[data-id="FORMA"]');
    await label.dblclick();
    const input = page.getByLabel("Edit on canvas");
    await input.fill("Draft");

    const conflict = await client.callTool({
      name: "set_text_content",
      arguments: { updates: [{ nodeId: "FORMA", html: "Remote" }] },
    });

    expect(conflict.structuredContent).toMatchObject({ code: "EditorBusy" });
    await input.press("Escape");
    await expect(label.locator(".copy")).toHaveText("Draft");
    await label.hover();
    await page.mouse.down();

    const interrupted = await client.callTool({
      name: "delete_nodes",
      arguments: { nodeIds: ["FORMA"] },
    });

    await page.mouse.up();
    expect(interrupted.structuredContent).toMatchObject({ code: "EditorBusy" });
    await button(page, "Orbit 1").click();
    await page.keyboard.press("Control+Shift+l");

    const blocked = await client.callTool({
      name: "delete_nodes",
      arguments: { nodeIds: ["poster"] },
    });

    expect(blocked.isError).toBe(true);
    await expect(label).toBeVisible();
    await button(page, "Draft").click();
    await button(page, "Orbit 2").click({ modifiers: ["ControlOrMeta"] });
    await invoke(client, "delete_nodes", { nodeIds: ["ring1"] });
    await expect(page.getByLabel("Export format")).toBeVisible();
    expect(await invoke(client, "get_selection")).toMatchObject({ selection: [{ id: "FORMA" }] });
  } finally {
    await client.close();
  }
});

test("MCP requires fresh consent and a fresh token for edits", async ({ page, request }, info) => {
  await page.goto("/");
  const first = await enable(page);

  try {
    await button(page, "Disconnect MCP").click();
    const option = page.getByRole("checkbox", { name: "Allow edits to this file" });
    await option.check();
    await expect(option).toHaveAccessibleDescription(/design tokens/);
    await page.screenshot({ path: info.outputPath("edit-opt-in.png") });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    const writer = await enable(page, true);

    try {
      expect(Redacted.value(first.secret) === Redacted.value(writer.secret)).toBe(false);
      const endpoint = new URL("/mcp", page.url()).href;
      await expect
        .poll(async () =>
          (
            await request.post(endpoint, {
              headers: { Authorization: "Bearer " + Redacted.value(first.secret) },
            })
          ).status(),
        )
        .toBe(401);
      await button(page, "Disconnect MCP").click();
      await expect(option).not.toBeChecked();
      await expect(button(page, "Enable MCP")).toBeVisible();
      await expect
        .poll(async () =>
          (
            await request.post(endpoint, {
              headers: { Authorization: "Bearer " + Redacted.value(writer.secret) },
            })
          ).status(),
        )
        .toBe(401);
    } finally {
      await writer.client.close();
    }
  } finally {
    await first.client.close();
  }
});

test("MCP searches every page, favors the branch scope and combines wildcard filters", async ({
  page,
}) => {
  await page.goto("/");
  const board = newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 300, height: 150 });

  const label = {
    ...newLayer(
      LayerId.make("page:west"),
      "Text",
      { x: 10, y: 0, width: 150, height: 30 },
      board.id,
    ),
    name: "Fare [A]",
    text: "Go West",
    fontSize: 22,
    fill: "#ff6600",
  };

  const tab = {
    ...board,
    id: LayerId.make("tab"),
    name: "Tab",
    border: { width: 2, color: "#ff6600" },
  };

  const second = {
    ...label,
    id: LayerId.make("ticket"),
    parent: tab.id,
    text: "Go East",
    fontSize: 20,
  };

  const design = {
    version: 2,
    name: "Station",
    activePageId: "east",
    pages: [
      { id: "west", name: "Outbound", layers: [{ ...board, name: "Train" }, label] },
      { id: "east", name: "Inbound", layers: [tab, second] },
    ],
  };

  await page.getByLabel("Open file").setInputFiles({
    name: "station.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await button(page, "Fare [A]").click();
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    const basic = await invoke(client, "get_basic_info");

    const pages = Schema.decodeUnknownSync(
      Schema.Struct({ pages: Schema.Array(Schema.Struct({ rootNodeId: Schema.String })) }),
    )(basic).pages;

    expect(basic).toMatchObject({
      document: { name: "Station", version: 2 },
      page: { id: "east", name: "Inbound" },
      pages: [
        { id: "west", layerCount: 2 },
        { id: "east", layerCount: 2 },
      ],
    });
    const root = pages[0]?.rootNodeId;

    if (root === undefined) throw new Error("Missing page root");
    expect(root).not.toBe(label.id);
    const search = (args: Schema.JsonObject) => invoke(client, "find_nodes", args);
    const view = await invoke(client, "get_selection");
    expect(await invoke(client, "get_basic_info", { pageId: "west" })).toMatchObject({
      page: { id: "west", isActive: false, type: "page" },
      pages: [{ isActive: false }, { isActive: true }],
      artboards: [{ id: "board", rendered: false }],
      fontFamilies: ["Inter Variable"],
    });

    const absent = await client.callTool({
      name: "get_basic_info",
      arguments: { pageId: "absent" },
    });

    expect(absent.isError).toBe(true);
    expect(await search({ name: "fare [a]" })).toMatchObject({
      total: 2,
      nodes: [
        {
          id: label.id,
          artboardId: "board",
          pageId: "west",
          parentId: "board",
          location: ["Outbound", "Train"],
          matched: [],
        },
        {
          id: "ticket",
          artboardId: "tab",
          pageId: "east",
          location: ["Inbound", "Tab"],
          matched: [],
        },
      ],
    });
    expect(
      await search({ filters: [{ styleName: "color", styleValue: "rgba(255,102,0,0.5)" }] }),
    ).toMatchObject({ total: 0 });
    expect(await search({ name: "far*" })).toMatchObject({ total: 2 });
    expect(await search({ name: "fare" })).toMatchObject({ total: 0 });
    expect(
      await search({
        textValue: "g* *st",
        filters: [
          { styleName: "fontSize", styleValue: "22px" },
          { styleName: "color", styleValue: "rgb(255, 102, 0)" },
        ],
      }),
    ).toMatchObject({
      total: 1,
      nodes: [
        {
          id: label.id,
          matched: [
            { styleName: "font-size", styleValue: "22px" },
            { styleName: "color", styleValue: "#ff6600" },
            { textValue: "Go West" },
          ],
        },
      ],
    });
    expect(
      await search({ filters: [{ styleName: "border-*", styleValue: "#f60" }] }),
    ).toMatchObject({
      total: 1,
      nodes: [{ id: "tab", matched: [{ styleName: "border-color", styleValue: "#ff6600" }] }],
    });
    expect(await search({ pageId: "west", name: "*" })).toMatchObject({
      total: 2,
      nodes: [{ id: "board" }, { id: label.id }],
    });
    expect(await search({ pageId: "east", nodeId: "board", name: "*" })).toMatchObject({
      total: 2,
      nodes: [{ id: "board" }, { id: label.id }],
    });
    expect(await search({ nodeId: root, textValue: "*west" })).toMatchObject({
      total: 1,
      nodes: [{ id: label.id }],
    });
    expect(await search({ nodeId: label.id, name: "*" })).toMatchObject({
      total: 1,
      nodes: [{ id: label.id }],
    });
    expect(await invoke(client, "get_selection")).toEqual(view);

    const missing = await client.callTool({
      name: "find_nodes",
      arguments: { nodeId: "absent", name: "*" },
    });

    expect(missing.isError).toBe(true);
    const empty = await client.callTool({ name: "find_nodes", arguments: { pageId: "east" } });
    expect(empty.isError).toBe(true);
    await button(page, "Switch to Outbound").click();
    expect(await invoke(client, "get_selection")).toMatchObject({
      selection: [],
      page: { id: "west" },
    });
    await expect(page.locator('[data-id="page:west"] .copy')).toHaveText("Go West");
    await expect(page.locator('[data-id="ticket"]')).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("MCP manages page icons and dividers atomically without changing the active view", async ({
  page,
}, info) => {
  await page.goto("/");
  await zoomBy(page, 1.25);
  await button(page, "FORMA").click();
  const { client } = await enable(page, true);
  let downloadPath: string;
  let savedIds: readonly string[];

  const readPages = Schema.decodeUnknownSync(
    Schema.Struct({ pages: Schema.Array(Schema.Struct({ id: Schema.String })) }),
  );

  const createdId = Schema.decodeUnknownSync(Schema.Struct({ pageId: Schema.String }));

  try {
    await page.keyboard.press("Escape");
    const tools = await client.listTools();
    expect(
      tools.tools
        .filter((item) => item.annotations?.readOnlyHint === false)
        .map((item) => item.name),
    ).toEqual(expect.arrayContaining(["create_page", "update_pages", "arrange_pages"]));
    const view = await invoke(client, "get_selection");
    expect(view).toMatchObject({
      page: { id: "canvas" },
      selection: [{ name: "FORMA" }],
      viewport: { zoom: expect.closeTo(1.25) },
    });
    const proof = await invoke(client, "create_page", { name: "Proofs", icon: "design" });
    const proofId = createdId(proof).pageId;
    const draft = await invoke(client, "create_page");
    const draftId = createdId(draft).pageId;
    expect(draft).toMatchObject({
      pages: [
        { id: "canvas", isActive: true },
        { id: draftId, name: "Page 3", isActive: false, icon: null },
        { id: proofId, name: "Proofs", isActive: false, icon: "design" },
      ],
    });

    const list = async () =>
      readPages(await invoke(client, "get_basic_info")).pages.map((entry) => entry.id);

    const update = {
      updates: [
        { pageId: proofId, name: "Approved", icon: "check" },
        { pageId: draftId, name: "Studies", icon: "swatches" },
      ],
    };

    const revised = await invoke(client, "update_pages", update);
    expect(revised).toMatchObject({
      pages: [
        { id: "canvas" },
        { id: draftId, name: "Studies", icon: "swatches" },
        { id: proofId, name: "Approved", icon: "check" },
      ],
    });
    await invoke(client, "update_pages", update);
    expect(await invoke(client, "get_selection")).toEqual(view);
    await button(page, "Undo").click();
    await expect(button(page, "Switch to Page 3")).toBeVisible();
    await expect(button(page, "Switch to Proofs")).toBeVisible();
    await button(page, "Redo").click();
    await expect(button(page, "Switch to Studies")).toBeVisible();

    const arranged = await invoke(client, "arrange_pages", {
      order: [proofId, { type: "divider" }, "canvas", draftId],
    });

    const divider = readPages(arranged).pages[1]?.id;

    if (divider === undefined) throw new Error("Missing divider");
    const desired = [proofId, divider, "canvas", draftId];
    savedIds = desired;
    expect(arranged).toMatchObject({
      pages: [
        { id: proofId },
        { id: divider, type: "divider" },
        { id: "canvas", isActive: true },
        { id: draftId },
      ],
    });
    expect(await list()).toEqual(desired);
    expect(await invoke(client, "get_selection")).toEqual(view);
    await page.screenshot({ path: info.outputPath("mcp-page-list.png") });
    const before = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

    const invalid = async (name: string, args: Schema.JsonObject) => {
      expect((await client.callTool({ name, arguments: args })).isError).toBe(true);
    };

    await invalid("create_page", { name: "   " });
    await invalid("create_page", { icon: "missing" });
    await invalid("update_pages", {
      updates: [
        { pageId: draftId, icon: null },
        { pageId: divider, name: "Oops" },
      ],
    });
    await invalid("update_pages", { updates: [{ pageId: proofId }] });
    await invalid("get_basic_info", { pageId: divider });
    await invalid("find_nodes", { pageId: divider, name: "*" });
    await invalid("arrange_pages", { order: [draftId, "canvas", proofId] });
    await invalid("arrange_pages", { order: [draftId, divider, "canvas", draftId] });
    await invalid("arrange_pages", { order: [...desired, "missing"] });
    await invalid("arrange_pages", {
      order: [draftId, divider, "canvas"],
      removeDividerIds: [proofId],
    });
    expect(await list()).toEqual(desired);
    expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(before);
    await button(page, "Undo").click();
    await expect.poll(list).toEqual(["canvas", draftId, proofId]);
    await button(page, "Redo").click();
    await expect.poll(list).toEqual(desired);
    const pending = page.waitForEvent("download");
    await button(page, "Download document").click();
    downloadPath = await (await pending).path();

    const removed = await invoke(client, "arrange_pages", {
      order: ["canvas", proofId, draftId],
      removeDividerIds: [divider],
    });

    expect(removed).toMatchObject({ pages: [{ id: "canvas" }, { id: proofId }, { id: draftId }] });
    expect(
      await invoke(client, "update_pages", { updates: [{ pageId: proofId, icon: null }] }),
    ).toMatchObject({
      pages: [
        { id: "canvas" },
        { name: "Approved", icon: null },
        { name: "Studies", icon: "swatches" },
      ],
    });
    expect(await invoke(client, "get_selection")).toEqual(view);
  } finally {
    await client.close();
  }

  await page.reload();
  await page.getByLabel("Open file").setInputFiles(downloadPath);
  await expect(page.getByRole("region", { name: "Pages" }).getByRole("separator")).toHaveCount(1);
  const reader = await enable(page);

  try {
    const reopened = await invoke(reader.client, "get_basic_info");
    expect(reopened).toMatchObject({
      pages: [
        { name: "Approved", icon: "check", layerCount: 0 },
        { type: "divider" },
        { id: "canvas", isActive: true },
        { name: "Studies", icon: "swatches", layerCount: 0 },
      ],
      artboards: [{ id: "poster" }],
    });

    expect(readPages(reopened).pages.map((item) => item.id)).toEqual(savedIds);

    const results = await Promise.all([
      reader.client.callTool({ name: "create_page", arguments: { name: "Denied" } }),
      reader.client.callTool({
        name: "update_pages",
        arguments: { updates: [{ pageId: "canvas", name: "Denied" }] },
      }),
      reader.client.callTool({
        name: "arrange_pages",
        arguments: { order: savedIds.toReversed() },
      }),
    ]);

    for (const result of results) expect(result.isError).toBe(true);
    expect(await invoke(reader.client, "get_basic_info")).toEqual(reopened);
  } finally {
    await reader.client.close();
  }
});

async function remoteBoard(client: Client) {
  const { pageId } = Schema.decodeUnknownSync(Schema.Struct({ pageId: Schema.NonEmptyString }))(
    await invoke(client, "create_page", { name: "Quay" }),
  );

  const result = await invoke(client, "create_artboard", {
    name: "Ferry",
    pageId,
    styles: { width: 360, height: 100, backgroundColor: "#e9f1fd" },
  });

  expect(result).toMatchObject({
    nodes: [{ pageId, name: "Ferry", geometry: { x: 0, y: 0, width: 360, height: 100 } }],
  });
  const board = changedIds(result).nodes[0]?.id;

  if (board === undefined) throw new Error("Missing ferry board");

  const branch = await invoke(client, "write_html", {
    mode: "insert-children",
    targetNodeId: board,
    html: '<section layer-name="Pass" style="display:flex;width:360px;height:100px;padding:20px;gap:12px;align-items:center"><div layer-name="Mark" style="width:80px;height:56px;background:#016c68;border-radius:8px"></div><p layer-name="Stop" style="flex:1;font-size:22px;color:#183965">South pier</p></section>',
  });

  const [pass, mark, stop] = changedIds(branch).nodes;

  if (pass === undefined || mark === undefined || stop === undefined)
    throw new Error("Missing pass");
  expect(branch).toMatchObject({
    nodes: [
      { parent: board, pageId },
      { parent: pass.id, geometry: { x: 20, y: 22, width: 80 } },
      { parent: pass.id, geometry: { x: 112, width: 228 } },
    ],
  });

  return { pageId, board, pass: pass.id, mark: mark.id, stop: stop.id };
}

test("inactive MCP layout, JSX and PNG match the opened canvas and release the temporary render", async ({
  page,
}, info) => {
  const renderErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /flushSync|unmount|React|rendering/i.test(message.text()))
      renderErrors.push(message.text());
  });
  await page.goto("/");
  await zoomBy(page, 1.25);
  await button(page, "FORMA").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const view = await invoke(client, "get_selection");
    const { pageId, board, pass, mark, stop } = await remoteBoard(client);
    const search = await invoke(client, "find_nodes", { textValue: "South pier" });

    const found = Schema.decodeUnknownSync(
      Schema.Struct({
        nodes: Schema.NonEmptyArray(Schema.Struct({ id: Schema.String, pageId: Schema.String })),
      }),
    )(search).nodes[0];

    expect(found).toEqual({ id: stop, pageId });
    await invoke(client, "set_text_content", {
      updates: [{ nodeId: found.id, html: "North pier" }],
    });
    const before = await page.locator("main").screenshot();

    const activeElement = await page.evaluate(() =>
      document.activeElement?.getAttribute("aria-label"),
    );

    const basic = await invoke(client, "get_basic_info", { pageId });

    const root = Schema.decodeUnknownSync(
      Schema.Struct({ page: Schema.Struct({ rootNodeId: Schema.String }) }),
    )(basic).page.rootNodeId;

    expect(basic).toMatchObject({ artboards: [{ id: board, rendered: false, measured: true }] });
    expect(await invoke(client, "get_children", { nodeIds: [root, pass] })).toMatchObject({
      nodes: [
        { id: root, children: [{ id: board }] },
        { id: pass, children: [{ id: mark }, { id: stop }] },
      ],
    });

    const mixed = await invoke(client, "get_node_info", {
      nodeIds: [stop, "poster", "missing", mark],
    });

    expect(mixed).toMatchObject({
      page: null,
      notFound: ["missing"],
      nodes: [
        {
          id: stop,
          pageId,
          text: "North pier",
          geometry: { x: 112, width: 228 },
          rendered: false,
          measured: true,
        },
        { id: "poster", pageId: "canvas", rendered: true },
        { id: mark, pageId, world: { x: 20, y: 22 } },
      ],
    });
    expect(await invoke(client, "get_tree_summary", { nodeIds: [board], depth: 1 })).toMatchObject({
      nodes: [{ id: board, children: [{ id: pass, childCount: 2 }] }],
    });
    const styles = await invoke(client, "get_computed_styles", { nodeIds: [stop, mark] });
    expect(styles).toMatchObject({
      nodes: [
        { id: stop, styles: { fontSize: "22px", width: "228px" } },
        { id: mark, styles: { width: "80px" } },
      ],
    });
    const jsx = await invoke(client, "get_jsx", { nodeId: board });
    const png = await capture(client, board);
    expect(png.readUInt32BE(16)).toBe(360);
    expect(png.readUInt32BE(20)).toBe(100);
    const crop = { region: { x: 20, y: 22, width: 80, height: 56 }, scale: 2 };
    const part = await capture(client, board, crop);
    expect(part.readUInt32BE(16)).toBe(160);

    const failed = await client.callTool({
      name: "get_screenshot",
      arguments: { nodeId: board, region: { x: 359, y: 0, width: 10, height: 10 } },
    });

    expect(failed.structuredContent).toMatchObject({ code: "InvalidRegion" });
    expect(await invoke(client, "get_selection")).toEqual(view);
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toEqual(
      activeElement,
    );
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
    await expect(page.locator('[data-name="Ferry"]')).toHaveCount(0);
    expect((await page.locator("main").screenshot()).equals(before)).toBe(true);
    await button(page, "Switch to Quay").click();
    await expect(page.locator('[data-name="Stop"]')).toHaveCSS("width", "228px");
    const shown = await invoke(client, "get_computed_styles", { nodeIds: [stop, mark] });

    const readStyles = Schema.decodeUnknownSync(
      Schema.Struct({ nodes: Schema.Array(Schema.JsonObject) }),
    );

    expect(readStyles(shown)).toEqual(readStyles(styles));
    expect(await invoke(client, "get_node_info", { nodeIds: [stop] })).toMatchObject({
      nodes: [
        { id: stop, pageId, text: "North pier", rendered: true, geometry: { x: 112, width: 228 } },
      ],
    });
    expect(await invoke(client, "get_jsx", { nodeId: board })).toEqual(jsx);
    expect((await capture(client, board)).equals(png)).toBe(true);
    expect((await capture(client, board, crop)).equals(part)).toBe(true);
    await page.screenshot({ path: info.outputPath("quay-active.png") });
    await button(page, "Switch to Canvas").click();
    await expect(button(page, "Actual size")).toHaveText("125%");
    await page.screenshot({ path: info.outputPath("quay-inactive.png") });
    expect(renderErrors).toEqual([]);
  } finally {
    await client.close();
  }
});

test("mixed-page batches reject partial changes and undo text, styles and deletion together", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const { pageId, stop, mark } = await remoteBoard(client);
    const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
    const first = await saved();

    const invalid = async (name: string, args: Schema.JsonObject) => {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).toBe(true);
      expect(await saved()).toBe(first);
      await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
    };

    await invalid("create_artboard", {
      name: "Lost",
      pageId: "absent",
      styles: { width: 200, height: 100 },
    });
    await invalid("update_styles", {
      updates: [{ nodeIds: [stop, "ring0"], styles: { fontSize: 40 } }],
    });
    await invalid("set_text_content", {
      updates: [
        { nodeId: "FORMA", html: "Rejected" },
        { nodeId: mark, html: "No text" },
      ],
    });
    await invalid("delete_nodes", { nodeIds: [mark, "FORMA", "absent"] });

    const changed = await invoke(client, "set_text_content", {
      updates: [
        { nodeId: stop, html: "Terminal" },
        { nodeId: "FORMA", html: "PIER" },
      ],
    });

    expect(changed).toMatchObject({
      measured: true,
      nodes: [
        { id: stop, pageId },
        { id: "FORMA", pageId: "canvas" },
      ],
    });
    const copy = page.locator('[data-id="FORMA"] .copy');
    await expect(copy).toHaveText("PIER");
    const updated = await saved();
    await button(page, "Undo").click();
    await expect(copy).toHaveText("FORMA");
    expect(await saved()).toBe(first);
    await button(page, "Redo").click();
    await expect(copy).toHaveText("PIER");
    expect(await saved()).toBe(updated);

    const styles = await invoke(client, "update_styles", {
      updates: [
        { nodeIds: [mark], styles: { width: 108 } },
        { nodeIds: ["FORMA", stop], styles: { color: "#336699" } },
      ],
    });

    expect(styles).toMatchObject({
      measured: true,
      nodes: [
        { id: mark, pageId },
        { id: "FORMA", pageId: "canvas" },
        { id: stop, geometry: { width: 200 } },
      ],
    });
    expect(await invoke(client, "get_computed_styles", { nodeIds: [stop, "FORMA"] })).toMatchObject(
      {
        nodes: [
          { styles: { width: "200px", color: "rgb(51, 102, 153)" } },
          { styles: { color: "rgb(51, 102, 153)" } },
        ],
      },
    );

    const renamed = await invoke(client, "rename_nodes", {
      updates: [
        { nodeId: "poster", name: "Departure" },
        { nodeId: stop, name: "Pier" },
      ],
    });

    expect(renamed).toMatchObject({ nodes: [{ name: "Departure" }, { name: "Pier" }] });
    await button(page, "PIER").click();
    const beforeDelete = await saved();
    await invoke(client, "delete_nodes", { nodeIds: ["FORMA", mark] });
    await expect(copy).toHaveCount(0);
    expect(await invoke(client, "get_selection")).toMatchObject({
      selection: [],
      page: { id: "canvas" },
    });
    expect(await invoke(client, "get_node_info", { nodeIds: [stop] })).toMatchObject({
      nodes: [{ name: "Pier", geometry: { width: 320 } }],
    });
    await button(page, "Undo").click();
    await expect(copy).toHaveText("PIER");
    expect(await saved()).toBe(beforeDelete);
    await page.reload();
    await button(page, "Switch to Quay").click();
    await expect(page.locator('[data-name="Pier"]')).toHaveCSS("width", "200px");
    await expect(page.locator('[data-name="Pier"] .copy')).toHaveText("Terminal");
  } finally {
    await client.close();
  }
});

test("cross-page moves keep branch IDs, resolve later moves in order and preserve freeform positions", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const { pageId, board, pass, stop, mark } = await remoteBoard(client);
    const basic = await invoke(client, "get_basic_info", { pageId });

    const { rootNodeId } = Schema.decodeUnknownSync(
      Schema.Struct({ page: Schema.Struct({ rootNodeId: Schema.String }) }),
    )(basic).page;

    const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
    const original = await saved();

    const failed = await client.callTool({
      name: "move_nodes",
      arguments: {
        moves: [
          { nodeId: pass, parentId: "poster" },
          { nodeId: pass, parentId: mark },
        ],
      },
    });

    expect(failed.isError).toBe(true);
    expect(await saved()).toBe(original);
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);

    const moved = await invoke(client, "move_nodes", {
      moves: [
        { nodeId: pass, parentId: "poster", index: -8 },
        { nodeId: stop, after: pass },
      ],
    });

    expect(moved).toMatchObject({
      nodes: [
        { id: pass, parent: "poster", pageId: "canvas" },
        { id: stop, parent: "poster", pageId: "canvas", geometry: { x: 112, width: 228 } },
      ],
      moves: [
        { nodeId: pass, parentId: "poster", index: 0 },
        { nodeId: stop, parentId: "poster", index: 1 },
      ],
      affectedParents: [
        { parentId: board, children: [] },
        { parentId: "poster" },
        { parentId: pass, children: [mark] },
      ],
    });
    expect(await invoke(client, "get_node_info", { nodeIds: [mark, stop] })).toMatchObject({
      nodes: [
        { pageId: "canvas", parent: pass, world: { x: 20, y: 22 } },
        { pageId: "canvas", world: { x: 112, width: 228 } },
      ],
    });
    await expect(page.locator('[data-name="Stop"]')).toHaveCSS("width", "228px");
    await button(page, "Undo").click();
    await expect(page.locator('[data-name="Pass"]')).toHaveCount(0);
    expect(await saved()).toBe(original);

    const away = await invoke(client, "move_nodes", {
      moves: [{ nodeId: "FORMA", parentId: rootNodeId, index: 100 }],
    });

    expect(away).toMatchObject({
      moves: [{ nodeId: "FORMA", parentId: rootNodeId, index: 1 }],
      nodes: [{ id: "FORMA", pageId, parent: null, geometry: { x: 20, y: 5 } }],
    });
    expect(await invoke(client, "get_selection")).toMatchObject({
      selection: [],
      page: { id: "canvas" },
    });
    expect(await invoke(client, "get_children", { nodeIds: [rootNodeId] })).toMatchObject({
      nodes: [{ children: [{ id: board }, { id: "FORMA" }] }],
    });

    const back = await invoke(client, "move_nodes", {
      moves: [{ nodeId: "FORMA", before: "poster" }],
    });

    expect(back).toMatchObject({
      nodes: [{ id: "FORMA", pageId: "canvas", parent: null, geometry: { x: 20, y: 5 } }],
    });
    await expect(page.locator('[data-id="FORMA"]')).toHaveCount(1);
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("inactive measurement failure releases the render and reports committed edits separately", async ({
  page,
}) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const { stop } = await remoteBoard(client);
    await page.evaluate(() => {
      Object.defineProperty(document.fonts, "ready", {
        configurable: true,
        get: () => Promise.reject(new Error("Font loading failed")),
      });
    });
    const failed = await client.callTool({ name: "get_node_info", arguments: { nodeIds: [stop] } });
    expect(failed.isError).toBe(true);
    expect(failed.structuredContent).toMatchObject({ code: "MeasurementFailed" });
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);

    const changed = await invoke(client, "rename_nodes", {
      updates: [{ nodeId: stop, name: "Jetty" }],
    });

    expect(changed).toMatchObject({ measured: false, nodes: [{ id: stop, name: "Jetty" }] });
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
    await page.evaluate(() => Reflect.deleteProperty(document.fonts, "ready"));
    expect(await invoke(client, "get_node_info", { nodeIds: [stop] })).toMatchObject({
      nodes: [{ id: stop, name: "Jetty", measured: true }],
    });
    await button(page, "Undo").click();
    await expect
      .poll(() => invoke(client, "get_node_info", { nodeIds: [stop] }))
      .toMatchObject({ nodes: [{ id: stop, name: "Stop" }] });
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("MCP advertises tree request limits and rejects the first excess ID", async ({ page }) => {
  await page.goto("/");
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    const { tools } = await client.listTools();

    const limits = [
      ["get_node_info", 100],
      ["get_children", 50],
      ["get_tree_summary", 20],
    ] as const;

    await Promise.all(
      limits.map(async ([name, limit]) => {
        expect(tools.find((tool) => tool.name === name)?.inputSchema).toMatchObject({
          properties: { nodeIds: { maxItems: limit } },
        });
        const missing = Array.from({ length: limit - 1 }, (_, i) => "gone-" + String(i));
        const nodeIds = ["FORMA", ...missing];
        expect(await invoke(client, name, { nodeIds })).toMatchObject({
          notFound: missing,
          truncated: false,
        });

        const over = await client.callTool({
          name,
          arguments: { nodeIds: [...nodeIds, "poster"] },
        });

        expect(over.isError).toBe(true);
        expect(over.structuredContent).toMatchObject({ code: "InvalidArguments" });
        const none = await client.callTool({ name, arguments: { nodeIds: missing } });
        expect(none.isError).toBe(true);
        expect(none.structuredContent).toMatchObject({ code: "NodeNotFound" });
      }),
    );
  } finally {
    await client.close();
  }
});

function seatingChart(section: string) {
  const board = {
    ...newLayer(LayerId.make(section), "Frame", { x: 0, y: 0, width: 544, height: 440 }),
    name: section + " gallery",
    fill: "#132335",
  };

  // One frame and 499 seats make exactly half a tree summary.
  const seats = Array.from({ length: 499 }, (_, index) => {
    const column = index % 25;
    const row = Math.floor(index / 25);

    const box = {
      x: 20 + column * 20 + (column >= 12 ? 8 : 0),
      y: 20 + row * 20,
      width: 16,
      height: 16,
    };

    const seat = section + "-" + String(index + 1);

    return {
      ...newLayer(LayerId.make(seat), "Ellipse", box, board.id),
      name: seat,
      fill: row < 4 ? "#ffac69" : "#78d4b3",
    };
  });

  return [board, ...seats];
}

test("MCP shares tree budgets across pages and distinguishes depth from truncated output", async ({
  page,
}, info) => {
  await page.goto("/");

  const caption = {
    ...newLayer(LayerId.make("key"), "Frame", { x: 0, y: 480, width: 544, height: 76 }),
    name: "Seating key",
  };

  const preview = "Gallery A\nRows 1–4 • Reserved    Rows 5–20 • General seats 🟢";
  const text = preview + " available";

  const label = {
    ...newLayer(
      LayerId.make("label"),
      "Text",
      { x: 12, y: 10, width: 520, height: 58 },
      caption.id,
    ),
    name: "Legend",
    text,
    fontSize: 14,
  };

  const file = {
    version: 2,
    name: "Auditorium",
    activePageId: "east",
    pages: [
      { id: "east", name: "East", layers: [...seatingChart("East"), caption, label] },
      { id: "west", name: "West", layers: seatingChart("West") },
    ],
  };

  await page.getByLabel("Open file").setInputFiles({
    name: "auditorium.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page.locator('[data-id="East-499"]')).toBeVisible();
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    await page.screenshot({ path: info.outputPath("auditorium.png") });
    const args = { nodeIds: ["West", "missing", "East", "key"] };
    const full = await invoke(client, "get_node_info", args);
    const direct = await invoke(client, "get_children", args);

    const parents = [
      {
        id: "West",
        childCount: 499,
        children: expect.arrayContaining([expect.objectContaining({ id: "West-499" })]),
      },
      { id: "East", childCount: 499, children: [{ id: "East-1" }] },
      { id: "key", childCount: 1, children: [] },
    ];

    expect(direct).toMatchObject({ parents, truncated: true, notFound: ["missing"] });
    expect(full).toMatchObject({ nodes: parents, truncated: true, notFound: ["missing"] });

    const ids = Schema.decodeUnknownSync(
      Schema.Struct({
        nodes: Schema.Array(Schema.Struct({ childIds: Schema.Array(Schema.String) })),
      }),
    )(full).nodes;

    expect(ids.map((node) => node.childIds.length)).toEqual([499, 1, 0]);
    expect(ids[1]?.childIds).toEqual(["East-1"]);

    await Promise.all(
      ["get_node_info", "get_children"].map(async (name) => {
        expect(await invoke(client, name, { nodeIds: ["East", "key"] })).toMatchObject({
          truncated: false,
        });
      }),
    );

    const root = await invoke(client, "get_node_info", { nodeIds: ["page:east"] });
    expect(root).toMatchObject({
      truncated: true,
      nodes: [{ childCount: 2, childIds: ["East"], children: [{ id: "East", childCount: 499 }] }],
    });

    const summaries = Schema.decodeUnknownSync(
      Schema.Struct({
        summaries: Schema.Array(Schema.Struct({ nodeId: Schema.String, summary: Schema.String })),
        truncated: Schema.Boolean,
        notFound: Schema.Array(Schema.String),
      }),
    );

    const pair = ["West", "East"];
    const exact = summaries(await invoke(client, "get_tree_summary", { nodeIds: pair }));
    expect(exact.truncated).toBe(false);
    expect(exact.summaries.map((entry) => entry.nodeId)).toEqual(pair);
    expect(exact.summaries.map((entry) => entry.summary.split("\n").length)).toEqual([500, 500]);

    const over = summaries(
      await invoke(client, "get_tree_summary", {
        nodeIds: [...pair, "key", "gone"],
      }),
    );

    expect(over).toEqual({ ...exact, truncated: true, notFound: ["gone"] });

    const shallow = await invoke(client, "get_tree_summary", { nodeIds: ["page:east"], depth: 1 });
    expect(shallow).toMatchObject({
      truncated: false,
      nodes: [{ children: [{ id: "East" }, { id: "key" }] }],
    });

    const nested = summaries(
      await invoke(client, "get_tree_summary", { nodeIds: ["page:east", "West"] }),
    );

    expect(nested.truncated).toBe(true);
    expect(nested.summaries.map((entry) => entry.summary.split("\n").length)).toEqual([503, 497]);
    const last = nested.summaries[0]?.summary.split("\n").at(-1);
    expect(last).toContain("    Text");
    expect(last).toContain(JSON.stringify(preview) + "...");
    expect(last).not.toContain("available");
    expect(await invoke(client, "get_node_info", { nodeIds: ["label"] })).toMatchObject({
      nodes: [{ textContent: text }],
    });
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
    await expect(button(page, "Switch to East")).toHaveAttribute("aria-current", "page");
  } finally {
    await client.close();
  }
});

test("selection size stays out of artboard MCP screenshots and PNG downloads", async ({ page }) => {
  await page.goto("/");
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    const initial = await capture(client, "poster");
    await button(page, "FORMA").click();
    const label = page.getByTestId("selection-size");
    await expect(label).toBeVisible();
    expect((await capture(client, "poster")).equals(initial)).toBe(true);
    await button(page, "Orbit 2").click();
    expect((await capture(client, "poster")).equals(initial)).toBe(true);

    const download = async () => {
      const pending = page.waitForEvent("download");
      await button(page, "Download PNG").click();

      return buffer(await (await pending).createReadStream());
    };

    await expect(label).toBeVisible();
    const png = await download();
    await label.evaluate((node) => (node.style.display = "none"));
    expect((await download()).equals(png)).toBe(true);
  } finally {
    await client.close();
  }
});

test("the pixel grid stays out of MCP screenshots and PNG downloads", async ({ page }, info) => {
  await page.goto("/");
  await button(page, "®").click();
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    await page.getByLabel("Export scale").selectOption("1");

    const download = async () => {
      const pending = page.waitForEvent("download");
      await button(page, "Download PNG").click();
      const file = await pending;

      return buffer(await file.createReadStream());
    };

    const initial = await capture(client, "®");
    const exported = await download();
    await button(page, "Zoom to selection").click();
    await expect(button(page, "Actual size")).toHaveText("2011%");
    await expect(button(page, "Pixel grid")).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: info.outputPath("grid-export.png") });
    expect((await capture(client, "®")).equals(initial)).toBe(true);
    expect((await download()).equals(exported)).toBe(true);
    await button(page, "Pixel grid").click();
    await expect(button(page, "Pixel grid")).toHaveAttribute("aria-pressed", "false");
    expect((await capture(client, "®")).equals(initial)).toBe(true);
    expect((await download()).equals(exported)).toBe(true);
    await expect(button(page, "Undo")).toBeDisabled();
  } finally {
    await client.close();
  }
});

test("hover measurements stay outside MCP captures of the surrounding artboard", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    const original = await capture(client, "poster");
    await page.locator('[data-id="DESIGN & SOUND"]').hover();
    await page.keyboard.down("Alt");
    const guides = page.getByRole("img", { name: "Layer measurements" });
    await expect(guides.locator("text")).toHaveText(["7", "213", "9"]);
    expect((await capture(client, "poster")).equals(original)).toBe(true);
    await expect(guides).toBeVisible();
    await page.keyboard.up("Alt");
  } finally {
    await client.close();
  }
});

test("an MCP edit between opacity digits survives and keeps its own undo entry", async ({
  page,
}) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    await button(page, "FORMA").click();
    const title = page.locator('[data-id="FORMA"]');
    const circle = page.locator('[data-id="ring0"]');
    await page.keyboard.press("4");
    await invoke(client, "update_styles", {
      updates: [{ nodeIds: ["ring0"], styles: { opacity: 0.25 } }],
    });
    await page.keyboard.press("7");
    await expect(title).toHaveCSS("opacity", "0.7");
    await expect(circle).toHaveCSS("opacity", "0.25");
    await button(page, "Undo").click();
    await expect(title).toHaveCSS("opacity", "0.4");
    await expect(circle).toHaveCSS("opacity", "0.25");
    await button(page, "Undo").click();
    await expect(circle).toHaveCSS("opacity", "1");
    await expect(title).toHaveCSS("opacity", "0.4");
    await button(page, "Undo").click();
    await expect(title).toHaveCSS("opacity", "1");
    await expect(button(page, "Undo")).toBeDisabled();
  } finally {
    await client.close();
  }
});

test("MCP finds outlined text and can restore its fill without changing the stroke", async ({
  page,
}) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    await button(page, "FORMA").click();
    await page.keyboard.press("Shift+x");
    const args = { nodeIds: ["FORMA"] };
    expect(await invoke(client, "get_computed_styles", args)).toMatchObject({
      nodes: [
        {
          id: "FORMA",
          styles: {
            color: "rgba(0, 0, 0, 0)",
            WebkitTextStrokeWidth: "1px",
            WebkitTextStrokeColor: "rgb(32, 33, 30)",
          },
        },
      ],
    });
    expect(
      await invoke(client, "find_nodes", {
        filters: [{ styleName: "-webkit-text-stroke-color", styleValue: "#20211e" }],
      }),
    ).toMatchObject({ total: 1, nodes: [{ id: "FORMA" }] });
    await invoke(client, "update_styles", {
      updates: [{ ...args, styles: { color: "#abcd12" } }],
    });
    const text = page.locator('[data-id="FORMA"]');
    await expect(text).toHaveCSS("color", "rgb(171, 205, 18)");
    await expect(text).toHaveCSS("-webkit-text-stroke-color", "rgb(32, 33, 30)");
    await button(page, "Undo").click();
    await expect(text).toHaveCSS("color", "rgba(0, 0, 0, 0)");
    await button(page, "Undo").click();
    await expect(text).toHaveCSS("color", "rgb(32, 33, 30)");
    await expect(text).toHaveCSS("-webkit-text-stroke-width", "0px");
  } finally {
    await client.close();
  }
});

test("MCP HTML insertion and replacement keep outline-only text editable and preserve siblings", async ({
  page,
}) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const inserted = await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: "poster",
      html: '<article layer-name="Signal" style="display:flex;gap:10px;width:240px;height:60px"><p layer-name="Beacon" style="width:180px;height:60px;font-size:48px;color:transparent;-webkit-text-stroke:2px #124443">PORT</p><div layer-name="Flag" style="width:50px;height:60px;background:#124443"></div></article>',
    });

    const [stack, label, flag] = changedIds(inserted).nodes;

    if (stack === undefined || label === undefined || flag === undefined)
      throw new Error("Missing inserted stack");
    expect(inserted).toMatchObject({
      nodes: [
        { parent: "poster" },
        { parent: stack.id, geometry: { x: 0, width: 180 } },
        { parent: stack.id, geometry: { x: 190, width: 50 } },
      ],
    });
    expect(await invoke(client, "get_computed_styles", { nodeIds: [label.id] })).toMatchObject({
      nodes: [
        {
          id: label.id,
          styles: {
            color: "rgba(0, 0, 0, 0)",
            WebkitTextStrokeWidth: "2px",
            WebkitTextStrokeColor: "rgb(18, 68, 67)",
          },
        },
      ],
    });
    const text = page.locator('[data-name="Beacon"]');
    await expect(text).toHaveAttribute("data-kind", "Text");
    await expect(text).toHaveText("PORT");
    const sibling = page.locator('[data-name="Flag"]');
    const bounds = await sibling.boundingBox();

    const replacement = await invoke(client, "write_html", {
      mode: "replace",
      targetNodeId: label.id,
      html: '<p layer-name="Point" style="width:180px;height:60px;font-size:48px;color:#ae481d;-webkit-text-stroke:1px #124443">EAST</p>',
    });

    expect(replacement).toMatchObject({
      removed: [label.id],
      nodes: [{ parent: stack.id, geometry: { x: 0, width: 180 } }],
    });
    await expect(text).toHaveCount(0);
    const point = page.locator('[data-name="Point"]');
    await expect(point).toHaveCSS("color", "rgb(174, 72, 29)");
    await expect(point).toHaveCSS("-webkit-text-stroke-width", "1px");
    await expect(sibling).toHaveAttribute("data-id", flag.id);
    expect(await sibling.boundingBox()).toEqual(bounds);
    await button(page, "Undo").click();
    await expect(text).toHaveText("PORT");
    await expect(text).toHaveCSS("color", "rgba(0, 0, 0, 0)");
    await button(page, "Undo").click();
    await expect(text).toHaveCount(0);
    await expect(sibling).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("MCP clones across pages and can replace a branch from its own snapshot", async ({ page }) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const view = Schema.decodeUnknownSync(
      Schema.Struct({
        page: Schema.Struct({ id: Schema.String, layerCount: Schema.Int }),
        selection: Schema.Array(Schema.Struct({ id: Schema.String })),
      }),
    )(await invoke(client, "get_selection"));

    const { pass, mark, stop } = await remoteBoard(client);

    const insert = await invoke(client, "write_html", {
      targetNodeId: "poster",
      mode: "insert-children",
      html: '<x-paper-clone node-id="' + pass + '" layer-name="Transfer"></x-paper-clone>',
    });

    const [copy, icon, word] = changedIds(insert).nodes;

    if (copy === undefined || icon === undefined || word === undefined)
      throw new Error("Incomplete cloned branch");
    expect(insert).toMatchObject({
      nodes: [
        { name: "Transfer", parent: "poster" },
        { name: "Mark", parent: copy.id, geometry: { x: 20, width: 80 } },
        { name: "Stop", parent: copy.id, geometry: { x: 112, width: 228 } },
      ],
    });
    expect(new Set([pass, mark, stop, copy.id, icon.id, word.id]).size).toBe(6);
    expect(await invoke(client, "get_selection")).toMatchObject({
      page: { id: view.page.id, layerCount: view.page.layerCount + 3 },
      selection: view.selection,
    });
    await invoke(client, "set_text_content", { updates: [{ nodeId: word.id, html: "East pier" }] });
    expect(await invoke(client, "get_node_info", { nodeIds: [stop, word.id] })).toMatchObject({
      nodes: [
        { id: stop, text: "South pier" },
        { id: word.id, text: "East pier" },
      ],
    });

    const replaced = await invoke(client, "write_html", {
      targetNodeId: copy.id,
      mode: "replace",
      html: '<x-paper-clone node-id="' + copy.id + '" layer-name="Return"></x-paper-clone>',
    });

    const [next, dot, title] = changedIds(replaced).nodes;

    if (next === undefined || dot === undefined || title === undefined)
      throw new Error("Incomplete replacement");
    expect(new Set([copy.id, icon.id, word.id, next.id, dot.id, title.id]).size).toBe(6);
    expect(replaced).toMatchObject({
      removed: [copy.id, icon.id, word.id],
      nodes: [{ name: "Return", parent: "poster" }, { parent: next.id }, { parent: next.id }],
    });
    const card = page.locator('[data-name="Transfer"]');
    const result = page.locator('[data-name="Return"]');
    await expect(result).toHaveText("East pier");
    await expect(card).toHaveCount(0);
    await button(page, "Undo").click();
    await expect(result).toHaveCount(0);
    await expect(card).toHaveText("East pier");
    await button(page, "Undo").click();
    await expect(card).toHaveText("South pier");
    await button(page, "Undo").click();
    await expect(card).toHaveCount(0);
    await button(page, "Switch to Quay").click();
    await expect(page.locator('[data-id="' + stop + '"]')).toHaveText("South pier");
  } finally {
    await client.close();
  }
});

test("MCP clones replace a pinned target without disturbing adjacent flow layers", async ({
  page,
}) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const branch = await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: "poster",
      html: '<section layer-name="Library" style="display:flex;width:400px;height:220px"><p layer-name="Notice" style="position:absolute;left:35px;top:80px">Ready</p><p layer-name="Book">Sound</p></section>',
    });

    const [, notice] = changedIds(branch).nodes;

    if (notice === undefined) throw new Error("Missing pinned label");
    const book = page.locator('[data-name="Book"]');
    const original = await book.boundingBox();

    const result = await invoke(client, "write_html", {
      mode: "replace",
      targetNodeId: notice.id,
      html: '<x-paper-clone node-id="DESIGN &amp; SOUND" layer-name="Heading"></x-paper-clone>',
    });

    expect(result).toMatchObject({ nodes: [{ name: "Heading", geometry: { x: 35, y: 80 } }] });
    expect(await book.boundingBox()).toEqual(original);
    await button(page, "Undo").click();
    await expect(page.locator('[data-name="Notice"]')).toHaveText("Ready");
  } finally {
    await client.close();
  }
});

test("MCP cannot change the artwork during a color pick", async ({ page }) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    await page.keyboard.press("i");
    await expect(page.getByRole("dialog", { name: "Eyedropper" })).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const edit = { updates: [{ nodeIds: ["ring0"], styles: { opacity: 0.25 } }] };
    const response = await client.callTool({ name: "update_styles", arguments: edit });
    expect(response.isError).toBe(true);
    await page.keyboard.press("Escape");
    const circle = page.locator('[data-id="ring0"]');
    await expect(circle).toHaveCSS("opacity", "1");
    await expect(button(page, "Undo")).toBeDisabled();
    await invoke(client, "update_styles", edit);
    await expect(circle).toHaveCSS("opacity", "0.25");
  } finally {
    await client.close();
  }
});

test("MCP positions new artboards beside measured inactive roots unless left is explicit", async ({
  page,
}) => {
  await page.goto("/");

  const board = {
    ...newLayer(LayerId.make("fern"), "Frame", { x: 0, y: 0, width: 60, height: 400 }),
    name: "Fern",
    widthSizing: { mode: "hug", min: null, max: null },
    layout: { direction: "row", gap: 0, padding: 10, align: "start", justify: "start" },
    rotation: 90,
  };

  const item = newLayer(
    LayerId.make("canopy"),
    "Rectangle",
    { x: 0, y: 0, width: 180, height: 50 },
    board.id,
  );

  const file = {
    version: 2,
    name: "Greenhouse",
    activePageId: "east",
    pages: [
      { id: "east", name: "East", layers: [] },
      { id: "west", name: "West", layers: [board, item] },
    ],
  };

  await page.getByLabel("Open file").setInputFiles({
    name: "greenhouse.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(button(page, "Switch to West")).toBeVisible();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const styles = { width: 350, height: 220 };

    const placed = await invoke(client, "create_artboard", {
      pageId: "west",
      name: "Maple",
      styles,
    });

    expect(placed).toMatchObject({ nodes: [{ pageId: "west", geometry: { x: 340, y: 0 } }] });

    const exact = await invoke(client, "create_artboard", {
      pageId: "west",
      name: "Cedars",
      styles: { ...styles, left: -450, top: 60 },
    });

    expect(exact).toMatchObject({ nodes: [{ pageId: "west", geometry: { x: -450, y: 60 } }] });
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
    await expect(page.locator(".camera [data-id]")).toHaveCount(0);
  } finally {
    await client.close();
  }
});

const readBindingEntries = Schema.decodeUnknownSync(
  Schema.Struct({ nodes: Schema.Array(Schema.Struct({ bindings: Schema.JsonObject })) }),
);

test("MCP paint overrides detach a color token and undo restores its reference", async ({
  page,
}) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    await button(page, "FORMA").click();
    await button(page, "Fill token").click();
    await button(page, "Create color token").click();
    await page.getByLabel("Color token name").fill("Press ink");
    await button(page, "Save token").click();
    const binding = button(page, "Fill token");
    const id = await binding.getAttribute("data-token-id");
    expect(id).toMatch(/^press-ink-/);
    await invoke(client, "update_styles", {
      updates: [{ nodeIds: ["FORMA"], styles: { color: "#b74928" } }],
    });
    const text = page.locator('[data-id="FORMA"]');
    await expect(text).toHaveCSS("color", "rgb(183, 73, 40)");
    await expect(binding).not.toHaveAttribute("data-token-id");
    const read = () => invoke(client, "get_node_info", { nodeIds: ["FORMA"] });

    const detached = readBindingEntries(await read());

    expect(detached.nodes[0]?.bindings).not.toHaveProperty("fill");
    await button(page, "Undo").click();
    expect(await read()).toMatchObject({
      nodes: [
        { effectiveModeId: null, bindings: { fill: { id, name: "Press ink", value: "#20211e" } } },
      ],
    });
    await button(page, "FORMA").click();
    await expect(text).toHaveCSS("color", "rgb(32, 33, 30)");
    await expect(binding).toHaveAttribute("data-token-id", id ?? "");
  } finally {
    await client.close();
  }
});

function pine() {
  const night = ThemeModeId.make("night");

  const ink = {
    id: ColorTokenId.make("ink"),
    name: "Ink",
    value: "#214433",
    overrides: [{ modeId: night, value: "#cceedd" }],
  };

  const label = { ...ink, id: ColorTokenId.make("label"), name: "Label", alias: ink.id };

  const paper = {
    id: ColorTokenId.make("paper"),
    name: "Paper",
    value: "#ffffff",
    overrides: [{ modeId: night, value: "#173e31" }],
  };

  const corner = {
    id: NumberVariableId.make("curve"),
    name: "Curve",
    value: 6,
    overrides: [{ modeId: night, value: 22 }],
  };

  const typography = typographyOf({ bold: true });

  const face = {
    id: TypographyTokenId.make("title"),
    name: "Title",
    value: { fontSize: 26, typography },
    overrides: [{ modeId: night, value: { fontSize: 34, typography } }],
  };

  const board = {
    ...newLayer(LayerId.make("pine"), "Frame", { x: 0, y: 0, width: 400, height: 210 }),
    name: "Pine",
    fill: "#e6f2eb",
  };

  const panel = {
    ...newLayer(LayerId.make("panel"), "Frame", { x: 20, y: 20, width: 360, height: 90 }, board.id),
    name: "Panel",
    numberBindings: { radius: corner.id },
    radius: 22,
    fillToken: paper.id,
    fill: "#173e31",
  };

  const heading = {
    ...newLayer(
      LayerId.make("heading"),
      "Text",
      { x: 22, y: 25, width: 312, height: 54 },
      panel.id,
    ),
    name: "Heading",
    text: "Pine forest",
    fillToken: label.id,
    fill: "#cceedd",
    typographyToken: face.id,
    typography,
    bold: true,
    fontSize: 34,
  };

  const literal = {
    ...newLayer(
      LayerId.make("literal"),
      "Text",
      { x: 42, y: 138, width: 300, height: 48 },
      board.id,
    ),
    name: "Literal",
    text: "Trail 08",
    fill: "#214433",
  };

  const card = { ...board, id: LayerId.make("card"), themeMode: null, name: "Card" };

  const far = {
    ...heading,
    id: LayerId.make("distant"),
    parent: card.id,
    fill: ink.value,
    fontSize: 26,
  };

  const file: DesignFile = {
    version: 2,
    name: "Pine",
    activePageId: PageId.make("north"),
    themeMode: night,
    themeModes: [{ id: night, name: "Night" }],
    colorTokens: [ink, label, paper],
    typographyTokens: [face],
    numberVariables: [corner],
    pages: [
      { id: PageId.make("north"), name: "North", layers: [board, panel, heading, literal] },
      { id: PageId.make("south"), name: "South", layers: [card, far] },
    ],
  };

  return file;
}

const expectedTitle = (mode: string | null, color: string, size: number) => ({
  effectiveModeId: mode,
  bindings: {
    fill: { id: "label", alias: "ink", name: "Label", kind: "color", value: color },
    typography: {
      id: "title",
      alias: null,
      name: "Title",
      kind: "typography",
      value: { fontSize: size, typography: { weight: 800 } },
    },
  },
});

const expectedPanel = (mode: string | null, radius: number) => ({
  id: "panel",
  effectiveModeId: mode,
  bindings: {
    radius: { kind: "number", id: "curve", name: "Curve", alias: null, value: radius },
  },
});

test("MCP reads inherited color, typography and number bindings across pages and Base resets", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "pine.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(pine())),
  });
  await button(page, "Panel").click();
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
    const before = await saved();
    const view = await invoke(client, "get_selection");
    const theme = { themeMode: "night", themeModes: [{ id: "night", name: "Night" }] };

    const read = () =>
      invoke(client, "get_node_info", { nodeIds: ["panel", "distant", "literal"] });

    const inactive = {
      id: "distant",
      pageId: "south",
      rendered: false,
      ...expectedTitle(null, "#214433", 26),
    };

    const literal = { id: "literal", effectiveModeId: "night", bindings: {} };

    const night = {
      document: theme,
      nodes: [
        { ...expectedPanel("night", 22), children: [expectedTitle("night", "#cceedd", 34)] },
        inactive,
        literal,
      ],
    };

    const tokens = await invoke(client, "get_tokens");
    expect(tokens).toMatchObject({
      document: theme,
      colorTokens: [
        { id: "ink", value: "#214433", overrides: [{ modeId: "night", value: "#cceedd" }] },
        { id: "label", alias: "ink" },
        { id: "paper", value: "#ffffff" },
      ],
      numberVariables: [{ id: "curve", value: 6 }],
      typographyTokens: [{ id: "title", value: { fontSize: 26 } }],
    });
    const result = await read();
    expect(result).toMatchObject(night);

    const details = readBindingEntries(result);

    expect(details.nodes[2]?.bindings).toEqual({});
    expect(await invoke(client, "get_basic_info")).toMatchObject({
      document: theme,
      page: { id: "north" },
    });
    expect(await invoke(client, "get_selection")).toEqual(view);
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
    expect(await saved()).toBe(before);
    const text = page.locator('[data-id="heading"] .copy');
    await expect(text).toHaveCSS("color", "rgb(204, 238, 221)");
    await expect(text).toHaveCSS("font-size", "34px");
    await page.screenshot({ path: info.outputPath("pine-night.png") });
    await showTab(page, "Theme");
    await page.getByLabel("Frame mode", { exact: true }).selectOption("base");
    await expect(text).toHaveCSS("color", "rgb(33, 68, 51)");
    await expect(text).toHaveCSS("font-size", "26px");
    await expect(page.locator('[data-id="panel"]')).toHaveCSS("border-radius", "6px");
    expect(await read()).toMatchObject({
      nodes: [
        {
          ...expectedPanel(null, 6),
          themeMode: null,
          children: [expectedTitle(null, "#214433", 26)],
        },
        inactive,
        literal,
      ],
    });
    expect(await invoke(client, "get_tokens")).toEqual(tokens);
    await page.screenshot({ path: info.outputPath("pine-base.png") });
    await button(page, "Undo").click();
    expect(await read()).toMatchObject(night);
    expect(await saved()).toBe(before);
    await chooseLayer(page, button(page, "Panel"), "Theme");
    await page.getByLabel("Document mode", { exact: true }).selectOption("base");
    await expect(text).toHaveCSS("font-size", "26px");
    expect(await invoke(client, "get_basic_info")).toMatchObject({
      document: { themeMode: null, themeModes: theme.themeModes },
    });
    expect(await read()).toMatchObject({
      document: { themeMode: null },
      nodes: [
        { ...expectedPanel(null, 6), children: [expectedTitle(null, "#214433", 26)] },
        inactive,
        { ...literal, effectiveModeId: null },
      ],
    });
    await button(page, "Undo").click();
    expect(await read()).toMatchObject(night);
    expect(await saved()).toBe(before);
  } finally {
    await client.close();
  }
});

const tokenIds = Schema.decodeUnknownSync(
  Schema.Struct({
    colorTokens: Schema.NonEmptyArray(Schema.Struct({ id: ColorTokenId })),
    numberVariables: Schema.NonEmptyArray(Schema.Struct({ id: NumberVariableId })),
    typographyTokens: Schema.NonEmptyArray(Schema.Struct({ id: TypographyTokenId })),
  }),
);

test("MCP creates unbound tokens, edits by ID and protects the saved library on read-only connections", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const type = { fontSize: 18, typography: typographyOf({ bold: false }) };

    const tokens = [
      { kind: "color", name: "Grove / Leaf", value: "#3E6953" },
      { kind: "number", name: "Grove / Gap", value: 16 },
      { kind: "typography", name: "Grove / Copy", value: type },
    ];

    const read = () => invoke(client, "get_tokens");
    const create = { name: "create_tokens", arguments: { tokens } };
    const before = await read();

    const created = await invoke(client, create.name, create.arguments);
    const ids = tokenIds(created);
    const leaf = ids.colorTokens[0].id;
    const gap = ids.numberVariables[0].id;
    const copy = ids.typographyTokens[0].id;

    const updates = [
      { kind: "color", id: leaf, name: "Grove / Fern", value: "#238966" },
      { kind: "number", id: gap, delete: true },
    ];

    const edit = { name: "set_tokens", arguments: { updates } };

    const expected = {
      colorTokens: [{ id: leaf, name: "Grove / Leaf", value: "#3e6953" }],
      themeTokens: [],
      numberVariables: [{ id: gap, name: "Grove / Gap", value: 16 }],
      typographyTokens: [{ id: copy, name: "Grove / Copy", value: type }],
    };

    expect(created).toEqual(expected);
    expect(await read()).toMatchObject(expected);
    await button(page, "Undo").click();
    expect(await read()).toEqual(before);
    await button(page, "Redo").click();
    const restored = await read();
    expect(restored).toMatchObject(expected);
    const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
    const snapshot = await saved();

    const invalid = [
      {
        name: "create_tokens",
        arguments: {
          tokens: [
            { kind: "color", name: "New", value: "#112233" },
            { kind: "number", name: "grove / gap", value: 2 },
          ],
        },
      },
      {
        name: "set_tokens",
        arguments: { updates: [...updates, { kind: "color", id: "missing", delete: true }] },
      },
      { name: "set_tokens", arguments: { updates: [...updates, ...updates] } },
      { name: "set_tokens", arguments: { updates: [{ kind: "number", id: gap, value: -1 }] } },
      {
        name: "set_tokens",
        arguments: { updates: [{ kind: "number", id: gap, value: 20, delete: true }] },
      },
    ];

    const responses = await Promise.all(invalid.map((request) => client.callTool(request)));

    for (const result of responses) expect(result.isError).toBe(true);
    expect(responses.map((result) => result.structuredContent)).toMatchObject([
      { code: "InvalidEdit", reason: "A token with that name already exists." },
      { code: "InvalidEdit", reason: "Token not found." },
      { code: "InvalidEdit", reason: "Update a token only once per batch." },
      { code: "InvalidArguments" },
      { code: "InvalidArguments" },
    ]);
    expect(await saved()).toBe(snapshot);
    const changed = await invoke(client, edit.name, edit.arguments);

    const edited = {
      colorTokens: [{ id: leaf, name: "Grove / Fern", value: "#238966" }],
      themeTokens: [],
      numberVariables: [],
      typographyTokens: [{ id: copy, name: "Grove / Copy", value: type }],
    };

    expect(changed).toEqual(edited);
    expect(await read()).toMatchObject(edited);
    await button(page, "Undo").click();
    expect(await read()).toEqual(restored);
    await button(page, "Undo").click();
    expect(await read()).toEqual(before);
    await button(page, "Redo").click();
    await page.reload();
    const reader = await enable(page);

    try {
      expect((await reader.client.listTools()).tools.map((tool) => tool.name)).not.toContain(
        "set_tokens",
      );
      expect((await reader.client.callTool(edit)).isError).toBe(true);
      expect(
        (
          await reader.client.callTool({
            name: "create_tokens",
            arguments: { tokens: [{ kind: "number", name: "Denied", value: 4 }] },
          })
        ).isError,
      ).toBe(true);
      expect(await invoke(reader.client, "get_tokens")).toMatchObject(expected);
    } finally {
      await reader.client.close();
    }
  } finally {
    await client.close();
  }
});

test("MCP token edits propagate through aliases and scoped themes in one undo step", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "grove.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(pine())),
  });
  await button(page, "Panel").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const read = () =>
      invoke(client, "get_node_info", { nodeIds: ["panel", "distant", "literal"] });

    const before = await read();
    const view = await invoke(client, "get_selection");
    const heading = page.locator('[data-id="heading"] .copy');
    const panel = page.locator('[data-id="panel"]');

    const update = (updates: Schema.JsonObject[]) => invoke(client, "set_tokens", { updates });

    const aliasEdit = await client.callTool({
      name: "set_tokens",
      arguments: { updates: [{ kind: "color", id: "label", value: "#aabbcc" }] },
    });

    expect(aliasEdit.isError).toBe(true);
    expect(aliasEdit.structuredContent).toMatchObject({
      code: "InvalidEdit",
      reason: "Unlink this alias before editing its value.",
    });
    expect(await read()).toEqual(before);
    await update([
      { kind: "color", id: "ink", name: "Spruce", value: "#354698" },
      { kind: "color", id: "label", name: "Caption" },
      { kind: "number", id: "curve", modeId: "night", value: 36 },
      {
        kind: "typography",
        id: "title",
        modeId: "night",
        value: { fontSize: 40, typography: typographyOf({ bold: true }) },
      },
    ]);
    await expect(heading).toHaveCSS("color", "rgb(204, 238, 221)");
    await expect(heading).toHaveCSS("font-size", "40px");
    await expect(panel).toHaveCSS("border-radius", "36px");
    const changed = await read();
    expect(changed).toMatchObject({
      nodes: [
        {
          ...expectedPanel("night", 36),
          children: [
            {
              bindings: { fill: { id: "label", alias: "ink", name: "Caption", value: "#cceedd" } },
            },
          ],
        },
        {
          id: "distant",
          fill: "#354698",
          bindings: { fill: { id: "label", alias: "ink", name: "Caption", value: "#354698" } },
        },
        { id: "literal", fill: "#214433" },
      ],
    });
    expect(await invoke(client, "get_selection")).toEqual(view);
    await update([{ kind: "color", id: "ink", modeId: "night", value: "#ffd891" }]);
    await expect(heading).toHaveCSS("color", "rgb(255, 216, 145)");
    await page.screenshot({ path: info.outputPath("grove-override.png") });
    const warm = await read();
    await update([
      { kind: "color", id: "label", delete: true },
      { kind: "number", id: "curve", delete: true },
    ]);
    const detached = await read();
    expect(detached).toMatchObject({
      nodes: [
        { radius: 36, children: [{ fill: "#ffd891" }] },
        { id: "distant", fill: "#354698" },
        { id: "literal", fill: "#214433" },
      ],
    });
    expect(readBindingEntries(detached).nodes[0]?.bindings).not.toHaveProperty("radius");
    expect(readBindingEntries(detached).nodes[1]?.bindings).not.toHaveProperty("fill");
    await button(page, "Undo").click();
    expect(await read()).toEqual(warm);
    await button(page, "Undo").click();
    expect(await read()).toEqual(changed);
    await button(page, "Undo").click();
    expect(await read()).toEqual(before);
    await expect(heading).toHaveCSS("font-size", "34px");
    await page.screenshot({ path: info.outputPath("grove-restored.png") });
  } finally {
    await client.close();
  }
});

test("MCP rejects a token batch that would restyle a locked branch on another page", async ({
  page,
}) => {
  const file = pine();

  const pages = file.pages.map((item) => ({
    ...item,
    layers: item.layers.map((layer) => (layer.id === "card" ? { ...layer, locked: true } : layer)),
  }));

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "protected.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...file, pages })),
  });
  const { client } = await enable(page, true);

  try {
    const before = await invoke(client, "get_tokens");

    const result = await client.callTool({
      name: "set_tokens",
      arguments: {
        updates: [
          { kind: "number", id: "curve", modeId: "night", value: 30 },
          { kind: "color", id: "ink", value: "#aabbcc" },
        ],
      },
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: "InvalidEdit",
      reason: "Protected layer",
    });
    expect(await invoke(client, "get_tokens")).toEqual(before);
    await expect(page.locator('[data-id="panel"]')).toHaveCSS("border-radius", "22px");
  } finally {
    await client.close();
  }
});

test("MCP write_html loads images and rejects the whole edit when one cannot load", async ({
  page,
}) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: "poster",
      html: '<img layer-name="Dot" style="width:40px;height:40px" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==">',
    });
    await expect(page.locator('[data-name="Dot"]')).toHaveCSS(
      "background-image",
      /data:image\/png;base64,/,
    );

    const refused = await client.callTool({
      name: "write_html",
      arguments: {
        mode: "insert-children",
        targetNodeId: "poster",
        html: '<img layer-name="Absent" src="http://127.0.0.1:9/absent.png">',
      },
    });

    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused)).toContain("Could not load image: Absent");
    await expect(page.locator('[data-name="Absent"]')).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("MCP reads, searches, updates and exports first and last baseline alignment", async ({
  page,
}) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const inserted = await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: "poster",
      html:
        '<section layer-name="BaselineRow" style="display:flex;gap:12px;align-items:baseline;width:320px;height:96px">' +
        '<p layer-name="Big" style="font-size:32px">Alpha<br>Beta</p>' +
        '<p layer-name="Small" style="font-size:14px">gamma</p>' +
        "</section>",
    });

    const rowId = changedIds(inserted).nodes[0]?.id;

    if (rowId === undefined) throw new Error("Missing baseline row");

    expect(await invoke(client, "get_node_info", { nodeIds: [rowId] })).toMatchObject({
      nodes: [{ id: rowId, layout: { direction: "row", align: "baseline" } }],
    });
    expect(await invoke(client, "get_computed_styles", { nodeIds: [rowId] })).toMatchObject({
      nodes: [{ id: rowId, styles: { alignItems: "baseline" } }],
    });
    expect(
      await invoke(client, "find_nodes", {
        filters: [{ styleName: "align-items", styleValue: "baseline" }],
      }),
    ).toMatchObject({ total: 1, nodes: [{ id: rowId }] });

    const tailwindFirst = await invoke(client, "get_jsx", { nodeId: rowId, styles: "tailwind" });
    expect(JSON.stringify(tailwindFirst)).toContain("items-baseline");

    await invoke(client, "update_styles", {
      updates: [{ nodeIds: [rowId], styles: { alignItems: "last baseline" } }],
    });

    expect(await invoke(client, "get_node_info", { nodeIds: [rowId] })).toMatchObject({
      nodes: [{ id: rowId, layout: { direction: "row", align: "last baseline" } }],
    });
    expect(await invoke(client, "get_computed_styles", { nodeIds: [rowId] })).toMatchObject({
      nodes: [{ id: rowId, styles: { alignItems: "last baseline" } }],
    });
    expect(
      await invoke(client, "find_nodes", {
        filters: [{ styleName: "alignItems", styleValue: "last baseline" }],
      }),
    ).toMatchObject({ total: 1, nodes: [{ id: rowId }] });

    const tailwindLast = await invoke(client, "get_jsx", { nodeId: rowId, styles: "tailwind" });
    expect(JSON.stringify(tailwindLast)).toContain("items-baseline-last");

    const column = await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: "poster",
      html: '<div layer-name="Col" style="display:flex;flex-direction:column;width:120px;height:80px"></div>',
    });

    const colId = changedIds(column).nodes[0]?.id;

    if (colId === undefined) throw new Error("Missing column");

    const rejected = await client.callTool({
      name: "update_styles",
      arguments: { updates: [{ nodeIds: [colId], styles: { alignItems: "baseline" } }] },
    });

    expect(rejected.isError).toBe(true);

    // Per-fill blend modes and per-side border visibility through write_html, update_styles, get_computed_styles, and get_jsx.
    const blended = await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: "poster",
      html: '<div layer-name="BlendedCard" style="width:180px;height:100px;background-image:linear-gradient(#ff8080, #ff8080), linear-gradient(#80c0ff, #80c0ff);background-blend-mode:multiply, normal;border-top:6px solid #112233;border-bottom:4px dashed #445566;border-left:2px dotted #778899"></div>',
    });

    const cardId = changedIds(blended).nodes[0]?.id;

    if (cardId === undefined) throw new Error("Missing blended card");

    expect(await invoke(client, "get_computed_styles", { nodeIds: [cardId] })).toMatchObject({
      nodes: [
        {
          id: cardId,
          styles: {
            backgroundBlendMode: "multiply, normal",
            borderTop: "6px solid rgb(17, 34, 51)",
            borderBottom: "4px dashed rgb(68, 85, 102)",
          },
        },
      ],
    });

    await invoke(client, "update_styles", {
      updates: [
        {
          nodeIds: [cardId],
          styles: { backgroundBlendMode: "screen, normal", borderTop: "none" },
        },
      ],
    });

    expect(await invoke(client, "get_computed_styles", { nodeIds: [cardId] })).toMatchObject({
      nodes: [
        {
          id: cardId,
          styles: {
            backgroundBlendMode: "screen, normal",
            borderTop: expect.stringMatching(/^0px none /),
            borderBottom: "4px dashed rgb(68, 85, 102)",
          },
        },
      ],
    });

    const cardJsxInline = await invoke(client, "get_jsx", { nodeId: cardId, styles: "inline" });
    expect(JSON.stringify(cardJsxInline)).toContain(
      '\\"backgroundBlendMode\\":\\"screen, normal\\"',
    );
    expect(JSON.stringify(cardJsxInline)).not.toContain("borderTop");
    expect(JSON.stringify(cardJsxInline)).toContain("borderBottom");

    const cardJsxTailwind = await invoke(client, "get_jsx", { nodeId: cardId, styles: "tailwind" });
    expect(JSON.stringify(cardJsxTailwind)).toContain("[background-blend-mode:screen,_normal]");
  } finally {
    await client.close();
  }
});
