import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { LayerId, newLayer, typographyOf } from "@draftroom/core";
import { PDFDocument } from "pdf-lib";
import { button, invoke } from "./mcp-client.ts";
import { launchDesktop } from "./electron-launch.ts";
import { decodeMcpPdfResponse } from "./pdf-schema.ts";
import { collectPageImages, extractPdfText, inspectPdfInfo } from "./pdf-verify.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

type ContextMenuSnapshotItem = {
  readonly label: string;
  readonly enabled: boolean;
};

type TestHarness = {
  readonly queueOpen: (path: string | null) => void;
  readonly queueSave: (
    selection: string | { readonly path: string; readonly overwrite: boolean } | null,
  ) => void;
  readonly queueConfirm: (answer: boolean) => void;
  readonly queueUnsavedClose: (choice: "save" | "discard" | "cancel") => void;
  readonly externalUrls: () => readonly string[];
  readonly lastContextMenu: () => readonly ContextMenuSnapshotItem[];
  readonly clickContextMenu: (label: string) => boolean;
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

async function queueUnsavedClose(
  electronApp: ElectronApplication,
  choice: "save" | "discard" | "cancel",
) {
  await electronApp.evaluate((_electron, nextChoice) => {
    globalThis.draftroomTestHarness?.queueUnsavedClose(nextChoice);
  }, choice);
}

async function waitForPageMatching(
  electronApp: ElectronApplication,
  predicate: (page: Page) => boolean,
): Promise<Page> {
  let found: Page | undefined;

  await expect
    .poll(() => {
      found = electronApp.windows().find(predicate);

      return found !== undefined;
    })
    .toBe(true);

  if (found === undefined) throw new Error("Expected matching Electron page");

  return found;
}

function shellPages(electronApp: ElectronApplication): readonly Page[] {
  return electronApp.windows().filter((page) => page.url().includes("/shell#"));
}

function editorPages(electronApp: ElectronApplication): readonly Page[] {
  return electronApp.windows().filter((page) => page.url().includes("?tab="));
}

async function firstEditorPage(electronApp: ElectronApplication): Promise<Page> {
  return await waitForPageMatching(electronApp, (page) => page.url().includes("?tab="));
}

async function firstShellPage(electronApp: ElectronApplication): Promise<Page> {
  return await waitForPageMatching(electronApp, (page) => page.url().includes("/shell#"));
}

async function editorPageForTab(electronApp: ElectronApplication, tabId: string): Promise<Page> {
  return await waitForPageMatching(electronApp, (page) => page.url().includes("?tab=" + tabId));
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

function makeDoc(name: string, text = "Mill WWW iii", family = "local:Absent Mill Type") {
  const layer = newLayer(LayerId.make("sign"), "Text", { x: 0, y: 0, width: 240, height: 64 });

  return JSON.stringify({
    version: 1,
    name,
    layers: [
      {
        ...layer,
        name: "Sign",
        fontSize: 30,
        text,
        widthSizing: { mode: "hug", min: null, max: null },
        typography: { ...typographyOf(layer), family },
      },
    ],
  });
}

test("Electron desktop opens, saves, watches conflicts, loads local fonts and serves live MCP via injected dialogs", async () => {
  const info = test.info();
  const profile = info.outputPath("profile");
  await mkdir(profile, { recursive: true });

  const file = info.outputPath("Mill.draftroom");
  const copy = info.outputPath("Proof.draftroom");
  await writeFile(file, makeDoc("Mill"));

  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });
  const errors: string[] = [];

  try {
    const page = await firstEditorPage(electronApp);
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
    expect(appUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?tab=[-a-f0-9]+#[-a-f0-9]+$/);
    const windowCountBefore = electronApp.windows().length;

    await page.evaluate(() => {
      window.open("https://example.com/docs", "_blank");
      window.open("file:///etc/passwd", "_blank");
    });

    const openedExternals = await electronApp.evaluate(
      () => globalThis.draftroomTestHarness?.externalUrls() ?? [],
    );

    expect(openedExternals).toEqual(["https://example.com/docs"]);
    expect(electronApp.windows().length).toBe(windowCountBefore);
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
    expect(await readFile(file, "utf8")).toBe(makeDoc("Mill"));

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
    await writeFile(copy, makeDoc("Outside"));
    await expect(button(page, "Keep mine")).toBeVisible();
    await button(page, "Keep mine").click();
    await expect(button(page, "Keep mine")).toHaveCount(0);
    await expect(name).toHaveValue("Mine");
    expect(await readFile(copy, "utf8")).toBe(makeDoc("Outside"));

    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Saved");
    expect(await readFile(copy, "utf8")).toContain('"Mine"');

    await writeFile(copy, makeDoc("Revised"));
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
    expect(await readFile(file, "utf8")).toBe(makeDoc("Mill"));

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

test("Tabs, windows, menus, shortcuts, context menu, drag reorder, unsaved close, background MCP edit and bounds restore", async () => {
  const info = test.info();
  const profile = info.outputPath("tabs-profile");
  await mkdir(profile, { recursive: true });

  const fileA = info.outputPath("Alpha.draftroom");
  const fileB = info.outputPath("Beta.draftroom");
  await writeFile(fileA, makeDoc("Alpha", "Alpha Copy", "Inter Variable"));
  await writeFile(fileB, makeDoc("Beta", "Beta Copy", "Inter Variable"));

  let savedWidth = 0;
  let savedHeight = 0;

  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const tab1 = await firstEditorPage(electronApp);
    await expect(tab1.getByLabel("Draftroom menu")).toBeEnabled();

    // Native application menu has File, Edit, View, Window, Help.
    const menuLabels = await electronApp.evaluate(({ Menu }) =>
      (Menu.getApplicationMenu()?.items ?? []).map((item) => item.label),
    );

    expect(menuLabels).toEqual(expect.arrayContaining(["File", "Edit", "View", "Window", "Help"]));

    // Open Alpha in Tab 1.
    await queueOpen(electronApp, fileA);
    await button(tab1, "Open document").click();
    await expect(tab1.getByLabel("Document name")).toHaveValue("Alpha");
    await expect(shell.locator('[role="tab"]')).toHaveCount(1);
    await expect(shell.locator('[role="tab"]').first()).toContainText("Alpha");

    // Enable MCP editing on Tab 1 before switching it into the background.
    const mcpAlpha = await connectMcp(electronApp, tab1);

    try {
      // New Tab via CmdOrCtrl+T, open Beta in Tab 2.
      await tab1.keyboard.press("Control+t");
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);
      const tab2Id = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

      if (tab2Id === null) throw new Error("Missing second tab ID");
      const tab2 = await editorPageForTab(electronApp, tab2Id);
      await expect(tab2.getByLabel("Draftroom menu")).toBeEnabled();

      await queueOpen(electronApp, fileB);
      await button(tab2, "Open document").click();
      await expect(tab2.getByLabel("Document name")).toHaveValue("Beta");
      await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("aria-selected", "true");

      // Edit background Tab 1 via MCP while Tab 2 remains active!
      await invoke(mcpAlpha, "set_text_content", {
        updates: [{ nodeId: "sign", html: "Edited in background" }],
      });
      await expect(tab1.locator('[data-id="sign"] .copy')).toHaveText("Edited in background");
      await expect(shell.locator('[role="tab"]').nth(0)).toHaveAttribute("data-dirty", "true");
      await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("aria-selected", "true");

      // Save Tab 1 via MCP test flow later — first test keyboard tab navigation!
      await tab2.keyboard.press("Control+Shift+Tab");
      await expect(shell.locator('[role="tab"]').nth(0)).toHaveAttribute("aria-selected", "true");

      await tab1.keyboard.press("Control+Tab");
      await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("aria-selected", "true");

      await tab2.keyboard.press("Control+Alt+ArrowLeft");
      await expect(shell.locator('[role="tab"]').nth(0)).toHaveAttribute("aria-selected", "true");

      await tab1.keyboard.press("Control+9");
      await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("aria-selected", "true");

      // Dashboard shortcut CmdOrCtrl+Shift+D opens Dashboard modal in active tab.
      await tab2.keyboard.press("Control+Shift+D");
      await expect(tab2.locator("dialog[open]")).toBeVisible();
      await tab2.keyboard.press("Escape");
      await expect(tab2.locator("dialog[open]")).toHaveCount(0);

      // CmdOrCtrl+R renames when a layer is selected (must NOT reload the tab!).
      await button(tab2, "Sign").click();
      await tab2.evaluate(() => {
        Object.defineProperty(window, "__stayAlive", { value: true, configurable: true });
      });
      await tab2.keyboard.press("Control+r");
      await expect(tab2.getByLabel("Layer name")).toBeFocused();
      expect(await tab2.evaluate(() => "__stayAlive" in window)).toBe(true);

      // CmdOrCtrl+Shift+R also stays in the editor (paste-to-replace) while a layer is selected.
      await tab2.keyboard.press("Escape");
      await tab2.keyboard.press("Control+Shift+R");
      expect(await tab2.evaluate(() => "__stayAlive" in window)).toBe(true);

      // Deselecting layer lets CmdOrCtrl+R reload the tab and CmdOrCtrl+Shift+R force reload.
      await tab2.keyboard.press("Escape");
      const reloaded = tab2.waitForEvent("load");
      await tab2.keyboard.press("Control+r");
      await reloaded;
      await expect(tab2.getByLabel("Draftroom menu")).toBeEnabled();
      expect(await tab2.evaluate(() => "__stayAlive" in window)).toBe(false);

      await tab2.evaluate(() => {
        Object.defineProperty(window, "__stayAliveForce", { value: true, configurable: true });
      });
      const forceReloaded = tab2.waitForEvent("load");
      await tab2.keyboard.press("Control+Shift+R");
      await forceReloaded;
      await expect(tab2.getByLabel("Draftroom menu")).toBeEnabled();
      expect(await tab2.evaluate(() => "__stayAliveForce" in window)).toBe(false);

      // Open Beta again in Tab 2 after reload, create Tab 3, test drag-to-reorder.
      await queueOpen(electronApp, fileB);
      await button(tab2, "Open document").click();
      await expect(tab2.getByLabel("Document name")).toHaveValue("Beta");

      await shell.getByLabel("New tab").click();
      await expect(shell.locator('[role="tab"]')).toHaveCount(3);

      // Drag tab 0 (Alpha) onto tab 2 (last position) -> order becomes [Beta, Untitled, Alpha].
      await shell.locator('[role="tab"]').nth(0).dragTo(shell.locator('[role="tab"]').nth(2));
      await expect(shell.locator('[role="tab"]').nth(0)).toContainText("Beta");
      await expect(shell.locator('[role="tab"]').nth(2)).toContainText("Alpha");

      // Tab context menu on Alpha: verify all 7 items, Copy Link, Rename, Move to New Window.
      await shell.locator('[role="tab"]').nth(2).click({ button: "right" });

      const ctxItems = await electronApp.evaluate(
        () => globalThis.draftroomTestHarness?.lastContextMenu() ?? [],
      );

      expect(ctxItems.map((item) => item.label)).toEqual([
        "Rename",
        "Reload",
        "Copy Link",
        "Move to New Window",
        "Close",
        "Close Others",
        "Close to the Right",
      ]);

      await electronApp.evaluate(() =>
        globalThis.draftroomTestHarness?.clickContextMenu("Copy Link"),
      );
      const copiedLink = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
      expect(copiedLink).toContain("Alpha.draftroom");

      // Rename Alpha tab via context menu inline input.
      await shell.locator('[role="tab"]').nth(2).click({ button: "right" });
      await electronApp.evaluate(() => globalThis.draftroomTestHarness?.clickContextMenu("Rename"));
      const renameInput = shell.getByLabel("Rename tab");
      await expect(renameInput).toBeVisible();
      await renameInput.fill("Alpha Renamed");
      await renameInput.press("Enter");
      await expect(tab1.getByLabel("Document name")).toHaveValue("Alpha Renamed");
      await expect(shell.locator('[role="tab"]').nth(2)).toContainText("Alpha Renamed");

      // Move Alpha Renamed tab to a new window without losing its dirty edits or MCP session!
      await shell.locator('[role="tab"]').nth(2).click({ button: "right" });
      await electronApp.evaluate(() =>
        globalThis.draftroomTestHarness?.clickContextMenu("Move to New Window"),
      );
      await expect.poll(() => shellPages(electronApp).length).toBe(2);
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);
      expect(await invoke(mcpAlpha, "get_basic_info")).toMatchObject({
        document: { name: "Alpha Renamed" },
      });

      // Unsaved close confirmation on the moved window: Cancel keeps it, Discard closes it.
      await queueUnsavedClose(electronApp, "cancel");
      await tab1.keyboard.press("Control+Shift+W");
      await expect.poll(() => shellPages(electronApp).length).toBe(2);

      await queueUnsavedClose(electronApp, "discard");
      await tab1.keyboard.press("Control+Shift+W").catch(() => undefined);
      await expect.poll(() => shellPages(electronApp).length).toBe(1);

      // New Window shortcut CmdOrCtrl+Shift+N creates a fresh window, and CmdOrCtrl+Shift+W closes it.
      await shell.keyboard.press("Control+Shift+N");
      await expect.poll(() => shellPages(electronApp).length).toBe(2);
      const secondShell = shellPages(electronApp).find((page) => page !== shell);

      if (secondShell === undefined) throw new Error("Missing newly opened window");
      await expect(secondShell.locator('[role="tab"]')).toHaveCount(1);
      await secondShell.keyboard.press("Control+Shift+W").catch(() => undefined);
      await expect.poll(() => shellPages(electronApp).length).toBe(1);

      // Close clean Beta tab with CmdOrCtrl+W, then Reopen Closed Tab with CmdOrCtrl+Shift+T.
      await shell.locator('[role="tab"]').nth(0).click();
      await tab2.keyboard.press("Control+w").catch(() => undefined);
      await expect(shell.locator('[role="tab"]')).toHaveCount(1);

      await shell.keyboard.press("Control+Shift+T");
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);
      const reopenedTabId = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

      if (reopenedTabId === null) throw new Error("Missing reopened tab ID");
      const reopenedPage = await editorPageForTab(electronApp, reopenedTabId);
      await expect(reopenedPage.getByLabel("Document name")).toHaveValue("Beta");

      // Unsaved close confirmation per tab: edit reopened Beta, cancel close, then discard close.
      await reopenedPage.getByLabel("Document name").fill("Beta Modified");
      await reopenedPage.getByLabel("Document name").press("Enter");
      await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("data-dirty", "true");

      await queueUnsavedClose(electronApp, "cancel");
      await reopenedPage.keyboard.press("Control+w");
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);

      await queueUnsavedClose(electronApp, "discard");
      await reopenedPage.keyboard.press("Control+w").catch(() => undefined);
      await expect(shell.locator('[role="tab"]')).toHaveCount(1);

      // Add two clean tabs and verify Close to the Right and Close Others from context menu.
      await shell.getByLabel("New tab").click();
      await shell.getByLabel("New tab").click();
      await expect(shell.locator('[role="tab"]')).toHaveCount(3);
      await shell.locator('[role="tab"]').nth(1).click({ button: "right" });
      await electronApp.evaluate(() =>
        globalThis.draftroomTestHarness?.clickContextMenu("Close to the Right"),
      );
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);

      await shell.locator('[role="tab"]').nth(0).click({ button: "right" });
      await electronApp.evaluate(() =>
        globalThis.draftroomTestHarness?.clickContextMenu("Close Others"),
      );
      await expect(shell.locator('[role="tab"]')).toHaveCount(1);

      // Persist explicit window bounds and verify they restore on restart.
      await electronApp.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.setBounds({ x: 96, y: 84, width: 1020, height: 680 });
      });
      await expect
        .poll(() =>
          electronApp.evaluate(
            ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getBounds().width ?? 0,
          ),
        )
        .toBeLessThan(1050);

      const persistedBounds = await electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.getBounds(),
      );

      if (persistedBounds === undefined) throw new Error("Missing persisted bounds");
      savedWidth = persistedBounds.width;
      savedHeight = persistedBounds.height;
    } finally {
      await mcpAlpha.close();
    }
  } finally {
    await electronApp.close();
  }

  // Verify bounds were flushed to window.json, then restart and verify restore.
  const persistedJson = await readFile(resolve(profile, "window.json"), "utf8");
  expect(persistedJson).toContain('"width":' + String(savedWidth));
  expect(persistedJson).toContain('"height":' + String(savedHeight));

  const restarted = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    await firstEditorPage(restarted);

    const bounds = await restarted.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.getBounds(),
    );

    expect(bounds).toBeDefined();
    expect(Math.abs((bounds?.width ?? 0) - savedWidth)).toBeLessThanOrEqual(16);
    expect(Math.abs((bounds?.height ?? 0) - savedHeight)).toBeLessThanOrEqual(16);
    expect(editorPages(restarted).length).toBe(1);
  } finally {
    await restarted.close();
  }
});

test("Electron prints multi-page vector PDFs with selectable text and exact CSS page sizes", async () => {
  const info = test.info();
  const profile = info.outputPath("pdf-profile");
  await mkdir(profile, { recursive: true });

  const boardA = LayerId.make("board-a");
  const boardB = LayerId.make("board-b");

  const doc = JSON.stringify({
    version: 1,
    name: "Specimen",
    layers: [
      {
        ...newLayer(boardB, "Frame", { x: 320, y: 0, width: 280, height: 168 }),
        name: "Board B",
        fill: "#153367",
      },
      {
        ...newLayer(
          LayerId.make("text-b"),
          "Text",
          { x: 16, y: 20, width: 240, height: 48 },
          boardB,
        ),
        fill: "#ffffff",
        text: "Electron Vector Page Two",
        bold: true,
        fontSize: 18,
      },
      {
        ...newLayer(boardA, "Frame", { x: 0, y: 0, width: 240, height: 144 }),
        name: "Board A",
        fill: "#173e31",
      },
      {
        ...newLayer(
          LayerId.make("shape-a"),
          "Ellipse",
          { x: 180, y: 16, width: 40, height: 40 },
          boardA,
        ),
        fill: "#ffe6a6",
      },
      {
        ...newLayer(
          LayerId.make("text-a"),
          "Text",
          { x: 16, y: 20, width: 150, height: 48 },
          boardA,
        ),
        fill: "#ffe6a6",
        text: "Electron Vector Page One",
        bold: true,
        fontSize: 16,
      },
    ],
  });

  const filePath = info.outputPath("Specimen.draftroom");
  await writeFile(filePath, doc);

  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const page = await firstEditorPage(electronApp);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();

    await queueOpen(electronApp, filePath);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Specimen");

    // Inspector PDF export inside Electron must NOT show the browser raster fallback notice.
    await button(page, "Board A").click();
    await page.getByLabel("Export format").selectOption("pdf");
    await expect(page.getByLabel("PDF quality")).toBeVisible();
    await expect(page.getByText(/Raster PDF \(browser fallback\)/i)).toHaveCount(0);

    // MCP export_combined_pdf prints via Electron's hidden BrowserWindow printToPDF.
    const client = await connectMcp(electronApp, page);

    try {
      const response = await client.callTool({
        name: "export_combined_pdf",
        arguments: { nodeIds: ["board-b", "board-a"], order: "canvas", quality: "high" },
      });

      expect(response.isError).toBe(false);
      expect(response.structuredContent).toMatchObject({
        pages: [{ nodeId: "board-a" }, { nodeId: "board-b" }],
        order: "canvas",
        quality: "high",
        mode: "vector",
      });

      const { resource } = decodeMcpPdfResponse(response).content[0];
      const bytes = Buffer.from(resource.blob, "base64");
      const outPdf = info.outputPath("electron-combined.pdf");
      await writeFile(outPdf, bytes);

      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(2);
      const size0 = pdf.getPages()[0]?.getSize();
      const size1 = pdf.getPages()[1]?.getSize();
      expect(Math.abs((size0?.width ?? 0) - 240 * 0.75)).toBeLessThan(1);
      expect(Math.abs((size0?.height ?? 0) - 144 * 0.75)).toBeLessThan(1);
      expect(Math.abs((size1?.width ?? 0) - 280 * 0.75)).toBeLessThan(1);
      expect(Math.abs((size1?.height ?? 0) - 168 * 0.75)).toBeLessThan(1);

      // No full-page rasterization: vector-only artboards emit zero image XObjects.
      expect(collectPageImages(pdf)).toEqual([[], []]);

      expect(inspectPdfInfo(outPdf)).toMatch(/Pages:\s+2/);
      const pagesText = extractPdfText(outPdf).split("\f");
      expect((pagesText[0] ?? "").replaceAll(/\s+/g, " ")).toContain("Electron Vector Page One");
      expect((pagesText[1] ?? "").replaceAll(/\s+/g, " ")).toContain("Electron Vector Page Two");
    } finally {
      await client.close();
    }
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
    const page = await firstEditorPage(electronApp);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
  } finally {
    await electronApp.close();
  }
});
