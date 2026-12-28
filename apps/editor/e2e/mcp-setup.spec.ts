import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "@playwright/test";
import { Redacted, Schema } from "effect";
import { button, invoke } from "./mcp-client.ts";

const decodeCursorConfig = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      mcpServers: Schema.Struct({
        draftroom: Schema.Struct({
          url: Schema.String,
          headers: Schema.Struct({ Authorization: Schema.String }),
        }),
      }),
    }),
  ),
);

const decodeVscodeConfig = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      servers: Schema.Struct({
        draftroom: Schema.Struct({
          type: Schema.String,
          headers: Schema.Struct({ Authorization: Schema.String }),
        }),
      }),
    }),
  ),
);

test("client setup configures a supported MCP client, verifies connection and revokes access without exposing credentials", async ({
  page,
  context,
  request,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await button(page, "MCP connection").click();

  const clientSelect = page.getByLabel("MCP client");
  const snippet = page.locator(".mcp-snippet");
  await expect(clientSelect).toHaveValue("claude-code");
  await expect(snippet).toContainText("claude mcp add --transport http draftroom");
  await expect(snippet).toContainText("Bearer <token>");
  await expect(button(page, "Copy setup")).toHaveCount(0);

  await button(page, "Create a simple Hello World frame in Draftroom").click();
  await expect(page.getByText("Prompt copied. Paste it into your agent.")).toBeVisible();

  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "Create a simple Hello World frame in Draftroom",
  );

  await clientSelect.selectOption("cursor");
  await expect(snippet).toContainText('"mcpServers"');
  await expect(snippet).toContainText("Bearer <token>");

  await button(page, "Enable MCP").click();
  await expect(page.locator(".mcp-peer")).toHaveText("Waiting for client to connect…");
  await page.screenshot({ path: info.outputPath("mcp-setup-waiting.png") });

  await button(page, "Copy setup").click();
  await expect(page.getByText("Client setup copied to clipboard.")).toBeVisible();
  const copiedCursor = await page.evaluate(() => navigator.clipboard.readText());
  await page.evaluate(() => navigator.clipboard.writeText(""));

  const parsed = decodeCursorConfig(copiedCursor);

  const authHeader = parsed.mcpServers.draftroom.headers.Authorization;
  expect(authHeader.startsWith("Bearer ")).toBe(true);
  const secret = Redacted.make(authHeader.slice("Bearer ".length));
  expect(Redacted.value(secret).length).toBeGreaterThan(10);

  // Credentials must never enter rendered DOM markup or persistent browser storage.
  const leaked = await page.evaluate((raw) => {
    const storage = Object.values(localStorage).join("\n");

    return (
      document.documentElement.outerHTML.includes(raw) ||
      document.body.innerText.includes(raw) ||
      storage.includes(raw)
    );
  }, Redacted.value(secret));

  expect(leaked).toBe(false);

  const client = new Client({ name: "cursor-agent", version: "1.2.0" });

  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(parsed.mcpServers.draftroom.url), {
        requestInit: { headers: parsed.mcpServers.draftroom.headers },
      }),
    );

    await expect(page.locator(".mcp-peer")).toHaveText("Connected to cursor-agent 1.2.0");
    await page.screenshot({ path: info.outputPath("mcp-setup-connected.png") });

    const infoReply = await invoke(client, "get_basic_info");
    expect(infoReply).toMatchObject({ pages: expect.any(Array) });

    await clientSelect.selectOption("codex");
    await expect(snippet).toContainText("Bearer <token>");
    await button(page, "Copy setup").click();
    const codexText = await page.evaluate(() => navigator.clipboard.readText());
    expect(codexText).toContain("[mcp_servers.draftroom]");
    expect(codexText).toContain(authHeader);

    await clientSelect.selectOption("vscode");
    await button(page, "Copy setup").click();

    const vscodeJson = decodeVscodeConfig(
      await page.evaluate(() => navigator.clipboard.readText()),
    );

    expect(vscodeJson.servers.draftroom.type).toBe("http");
    expect(vscodeJson.servers.draftroom.headers.Authorization).toBe(authHeader);

    await page.evaluate(() => navigator.clipboard.writeText(""));
    await button(page, "Disconnect MCP").click();
    await expect(page.locator(".mcp-peer")).toHaveCount(0);
    await expect(button(page, "Enable MCP")).toBeVisible();
  } finally {
    await client.close();
  }

  await expect
    .poll(async () =>
      (
        await request.post(parsed.mcpServers.draftroom.url, {
          headers: {
            ...parsed.mcpServers.draftroom.headers,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
        })
      ).status(),
    )
    .toBe(401);
});

test("setup copy reports clipboard denial without disconnecting or leaking credentials", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: () => Promise.reject(new Error("Clipboard denied")),
      },
      configurable: true,
    });
  });

  await button(page, "MCP connection").click();
  await button(page, "Enable MCP").click();
  await button(page, "Copy setup").click();
  await expect(page.getByText("Could not copy client setup.")).toBeVisible();
  await expect(page.locator(".mcp-peer")).toHaveText("Waiting for client to connect…");
  await expect(page.locator(".mcp-snippet")).toContainText("Bearer <token>");
});

test("shows one-click VS Code and Cursor install links beside the snippet without leaking the session token", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await button(page, "MCP connection").click();

  const clientSelect = page.getByLabel("MCP client");
  const installLink = page.locator(".mcp-install-link");
  await expect(installLink).toHaveCount(0);

  await button(page, "Enable MCP").click();
  await button(page, "Copy token").click();
  const liveToken = await page.evaluate(() => navigator.clipboard.readText());
  await page.evaluate(() => navigator.clipboard.writeText(""));
  expect(liveToken.length).toBeGreaterThan(10);

  await clientSelect.selectOption("vscode");
  await expect(installLink).toHaveText("Install in VS Code");
  const vscodeHref = (await installLink.getAttribute("href")) ?? "";
  expect(vscodeHref.startsWith("vscode:mcp/install?")).toBe(true);
  expect(vscodeHref).not.toContain(liveToken);

  const vscodeJson = Schema.decodeSync(
    Schema.fromJsonString(
      Schema.Struct({
        name: Schema.String,
        type: Schema.String,
        url: Schema.String,
        headers: Schema.Struct({ Authorization: Schema.String }),
      }),
    ),
  )(decodeURIComponent(vscodeHref.slice("vscode:mcp/install?".length)));

  expect(vscodeJson.name).toBe("draftroom");
  expect(vscodeJson.type).toBe("http");
  expect(vscodeJson.headers.Authorization).toBe("Bearer <token>");
  await page.screenshot({ path: "test-results/p8-mcp-vscode-install-link.png" });

  await clientSelect.selectOption("cursor");
  await expect(installLink).toHaveText("Install in Cursor");
  const cursorHref = (await installLink.getAttribute("href")) ?? "";
  expect(cursorHref.startsWith("cursor://anysphere.cursor-deeplink/mcp/install?")).toBe(true);
  expect(cursorHref).not.toContain(liveToken);

  const cursorParsed = new URL(cursorHref);
  expect(cursorParsed.searchParams.get("name")).toBe("draftroom");

  const decodedCursor = Schema.decodeSync(
    Schema.fromJsonString(
      Schema.Struct({
        url: Schema.String,
        headers: Schema.Struct({ Authorization: Schema.String }),
      }),
    ),
  )(Buffer.from(cursorParsed.searchParams.get("config") ?? "", "base64").toString("utf8"));

  expect(decodedCursor.headers.Authorization).toBe("Bearer <token>");

  await clientSelect.selectOption("codex");
  await expect(installLink).toHaveCount(0);
  await clientSelect.selectOption("http");
  await expect(installLink).toHaveCount(0);
});
