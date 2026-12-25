import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { LayerId, newLayer, typographyOf } from "@draftroom/core";
import { button, invoke } from "./mcp-client.ts";
import { launchDesktop } from "./electron-launch.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

type TestHarness = {
  readonly queueOpen: (path: string | null) => void;
  readonly queueSave: (
    selection: string | { readonly path: string; readonly overwrite: boolean } | null,
  ) => void;
  readonly queueConfirm: (answer: boolean) => void;
  readonly queueUnsavedClose: (choice: "save" | "discard" | "cancel") => void;
  readonly externalUrls: () => readonly string[];
};

declare global {
  var draftroomTestHarness: TestHarness | undefined;
}

async function queueOpen(electronApp: ElectronApplication, path: string | null) {
  await electronApp.evaluate((_electron, nextPath) => {
    globalThis.draftroomTestHarness?.queueOpen(nextPath);
  }, path);
}

async function queueSave(
  electronApp: ElectronApplication,
  selection: string | { readonly path: string; readonly overwrite: boolean } | null,
) {
  await electronApp.evaluate((_electron, nextSelection) => {
    globalThis.draftroomTestHarness?.queueSave(nextSelection);
  }, selection);
}

async function queueConfirm(electronApp: ElectronApplication, answer: boolean) {
  await electronApp.evaluate((_electron, nextAnswer) => {
    globalThis.draftroomTestHarness?.queueConfirm(nextAnswer);
  }, answer);
}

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

test("Electron desktop opens, saves, watches conflicts, loads local fonts and serves live MCP via injected dialogs", async () => {
  const info = test.info();
  const profile = info.outputPath("profile");
  await mkdir(profile, { recursive: true });

  const file = info.outputPath("Mill.draftroom");
  const copy = info.outputPath("Proof.draftroom");
  const layer = newLayer(LayerId.make("sign"), "Text", { x: 0, y: 0, width: 240, height: 64 });

  const source = (name: string) =>
    JSON.stringify({
      version: 1,
      name,
      layers: [
        {
          ...layer,
          name: "Sign",
          fontSize: 30,
          text: "Mill WWW iii",
          widthSizing: { mode: "hug", min: null, max: null },
          typography: { ...typographyOf(layer), family: "local:Absent Mill Type" },
        },
      ],
    });

  await writeFile(file, source("Mill"));

  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });
  const errors: string[] = [];

  try {
    const page = await electronApp.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message));

    const menu = page.getByLabel("Draftroom menu");
    await expect(menu).toBeEnabled();

    // Verify sandbox, context isolation, and preload bridge.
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

    // External window.open routes to OS browser handler; dangerous schemes are blocked.
    const appUrl = page.url();
    expect(appUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#[-a-f0-9]+$/);

    await page.evaluate(() => {
      window.open("https://example.com/docs", "_blank");
      window.open("file:///etc/passwd", "_blank");
    });

    const openedExternals = await electronApp.evaluate(
      () => globalThis.draftroomTestHarness?.externalUrls() ?? [],
    );

    expect(openedExternals).toEqual(["https://example.com/docs"]);
    expect(electronApp.windows().length).toBe(1);
    expect(page.url()).toBe(appUrl);

    // Open via native dialog interface (canceled first, then real file).
    const name = page.getByLabel("Document name");
    const status = page.locator("header .status");
    const initialName = await name.inputValue();

    await queueOpen(electronApp, null);
    await button(page, "Open document").click();
    await expect(name).toHaveValue(initialName);

    await queueOpen(electronApp, file);
    await button(page, "Open document").click();
    await expect(name).toHaveValue("Mill");
    await expect(page.getByText(/Missing font/)).toBeVisible();

    // Select an installed local font served from the loopback host.
    await button(page, "Sign").click();
    const type = page.getByLabel("Font family", { exact: true });
    const text = page.locator('[data-id="sign"]');
    const width = await text.evaluate((node) => node.getBoundingClientRect().width);

    const local = await type.locator('option[value^="local:"]').evaluateAll((options) => {
      const names = options.flatMap((option) =>
        option instanceof HTMLOptionElement && option.label.endsWith("· Local")
          ? [option.value]
          : [],
      );

      return (
        names.find((item) => /Liberation Mono|DejaVu Sans Mono|Courier New/.test(item)) ?? names[0]
      );
    });

    if (local === undefined) throw new Error("No installed test font");

    const origin = new URL(page.url()).origin;

    const font = page.waitForResponse(
      (response) => response.url().startsWith(origin + "/fonts/") && response.ok(),
    );

    await type.selectOption(local);
    await font;
    await page.evaluate(async () => document.fonts.ready.then(() => true));
    await expect(page.getByText(/Missing font/)).toHaveCount(0);
    expect(await text.evaluate((node) => node.getBoundingClientRect().width)).not.toBe(width);
    await expect(status).toHaveText("Unsaved changes");

    // Save As via native dialog interface (without .draftroom suffix -> normalized automatically).
    await queueSave(electronApp, copy.replace(/\.draftroom$/, ""));
    await menu.selectOption("Save As");
    await expect(status).toHaveText("Saved");
    expect(await readFile(copy, "utf8")).toContain(local);
    expect(await readFile(file, "utf8")).toBe(source("Mill"));

    // Verify IPC command dispatch and Undo/Redo.
    await page.evaluate(async () => {
      await window.draftroomDesktop?.sendCommand("Zoom Reset");
    });
    await expect(button(page, "Actual size")).toHaveText("100%");
    await menu.selectOption("Zoom In");
    await expect(button(page, "Actual size")).toHaveText("125%");
    await menu.selectOption("Zoom Out");
    await expect(button(page, "Actual size")).toHaveText("100%");

    await name.fill("Mine");
    await name.press("Enter");
    await menu.selectOption("Undo");
    await expect(name).toHaveValue("Mill");
    await menu.selectOption("Redo");
    await expect(name).toHaveValue("Mine");

    // External change conflict: Keep mine, then Save, then another change -> Reload.
    await writeFile(copy, source("Outside"));
    await expect(button(page, "Keep mine")).toBeVisible();
    await button(page, "Keep mine").click();
    await expect(button(page, "Keep mine")).toHaveCount(0);
    await expect(name).toHaveValue("Mine");
    expect(await readFile(copy, "utf8")).toBe(source("Outside"));

    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Saved");
    expect(await readFile(copy, "utf8")).toContain('"Mine"');

    await writeFile(copy, source("Revised"));
    await button(page, "Reload").click();
    await expect(name).toHaveValue("Revised");

    // New document, then reopen from recents.
    await menu.selectOption("New");
    await expect(name).toHaveValue("Untitled");
    await menu.selectOption(copy);
    await expect(name).toHaveValue("Revised");

    // Overwrite confirmation when saving over another existing file with overwrite: false.
    await queueSave(electronApp, { path: file, overwrite: false });
    await queueConfirm(electronApp, false);
    await menu.selectOption("Save As");
    await expect(name).toHaveValue("Revised");
    expect(await readFile(file, "utf8")).toBe(source("Mill"));

    // Live MCP edit in the Electron window.
    const client = await connectMcp(electronApp, page);

    try {
      expect(await invoke(client, "get_basic_info")).toMatchObject({
        document: { name: "Revised" },
      });
      await invoke(client, "set_text_content", {
        updates: [{ nodeId: "sign", html: "Live lettering" }],
      });
      await expect(text.locator(".copy")).toHaveText("Live lettering");
    } finally {
      await client.close();
    }

    // Unsaved discard confirmation via injected dialog provider.
    await expect(status).toHaveText("Unsaved changes");
    await queueConfirm(electronApp, false);
    await menu.selectOption("New");
    await expect(name).toHaveValue("Revised");

    await queueConfirm(electronApp, true);
    await menu.selectOption("New");
    await expect(name).toHaveValue("Untitled");

    expect(errors).toEqual([]);
  } finally {
    await electronApp.close();
  }
});

test("Production Electron entrypoint boots and shuts down cleanly", async () => {
  const info = test.info();
  const profile = info.outputPath("prod-profile");
  await mkdir(profile, { recursive: true });

  const electronApp = await launchDesktop({ profileDir: profile });

  try {
    const page = await electronApp.firstWindow();
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
  } finally {
    await electronApp.close();
  }
});
