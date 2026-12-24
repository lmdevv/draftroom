import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type Page } from "@playwright/test";
import { Redacted, Schema } from "effect";
import { transformWithOxc } from "vite";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function enable(page: Page) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.bringToFront();
  await button(page, "MCP connection").click();
  await button(page, "Enable MCP").click();
  await button(page, "Copy token").click();
  await expect(page.getByText(/token copied/i)).toBeVisible();
  const secret = Redacted.make(await page.evaluate(() => navigator.clipboard.readText()));
  await page.evaluate(() => navigator.clipboard.writeText(""));
  const url = new URL("/mcp", page.url());

  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: "Bearer " + Redacted.value(secret) } },
  });

  const client = new Client({ name: "draftroom-fixture", version: "1.0.0" });
  await client.connect(transport);

  return { client, secret };
}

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
    expect(tools.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "get_basic_info",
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
    expect(await get("get_selection")).toMatchObject({ selection: [], viewport: { zoom: 1 } });
    await button(page, "New document").click();
    expect(await get("get_basic_info")).toMatchObject({
      document: { name: "Untitled" },
      artboards: [],
    });

    const missing = await client.callTool({
      name: "get_node_info",
      arguments: { nodeIds: ["poster"] },
    });

    expect(missing.isError).toBe(true);
    expect(missing.structuredContent).toMatchObject({ code: "NodeNotFound", nodeId: "poster" });

    const markup =
      '<article layer-name="Agenda" style="display:flex;width:348px;height:100px;padding:20px;gap:8px"><div layer-name="Badge" style="background:#128866;width:100px;height:40px"></div><p layer-name="Talk" style="flex:1;font-size:20px;color:#223344">New tools</p></article>';

    await page
      .getByLabel("Open file")
      .setInputFiles({ name: "agenda.html", mimeType: "text/html", buffer: Buffer.from(markup) });
    const talk = page.locator('[data-name="Talk"]');
    await expect(talk).toHaveCSS("width", "200px");
    const talkId = await talk.getAttribute("data-id");
    const root = await page.locator('[data-name="Agenda"]').getAttribute("data-id");

    if (talkId === null || root === null) throw new Error("Missing imported layer");
    const infoArgs = { nodeIds: [root] };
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
    await page.keyboard.press("=");
    expect(await get("get_selection")).toMatchObject({
      selection: [{ id: talkId, name: "Talk" }],
      viewport: { zoom: 1.25 },
    });
    const args = { nodeIds: [talkId] };
    expect(await get("get_computed_styles", args)).toMatchObject({
      nodes: [
        { id: talkId, styles: { fontSize: "20px", width: "200px", color: "rgb(34, 51, 68)" } },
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
      expect(b.structuredContent).toMatchObject({ document: { name: "Untitled" } });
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
