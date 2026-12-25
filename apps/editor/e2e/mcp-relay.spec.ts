import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { LayerId, newLayer, typographyOf } from "@draftroom/core";
import { launchDesktop } from "./electron-launch.ts";
import { button } from "./mcp-client.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

const relayBundle = resolve(import.meta.dirname, "../../desktop/dist/mcp-relay.mjs");

const cloudLogsDir = resolve(import.meta.dirname, "../../../cloud-logs");

async function saveScreenshot(page: Page, name: string, fallbackPath: string) {
  await page.screenshot({ path: fallbackPath });

  if (existsSync(cloudLogsDir)) {
    const outDir = join(cloudLogsDir, "mcp-relay-screenshots");
    await mkdir(outDir, { recursive: true });
    await page.screenshot({ path: join(outDir, name) });
  }
}

async function firstEditorPage(electronApp: ElectronApplication): Promise<Page> {
  let found: Page | undefined;

  await expect
    .poll(() => {
      found = electronApp
        .windows()
        .find((page) => !page.isClosed() && page.url().includes("?tab="));

      return found !== undefined;
    })
    .toBe(true);

  if (found === undefined) throw new Error("Expected Electron editor page");

  return found;
}

function makeDoc(name: string, text = "Relay Demo Copy") {
  const layer = newLayer(LayerId.make("sign"), "Text", { x: 40, y: 40, width: 320, height: 64 });

  return JSON.stringify({
    version: 1,
    name,
    layers: [
      {
        ...layer,
        name: "Sign",
        fontSize: 28,
        text,
        widthSizing: { mode: "hug", min: null, max: null },
        typography: { ...typographyOf(layer) },
      },
    ],
  });
}

async function connectStdioClient(options: {
  readonly command: string;
  readonly args: readonly string[];
  readonly name: string;
  readonly version: string;
  readonly env: Readonly<Record<string, string>>;
}) {
  const transport = new StdioClientTransport({
    command: options.command,
    args: [...options.args],
    env: { ...options.env },
    stderr: "pipe",
    maxBufferSize: 64 * 1024 * 1024,
  });

  const client = new Client({ name: options.name, version: options.version });
  let listChanged = 0;

  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    listChanged += 1;
  });

  await client.connect(transport);

  return {
    client,
    listChanged: () => listChanged,
    close: async () => {
      await client.close();
      await transport.close();
    },
  };
}

function fakeHomeEnv(fakeHome: string, port: number) {
  return {
    HOME: fakeHome,
    XDG_CONFIG_HOME: join(fakeHome, ".config"),
    CODEX_HOME: join(fakeHome, ".codex"),
    COPILOT_HOME: join(fakeHome, ".copilot"),
    DRAFTROOM_PORT: String(port),
  };
}

test("stdio relay connects over real pipes through closed, open, approved read/edit, screenshot, second agent, close, and reopen in Electron", async () => {
  const info = test.info();
  const profile = info.outputPath("relay profile with spaces");
  const fakeHome = info.outputPath("fake home");
  await mkdir(profile, { recursive: true });
  await mkdir(fakeHome, { recursive: true });

  const docPath = info.outputPath("RelayDemo.draftroom");
  await writeFile(docPath, makeDoc("Relay Demo"));

  const agentOne = await connectStdioClient({
    command: process.execPath,
    args: [relayBundle, "mcp"],
    name: "e2e-agent-one",
    version: "1.0",
    env: {
      PATH: process.env.PATH ?? "",
      DRAFTROOM_PROFILE: profile,
    },
  });

  let appFirst: ElectronApplication | undefined;
  let appSecond: ElectronApplication | undefined;
  let agentTwo: Awaited<ReturnType<typeof connectStdioClient>> | undefined;

  try {
    // 1. App closed: tools/list and instructions work; tool call tells agent to ask user to open Draftroom.
    expect(agentOne.client.getInstructions() ?? "").toContain("Draftroom");
    const closedTools = await agentOne.client.listTools();
    expect(closedTools.tools.some((tool) => tool.name === "get_basic_info")).toBe(true);
    expect(closedTools.tools.some((tool) => tool.name === "set_text_content")).toBe(false);

    const whileClosed = await agentOne.client.callTool({ name: "get_basic_info", arguments: {} });
    expect(whileClosed.isError).toBe(true);
    expect(whileClosed.structuredContent).toMatchObject({ code: "AppNotRunning" });

    // 2. Launch real Electron app on port 42791 with isolated profile & fake home.
    appFirst = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraArgs: [docPath],
      extraEnv: fakeHomeEnv(fakeHome, 42791),
    });

    const page = await firstEditorPage(appFirst);
    await expect(page.getByText("Relay Demo Copy")).toBeVisible();

    const installedCli = join(profile, "bin", "draftroom");
    expect(existsSync(installedCli)).toBe(true);

    // 3. Open MCP panel and confirm agentOne is listed as Pending approval.
    await expect(button(page, "MCP connection")).toHaveAttribute("data-relay-pending", "true");
    await button(page, "MCP connection").click();
    await expect(page.getByText("e2e-agent-one 1.0")).toBeVisible();
    await expect(page.getByText("Pending approval")).toBeVisible();

    await saveScreenshot(page, "relay-pending.png", info.outputPath("relay-pending.png"));

    // Unapproved calls are rejected before user clicks Approve.
    const unapproved = await agentOne.client.callTool({ name: "get_basic_info", arguments: {} });
    expect(unapproved.isError).toBe(true);
    expect(unapproved.structuredContent).toMatchObject({ code: "ApprovalRequired" });

    // 4. Approve read-only: reads work, edits remain blocked.
    await page.getByRole("button", { name: "Approve read-only for e2e-agent-one" }).click();
    await expect(page.getByText("Read-only", { exact: true }).first()).toBeVisible();

    const basicInfo = await agentOne.client.callTool({ name: "get_basic_info", arguments: {} });
    expect(basicInfo.isError).toBe(false);
    expect(JSON.stringify(basicInfo.structuredContent)).toContain("Relay Demo");

    const blockedEdit = await agentOne.client.callTool({
      name: "set_text_content",
      arguments: { updates: [{ nodeId: "sign", html: "Blocked" }] },
    });

    expect(blockedEdit.isError).toBe(true);
    expect(blockedEdit.structuredContent).toMatchObject({ code: "EditApprovalRequired" });

    // 5. Grant file-scoped edit access -> tools/list_changed fires -> live edit + PNG screenshot succeed.
    const changesBefore = agentOne.listChanged();
    await page.getByRole("button", { name: "Allow edits for e2e-agent-one" }).click();
    await expect.poll(() => agentOne.listChanged()).toBeGreaterThan(changesBefore);

    const editableTools = await agentOne.client.listTools();
    expect(editableTools.tools.some((tool) => tool.name === "set_text_content")).toBe(true);

    const editResult = await agentOne.client.callTool({
      name: "set_text_content",
      arguments: { updates: [{ nodeId: "sign", html: "Updated via Stdio Relay" }] },
    });

    expect(editResult.isError).toBe(false);
    await expect(page.getByText("Updated via Stdio Relay")).toBeVisible();

    const shot = await agentOne.client.callTool({
      name: "get_screenshot",
      arguments: { nodeId: "sign", scale: 2 },
    });

    expect(shot.isError).toBe(false);
    expect(JSON.stringify(shot.content)).toContain("image/png");

    // 6. Connect a second agent using the installed `<profile with spaces>/bin/draftroom` launcher.
    agentTwo = await connectStdioClient({
      command: installedCli,
      args: ["mcp"],
      name: "e2e-agent-two",
      version: "2.0",
      env: { PATH: "/usr/bin:/bin" },
    });

    await expect(page.getByText("e2e-agent-two 2.0")).toBeVisible();
    await saveScreenshot(page, "relay-editing.png", info.outputPath("relay-editing.png"));

    const secondDenied = await agentTwo.client.callTool({
      name: "get_basic_info",
      arguments: {},
    });

    expect(secondDenied.isError).toBe(true);
    expect(secondDenied.structuredContent).toMatchObject({ code: "ApprovalRequired" });

    // Close second agent and verify it disappears from the panel cleanly.
    await agentTwo.close();
    agentTwo = undefined;
    await expect(page.getByText("e2e-agent-two 2.0")).toBeHidden();

    // 7. Close Electron (discard unsaved edit via test harness) and confirm AppNotRunning without hang.
    await appFirst.evaluate(() => {
      globalThis.draftroomTestHarness?.queueUnsavedClose("discard");
    });
    await appFirst.close();
    appFirst = undefined;

    await expect
      .poll(async () => {
        const res = await agentOne.client.callTool({ name: "get_basic_info", arguments: {} });

        return res.structuredContent;
      })
      .toMatchObject({ code: "AppNotRunning" });

    // 8. Reopen Electron on a DIFFERENT port (42792) -> agentOne reconnects in read-only automatically.
    appSecond = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraArgs: [docPath],
      extraEnv: fakeHomeEnv(fakeHome, 42792),
    });

    const reopenedPage = await firstEditorPage(appSecond);
    await expect(reopenedPage.getByText("Relay Demo Copy")).toBeVisible();

    await expect
      .poll(async () => {
        const res = await agentOne.client.callTool({ name: "get_basic_info", arguments: {} });

        return res.isError === true ? "err" : JSON.stringify(res.structuredContent);
      })
      .toContain("Relay Demo");

    // Edits still require fresh per-file approval after reopening.
    const editAfterReopen = await agentOne.client.callTool({
      name: "set_text_content",
      arguments: { updates: [{ nodeId: "sign", html: "Must Not Auto Edit" }] },
    });

    expect(editAfterReopen.isError).toBe(true);
    expect(editAfterReopen.structuredContent).toMatchObject({ code: "EditApprovalRequired" });
  } finally {
    await agentTwo?.close().catch(() => undefined);
    await agentOne.close().catch(() => undefined);
    await appFirst?.close().catch(() => undefined);
    await appSecond?.close().catch(() => undefined);
  }
});

test("desktop MCP panel confirms, backs up, preserves comments, refuses corrupt configs, and removes entries in a temporary home", async () => {
  const info = test.info();
  const profile = info.outputPath("setup profile with spaces");
  const fakeHome = info.outputPath("fake agent home");
  await mkdir(profile, { recursive: true });
  await mkdir(join(fakeHome, ".cursor"), { recursive: true });
  await mkdir(join(fakeHome, ".codex"), { recursive: true });

  const cursorPath = join(fakeHome, ".cursor", "mcp.json");

  const originalCursor = [
    "{",
    "  // Keep my Cursor comment",
    '  "mcpServers": {',
    '    "other": { "command": "echo", "args": ["hi"] }',
    "  }",
    "}",
    "",
  ].join("\n");

  await writeFile(cursorPath, originalCursor);

  const codexPath = join(fakeHome, ".codex", "config.toml");

  const originalCodex = [
    "# Keep my Codex comment",
    "[mcp_servers.docs]",
    'url = "https://developers.openai.com/mcp"',
    "",
  ].join("\n");

  await writeFile(codexPath, originalCodex);

  const corruptClaudePath = join(fakeHome, ".claude.json");
  const corruptClaude = "{ broken json";
  await writeFile(corruptClaudePath, corruptClaude);

  const electronApp = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraEnv: fakeHomeEnv(fakeHome, 42793),
  });

  try {
    const page = await firstEditorPage(electronApp);
    await button(page, "MCP connection").click();

    // Corrupt Claude Code config is reported and refused without modifying it.
    await expect(page.getByText(/Unreadable config/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Add to Claude Code" })).toBeDisabled();
    expect(await readFile(corruptClaudePath, "utf8")).toBe(corruptClaude);

    // Clicking "Add to Cursor" shows preview with exact file path and snippet without writing yet.
    await page.getByRole("button", { name: "Add to Cursor" }).click();
    const confirmRegion = page.getByRole("region", { name: "Confirm agent setup" });
    await expect(confirmRegion).toBeVisible();
    await expect(confirmRegion).toContainText(cursorPath);
    await expect(confirmRegion).toContainText("backup copy will be saved");
    expect(await readFile(cursorPath, "utf8")).toBe(originalCursor);

    await saveScreenshot(
      page,
      "relay-confirm-cursor.png",
      info.outputPath("relay-confirm-cursor.png"),
    );

    // Confirming writes Cursor config, preserves comments, and saves a backup copy.
    await confirmRegion.getByRole("button", { name: "Confirm & write" }).click();
    await expect(confirmRegion).toBeHidden();

    const updatedCursor = await readFile(cursorPath, "utf8");
    expect(updatedCursor).toContain("// Keep my Cursor comment");
    expect(updatedCursor).toContain('"other"');
    expect(updatedCursor).toContain('"draftroom"');
    expect(updatedCursor).toContain(join(profile, "bin", "draftroom"));

    const cursorDirFiles = await readdir(dirname(cursorPath));
    const cursorBackup = cursorDirFiles.find((name) => name.includes(".draftroom-backup-"));
    expect(cursorBackup).toBeDefined();
    expect(await readFile(join(dirname(cursorPath), cursorBackup ?? ""), "utf8")).toBe(
      originalCursor,
    );

    // Remove Cursor entry with confirmation and verify comments + other server remain intact.
    const cursorRow = page.locator(".mcp-agent-item", { hasText: "Cursor" });
    await cursorRow.getByRole("button", { name: "Remove" }).click();
    await expect(confirmRegion).toContainText("Remove Draftroom from Cursor?");
    await confirmRegion.getByRole("button", { name: "Confirm & remove" }).click();
    await expect(confirmRegion).toBeHidden();

    const afterRemoveCursor = await readFile(cursorPath, "utf8");
    expect(afterRemoveCursor).toContain("// Keep my Cursor comment");
    expect(afterRemoveCursor).toContain('"other"');
    expect(afterRemoveCursor).not.toContain('"draftroom"');

    // Add to Codex (TOML) with confirmation and verify comment preservation.
    await page.getByRole("button", { name: "Add to Codex" }).click();
    await expect(confirmRegion).toContainText(codexPath);
    await confirmRegion.getByRole("button", { name: "Confirm & write" }).click();
    await expect(confirmRegion).toBeHidden();

    const updatedCodex = await readFile(codexPath, "utf8");
    expect(updatedCodex).toContain("# Keep my Codex comment");
    expect(updatedCodex).toContain("[mcp_servers.docs]");
    expect(updatedCodex).toContain("[mcp_servers.draftroom]");

    // Copy command copies the quoted CLI command to clipboard.
    await page.getByRole("button", { name: "Copy command" }).click();
    await expect(page.getByText(/CLI command copied/i)).toBeVisible();
    const copiedCommand = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
    expect(copiedCommand).toContain(join(profile, "bin", "draftroom"));
    expect(copiedCommand).toContain("mcp");
  } finally {
    await electronApp.close().catch(() => undefined);
  }
});
