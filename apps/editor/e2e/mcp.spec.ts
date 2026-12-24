import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";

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
