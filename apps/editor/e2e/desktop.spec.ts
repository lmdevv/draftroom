import { mkdir } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { button, invoke } from "./mcp-client.ts";
import { launchDesktop } from "./electron-launch.ts";

async function connectMcp(electronApp: ElectronApplication, page: Page) {
  await button(page, "MCP connection").click();
  await page.getByLabel("Allow edits to this file").check();
  await button(page, "Enable editing").click();
  await button(page, "Copy token").click();
  await expect(page.getByText(/token copied/i)).toBeVisible();

  const token = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
  await electronApp.evaluate(({ clipboard }) => clipboard.writeText(""));
  const authorization = "Bearer " + token;

  expect(authorization).toMatch(/^Bearer [-a-f0-9]{36}$/);

  const client = new Client({ name: "desktop-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", page.url()), {
      requestInit: { headers: { authorization } },
    }),
  );

  return client;
}

test("Electron shell enforces sandbox/preload boundaries, runs local fonts, IPC commands, MCP and shuts down cleanly", async () => {
  const info = test.info();
  const profile = info.outputPath("profile");
  await mkdir(profile, { recursive: true });

  const electronApp = await launchDesktop({ profileDir: profile });
  const errors: string[] = [];

  try {
    const page = await electronApp.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message));

    const menu = page.getByLabel("Draftroom menu");
    await expect(menu).toBeEnabled();

    // Verify Electron security settings in the renderer.
    const security = await page.evaluate(() => ({
      hasRequire: "require" in globalThis,
      hasProcess: "process" in globalThis,
      hasBuffer: "Buffer" in globalThis,
      hasPreload:
        window.draftroomDesktop !== undefined && window.draftroomDesktop.platform.length > 0,
    }));

    expect(security).toEqual({
      hasRequire: false,
      hasProcess: false,
      hasBuffer: false,
      hasPreload: true,
    });

    // Verify navigation and window.open cannot leave the app origin or spawn popups.
    const appUrl = page.url();
    expect(appUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#[-a-f0-9]+$/);
    const popupCountBefore = electronApp.windows().length;

    await page.evaluate(() => {
      window.open("file:///etc/passwd", "_blank");
      window.open("javascript:void(0)", "_blank");
    });

    expect(electronApp.windows().length).toBe(popupCountBefore);
    expect(page.url()).toBe(appUrl);

    // Verify openExternal IPC rejects non-web schemes without invoking OS browser.
    const blockedExternal = await page.evaluate(async () => ({
      file: await window.draftroomDesktop?.openExternal("file:///etc/passwd"),
      sameOrigin: await window.draftroomDesktop?.openExternal(location.origin + "/"),
    }));

    expect(blockedExternal).toEqual({ file: false, sameOrigin: false });

    // Verify IPC command dispatch through the preload bridge.
    await expect(button(page, "Actual size")).toHaveText("100%");
    await page.evaluate(async () => {
      await window.draftroomDesktop?.sendCommand("Zoom In");
    });
    await expect(button(page, "Actual size")).toHaveText("125%");
    await page.evaluate(async () => {
      await window.draftroomDesktop?.sendCommand("Zoom Reset");
    });
    await expect(button(page, "Actual size")).toHaveText("100%");

    // Verify Undo/Redo and document editing inside the Electron shell.
    const name = page.getByLabel("Document name");
    const originalName = await name.inputValue();
    await name.fill("Electron Draft");
    await name.press("Enter");
    await expect(name).toHaveValue("Electron Draft");
    await menu.selectOption("Undo");
    await expect(name).toHaveValue(originalName);
    await menu.selectOption("Redo");
    await expect(name).toHaveValue("Electron Draft");

    // Verify local font catalog is served offline from the loopback host.
    const textLayer = page.locator('[data-kind="Text"]').first();
    await textLayer.click();
    const familySelect = page.getByLabel("Font family", { exact: true });
    const localCount = await familySelect.locator('option[value^="local:"]').count();
    expect(localCount).toBeGreaterThan(0);

    // Verify live MCP edits against the Electron window.
    const client = await connectMcp(electronApp, page);

    try {
      expect(await invoke(client, "get_basic_info")).toMatchObject({
        document: { name: "Electron Draft" },
      });
    } finally {
      await client.close();
    }

    expect(errors).toEqual([]);
  } finally {
    await electronApp.close();
  }
});
