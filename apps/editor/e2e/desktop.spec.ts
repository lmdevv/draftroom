import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { LayerId, newLayer, typographyOf } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { PDFDocument } from "pdf-lib";
import { createE2eDb, demoteMembersToViewer, startStaticEditorServer } from "./collab-fixture.ts";
import { readAdminToken, readSavedDesign, readSentInvites } from "./desktop-collab-fixture.ts";
import { button, invoke } from "./mcp-client.ts";
import { differentShare } from "./compare-pixels.ts";
import { launchDesktop, spawnSecondaryDesktop } from "./electron-launch.ts";
import { maskBoard, maskWords } from "./mask-board.ts";
import { decodeMcpPdfResponse } from "./pdf-schema.ts";
import {
  collectPageImages,
  extractPdfText,
  inspectPdfFonts,
  inspectPdfInfo,
  measurePngScanline,
  renderPdfPagePng,
} from "./pdf-verify.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

type ContextMenuSnapshotItem = {
  readonly label: string;
  readonly enabled: boolean;
};

type QueuedSaveSelection =
  | string
  | { readonly path: string; readonly overwrite: boolean; readonly delayMs?: number }
  | { readonly path: null; readonly delayMs?: number }
  | null;

type QueuedUnsavedClose =
  | "save"
  | "discard"
  | "cancel"
  | { readonly choice: "save" | "discard" | "cancel"; readonly delayMs?: number };

type TestHarness = {
  readonly queueOpen: (path: string | null) => void;
  readonly queueFolder: (path: string | null) => void;
  readonly queueSave: (selection: QueuedSaveSelection) => void;
  readonly queueConfirm: (answer: boolean) => void;
  readonly queueUnsavedClose: (choice: QueuedUnsavedClose) => void;
  readonly externalUrls: () => readonly string[];
  readonly infoDialogs: () => readonly {
    readonly title: string;
    readonly message: string;
    readonly detail: string;
  }[];
  readonly confirmDialogs: () => readonly {
    readonly message: string;
    readonly detail?: string;
  }[];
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

async function queueFolder(electronApp: ElectronApplication, path: string | null) {
  await electronApp.evaluate((_electron, nextPath) => {
    globalThis.draftroomTestHarness?.queueFolder(nextPath);
  }, path);
}

async function queueSave(electronApp: ElectronApplication, selection: QueuedSaveSelection) {
  await electronApp.evaluate((_electron, nextSelection) => {
    globalThis.draftroomTestHarness?.queueSave(nextSelection);
  }, selection);
}

async function queueConfirm(electronApp: ElectronApplication, answer: boolean) {
  await electronApp.evaluate((_electron, nextAnswer) => {
    globalThis.draftroomTestHarness?.queueConfirm(nextAnswer);
  }, answer);
}

async function queueUnsavedClose(electronApp: ElectronApplication, choice: QueuedUnsavedClose) {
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
  return electronApp.windows().filter((page) => !page.isClosed() && page.url().includes("?tab="));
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

/**
 * Drag a tab with the mouse, as a person does. A new tab can redraw the strip at any moment, and
 * `dragTo` then blocks its own press on the replaced tab and never releases that button.
 */
async function dragTab(shell: Page, from: number, to: number) {
  // Read both places at once, so that a redraw cannot come in between.
  const titles = await shell.evaluate(() =>
    [...document.querySelectorAll('[role="tab"] .tab-title')].map((title) => {
      const { x, y } = title.getBoundingClientRect();

      return { x, y };
    }),
  );

  const start = titles[from];
  const end = titles[to];

  if (start === undefined || end === undefined) throw new Error("Missing a tab to drag");
  await shell.mouse.move(start.x + 10, start.y + 5);
  await shell.mouse.down();
  await shell.mouse.move(end.x + 20, end.y + 5, { steps: 4 });
  await shell.mouse.up();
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
    const type = page.getByRole("button", { name: "Font family", exact: true });
    const text = page.locator('[data-id="sign"]');
    const width = await text.evaluate((node) => node.getBoundingClientRect().width);

    const origin = new URL(page.url()).origin;

    const font = page.waitForResponse(
      (response) => response.url().startsWith(origin + "/fonts/") && response.ok(),
    );

    await type.click();
    const search = page.getByRole("combobox", { name: "Search fonts" });
    await search.fill("Mono");

    let localOption = page
      .locator('[role="menuitemradio"][data-family^="local:"]')
      .filter({ hasText: /Liberation Mono|DejaVu Sans Mono|Courier New/ })
      .first();

    if ((await localOption.count()) === 0) {
      await search.fill("");
      localOption = page.locator('[role="menuitemradio"][data-family^="local:"]').first();
    }

    const local = await localOption.getAttribute("data-family");

    if (local === null) throw new Error("No installed test font");

    await localOption.click();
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
    await expect(button(page, "Actual size")).toHaveText("200%");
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

    // Comments are saved in the file, so a new one is unsaved work.
    await expect(status).toHaveText("Saved");
    await page.keyboard.press("Escape");
    await page.getByTestId("canvas").click({ position: { x: 12, y: 200 } });
    await page.keyboard.press("c");
    await page.getByTestId("canvas").click({ position: { x: 60, y: 260 } });
    const composer = page.getByTestId("comment-composer");
    await composer.getByLabel("New comment").fill("Check the sign");
    await composer.getByRole("button", { name: "Post", exact: true }).click();
    await expect(status).toHaveText("Unsaved changes");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Saved");
    expect(await readFile(copy, "utf8")).toContain("Check the sign");
    await page.keyboard.press("v");

    // New document, then reopen from recents.
    await menu.selectOption("New");
    await expect(name).toHaveValue(/^[A-Z][a-z]+ [a-z]+$/);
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
    await expect(name).toHaveValue(/^[A-Z][a-z]+ [a-z]+$/);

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
      await expect(tab2.getByLabel("Rename layer")).toBeFocused();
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

      // Reload and Force Reload MUST preserve Beta automatically without needing to reopen it!
      await expect(tab2.getByLabel("Document name")).toHaveValue("Beta");

      await shell.getByLabel("New tab").click();
      await expect(shell.locator('[role="tab"]')).toHaveCount(3);

      // Copy Link must be disabled for untitled tabs (no draftroom://tab/ scheme).
      await shell.locator('[role="tab"]').nth(2).click({ button: "right" });

      const untitledCtx = await electronApp.evaluate(
        () => globalThis.draftroomTestHarness?.lastContextMenu() ?? [],
      );

      expect(untitledCtx.find((item) => item.label === "Copy Link")).toEqual({
        label: "Copy Link",
        enabled: false,
      });

      // Drag tab 0 (Alpha) onto tab 2 (last position) -> order becomes [Beta, Untitled, Alpha].
      await dragTab(shell, 0, 2);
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
    // Without an answer, the question about unsaved changes would hide why the test failed.
    await queueUnsavedClose(electronApp, "discard");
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
  const boardC = LayerId.make("board-c");

  const doc = JSON.stringify({
    version: 1,
    name: "Specimen",
    layers: [
      {
        ...newLayer(boardC, "Frame", { x: 0, y: 200, width: 300, height: 180 }),
        name: "Effects Board",
        fill: {
          kind: "linear",
          angle: 135,
          stops: [
            { position: 0, color: "#1d3557", opacity: 1 },
            { position: 100, color: "#457b9d", opacity: 1 },
          ],
        },
        shadows: [
          {
            inset: false,
            visible: true,
            x: 0,
            y: 6,
            blur: 14,
            spread: 0,
            color: "#000000",
            opacity: 0.35,
          },
          {
            inset: true,
            visible: true,
            x: 0,
            y: 1,
            blur: 4,
            spread: 0,
            color: "#ffffff",
            opacity: 0.25,
          },
        ],
      },
      {
        ...newLayer(
          LayerId.make("effects-badge"),
          "Ellipse",
          { x: 188, y: 18, width: 88, height: 88 },
          boardC,
        ),
        fill: {
          kind: "radial",
          contour: "circle",
          x: 50,
          y: 50,
          stops: [
            { position: 0, color: "#ffb703", opacity: 1 },
            { position: 100, color: "#fb8500", opacity: 0.85 },
          ],
        },
        blendMode: "screen",
        filters: [
          { kind: "brightness", target: "layer", visible: true, value: 112, unit: "%" },
          { kind: "contrast", target: "layer", visible: true, value: 118, unit: "%" },
          { kind: "saturate", target: "layer", visible: true, value: 125, unit: "%" },
        ],
      },
      {
        ...newLayer(
          LayerId.make("effects-accent"),
          "Rectangle",
          { x: 18, y: 66, width: 52, height: 8 },
          boardC,
        ),
        fill: "#ffb703",
        blendMode: "multiply",
      },
      {
        ...newLayer(
          LayerId.make("effects-card"),
          "Frame",
          { x: 16, y: 78, width: 268, height: 84 },
          boardC,
        ),
        name: "Frosted Card",
        fill: "#f1faee",
        fillOpacity: 0.22,
        filters: [{ kind: "blur", target: "backdrop", visible: true, value: 8, unit: "px" }],
      },
      {
        ...newLayer(LayerId.make("board-d"), "Frame", { x: 320, y: 200, width: 260, height: 150 }),
        name: "Rotated Glass Board",
        fill: "#1d3557",
      },
      {
        ...newLayer(
          LayerId.make("rotated-glass"),
          "Frame",
          { x: 40, y: 56, width: 160, height: 64 },
          LayerId.make("board-d"),
        ),
        name: "Rotated Glass",
        fill: "#ffffff",
        fillOpacity: 0.22,
        rotation: 12,
        filters: [{ kind: "blur", target: "backdrop", visible: true, value: 8, unit: "px" }],
      },
      {
        ...newLayer(
          LayerId.make("text-d"),
          "Text",
          { x: 18, y: 18, width: 220, height: 32 },
          LayerId.make("board-d"),
        ),
        fill: "#ffffff",
        text: "Rotated Backdrop Warning Copy",
        bold: true,
        fontSize: 14,
      },
      {
        ...newLayer(
          LayerId.make("text-c-title"),
          "Text",
          { x: 18, y: 20, width: 170, height: 52 },
          boardC,
        ),
        fill: "#ffffff",
        text: "Effects Vector Headline",
        bold: true,
        fontSize: 18,
      },
      {
        ...newLayer(
          LayerId.make("text-c-body"),
          "Text",
          { x: 26, y: 104, width: 248, height: 42 },
          boardC,
        ),
        fill: "#ffffff",
        text: "Ordered Filters Shadows Blend",
        fontSize: 14,
      },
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

    // Verify desktop host mounts /api/fetch-image and /api/figma-images under strict CSP.
    const hostRoutes = await page.evaluate(async () => {
      const fetchImg = await fetch("/api/fetch-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "http://127.0.0.1:9/blocked.png" }),
      });

      const figmaProxy = await fetch("/api/figma-images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileKey: "Key123" }),
      });

      let directBlocked = false;

      try {
        await fetch("https://api.figma.com/v1/files/Key123/images");
      } catch {
        directBlocked = true;
      }

      return {
        fetchImageStatus: fetchImg.status,
        figmaProxyStatus: figmaProxy.status,
        directBlocked,
      };
    });

    expect(hostRoutes).toEqual({
      fetchImageStatus: 403,
      figmaProxyStatus: 401,
      directBlocked: true,
    });

    await page.screenshot({ path: info.outputPath("electron-effects-canvas.png") });

    // MCP export_combined_pdf prints via Electron's hidden BrowserWindow printToPDF.
    const client = await connectMcp(electronApp, page);

    try {
      const response = await client.callTool({
        name: "export_combined_pdf",
        arguments: { nodeIds: ["board-c", "board-b", "board-a"], order: "canvas", quality: "high" },
      });

      expect(response.isError).toBe(false);
      expect(response.structuredContent).toMatchObject({
        pages: [{ nodeId: "board-a" }, { nodeId: "board-b" }, { nodeId: "board-c" }],
        order: "canvas",
        quality: "high",
        mode: "vector",
      });

      const { resource } = decodeMcpPdfResponse(response).content[0];
      const bytes = Buffer.from(resource.blob, "base64");
      const outPdf = info.outputPath("electron-combined.pdf");
      await writeFile(outPdf, bytes);

      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(3);
      const size0 = pdf.getPages()[0]?.getSize();
      const size1 = pdf.getPages()[1]?.getSize();
      const size2 = pdf.getPages()[2]?.getSize();
      expect(Math.abs((size0?.width ?? 0) - 240 * 0.75)).toBeLessThan(1);
      expect(Math.abs((size0?.height ?? 0) - 144 * 0.75)).toBeLessThan(1);
      expect(Math.abs((size1?.width ?? 0) - 280 * 0.75)).toBeLessThan(1);
      expect(Math.abs((size1?.height ?? 0) - 168 * 0.75)).toBeLessThan(1);
      expect(Math.abs((size2?.width ?? 0) - 300 * 0.75)).toBeLessThan(1);
      expect(Math.abs((size2?.height ?? 0) - 180 * 0.75)).toBeLessThan(1);

      // No full-page rasterization on pure vector pages; Effects Board only rasterizes the backdrop card and CSS layer effects.
      const pageImages = collectPageImages(pdf);
      expect(pageImages[0]).toEqual([]);
      expect(pageImages[1]).toEqual([]);
      expect(pageImages[2]?.length).toBeGreaterThanOrEqual(1);
      expect(pageImages[2]?.every((img) => img.width < 300 * 2 && img.height < 180 * 2)).toBe(true);

      expect(inspectPdfInfo(outPdf)).toMatch(/Pages:\s+3/);
      const pagesText = extractPdfText(outPdf).split("\f");
      expect((pagesText[0] ?? "").replaceAll(/\s+/g, " ")).toContain("Electron Vector Page One");
      expect((pagesText[1] ?? "").replaceAll(/\s+/g, " ")).toContain("Electron Vector Page Two");
      expect((pagesText[2] ?? "").replaceAll(/\s+/g, " ")).toContain("Effects Vector Headline");
      expect((pagesText[2] ?? "").replaceAll(/\s+/g, " ")).toContain(
        "Ordered Filters Shadows Blend",
      );

      // Verify rendered pixels of Effects Board: the sun edge is sharp above Frosted Card (y=58)
      // and visibly blurred inside Frosted Card (y=92) while retaining warm sun color.
      const renderedPage3 = renderPdfPagePng(outPdf, 3, info.outputPath("effects-page3"), 192);

      const page3DataUrl =
        "data:image/png;base64," + (await readFile(renderedPage3)).toString("base64");

      const sharpSun = await page.evaluate(measurePngScanline, {
        dataUrl: page3DataUrl,
        yRatio: 58 / 180,
        xStartRatio: 160 / 300,
        xEndRatio: 232 / 300,
      });

      const blurredSun = await page.evaluate(measurePngScanline, {
        dataUrl: page3DataUrl,
        yRatio: 92 / 180,
        xStartRatio: 160 / 300,
        xEndRatio: 232 / 300,
      });

      expect(sharpSun.redSpan).toBeGreaterThan(80);
      expect(sharpSun.maxStep).toBeGreaterThan(35);
      expect(blurredSun.redSpan).toBeGreaterThan(40);
      expect(blurredSun.maxStep).toBeLessThan(sharpSun.maxStep * 0.45);

      // Unsupported backdrop filter (rotation) reports a warning in both MCP result and Inspector status.
      const warnResponse = await client.callTool({
        name: "export_combined_pdf",
        arguments: { nodeIds: ["board-d"], quality: "high" },
      });

      expect(warnResponse.isError).toBe(false);
      expect(warnResponse.structuredContent).toMatchObject({
        mode: "vector",
        warnings: [
          expect.stringContaining(
            "Backdrop filter on “Rotated Glass” could not be flattened for PDF (rotation or flip)",
          ),
        ],
      });

      const warnPdfPath = info.outputPath("electron-rotated-warning.pdf");
      await writeFile(
        warnPdfPath,
        Buffer.from(decodeMcpPdfResponse(warnResponse).content[0].resource.blob, "base64"),
      );
      expect(extractPdfText(warnPdfPath).replaceAll(/\s+/g, " ")).toContain(
        "Rotated Backdrop Warning Copy",
      );
    } finally {
      await client.close();
    }

    // Inspector Download PDF on the rotated backdrop-filter artboard surfaces the same warning.
    await button(page, "Rotated Glass Board").click();
    await page.getByLabel("Export format").selectOption("pdf");
    await page.getByRole("button", { name: "Download PDF", exact: true }).click();
    await expect(page.locator("output.status")).toContainText(
      "Backdrop filter on “Rotated Glass” could not be flattened for PDF (rotation or flip)",
    );

    const downloadedPdf = resolve(profile, "download-Rotated Glass Board.pdf");
    await expect
      .poll(async () => (await readFile(downloadedPdf).catch(() => null))?.length ?? 0)
      .toBeGreaterThan(200);
    expect(extractPdfText(downloadedPdf).replaceAll(/\s+/g, " ")).toContain(
      "Rotated Backdrop Warning Copy",
    );
  } finally {
    await electronApp.close();
  }
});

test("Electron prints combined and image masks as the canvas shows them", async () => {
  const info = test.info();
  const profile = info.outputPath("mask-profile");
  await mkdir(profile, { recursive: true });
  const filePath = info.outputPath("Masks.draftroom");
  await writeFile(filePath, JSON.stringify({ version: 1, name: "Masks", layers: maskBoard }));
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const page = await firstEditorPage(electronApp);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(electronApp, filePath);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Masks");
    await page.mouse.move(2, 2);

    const canvas = await page
      .locator('[data-id="masks"]')
      .screenshot({ path: info.outputPath("electron-masks-canvas.png") });

    await button(page, "Masks").click();
    await page.getByLabel("Export format").selectOption("pdf");
    await button(page, "Download PDF").click();
    await expect(page.locator("output.status")).toContainText(
      "Mask on “Intersect” exported as an image.",
    );
    const pdf = resolve(profile, "download-Masks.pdf");
    await expect
      .poll(async () => (await readFile(pdf).catch(() => null))?.length ?? 0)
      .toBeGreaterThan(200);
    const printed = await readFile(renderPdfPagePng(pdf, 1, info.outputPath("electron-masks"), 96));
    // The window may place the artboard half a pixel off. One wrong mask alone changes over 2%.
    expect(await differentShare(page, canvas, printed)).toBeLessThan(0.02);
    const text = extractPdfText(pdf);

    for (const word of maskWords) expect(text).toContain(word);
  } finally {
    await electronApp.close();
  }
});

test("Quit prompts Save, Discard and Cancel across multiple dirty tabs in two windows", async () => {
  const info = test.info();
  const profile = info.outputPath("quit-profile");
  await mkdir(profile, { recursive: true });

  const fileA = info.outputPath("Alpha.draftroom");
  const fileB = info.outputPath("Beta.draftroom");
  const fileC = info.outputPath("Gamma.draftroom");
  await writeFile(fileA, makeDoc("Alpha", "A1", "Inter Variable"));
  await writeFile(fileB, makeDoc("Beta", "B1", "Inter Variable"));
  await writeFile(fileC, makeDoc("Gamma", "C1", "Inter Variable"));

  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const tabA = await firstEditorPage(electronApp);
    await expect(tabA.getByLabel("Draftroom menu")).toBeEnabled();

    // Open Alpha (Tab 1), Beta (Tab 2), Gamma (Tab 3), edit all three, move Gamma to Window 2.
    await queueOpen(electronApp, fileA);
    await button(tabA, "Open document").click();
    await expect(tabA.getByLabel("Document name")).toHaveValue("Alpha");
    await tabA.getByLabel("Document name").fill("Alpha Edited");
    await tabA.getByLabel("Document name").press("Enter");
    await expect(shell.locator('[role="tab"]').nth(0)).toHaveAttribute("data-dirty", "true");

    await shell.getByLabel("New tab").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(2);
    const tabBId = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

    if (tabBId === null) throw new Error("Missing Tab B ID");
    const tabB = await editorPageForTab(electronApp, tabBId);
    await expect(tabB.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(electronApp, fileB);
    await button(tabB, "Open document").click();
    await expect(tabB.getByLabel("Document name")).toHaveValue("Beta");
    await tabB.getByLabel("Document name").fill("Beta Edited");
    await tabB.getByLabel("Document name").press("Enter");
    await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("data-dirty", "true");

    await shell.getByLabel("New tab").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(3);
    const tabCId = await shell.locator('[role="tab"]').nth(2).getAttribute("data-tab-id");

    if (tabCId === null) throw new Error("Missing Tab C ID");
    const tabC = await editorPageForTab(electronApp, tabCId);
    await expect(tabC.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(electronApp, fileC);
    await button(tabC, "Open document").click();
    await expect(tabC.getByLabel("Document name")).toHaveValue("Gamma");
    await tabC.getByLabel("Document name").fill("Gamma Edited");
    await tabC.getByLabel("Document name").press("Enter");
    await expect(shell.locator('[role="tab"]').nth(2)).toHaveAttribute("data-dirty", "true");

    await shell.locator('[role="tab"]').nth(2).click({ button: "right" });
    await electronApp.evaluate(() =>
      globalThis.draftroomTestHarness?.clickContextMenu("Move to New Window"),
    );
    await expect.poll(() => shellPages(electronApp).length).toBe(2);

    // 1) Quit + Cancel must NOT exit, and quitting state must reset so app remains editable.
    let closedEarly = false;
    electronApp.once("close", () => {
      closedEarly = true;
    });
    await queueUnsavedClose(electronApp, "cancel");
    await electronApp.evaluate(({ app }) => {
      setTimeout(() => app.quit(), 20);
    });
    await tabA.waitForTimeout(700);
    expect(closedEarly).toBe(false);
    expect(shellPages(electronApp).length).toBe(2);

    // App is still usable after Cancel: make another edit on Tab A.
    await shell.locator('[role="tab"]').nth(0).click();
    await tabA.getByLabel("Document name").fill("Alpha Edited Again");
    await tabA.getByLabel("Document name").press("Enter");
    await expect(tabA.getByLabel("Document name")).toHaveValue("Alpha Edited Again");

    // 2) Quit + Save across both windows saves all 3 files and exits cleanly.
    const exited = electronApp.waitForEvent("close", { timeout: 10000 });
    await queueUnsavedClose(electronApp, "save");
    await queueUnsavedClose(electronApp, "save");
    await electronApp.evaluate(({ app }) => {
      setTimeout(() => app.quit(), 20);
    });
    await exited;

    expect(await readFile(fileA, "utf8")).toContain('"Alpha Edited Again"');
    expect(await readFile(fileB, "utf8")).toContain('"Beta Edited"');
    expect(await readFile(fileC, "utf8")).toContain('"Gamma Edited"');
  } finally {
    await electronApp.close().catch(() => undefined);
  }

  // 3) Quit + Discard across two dirty windows exits cleanly without modifying disk files.
  const secondApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(secondApp);
    const tab1 = await firstEditorPage(secondApp);
    await expect(tab1.getByLabel("Draftroom menu")).toBeEnabled();

    await queueOpen(secondApp, fileA);
    await button(tab1, "Open document").click();
    await expect(tab1.getByLabel("Document name")).toHaveValue("Alpha Edited Again");
    await tab1.getByLabel("Document name").fill("Alpha Discarded");
    await tab1.getByLabel("Document name").press("Enter");

    await shell.getByLabel("New tab").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(2);
    const tab2Id = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

    if (tab2Id === null) throw new Error("Missing second tab");
    const tab2 = await editorPageForTab(secondApp, tab2Id);
    await expect(tab2.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(secondApp, fileC);
    await button(tab2, "Open document").click();
    await expect(tab2.getByLabel("Document name")).toHaveValue("Gamma Edited");
    await tab2.getByLabel("Document name").fill("Gamma Discarded");
    await tab2.getByLabel("Document name").press("Enter");

    await shell.locator('[role="tab"]').nth(1).click({ button: "right" });
    await secondApp.evaluate(() =>
      globalThis.draftroomTestHarness?.clickContextMenu("Move to New Window"),
    );
    await expect.poll(() => shellPages(secondApp).length).toBe(2);

    const exited = secondApp.waitForEvent("close", { timeout: 10000 });
    await queueUnsavedClose(secondApp, "discard");
    await queueUnsavedClose(secondApp, "discard");
    await secondApp.evaluate(({ app }) => {
      setTimeout(() => app.quit(), 20);
    });
    await exited;

    expect(await readFile(fileA, "utf8")).toContain('"Alpha Edited Again"');
    expect(await readFile(fileC, "utf8")).toContain('"Gamma Edited"');
  } finally {
    await secondApp.close().catch(() => undefined);
  }
});

test("Reload, Force Reload, tab menu Reload, renderer crash, app crash recovery and slow Save dialog preserve work", async () => {
  const info = test.info();
  const profile = info.outputPath("recovery-profile");
  await mkdir(profile, { recursive: true });

  const fileA = info.outputPath("Alpha.draftroom");
  const delayedSaveFile = info.outputPath("Delayed.draftroom");
  await writeFile(fileA, makeDoc("Alpha", "Alpha Body", "Inter Variable"));

  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });
  const electronPid = electronApp.process().pid;

  try {
    const shell = await firstShellPage(electronApp);
    const tab = await firstEditorPage(electronApp);
    await expect(tab.getByLabel("Draftroom menu")).toBeEnabled();

    await queueOpen(electronApp, fileA);
    await button(tab, "Open document").click();
    await expect(tab.getByLabel("Document name")).toHaveValue("Alpha");

    await tab.getByLabel("Document name").fill("Unsaved edit");
    await tab.getByLabel("Document name").press("Enter");
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "true");

    // 1) Ctrl+R Reload preserves unsaved edit, path and dirty state.
    const load1 = tab.waitForEvent("load");
    await tab.keyboard.press("Control+r");
    await load1;
    await expect(tab.getByLabel("Document name")).toHaveValue("Unsaved edit");
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "true");

    // 2) Ctrl+Shift+R Force Reload preserves unsaved edit, path and dirty state.
    const load2 = tab.waitForEvent("load");
    await tab.keyboard.press("Control+Shift+R");
    await load2;
    await expect(tab.getByLabel("Document name")).toHaveValue("Unsaved edit");
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "true");

    // 3) Tab context menu Reload preserves unsaved edit, path and dirty state.
    const load3 = tab.waitForEvent("load");
    await shell.locator('[role="tab"]').first().click({ button: "right" });
    await electronApp.evaluate(() => globalThis.draftroomTestHarness?.clickContextMenu("Reload"));
    await load3;
    await expect(tab.getByLabel("Document name")).toHaveValue("Unsaved edit");
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "true");

    // 4) Disk-conflict baseline survived reload: external disk write still triggers conflict prompt!
    await writeFile(fileA, makeDoc("External Change", "External", "Inter Variable"));
    await expect(button(tab, "Keep mine")).toBeVisible();
    await button(tab, "Keep mine").click();
    await expect(button(tab, "Keep mine")).toHaveCount(0);

    // 5) Slow Save dialog & Cancel on untitled dirty tab (Finding 6: no arbitrary timer).
    await shell.getByLabel("New tab").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(2);
    const untitledId = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

    if (untitledId === null) throw new Error("Missing untitled tab");
    const untitledTab = await editorPageForTab(electronApp, untitledId);
    await expect(untitledTab.getByLabel("Draftroom menu")).toBeEnabled();
    await untitledTab.getByLabel("Document name").fill("Slow Save Doc");
    await untitledTab.getByLabel("Document name").press("Enter");
    await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("data-dirty", "true");

    // Cancelling the Save dialog must immediately cancel closing the tab.
    await queueUnsavedClose(electronApp, "save");
    await queueSave(electronApp, { path: null, delayMs: 250 });
    await shell.locator('[role="tab"]').nth(1).locator(".tab-close").click();
    await untitledTab.waitForTimeout(450);
    await expect(shell.locator('[role="tab"]')).toHaveCount(2);

    // Completing a slow Save dialog saves to disk and closes the tab.
    await queueUnsavedClose(electronApp, "save");
    await queueSave(electronApp, { path: delayedSaveFile, overwrite: true, delayMs: 600 });
    await shell.locator('[role="tab"]').nth(1).locator(".tab-close").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(1);
    expect(await readFile(delayedSaveFile, "utf8")).toContain('"Slow Save Doc"');

    // 6) Renderer crash recovery: forcefully crash tab renderer -> confirm restore -> work returns!
    await expect
      .poll(async () => (await readdir(resolve(profile, "recovery")).catch(() => [])).length)
      .toBeGreaterThan(0);

    await queueConfirm(electronApp, true);
    const crashed = tab.waitForEvent("crash");
    await electronApp.evaluate(({ webContents }) => {
      const target = webContents.getAllWebContents().find((wc) => wc.getURL().includes("?tab="));

      target?.forcefullyCrashRenderer();
    });
    await crashed;

    // Wait for Electron's render-process-gone recovery to reload the tab with unsaved work intact.
    await expect
      .poll(async () => {
        const current = editorPages(electronApp)[0];

        if (current === undefined) return "";

        return await current
          .getByLabel("Document name")
          .inputValue()
          .catch(() => "");
      })
      .toBe("Unsaved edit");
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "true");

    // User's original file on disk was NEVER overwritten by recovery snapshots.
    expect(await readFile(fileA, "utf8")).toContain('"External Change"');

    // 7) App crash (SIGKILL) recovery on next launch without overwriting disk file.
    if (electronPid !== undefined) process.kill(electronPid, "SIGKILL");
    await electronApp.waitForEvent("close").catch(() => undefined);
  } finally {
    if (electronPid !== undefined) {
      try {
        process.kill(electronPid, "SIGKILL");
      } catch {
        // Already exited.
      }
    }
  }

  // Relaunch after crash: confirm startup recovery -> restores "Unsaved edit" while disk stays untouched.
  const recoveredApp = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraEnv: { DRAFTROOM_TEST_CONFIRM_STARTUP: "1" },
  });

  try {
    const recoveredShell = await firstShellPage(recoveredApp);
    const recoveredTab = await firstEditorPage(recoveredApp);
    await expect(recoveredTab.getByLabel("Draftroom menu")).toBeEnabled();
    await expect(recoveredTab.getByLabel("Document name")).toHaveValue("Unsaved edit");
    await expect(recoveredShell.locator('[role="tab"]').first()).toHaveAttribute(
      "data-dirty",
      "true",
    );
    expect(await readFile(fileA, "utf8")).toContain('"External Change"');

    // Cleanly discard on close so recovery file is cleaned up and app exits cleanly.
    await queueUnsavedClose(recoveredApp, "discard");
    const exited = recoveredApp.waitForEvent("close", { timeout: 10000 });
    await recoveredApp.evaluate(({ app }) => {
      setTimeout(() => app.quit(), 20);
    });
    await exited;
    expect(await readdir(resolve(profile, "recovery")).catch(() => [])).toEqual([]);
  } finally {
    await recoveredApp.close().catch(() => undefined);
  }
});

test("Stable port persists preferences across restarts, isolates tabs, enforces single instance and opens argv and open-file documents", async () => {
  const info = test.info();
  const profile = info.outputPath("single-instance-profile");
  await mkdir(profile, { recursive: true });

  const fileA = info.outputPath("LaunchA.draftroom");
  const fileB = info.outputPath("TabB.draftroom");
  const fileC = info.outputPath("SecondLaunchC.draftroom");
  const fileD = info.outputPath("MacOpenD.draftroom");
  await writeFile(fileA, makeDoc("LaunchA", "A", "Inter Variable"));
  await writeFile(fileB, makeDoc("TabB", "B", "Inter Variable"));
  await writeFile(fileC, makeDoc("SecondLaunchC", "C", "Inter Variable"));
  await writeFile(fileD, makeDoc("MacOpenD", "D", "Inter Variable"));

  const firstApp = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraArgs: [fileA],
  });

  let firstPort = 0;

  try {
    const shell = await firstShellPage(firstApp);
    const tab1 = await firstEditorPage(firstApp);
    await expect(tab1.getByLabel("Draftroom menu")).toBeEnabled();

    // Launch argv .draftroom opened automatically on startup!
    await expect(tab1.getByLabel("Document name")).toHaveValue("LaunchA");
    firstPort = Number(new URL(tab1.url()).port);
    expect(firstPort).toBeGreaterThanOrEqual(1024);
    expect(firstPort).not.toBe(29979);

    // Store a preference in localStorage to prove origin/storage persists across restart.
    await tab1.evaluate(() => {
      localStorage.setItem("draftroom.test.pref", "kept-across-restart");
    });

    // Open a second tab on the same stable origin and verify tabs never overwrite each other's documents.
    await shell.getByLabel("New tab").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(2);
    const tab2Id = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

    if (tab2Id === null) throw new Error("Missing tab 2");
    const tab2 = await editorPageForTab(firstApp, tab2Id);
    await expect(tab2.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(firstApp, fileB);
    await button(tab2, "Open document").click();
    await expect(tab2.getByLabel("Document name")).toHaveValue("TabB");
    await expect(tab1.getByLabel("Document name")).toHaveValue("LaunchA");

    // Second launch sharing the SAME profileDir exits immediately and opens SecondLaunchC in the running app!
    const secondaryCode = await spawnSecondaryDesktop({
      profileDir: profile,
      entry: testEntry,
      extraArgs: [fileC],
    });

    expect(secondaryCode).toBe(0);
    await expect(shell.locator('[role="tab"]')).toHaveCount(3);
    const tab3Id = await shell.locator('[role="tab"]').nth(2).getAttribute("data-tab-id");

    if (tab3Id === null) throw new Error("Missing tab 3 from second-instance");
    const tab3 = await editorPageForTab(firstApp, tab3Id);
    await expect(tab3.getByLabel("Document name")).toHaveValue("SecondLaunchC");

    // macOS open-file event opens MacOpenD in a new tab.
    await firstApp.evaluate(({ app }, targetPath) => {
      app.emit("open-file", { preventDefault: () => undefined }, targetPath);
    }, fileD);
    await expect(shell.locator('[role="tab"]')).toHaveCount(4);
    const tab4Id = await shell.locator('[role="tab"]').nth(3).getAttribute("data-tab-id");

    if (tab4Id === null) throw new Error("Missing tab 4 from open-file");
    const tab4 = await editorPageForTab(firstApp, tab4Id);
    await expect(tab4.getByLabel("Document name")).toHaveValue("MacOpenD");
  } finally {
    await firstApp.close();
  }

  // Restart without a port override: only the profile's saved port can bring the same origin back.
  const restarted = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraEnv: { DRAFTROOM_PORT: "" },
  });

  try {
    const tab = await firstEditorPage(restarted);
    await expect(tab.getByLabel("Draftroom menu")).toBeEnabled();
    expect(Number(new URL(tab.url()).port)).toBe(firstPort);
    expect(await tab.evaluate(() => localStorage.getItem("draftroom.test.pref"))).toBe(
      "kept-across-restart",
    );
  } finally {
    await restarted.close();
  }
});

test("Quit/close handles busy state, in-flight edits during save, MCP edits during quit prompt, and preserves unreadable recovery files", async () => {
  const info = test.info();
  const profile = info.outputPath("edge-quit-profile");
  const recoveryDir = resolve(profile, "recovery");
  await mkdir(recoveryDir, { recursive: true });

  // Finding 5: seed an unreadable recovery file before startup.
  const corruptRecovery = resolve(recoveryDir, "corrupt.json");
  await writeFile(corruptRecovery, "{corrupt recovery data");

  const fileA = info.outputPath("EdgeA.draftroom");
  const fileB = info.outputPath("EdgeB.draftroom");
  const inFlightFile = info.outputPath("InFlight.draftroom");
  await writeFile(fileA, makeDoc("EdgeA", "InitialA", "Inter Variable"));
  await writeFile(fileB, makeDoc("EdgeB", "InitialB", "Inter Variable"));

  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const tabA = await firstEditorPage(electronApp);
    await expect(tabA.getByLabel("Draftroom menu")).toBeEnabled();

    // Finding 5: startup informed the user where unreadable recovery files were kept.
    const infos = await electronApp.evaluate(
      () => globalThis.draftroomTestHarness?.infoDialogs() ?? [],
    );

    expect(infos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Unreadable Recovery Files Preserved",
          detail: expect.stringContaining(corruptRecovery),
        }),
      ]),
    );

    await queueOpen(electronApp, fileA);
    await button(tabA, "Open document").click();
    await expect(tabA.getByLabel("Document name")).toHaveValue("EdgeA");

    // Finding 1a: when actions.busy() is true (eyedropper sample mode), Quit -> Save settles
    // cleanly without hanging and resets quitState so subsequent quits still work.
    await tabA.getByLabel("Document name").fill("Busy Edit");
    await tabA.getByLabel("Document name").press("Enter");
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "true");

    await tabA.keyboard.press("i");
    await queueUnsavedClose(electronApp, "save");
    await electronApp.evaluate(({ app }) => {
      setTimeout(() => app.quit(), 20);
    });
    await tabA.waitForTimeout(400);
    expect(shellPages(electronApp).length).toBe(1);
    await tabA.keyboard.press("Escape");

    // Save EdgeA cleanly so it starts clean for Finding 3.
    await tabA.keyboard.press("Control+s");
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "false");

    // Finding 1b + 2: on a second tab, start a slow Save As and also test edit-during-save.
    await shell.getByLabel("New tab").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(2);
    const tabMidId = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

    if (tabMidId === null) throw new Error("Missing tabMid");
    const tabMid = await editorPageForTab(electronApp, tabMidId);
    await expect(tabMid.getByLabel("Draftroom menu")).toBeEnabled();

    // Hold the Saved WS reply on an explicit promise gate so we deterministically edit while the save is in flight (Finding 2).
    let markSavedIntercepted: (() => void) | undefined;
    let releaseSaved: (() => void) | undefined;

    const savedIntercepted = new Promise<void>((resolveGate) => {
      markSavedIntercepted = resolveGate;
    });

    const allowSaved = new Promise<void>((resolveGate) => {
      releaseSaved = resolveGate;
    });

    await tabMid.routeWebSocket(/\/desktop/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((msg) => server.send(msg));
      server.onMessage((msg) => {
        if (!(msg instanceof Buffer) && msg.includes('"_tag":"Saved"')) {
          markSavedIntercepted?.();
          void allowSaved.then(() => ws.send(msg));

          return;
        }

        ws.send(msg);
      });
    });

    // Reload tabMid so the WebSocket route attaches, then make an edit.
    const reloaded = tabMid.waitForEvent("load");
    await tabMid.keyboard.press("Control+r");
    await reloaded;
    await expect(tabMid.getByLabel("Draftroom menu")).toBeEnabled();

    await tabMid.getByLabel("Document name").fill("First Version");
    await tabMid.getByLabel("Document name").press("Enter");
    await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("data-dirty", "true");

    // Finding 1b: start a slow Save As, then trigger Close Tab while the save is already running.
    // Hold Saved until we type "Newer Version": Finding 2 must abort closing!
    await queueSave(electronApp, { path: inFlightFile, overwrite: true, delayMs: 250 });
    await queueUnsavedClose(electronApp, "save");
    await tabMid.keyboard.press("Control+s");
    await tabMid.waitForTimeout(80);
    await shell.locator('[role="tab"]').nth(1).locator(".tab-close").click();

    // Wait deterministically until the save dialog finished and the host sent Saved, then type a newer edit.
    await savedIntercepted;
    await tabMid.getByLabel("Document name").fill("Newer Version");
    await tabMid.getByLabel("Document name").press("Enter");
    releaseSaved?.();

    // After Saved arrives, stillDirty was true -> close must be aborted so Newer Version is kept!
    await tabMid.waitForTimeout(250);
    await expect(shell.locator('[role="tab"]')).toHaveCount(2);
    await expect(tabMid.getByLabel("Document name")).toHaveValue("Newer Version");
    await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("data-dirty", "true");

    // Discard tabMid cleanly so we can set up Finding 3 with Window 1 (EdgeA) + Window 2 (EdgeB).
    await queueUnsavedClose(electronApp, "discard");
    await shell.locator('[role="tab"]').nth(1).locator(".tab-close").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(1);

    // Connect MCP to Window 1's clean tabA (EdgeA).
    await shell.locator('[role="tab"]').first().click();
    const mcpA = await connectMcp(electronApp, tabA);

    try {
      // Open EdgeB in a second tab, dirty it, and move it to Window 2.
      await shell.getByLabel("New tab").click();
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);
      const tabBId = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

      if (tabBId === null) throw new Error("Missing tabB");
      const tabB = await editorPageForTab(electronApp, tabBId);
      await expect(tabB.getByLabel("Draftroom menu")).toBeEnabled();
      await queueOpen(electronApp, fileB);
      await button(tabB, "Open document").click();
      await expect(tabB.getByLabel("Document name")).toHaveValue("EdgeB");
      await tabB.getByLabel("Document name").fill("EdgeB Modified");
      await tabB.getByLabel("Document name").press("Enter");
      await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("data-dirty", "true");

      await shell.locator('[role="tab"]').nth(1).click({ button: "right" });
      await electronApp.evaluate(() =>
        globalThis.draftroomTestHarness?.clickContextMenu("Move to New Window"),
      );
      await expect.poll(() => shellPages(electronApp).length).toBe(2);

      // Finding 3: Window 1 (EdgeA) is clean when quit starts. Window 2's prompt stays open 900ms.
      // While Window 2's prompt is open, MCP edits Window 1's EdgeA -> quit must re-check and
      // prompt Window 1 instead of exiting and dropping the MCP edit!
      const exited = electronApp.waitForEvent("close", { timeout: 10000 });
      await queueUnsavedClose(electronApp, { choice: "save", delayMs: 900 });
      await queueUnsavedClose(electronApp, "save");

      await electronApp.evaluate(({ app }) => {
        setTimeout(() => app.quit(), 20);
      });

      await tabA.waitForTimeout(150);
      await invoke(mcpA, "set_text_content", {
        updates: [{ nodeId: "sign", html: "MCP Edit During Quit Prompt" }],
      });

      await exited;
    } finally {
      await mcpA.close().catch(() => undefined);
    }

    // Both EdgeB and the mid-quit MCP edit on EdgeA must be saved to disk!
    expect(await readFile(fileB, "utf8")).toContain('"EdgeB Modified"');
    expect(await readFile(fileA, "utf8")).toContain("MCP Edit During Quit Prompt");

    // Finding 5: clean quit must NEVER delete the unreadable recovery file.
    expect(await readFile(corruptRecovery, "utf8")).toBe("{corrupt recovery data");
  } finally {
    await electronApp.close().catch(() => undefined);
  }
});

test("Desktop documents and collaboration storage stay isolated on the stable origin", async () => {
  const info = test.info();
  const profile = info.outputPath("collab-isolation-profile");
  await mkdir(profile, { recursive: true });

  const fileA = info.outputPath("IsoA.draftroom");
  const fileB = info.outputPath("IsoB.draftroom");
  await writeFile(fileA, makeDoc("IsoA", "Desktop A", "Inter Variable"));
  await writeFile(fileB, makeDoc("IsoB", "Desktop B", "Inter Variable"));

  const seedRoomRecord = {
    version: 2,
    roomId: "room_iso_sentinel",
    lastSeq: 7,
    confirmed: null,
  };

  const seedTabRecord = {
    version: 2,
    key: "room_iso_sentinel:client_sentinel",
    roomId: "room_iso_sentinel",
    clientId: "client_sentinel",
    nextOpSeq: 4,
    pending: [],
  };

  const seedBrowserDoc = makeDoc("BrowserOnlyDoc", "NeverLeakIntoDesktop", "Inter Variable");
  let firstOrigin = "";

  const app1 = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(app1);
    const tab1 = await firstEditorPage(app1);
    await expect(tab1.getByLabel("Draftroom menu")).toBeEnabled();
    firstOrigin = new URL(tab1.url()).origin;

    // Seed collaboration IndexedDB (draftroom.collab.v2), browser local-files storage, and user preferences on the stable origin.
    await tab1.evaluate(
      async ({ roomRecord, tabRecord, browserDoc }) => {
        localStorage.setItem("draftroom.document.v1", browserDoc);
        localStorage.setItem("draftroom.nudge.v1", JSON.stringify({ small: 3, large: 15 }));

        await new Promise<void>((resolveDone, rejectDone) => {
          const req = indexedDB.open("draftroom.collab.v2", 1);

          req.addEventListener("upgradeneeded", () => {
            const db = req.result;

            if (!db.objectStoreNames.contains("rooms")) {
              db.createObjectStore("rooms", { keyPath: "roomId" });
            }

            if (!db.objectStoreNames.contains("tabs")) {
              const store = db.createObjectStore("tabs", { keyPath: "key" });
              store.createIndex("byRoom", "roomId", { unique: false });
            }
          });

          req.addEventListener("success", () => {
            const db = req.result;
            const tx = db.transaction(["rooms", "tabs"], "readwrite");
            tx.objectStore("rooms").put(roomRecord);
            tx.objectStore("tabs").put(tabRecord);
            tx.addEventListener("complete", () => {
              db.close();
              resolveDone();
            });
            tx.addEventListener("error", () => {
              db.close();
              rejectDone(tx.error ?? new Error("IndexedDB seed failed"));
            });
          });

          req.addEventListener("error", () =>
            rejectDone(req.error ?? new Error("IndexedDB open failed")),
          );
        });
      },
      { roomRecord: seedRoomRecord, tabRecord: seedTabRecord, browserDoc: seedBrowserDoc },
    );

    // Reload tab1 through the desktop shell to prove seeded collab storage and browser localStorage never hijack a desktop tab.
    const reloaded = tab1.waitForEvent("load");
    await tab1.keyboard.press("Control+r");
    await reloaded;
    await expect(tab1.getByLabel("Draftroom menu")).toBeEnabled();
    await expect(tab1.getByLabel("Document name")).not.toHaveValue("Connecting…");
    await expect(tab1.getByLabel("Document name")).not.toHaveValue("BrowserOnlyDoc");

    // Open, edit, and save IsoA in Tab 1; open and edit IsoB in Tab 2.
    await queueOpen(app1, fileA);
    await button(tab1, "Open document").click();
    await expect(tab1.getByLabel("Document name")).toHaveValue("IsoA");
    await tab1.getByLabel("Document name").fill("IsoA Edited");
    await tab1.getByLabel("Document name").press("Enter");
    await tab1.keyboard.press("Control+s");
    await expect(tab1.locator("output.status")).toHaveText("Saved");

    await shell.getByLabel("New tab").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(2);
    const tab2Id = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

    if (tab2Id === null) throw new Error("Missing tab2");
    const tab2 = await editorPageForTab(app1, tab2Id);
    await expect(tab2.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(app1, fileB);
    await button(tab2, "Open document").click();
    await expect(tab2.getByLabel("Document name")).toHaveValue("IsoB");
    await tab2.getByLabel("Document name").fill("IsoB Edited");
    await tab2.getByLabel("Document name").press("Enter");
    await tab2.keyboard.press("Control+s");
    await expect(tab2.locator("output.status")).toHaveText("Saved");
  } finally {
    await app1.close();
  }

  // Disk files reflect only their respective desktop edits.
  expect(await readFile(fileA, "utf8")).toContain('"IsoA Edited"');
  expect(await readFile(fileB, "utf8")).toContain('"IsoB Edited"');

  // Restart Electron on the same profile -> exact same origin, collab storage & browser localStorage untouched, preferences preserved!
  const app2 = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const page = await firstEditorPage(app2);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    expect(new URL(page.url()).origin).toBe(firstOrigin);
    await expect(page.getByLabel("Document name")).not.toHaveValue("BrowserOnlyDoc");

    const storageState = await page.evaluate(async () => {
      const browserDoc = localStorage.getItem("draftroom.document.v1");
      const nudge = localStorage.getItem("draftroom.nudge.v1");

      const collabRecords = await new Promise<{
        readonly room: unknown;
        readonly tab: unknown;
      }>((resolveDone, rejectDone) => {
        const req = indexedDB.open("draftroom.collab.v2", 1);

        req.addEventListener("success", () => {
          const db = req.result;
          const tx = db.transaction(["rooms", "tabs"], "readonly");
          const roomReq = tx.objectStore("rooms").get("room_iso_sentinel");
          const tabReq = tx.objectStore("tabs").get("room_iso_sentinel:client_sentinel");

          tx.addEventListener("complete", () => {
            const room: unknown = roomReq.result;
            const tab: unknown = tabReq.result;
            db.close();
            resolveDone({ room, tab });
          });
          tx.addEventListener("error", () => {
            db.close();
            rejectDone(tx.error ?? new Error("IndexedDB read failed"));
          });
        });

        req.addEventListener("error", () =>
          rejectDone(req.error ?? new Error("IndexedDB open failed")),
        );
      });

      return { browserDoc, nudge, collabRecords };
    });

    expect(storageState.browserDoc).toBe(seedBrowserDoc);
    expect(storageState.nudge).toBe(JSON.stringify({ small: 3, large: 15 }));
    expect(storageState.collabRecords.room).toEqual(seedRoomRecord);
    expect(storageState.collabRecords.tab).toEqual(seedTabRecord);
  } finally {
    await app2.close();
  }
});

test("Desktop loads Google Fonts under strict CSP, embeds them in vector PDFs, respects privacy toggle, and persists favourites and preference across restart", async () => {
  const info = test.info();
  const profile = info.outputPath("google-fonts-profile");
  await mkdir(profile, { recursive: true });

  const serifWoff2 = await readFile(
    resolve(
      import.meta.dirname,
      "../node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-normal.woff2",
    ),
  );

  const boardId = LayerId.make("gf-board");
  const textId = LayerId.make("gf-text");

  const doc = JSON.stringify({
    version: 1,
    name: "Google Specimen",
    layers: [
      {
        ...newLayer(boardId, "Frame", { x: 0, y: 0, width: 320, height: 180 }),
        name: "GF Board",
        fill: "#fff9eb",
      },
      {
        ...newLayer(textId, "Text", { x: 24, y: 36, width: 260, height: 64 }, boardId),
        name: "Headline",
        fill: "#173f37",
        text: "Google Font Vector Copy",
        fontSize: 24,
      },
    ],
  });

  const filePath = info.outputPath("GoogleSpecimen.draftroom");
  await writeFile(filePath, doc);

  const recordedUrls: string[] = [];

  async function installFakeGoogleRoute(page: Page) {
    await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, async (route) => {
      const url = route.request().url();
      recordedUrls.push(url);
      const parsed = new URL(url);

      if (parsed.hostname === "fonts.googleapis.com" && parsed.pathname === "/css2") {
        const familySpec = parsed.searchParams.get("family") ?? "";
        const rawName = familySpec.split(":")[0] ?? "Playfair Display";
        const family = rawName.replaceAll("+", " ").trim();
        const slug = encodeURIComponent(family.toLowerCase().replaceAll(" ", "-"));

        const css = `@font-face {
  font-family: '${family}';
  font-style: normal;
  font-weight: 200 900;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/${slug}.woff2) format('woff2');
  unicode-range: U+0000-00FF;
}`;

        await route.fulfill({
          status: 200,
          contentType: "text/css; charset=utf-8",
          headers: { "Access-Control-Allow-Origin": "*" },
          body: css,
        });

        return;
      }

      if (parsed.hostname === "fonts.gstatic.com" && parsed.pathname.endsWith(".woff2")) {
        await route.fulfill({
          status: 200,
          contentType: "font/woff2",
          headers: { "Access-Control-Allow-Origin": "*" },
          body: serifWoff2,
        });

        return;
      }

      await route.fulfill({ status: 404, body: "Not found" });
    });
  }

  let firstOrigin = "";

  const app1 = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const page = await firstEditorPage(app1);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    firstOrigin = new URL(page.url()).origin;

    await installFakeGoogleRoute(page);

    // CSP must still block non-Google external hosts (nothing wider than fonts.googleapis.com & fonts.gstatic.com).
    const otherHostBlocked = await page.evaluate(async () => {
      try {
        await fetch("https://example.com/blocked.json");

        return false;
      } catch {
        return true;
      }
    });

    expect(otherHostBlocked).toBe(true);

    await queueOpen(app1, filePath);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Google Specimen");

    // Select Headline, star Playfair Display as a favourite, and apply it (triggers fake Google Fonts CSS + WOFF2).
    await button(page, "Headline").click();
    await page.getByRole("button", { name: "Font family", exact: true }).click();
    const search = page.getByRole("combobox", { name: "Search fonts" });
    await search.fill("Playfair Display");
    await page.getByRole("button", { name: "Add Playfair Display favourite" }).click();
    await page
      .locator('[role="menuitemradio"][data-family="google:Playfair Display"]')
      .first()
      .click();

    await expect
      .poll(() => recordedUrls.some((url) => url.startsWith("https://fonts.googleapis.com/css2")))
      .toBe(true);
    await expect
      .poll(() =>
        recordedUrls.some((url) =>
          url.startsWith("https://fonts.gstatic.com/s/playfair-display.woff2"),
        ),
      )
      .toBe(true);
    await page.evaluate(async () => document.fonts.ready.then(() => true));

    // Export vector PDF via Electron printToPDF and prove the Google font is embedded with selectable text.
    const client = await connectMcp(app1, page);

    try {
      const response = await client.callTool({
        name: "export_combined_pdf",
        arguments: { nodeIds: [boardId], quality: "high" },
      });

      expect(response.isError).toBe(false);
      expect(response.structuredContent).toMatchObject({
        pages: [{ nodeId: boardId, width: 320, height: 180 }],
        mode: "vector",
      });
      expect(response.structuredContent).not.toHaveProperty("missingFonts");

      const outPdf = info.outputPath("desktop-google-font.pdf");
      await writeFile(
        outPdf,
        Buffer.from(decodeMcpPdfResponse(response).content[0].resource.blob, "base64"),
      );

      expect(extractPdfText(outPdf).replaceAll(/\s+/g, " ")).toContain("Google Font Vector Copy");
      const fontsTable = inspectPdfFonts(outPdf);
      // Skia embeds variable WOFF2 faces as either a named CID TrueType subset or an embedded Type 3 vector font.
      expect(fontsTable).toMatch(/\byes\s+(?:yes|no)\s+yes\b/);
      expect(fontsTable).toMatch(/SourceSerif|Playfair|Type 3/i);
      expect(fontsTable).not.toMatch(/DejaVu|Liberation|Inter/i);

      // Turn Google Fonts OFF in preferences (Canvas panel when nothing is selected) ->
      // selecting an uncached Google Font (Lora) and exporting PDF must make zero requests
      // and report missingFonts: ["Lora"].
      await page.locator("main").click({ position: { x: 12, y: 12 } });
      const toggle = page.getByRole("checkbox", { name: "Allow Google Fonts" });
      await expect(toggle).toBeChecked();
      await toggle.uncheck();
      await expect(toggle).not.toBeChecked();

      const countAfterDisable = recordedUrls.length;
      await button(page, "Headline").click();
      await page.getByRole("button", { name: "Font family", exact: true }).click();
      await page.getByRole("combobox", { name: "Search fonts" }).fill("Lora");
      await page.locator('[role="menuitemradio"][data-family="google:Lora"]').first().click();

      await expect(page.locator(".font-notices")).toContainText("Google Fonts disabled");

      const disabledPdf = await client.callTool({
        name: "export_combined_pdf",
        arguments: { nodeIds: [boardId], quality: "high" },
      });

      expect(disabledPdf.isError).toBe(false);
      expect(disabledPdf.structuredContent).toMatchObject({
        mode: "vector",
        missingFonts: ["Lora"],
      });

      const disabledPdfPath = info.outputPath("desktop-google-font-disabled.pdf");
      await writeFile(
        disabledPdfPath,
        Buffer.from(decodeMcpPdfResponse(disabledPdf).content[0].resource.blob, "base64"),
      );
      expect(extractPdfText(disabledPdfPath).replaceAll(/\s+/g, " ")).toContain(
        "Google Font Vector Copy",
      );
      expect(recordedUrls.length).toBe(countAfterDisable);
    } finally {
      await client.close();
    }
  } finally {
    await queueUnsavedClose(app1, "discard").catch(() => undefined);
    await app1.close();
  }

  // Restart Electron on the same profile -> stable port/origin must persist both the Google Fonts preference and favourites!
  const app2 = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const page2 = await firstEditorPage(app2);
    await expect(page2.getByLabel("Draftroom menu")).toBeEnabled();
    expect(new URL(page2.url()).origin).toBe(firstOrigin);

    await expect(page2.getByRole("checkbox", { name: "Allow Google Fonts" })).not.toBeChecked();

    await queueOpen(app2, filePath);
    await button(page2, "Open document").click();
    await button(page2, "Headline").click();

    await page2.getByRole("button", { name: "Font family", exact: true }).click();
    await expect(
      page2.getByRole("button", { name: "Remove Playfair Display favourite" }),
    ).toBeVisible();
  } finally {
    await app2.close();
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

async function fetchBlockedByCsp(page: Page, targetUrl: string): Promise<boolean> {
  return await page.evaluate(async (url) => {
    try {
      await fetch(url);

      return false;
    } catch {
      return true;
    }
  }, targetUrl);
}

test("Desktop collaboration enforces host approval and exact per-tab CSP, shares with undo safety, joins links and invites across two desktop tabs and a browser, preserves local files, and supports MCP", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const info = test.info();
  const profile = info.outputPath("collab-desktop-profile");
  await mkdir(profile, { recursive: true });

  const localSourceFile = info.outputPath("LocalOrigin.draftroom");
  const exportedCopyFile = info.outputPath("ExportedRoomCopy.draftroom");
  const initialFileSource = makeDoc("Local Origin", "Initial Local Copy", "Inter Variable");
  await writeFile(localSourceFile, initialFileSource);

  const db = await createE2eDb();

  const collabServer = await startCollabServer({
    host: "127.0.0.1",
    port: 0,
    dbPath: db.dbPath,
    heartbeatIntervalMs: 2_000,
    peerTimeoutMs: 6_000,
  });

  const webServer = await startStaticEditorServer();
  const browserContext = await browser.newContext();
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const tab1 = await firstEditorPage(electronApp);
    await expect(tab1.getByLabel("Draftroom menu")).toBeEnabled();

    // Open a local .draftroom file and make an unsaved edit before attempting to share.
    await queueOpen(electronApp, localSourceFile);
    await button(tab1, "Open document").click();
    await expect(tab1.getByLabel("Document name")).toHaveValue("Local Origin");

    await button(tab1, "Sign").click();
    const xInput = tab1.getByLabel("x", { exact: true });
    await xInput.fill("95");
    await xInput.press("Enter");
    await expect(tab1.locator('[data-id="sign"]')).toHaveCSS("left", "95px");
    await expect(tab1.locator("header .status")).toHaveText("Unsaved changes");

    // Before approval, the collaboration server MUST be blocked by CSP.
    expect(await fetchBlockedByCsp(tab1, collabServer.url + "/api/server-info")).toBe(true);

    // Denying the native confirmation dialog keeps the server blocked and preserves local edits.
    await tab1.getByTestId("share-button").click();
    const shareDialog = tab1.getByTestId("share-dialog");
    await expect(shareDialog).toBeVisible();
    await shareDialog.getByLabel("Collaboration server").fill(collabServer.url);
    await shareDialog.getByLabel("Your name").fill("Alice Desktop");
    await shareDialog.getByLabel("Your email").fill("alice.desktop@example.test");

    const adminToken = readAdminToken(collabServer);
    await shareDialog.getByLabel("Server admin credential").fill(adminToken);
    await shareDialog.getByRole("radio", { name: /Anyone with the link can access/ }).click();

    await queueConfirm(electronApp, false);
    await shareDialog.getByTestId("confirm-upload-share").click();
    await expect(shareDialog.getByRole("alert")).toContainText("canceled");
    expect(await fetchBlockedByCsp(tab1, collabServer.url + "/api/server-info")).toBe(true);
    await expect(tab1.locator('[data-id="sign"]')).toHaveCSS("left", "95px");

    const windowJsonAfterDeny = await readFile(resolve(profile, "window.json"), "utf8");
    expect(windowJsonAfterDeny).not.toContain(collabServer.url);
    expect(windowJsonAfterDeny).not.toContain(adminToken);

    // Approving the server triggers a clean reload with exact CSP, preserving the open document,
    // unsaved edits, and undo safety without putting any credential in the URL.
    await queueConfirm(electronApp, true);
    const tab1Reloaded = tab1.waitForEvent("load");
    await shareDialog.getByTestId("confirm-upload-share").click();
    await tab1Reloaded;

    // URL must NEVER contain tokens, room credentials, or anything beyond ?tab=...#<desktopKey>.
    expect(tab1.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?tab=[-a-f0-9]+#[-a-f0-9]+$/);
    expect(tab1.url()).not.toContain("token=");
    expect(tab1.url()).not.toContain("room=");

    await expect(tab1.getByTestId("share-dialog").getByTestId("copy-share-link")).toBeVisible({
      timeout: 15_000,
    });
    await expect(tab1.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
    await expect(tab1.locator('[data-id="sign"]')).toHaveCSS("left", "95px");

    // Copy public view link (must not include desktopKey) and invite Bob as Editor.
    const copyLinkBtn = tab1.getByTestId("share-dialog").getByTestId("copy-share-link");
    await expect(copyLinkBtn).toBeEnabled({ timeout: 10_000 });
    await copyLinkBtn.click();
    await expect(
      tab1.getByTestId("share-dialog").getByText("Share link copied to clipboard."),
    ).toBeVisible({
      timeout: 5_000,
    });
    const publicShareLink = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
    expect(publicShareLink).toContain("#room=");
    expect(publicShareLink).toContain("token=");
    expect(publicShareLink).not.toContain(new URL(tab1.url()).hash.slice(1));

    await tab1
      .getByTestId("share-dialog")
      .getByLabel("Invite email address")
      .fill("bob.desktop@example.test");
    await tab1.getByTestId("share-dialog").getByRole("button", { name: "Invite" }).click();
    await expect(tab1.getByTestId("share-dialog").getByText("Sent 1 invitation.")).toBeVisible({
      timeout: 10_000,
    });
    await tab1.getByTestId("share-dialog").getByRole("button", { name: "Close" }).click();

    // Verify pre-share undo/redo safety survived the CSP reload inside the room!
    await tab1.getByTestId("canvas").click({ position: { x: 10, y: 10 } });
    await tab1.keyboard.press("Control+z");
    await expect(tab1.locator('[data-id="sign"]')).toHaveCSS("left", "0px");
    await tab1.keyboard.press("Control+Shift+z");
    await expect(tab1.locator('[data-id="sign"]')).toHaveCSS("left", "95px");

    // Read Bob's one-time invite URL from the server's local mail sink.
    const sentInvites = await readSentInvites(collabServer);
    const bobInvite = sentInvites.find((item) => item.to === "bob.desktop@example.test");

    if (bobInvite === undefined) throw new Error("Expected Bob invitation in mail sink");

    // Open Tab 2 in Electron and accept Bob's pasted invitation link (no second native approval prompt needed!).
    await shell.getByLabel("New tab").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(2);
    const tab2Id = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

    if (tab2Id === null) throw new Error("Missing Tab 2 ID");
    const tab2 = await editorPageForTab(electronApp, tab2Id);
    await expect(tab2.getByLabel("Draftroom menu")).toBeEnabled();

    // Before Tab 2 joins a room, Tab 2 keeps today's exact CSP (cannot reach collabServer!).
    expect(await fetchBlockedByCsp(tab2, collabServer.url + "/api/server-info")).toBe(true);

    await tab2.getByTestId("share-button").click();
    const tab2ShareDialog = tab2.getByTestId("share-dialog");
    await tab2ShareDialog.getByRole("tab", { name: "Open shared link" }).click();
    await tab2ShareDialog.getByLabel("Room or invitation link").fill(bobInvite.inviteUrl);

    const tab2Reloaded = tab2.waitForEvent("load");
    await tab2ShareDialog.getByRole("button", { name: "Open room" }).click();
    await tab2Reloaded;

    const acceptDialog = tab2.getByTestId("accept-invite-dialog");
    await expect(acceptDialog).toBeVisible({ timeout: 10_000 });
    await acceptDialog.getByLabel("Display name").fill("Bob Desktop");
    await acceptDialog.getByTestId("accept-invite-submit").click();
    await expect(tab2.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
    await expect(tab2.locator('[data-id="sign"]')).toHaveCSS("left", "95px");

    // Tab 1 (Alice) and Tab 2 (Bob) are both in the same room with separate identities!
    await expect(tab1.locator('.presence-avatar[aria-label*="Bob Desktop"]')).toBeVisible({
      timeout: 10_000,
    });
    await expect(tab2.locator('.presence-avatar[aria-label*="Alice Desktop"]')).toBeVisible({
      timeout: 10_000,
    });

    // Open a real web browser tab using the copied share link -> desktop + browser in the same room!
    const shareHash = publicShareLink.slice(publicShareLink.indexOf("#"));
    const browserPage = await browserContext.newPage();
    await browserPage.goto(webServer.url + "/" + shareHash);
    await expect(browserPage.locator('[data-collab-status="synced"]')).toBeVisible({
      timeout: 10_000,
    });
    await expect(browserPage.locator('[data-id="sign"]')).toHaveCSS("left", "95px");
    await expect(tab1.locator('.presence-avatar[data-peer-guest="true"]')).toBeVisible({
      timeout: 10_000,
    });

    // Live edit from Tab 2 (Bob) syncs to both Tab 1 (Alice) and the browser!
    await button(tab2, "Sign").click();
    const bobX = tab2.getByLabel("x", { exact: true });
    await bobX.fill("160");
    await bobX.press("Enter");
    await expect(tab1.locator('[data-id="sign"]')).toHaveCSS("left", "160px");
    await expect(browserPage.locator('[data-id="sign"]')).toHaveCSS("left", "160px");

    // MCP editing works in a desktop room tab and syncs live to Tab 2 and the browser!
    await shell.locator('[role="tab"]').nth(0).click();
    const mcpClient = await connectMcp(electronApp, tab1);

    try {
      expect(await invoke(mcpClient, "get_basic_info")).toMatchObject({
        document: { name: "Local Origin" },
      });
      await invoke(mcpClient, "set_text_content", {
        updates: [{ nodeId: "sign", html: "MCP Desktop Room Edit" }],
      });
      await expect(tab1.locator('[data-id="sign"] .copy')).toHaveText("MCP Desktop Room Edit");
      await expect(tab2.locator('[data-id="sign"] .copy')).toHaveText("MCP Desktop Room Edit");
      await expect(browserPage.locator('[data-id="sign"] .copy')).toHaveText(
        "MCP Desktop Room Edit",
      );
    } finally {
      await mcpClient.close();
    }

    // Room tab semantics:
    // 1) Original LocalOrigin.draftroom on disk was NEVER modified or overwritten!
    expect(await readFile(localSourceFile, "utf8")).toBe(initialFileSource);

    // 2) Modifying LocalOrigin.draftroom on disk triggers NO conflict banner on the room tab.
    await writeFile(localSourceFile, makeDoc("External Disk Edit", "Disk Only", "Inter Variable"));
    await tab1.waitForTimeout(200);
    await expect(button(tab1, "Keep mine")).toHaveCount(0);

    // 3) Save copy exports a standalone .draftroom file without binding Tab 1 to disk.
    await queueSave(electronApp, exportedCopyFile);
    await tab1.getByRole("button", { name: "Save copy" }).click();
    await expect
      .poll(async () => {
        try {
          return await readFile(exportedCopyFile, "utf8");
        } catch {
          return "";
        }
      })
      .toContain("MCP Desktop Room Edit");
    await writeFile(exportedCopyFile, makeDoc("After Copy Edit", "Unwatched", "Inter Variable"));
    await tab1.waitForTimeout(200);
    await expect(button(tab1, "Keep mine")).toHaveCount(0);

    // 4) New / Open inside a room tab is refused without losing room state.
    await tab1.getByLabel("Draftroom menu").selectOption("New");
    await expect(tab1.locator("header .status")).toContainText("Leave the collaborative room");
    await expect(tab1.locator('[data-id="sign"] .copy')).toHaveText("MCP Desktop Room Edit");

    // 5) A third tab without a room keeps today's exact CSP (cannot reach collabServer!).
    await shell.getByLabel("New tab").click();
    await expect(shell.locator('[role="tab"]')).toHaveCount(3);
    const tab3Id = await shell.locator('[role="tab"]').nth(2).getAttribute("data-tab-id");

    if (tab3Id === null) throw new Error("Missing Tab 3 ID");
    const tab3 = await editorPageForTab(electronApp, tab3Id);
    await expect(tab3.getByLabel("Draftroom menu")).toBeEnabled();
    expect(await fetchBlockedByCsp(tab3, collabServer.url + "/api/server-info")).toBe(true);

    // 6) A dirty local tab confirms before discarding local edits when joining a pasted room link.
    await tab3.getByLabel("Document name").fill("Keep Local Work");
    await tab3.getByLabel("Document name").press("Enter");
    await expect(tab3.locator("header .status")).toHaveText("Unsaved changes");

    await tab3.getByTestId("share-button").click();
    const tab3Share = tab3.getByTestId("share-dialog");
    await tab3Share.getByRole("tab", { name: "Open shared link" }).click();
    await tab3Share.getByLabel("Room or invitation link").fill(publicShareLink);
    await queueConfirm(electronApp, false);
    await tab3Share.getByRole("button", { name: "Open room" }).click();
    await expect(tab3.getByLabel("Document name")).toHaveValue("Keep Local Work");
    expect(await fetchBlockedByCsp(tab3, collabServer.url + "/api/server-info")).toBe(true);

    // Confirming discard lets Tab 3 join directly from the pasted #room=... link.
    await queueConfirm(electronApp, true);
    const tab3Reloaded = tab3.waitForEvent("load");
    await tab3Share.getByRole("button", { name: "Open room" }).click();
    await tab3Reloaded;
    await expect(tab3.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
    await expect(tab3.locator('[data-id="sign"] .copy')).toHaveText("MCP Desktop Room Edit");

    // 7) Leaving a room reloads Tab 3 back to baseline CSP while keeping the local copy visible.
    await tab3.getByTestId("share-button").click();
    const tab3Left = tab3.waitForEvent("load");
    await tab3.getByTestId("share-dialog").getByTestId("leave-room-button").click();
    await tab3Left;
    await expect(tab3.getByLabel("Draftroom menu")).toBeEnabled();
    await expect(tab3.locator("[data-collab-status]")).toHaveCount(0);
    await expect(tab3.locator('[data-id="sign"] .copy')).toHaveText("MCP Desktop Room Edit");
    expect(await fetchBlockedByCsp(tab3, collabServer.url + "/api/server-info")).toBe(true);
  } finally {
    await browserContext.close();
    await electronApp.close();
    await webServer.close();
    await collabServer.close();
    await db.remove();
  }
});

test("Desktop collaboration restores room tabs across quit and reopen including offline edits, and removing an approved server blocks it again", async () => {
  test.setTimeout(90_000);
  const info = test.info();
  const profile = info.outputPath("collab-restart-profile");
  await mkdir(profile, { recursive: true });

  const db = await createE2eDb();

  let collabServer: CollabServer = await startCollabServer({
    host: "127.0.0.1",
    port: 0,
    dbPath: db.dbPath,
    heartbeatIntervalMs: 1_000,
    peerTimeoutMs: 3_000,
  });

  const collabPort = Number(new URL(collabServer.url).port);
  const collabUrl = collabServer.url;
  const adminToken = readAdminToken(collabServer);

  const app1 = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(app1);
    const tab1 = await firstEditorPage(app1);
    await expect(tab1.getByLabel("Draftroom menu")).toBeEnabled();

    // Create a shared room in Tab 1.
    await tab1.getByTestId("share-button").click();
    const dialog = tab1.getByTestId("share-dialog");
    await dialog.getByLabel("Collaboration server").fill(collabUrl);
    await dialog.getByLabel("Your name").fill("Offline Alice");
    await dialog.getByLabel("Your email").fill("offline.alice@example.test");
    await dialog.getByLabel("Server admin credential").fill(adminToken);

    await queueConfirm(app1, true);
    const reloaded = tab1.waitForEvent("load");
    await dialog.getByTestId("confirm-upload-share").click();
    await reloaded;

    await expect(tab1.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
    await tab1.getByTestId("share-dialog").getByRole("button", { name: "Close" }).click();

    // Stop the collaboration server so Tab 1 goes offline, then make an edit offline!
    await collabServer.close();
    await expect(tab1.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });

    const nameInput = tab1.getByLabel("Document name");
    await nameInput.fill("Edited Offline Before Quit");
    await nameInput.press("Enter");
    await expect(nameInput).toHaveValue("Edited Offline Before Quit");

    // Room tab with durable IndexedDB offline edits is NOT marked dirty on the tab strip and quits cleanly without a save prompt.
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "false");
  } finally {
    await app1.close();
  }

  // Room tab must NEVER have created a local crash-recovery snapshot in <profile>/recovery/.
  const emptyEntries: string[] = [];
  const recoveryEntries = await readdir(resolve(profile, "recovery")).catch(() => emptyEntries);
  expect(recoveryEntries.filter((name) => name.endsWith(".json"))).toEqual([]);

  // Restart the collaboration server on the EXACT same port and DB, then reopen Electron!
  collabServer = await startCollabServer({
    host: "127.0.0.1",
    port: collabPort,
    dbPath: db.dbPath,
    heartbeatIntervalMs: 1_000,
    peerTimeoutMs: 3_000,
  });

  const app2 = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const tab = await firstEditorPage(app2);
    await expect(tab.getByLabel("Draftroom menu")).toBeEnabled();

    // Reopen restores the room tab automatically and replays the offline edit to the server!
    await expect(tab.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });
    await expect(tab.getByLabel("Document name")).toHaveValue("Edited Offline Before Quit");

    // Remove the approved server from the Share dialog -> reloads back to baseline CSP and blocks the server!
    await tab.getByTestId("share-button").click();
    const shareDialog = tab.getByTestId("share-dialog");
    const approvedSection = shareDialog.getByTestId("desktop-approved-servers");
    await expect(approvedSection).toContainText(collabUrl);

    const tightenedReload = tab.waitForEvent("load");
    await approvedSection.getByTestId("remove-approved-server").click();
    await tightenedReload;

    await expect(tab.getByLabel("Draftroom menu")).toBeEnabled();
    await expect(tab.locator("[data-collab-status]")).toHaveCount(0);
    expect(await fetchBlockedByCsp(tab, collabUrl + "/api/server-info")).toBe(true);

    const windowJsonAfterRemove = await readFile(resolve(profile, "window.json"), "utf8");
    expect(windowJsonAfterRemove).not.toContain(collabUrl);
  } finally {
    await app2.close();
    await collabServer.close();
    await db.remove();
  }
});

test("A tab that loads again keeps the keyboard focus on its tab", async () => {
  const info = test.info();
  const profile = info.outputPath("tab-focus-profile");
  await mkdir(profile, { recursive: true });
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const page = await firstEditorPage(electronApp);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    const tab = shell.locator('[role="tab"]');
    await tab.focus();
    await expect(tab).toBeFocused();

    await page.reload();
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    // Let the state of the loaded page reach the tab strip.
    await page.waitForTimeout(300);
    await expect(tab).toBeFocused();
  } finally {
    await electronApp.close();
  }
});

test("A tab drag survives a change to another tab", async () => {
  const info = test.info();
  const profile = info.outputPath("tab-drag-profile");
  await mkdir(profile, { recursive: true });
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const page = await firstEditorPage(electronApp);
    const name = page.getByLabel("Document name");
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    const tabs = shell.locator('[role="tab"]');
    await shell.getByLabel("New tab").click();
    await expect(tabs).toHaveCount(2);

    const [from, to] = await Promise.all([
      tabs.nth(0).locator(".tab-title").boundingBox(),
      tabs.nth(1).locator(".tab-title").boundingBox(),
    ]);

    if (from === null || to === null) throw new Error("Expected two visible tabs");

    const rename = async (next: string) => {
      await name.fill(next);
      await name.press("Enter");
      await expect(name).toHaveValue(next);
      // Let the new title reach the tab strip.
      await page.waitForTimeout(150);
    };

    await shell.mouse.move(from.x + 10, from.y + 5);
    await shell.mouse.down();
    await rename("Pressed");
    await shell.mouse.move(from.x + 30, from.y + 5, { steps: 4 });
    await rename("Dragged");
    await shell.mouse.move(to.x + 20, to.y + 5, { steps: 4 });
    // A target that has just been replaced does not accept the drop.
    await rename("Dropped");
    await shell.mouse.up();
    await expect(tabs.nth(1)).toContainText("Dropped");
    await expect(tabs.nth(0)).not.toContainText("Dropped");

    // A release that the window never sees must not freeze the strip.
    await tabs.nth(1).dispatchEvent("pointerdown", { button: 0, buttons: 1 });
    await rename("Missed");
    await expect(tabs.nth(1)).toContainText("Dropped");
    // Switching tabs from the keyboard moves the focus while the button is still down.
    await shell.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(tabs.nth(1)).toContainText("Dropped");
    await tabs.nth(1).dispatchEvent("pointermove", { buttons: 0 });
    await expect(tabs.nth(1)).toContainText("Missed");

    // A press right after a click holds the strip still, even before that click has ended.
    await tabs.nth(1).evaluate((tab) => {
      window.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
      tab.dispatchEvent(new PointerEvent("pointerdown", { button: 0, buttons: 1, bubbles: true }));
    });
    await rename("Pressed again");
    await expect(tabs.nth(1)).toContainText("Missed");
    await tabs.nth(1).dispatchEvent("pointermove", { buttons: 0 });
    await expect(tabs.nth(1)).toContainText("Pressed again");

    // Clicking another tab ends a rename and still selects that tab.
    await tabs.nth(1).dblclick();
    await shell.getByLabel("Rename tab").fill("Renamed");
    await tabs.nth(0).click();
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(tabs.nth(1)).toContainText("Renamed");
  } finally {
    await queueUnsavedClose(electronApp, "discard");
    await electronApp.close();
  }
});

test("Desktop export settings stay with their own file", async () => {
  const info = test.info();
  const profile = info.outputPath("export-settings-profile");
  const mill = info.outputPath("Mill.draftroom");
  const copy = info.outputPath("Mill copy.draftroom");
  const third = info.outputPath("Mill third.draftroom");
  await mkdir(profile, { recursive: true });
  // Both files hold a layer with the same ID, as a copied file does.
  await Promise.all([mill, copy].map((path) => writeFile(path, makeDoc("Mill"))));
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const page = await firstEditorPage(electronApp);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();

    await page.evaluate((path) => {
      localStorage.setItem(
        "draftroom.export-settings.v1",
        JSON.stringify([
          { file: "desktop:" + path, layer: "sign", settings: { format: "webp", scale: 2 } },
        ]),
      );
    }, mill);
    await page.reload();
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    const exports = page.getByRole("region", { name: "Export" });

    await queueOpen(electronApp, mill);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Mill");
    await button(page, "Sign").click();
    await expect(exports).toContainText("exports WebP · 2× again");

    await queueOpen(electronApp, copy);
    await button(page, "Open document").click();
    await expect(exports).toHaveCount(0);
    await button(page, "Sign").click();
    await expect(exports).toBeVisible();
    await expect(exports).not.toContainText("again");

    // An export that ends after another file was opened still belongs to its own file.
    const shell = await firstShellPage(electronApp);
    await queueSave(electronApp, third);
    await page.keyboard.press("Control+Shift+s");
    await expect(shell.locator('[role="tab"]')).toHaveAttribute("title", third);
    await page.evaluate(() => {
      const released = new Promise((done) => {
        window.addEventListener("release-export", done, { once: true });
      });

      globalThis.Image = class extends Image {
        override async decode() {
          await released;
          await super.decode();
        }
      };
    });
    await page.getByLabel("Export format").selectOption("png");
    await button(page, "Download PNG").click();
    await queueOpen(electronApp, copy);
    await button(page, "Open document").click();
    await expect(exports).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event("release-export")));
    await expect(page.getByRole("status").filter({ hasText: "Downloaded" })).toBeVisible();
    await button(page, "Sign").click();
    await expect(exports).toBeVisible();
    await expect(exports).not.toContainText("again");
    await queueOpen(electronApp, third);
    await button(page, "Open document").click();
    await expect(exports).toHaveCount(0);
    await button(page, "Sign").click();
    await expect(exports).toContainText("exports PNG");
  } finally {
    await electronApp.close();
  }
});

test("Desktop asks once for the folder of a batch export and never replaces a file", async () => {
  const info = test.info();
  const profile = info.outputPath("export-batch-profile");
  const file = info.outputPath("Mill.draftroom");
  const folder = info.outputPath("exports");
  await Promise.all([profile, folder].map((path) => mkdir(path, { recursive: true })));
  await writeFile(file, makeDoc("Mill"));
  await writeFile(resolve(folder, "Sign.svg"), "mine");
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const page = await firstEditorPage(electronApp);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(electronApp, file);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Mill");
    await button(page, "Sign").click();
    await button(page, "Add export").click();
    await page.getByLabel("Export 1 format").selectOption("svg");
    await button(page, "Add export").click();
    await page.getByLabel("Export 1 format").selectOption("html");
    const status = page.locator("header .status");

    // Cancelling the dialog exports nothing.
    await queueFolder(electronApp, null);
    await page.locator(".export-batch-action").click();
    await expect(page.locator(".export-batch-action")).toBeEnabled();
    await queueFolder(electronApp, folder);
    await page.locator(".export-batch-action").click();
    // The font of this file is not installed, and every export says so.
    const missing = " (missing fonts: Absent Mill Type)";
    await expect(status).toHaveText("Exported 2 files" + missing);
    await expect
      .poll(async () => (await readdir(folder)).toSorted())
      .toEqual(["Sign (2).svg", "Sign.html", "Sign.svg"]);
    expect(await readFile(resolve(folder, "Sign.svg"), "utf8")).toBe("mine");

    // The next single file asks for its own location again.
    await button(page, "Remove export 1").click();
    await page.locator(".export-batch-action").click();
    await expect(status).toHaveText("Downloaded Sign.svg" + missing);
    await expect
      .poll(() => readFile(resolve(profile, "download-Sign.svg"), "utf8").catch(() => ""))
      .toContain("<svg");
    expect(await readdir(folder)).toHaveLength(3);
  } finally {
    await queueUnsavedClose(electronApp, "discard");
    await electronApp.close();
  }
});

test("Desktop export settings of an unsaved file stay in its tab and follow it when saved", async () => {
  const info = test.info();
  const profile = info.outputPath("unsaved-export-profile");
  const saved = info.outputPath("Poster.draftroom");
  const second = info.outputPath("Second.draftroom");
  await mkdir(profile, { recursive: true });
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const page = await firstEditorPage(electronApp);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    const again = "exports WebP · 2× again";
    await button(page, "FORMA").click();
    await page.getByLabel("Export format").selectOption("webp");
    await button(page, "Download WebP").click();
    const exports = page.getByRole("region", { name: "Export" });
    await expect(exports).toContainText(again);

    // A second untitled tab holds the same sample layers.
    await shell.getByLabel("New tab").click();
    const tabs = shell.locator('[role="tab"]');
    await expect(tabs).toHaveCount(2);
    const tabId = await tabs.nth(1).getAttribute("data-tab-id");

    if (tabId === null) throw new Error("Missing second tab ID");
    const other = await editorPageForTab(electronApp, tabId);
    await button(other, "FORMA").click();
    await expect(other.getByRole("region", { name: "Export" })).toBeVisible();
    await expect(other.getByRole("region", { name: "Export" })).not.toContainText("again");

    await tabs.nth(0).click();
    await queueSave(electronApp, saved);
    await page.keyboard.press("Control+s");
    await expect(tabs.nth(0)).toHaveAttribute("title", saved);
    await expect(exports).toContainText(again);

    // An export that is still running during the save belongs to the new file too.
    await page.getByLabel("Export format").selectOption("mp4");
    await page.evaluate(() => {
      const released = new Promise((done) => {
        window.addEventListener("release-export", done, { once: true });
      });

      globalThis.VideoEncoder = class extends VideoEncoder {
        override async flush() {
          await released;
          await super.flush();
        }
      };
    });
    await button(page, "Download MP4").click();
    await expect(page.getByLabel("Cancel video export")).toBeVisible();
    await queueSave(electronApp, second);
    await page.keyboard.press("Control+Shift+s");
    await expect(tabs.nth(0)).toHaveAttribute("title", second);
    await page.evaluate(() => window.dispatchEvent(new Event("release-export")));
    await expect(exports).toContainText("exports MP4");
  } finally {
    await electronApp.close();
  }
});

test("Desktop Save copy keeps edits the room refused, and only then forgets them", async () => {
  test.setTimeout(90_000);
  const info = test.info();
  const profile = info.outputPath("collab-refused-profile");
  const savedCopy = info.outputPath("Refused.draftroom");
  await mkdir(profile, { recursive: true });
  const db = await createE2eDb();
  const timing = { heartbeatIntervalMs: 1_000, peerTimeoutMs: 3_000 };

  let collabServer: CollabServer = await startCollabServer({
    host: "127.0.0.1",
    port: 0,
    dbPath: db.dbPath,
    ...timing,
  });

  const { port } = collabServer;
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const tab = await firstEditorPage(electronApp);
    await expect(tab.getByLabel("Draftroom menu")).toBeEnabled();
    await tab.getByTestId("share-button").click();
    const dialog = tab.getByTestId("share-dialog");
    await dialog.getByLabel("Collaboration server").fill(collabServer.url);
    await dialog.getByLabel("Your name").fill("Refused Alice");
    await dialog.getByLabel("Your email").fill("refused.alice@example.test");
    await dialog.getByLabel("Server admin credential").fill(readAdminToken(collabServer));
    await queueConfirm(electronApp, true);
    const reloaded = tab.waitForEvent("load");
    await dialog.getByTestId("confirm-upload-share").click();
    await reloaded;
    await expect(tab.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
    await tab.getByTestId("share-dialog").getByRole("button", { name: "Close" }).click();

    // Edit while offline, then come back as a viewer. The room refuses the edit.
    await collabServer.close();
    await expect(tab.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });
    await tab.getByLabel("Document name").fill("Offline Work");
    await tab.getByLabel("Document name").press("Enter");
    demoteMembersToViewer(db.dbPath);
    collabServer = await startCollabServer({
      host: "127.0.0.1",
      port,
      dbPath: db.dbPath,
      ...timing,
    });
    const backup = tab.getByTestId("download-unsynced-backup");
    await expect(backup).toBeVisible({ timeout: 20_000 });
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "true");

    await queueSave(electronApp, savedCopy);
    await tab.getByRole("button", { name: "Save copy" }).click();
    await expect(backup).toHaveCount(0);
    expect(await readFile(savedCopy, "utf8")).toContain("Offline Work");
    await expect(shell.locator('[role="tab"]').first()).toHaveAttribute("data-dirty", "false");
  } finally {
    await electronApp.close();
    await collabServer.close();
    await db.remove();
  }
});

test("Desktop comments go with the file when it is shared, copied and taken out of its room", async () => {
  test.setTimeout(90_000);
  const info = test.info();
  const profile = info.outputPath("collab-comments-profile");
  const savedCopy = info.outputPath("Commented.draftroom");
  await mkdir(profile, { recursive: true });
  const db = await createE2eDb();

  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkWPjfDwAEfQHzbpFsPDAAAAAElFTkSuQmCC",
    "base64",
  );

  const collabServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const tab = await firstEditorPage(electronApp);
    await expect(tab.getByLabel("Draftroom menu")).toBeEnabled();
    await tab.getByTestId("canvas").click({ position: { x: 12, y: 200 } });
    await tab.keyboard.press("c");
    await tab.getByTestId("canvas").click({ position: { x: 60, y: 260 } });
    const composer = tab.getByTestId("comment-composer");
    await composer.getByLabel("New comment").fill("Check the sign");
    await composer.locator('input[type="file"]').setInputFiles({
      name: "proof.png",
      mimeType: "image/png",
      buffer: pixel,
    });
    await composer.getByRole("button", { name: "Post", exact: true }).click();
    await expect(tab.locator("[data-comment-pin]")).toHaveCount(1);

    // Approving the server reloads the tab before the upload. The comment must survive that.
    await tab.getByTestId("share-button").click();
    const dialog = tab.getByTestId("share-dialog");
    await dialog.getByLabel("Collaboration server").fill(collabServer.url);
    await dialog.getByLabel("Your name").fill("Olive Owner");
    await dialog.getByLabel("Your email").fill("olive@example.test");
    await dialog.getByLabel("Server admin credential").fill(readAdminToken(collabServer));
    await queueConfirm(electronApp, true);
    const reloaded = tab.waitForEvent("load");
    await dialog.getByTestId("confirm-upload-share").click();
    await reloaded;
    await expect(tab.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
    await dialog.getByRole("button", { name: "Close" }).click();

    // The room's own content policy must let the comment image load.
    await tab.locator("[data-comment-pin]").first().click();
    const popover = tab.getByTestId("comment-thread-popover");
    await expect(popover).toContainText("Check the sign");
    await popover.getByRole("button", { name: "Open attachment proof.png" }).click();
    const picture = tab.getByTestId("comment-lightbox").getByRole("img", { name: "proof.png" });
    await expect(picture).toHaveJSProperty("naturalWidth", 1);
    await tab.keyboard.press("Escape");
    await popover.getByRole("button", { name: "Close thread" }).click();

    await queueSave(electronApp, savedCopy);
    await tab.keyboard.press("Control+s");
    await expect(tab.locator("header .status")).toHaveText("Saved copy");
    const copy = await readSavedDesign(savedCopy);
    expect(copy.comments[0]?.messages[0]?.body).toBe("Check the sign");
    expect(copy.comments[0]?.messages[0]?.attachments[0]?.dataUrl).toBe(
      "data:image/png;base64," + pixel.toString("base64"),
    );

    // Leaving reloads the tab as a local file, which keeps the comment and its image.
    await tab.getByTestId("share-button").click();
    const left = tab.waitForEvent("load");
    await dialog.getByTestId("leave-room-button").click();
    await left;
    await expect(tab.locator('[data-collab-status="synced"]')).toHaveCount(0);
    await tab.locator("[data-comment-pin]").first().click();
    await popover.getByRole("button", { name: "Open attachment proof.png" }).click();
    await expect(picture).toHaveJSProperty("naturalWidth", 1);
  } finally {
    await electronApp.close();
    await collabServer.close();
    await db.remove();
  }
});

/** Open a file from the dashboard. Its card must be in the folder shown first. */
async function openFromDashboard(page: Page, name: string) {
  await page.keyboard.press("Control+Shift+d");
  await button(page, "Open " + name).click();
  await expect(page.getByRole("dialog", { name: "Personal files" })).toHaveCount(0);
  await expect(page.getByLabel("Document name")).toHaveValue(name);
}

async function renameDocument(page: Page, name: string) {
  await page.getByLabel("Document name").fill(name);
  await page.getByLabel("Document name").press("Enter");
}

test("Saving another dashboard file never replaces the disk file of the first one", async () => {
  const info = test.info();
  const profile = info.outputPath("dashboard-save-profile");
  const mill = info.outputPath("Mill.draftroom");
  const copy = info.outputPath("Copy.draftroom");
  await mkdir(profile, { recursive: true });
  await writeFile(mill, makeDoc("Mill"));
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const page = await firstEditorPage(electronApp);
    const status = page.locator("header .status");
    const tab = shell.locator('[role="tab"]');
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(electronApp, mill);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Mill");
    await expect(tab).toHaveAttribute("title", mill);

    // A duplicate from the menu has no place on disk yet, so Save asks for one.
    await page.keyboard.press("Control+Shift+d");
    await page.locator(".file-card", { hasText: "Mill" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
    await button(page, "Open Mill copy").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Mill copy");
    await renameDocument(page, "Renamed copy");
    await queueSave(electronApp, null);
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Unsaved changes");
    expect(await readFile(mill, "utf8")).toBe(makeDoc("Mill"));

    await queueSave(electronApp, copy);
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Saved");
    await expect(tab).toHaveAttribute("title", copy);
    expect(await readSavedDesign(copy)).toMatchObject({ design: { name: "Renamed copy" } });
    expect(await readFile(mill, "utf8")).toBe(makeDoc("Mill"));

    // Each file keeps its own place on disk, and Save no longer asks.
    await openFromDashboard(page, "Mill");
    await expect(status).toHaveText("Saved");
    await expect(tab).toHaveAttribute("title", mill);
    await renameDocument(page, "Mill two");
    await expect(status).toHaveText("Unsaved changes");
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Saved");
    expect(await readSavedDesign(mill)).toMatchObject({ design: { name: "Mill two" } });
    expect(await readSavedDesign(copy)).toMatchObject({ design: { name: "Renamed copy" } });

    // The older toolbar command and a new file are no different.
    await page.keyboard.press("Control+Shift+d");
    await button(page, "Select Mill two").click();
    await button(page, "Duplicate files").click();
    await button(page, "Open Mill two copy").click();
    await queueSave(electronApp, null);
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Unsaved changes");
    await page.keyboard.press("Control+Shift+d");
    await button(page, "New file").click();
    await expect(page.getByLabel("Document name")).toHaveValue(/^[A-Z][a-z]+ [a-z]+$/);
    await queueSave(electronApp, null);
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Unsaved changes");
    expect(await readSavedDesign(mill)).toMatchObject({ design: { name: "Mill two" } });
    expect(await readSavedDesign(copy)).toMatchObject({ design: { name: "Renamed copy" } });
  } finally {
    await queueUnsavedClose(electronApp, "discard");
    await electronApp.close();
  }
});

async function postComment(page: Page, text: string) {
  await page.keyboard.press("Escape");
  await page.getByTestId("canvas").click({ position: { x: 12, y: 200 } });
  await page.keyboard.press("c");
  await page.getByTestId("canvas").click({ position: { x: 60, y: 260 } });
  const composer = page.getByTestId("comment-composer");
  await composer.getByLabel("New comment").fill(text);
  await composer.getByRole("button", { name: "Post", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
}

test("Each dashboard file keeps its disk changes, comments and unsaved work in its tab", async () => {
  const info = test.info();
  const profile = info.outputPath("dashboard-files-profile");
  const mill = info.outputPath("Mill.draftroom");
  const dock = info.outputPath("Dock.draftroom");
  await mkdir(profile, { recursive: true });
  await Promise.all([writeFile(mill, makeDoc("Mill")), writeFile(dock, makeDoc("Dock"))]);
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const tabs = shell.locator('[role="tab"]');
    const page = await firstEditorPage(electronApp);
    const status = page.locator("header .status");
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(electronApp, mill);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Mill");
    await postComment(page, "Check the mill");
    await expect(status).toHaveText("Unsaved changes");

    // Another tab has comments of its own.
    await shell.getByLabel("New tab").click();
    await expect(tabs).toHaveCount(2);
    const otherId = await tabs.nth(1).getAttribute("data-tab-id");

    if (otherId === null) throw new Error("Missing second tab ID");
    const other = await editorPageForTab(electronApp, otherId);
    await expect(other.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(electronApp, dock);
    await button(other, "Open document").click();
    await expect(other.getByLabel("Document name")).toHaveValue("Dock");
    await postComment(other, "Check the dock");
    await other.keyboard.press("Control+s");
    await expect(other.locator("header .status")).toHaveText("Saved");
    await tabs.nth(0).click();

    // Coming back to a file brings its own unsaved comments, not those of the other tab.
    await page.keyboard.press("Control+Shift+d");
    await button(page, "New file").click();
    const blankName = await page.getByLabel("Document name").inputValue();
    expect(blankName).toMatch(/^[A-Z][a-z]+ [a-z]+$/);
    await openFromDashboard(page, "Mill");
    await expect(status).toHaveText("Unsaved changes");
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Saved");
    const saved = await readSavedDesign(mill);
    expect(saved.comments.map((thread) => thread.messages[0].body)).toEqual(["Check the mill"]);

    // A change on disk while another file was open is still a conflict.
    await openFromDashboard(page, blankName);
    await writeFile(mill, makeDoc("Outside"));
    await openFromDashboard(page, "Mill");
    await expect(button(page, "Keep mine")).toBeVisible();
    await renameDocument(page, "Mine");
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Unsaved changes");
    expect(await readFile(mill, "utf8")).toBe(makeDoc("Outside"));
    await button(page, "Keep mine").click();
    await expect(button(page, "Keep mine")).toHaveCount(0);
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Saved");

    // The new file is on no disk, so the tab still has unsaved work and does not close by itself.
    await expect(tabs.nth(0)).toHaveAttribute("data-dirty", "true");
    await queueUnsavedClose(electronApp, "save");
    await page.keyboard.press("Control+w");
    await expect
      .poll(() => electronApp.evaluate(() => globalThis.draftroomTestHarness?.infoDialogs()))
      .toMatchObject([{ message: "Other files in this tab are not saved yet." }]);
    await expect(tabs).toHaveCount(2);
    expect(await readSavedDesign(mill)).toMatchObject({ design: { name: "Mine" } });
  } finally {
    await queueUnsavedClose(electronApp, "discard");
    await electronApp.close();
  }
});

async function reloadTab(page: Page) {
  const loaded = page.waitForEvent("load");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+r");
  await loaded;
  await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
}

/** End the app as a crash would, without any chance to save or ask. */
async function killDesktop(electronApp: ElectronApplication) {
  const { pid } = electronApp.process();

  if (pid === undefined) throw new Error("Missing Electron process");
  const closed = electronApp.waitForEvent("close");
  process.kill(pid, "SIGKILL");
  await closed;
}

/** Open a file of the only tab, and wait until its recovery file says that it is open. */
async function openAndKeep(page: Page, name: string, profile: string) {
  const directory = resolve(profile, "recovery");
  const before = Date.now();
  await openFromDashboard(page, name);

  await expect
    .poll(async () => {
      // A copy that is still being written has another ending, and a crash would lose it.
      const names = await readdir(directory).catch(() => []);
      const file = names.find((item) => item.endsWith(".json"));

      if (file === undefined) return "";
      const text = await readFile(resolve(directory, file), "utf8").catch(() => "");
      const savedAt = Number(/"savedAt":(\d+)/.exec(text)?.[1] ?? 0);

      return savedAt >= before ? /"title":"([^"]*)"/.exec(text)?.[1] : "";
    })
    .toBe(name);
}

async function expectTabFiles(page: Page, profile: string) {
  const status = page.locator("header .status");
  await expect(page.getByLabel("Document name")).toHaveValue("Sketch");
  await expect(status).toHaveText("Unsaved changes");
  await openFromDashboard(page, "Mill two");
  await expect(status).toHaveText("Unsaved changes");
  await expect(page.locator("[data-comment-pin]")).toHaveCount(1);
  await openFromDashboard(page, "Dock");
  await expect(status).toHaveText("Saved");
  await expect(page.locator("[data-comment-pin]")).toHaveCount(0);
  await openAndKeep(page, "Sketch", profile);
}

test("Every file of a tab survives a reload, a page crash and an app crash", async () => {
  test.setTimeout(90_000);
  const info = test.info();
  const profile = info.outputPath("tab-files-profile");
  const mill = info.outputPath("Mill.draftroom");
  const dock = info.outputPath("Dock.draftroom");
  await mkdir(profile, { recursive: true });
  await writeFile(mill, makeDoc("Mill"));

  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

  try {
    const shell = await firstShellPage(electronApp);
    const tab = shell.locator('[role="tab"]').first();
    const page = await firstEditorPage(electronApp);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();

    // One file with unsaved edits, one that is saved, and an open one that is on no disk.
    await queueOpen(electronApp, mill);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Mill");
    await renameDocument(page, "Mill two");
    await postComment(page, "Check the mill");
    await page.keyboard.press("Control+Shift+d");
    await button(page, "New file").click();
    await expect(page.getByLabel("Document name")).toHaveValue(/^[A-Z][a-z]+ [a-z]+$/);
    await renameDocument(page, "Dock");
    await queueSave(electronApp, dock);
    await page.keyboard.press("Control+s");
    await expect(page.locator("header .status")).toHaveText("Saved");
    await page.keyboard.press("Control+Shift+d");
    await button(page, "New file").click();
    await expect(page.getByLabel("Document name")).toHaveValue(/^[A-Z][a-z]+ [a-z]+$/);
    await renameDocument(page, "Sketch");
    await expectTabFiles(page, profile);

    await reloadTab(page);
    await expectTabFiles(page, profile);
    await expect(tab).toHaveAttribute("data-dirty", "true");

    await queueConfirm(electronApp, true);
    const crashed = page.waitForEvent("crash");
    await electronApp.evaluate(({ webContents }) => {
      const target = webContents
        .getAllWebContents()
        .find((item) => item.getURL().includes("?tab="));

      target?.forcefullyCrashRenderer();
    });
    await crashed;
    await expect
      .poll(() => editorPages(electronApp).filter((item) => item !== page).length)
      .toBe(1);
    const reopened = editorPages(electronApp).find((item) => item !== page);

    if (reopened === undefined) throw new Error("Missing the restored tab");
    await expect(reopened.getByLabel("Draftroom menu")).toBeEnabled();
    await expectTabFiles(reopened, profile);
  } finally {
    await killDesktop(electronApp);
  }

  // Another program changes the saved file while the app is not running.
  await writeFile(dock, makeDoc("Outside"));

  const restarted = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraEnv: { DRAFTROOM_TEST_CONFIRM_STARTUP: "1" },
  });

  try {
    const page = await firstEditorPage(restarted);
    const status = page.locator("header .status");
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    await expect(page.getByLabel("Document name")).toHaveValue("Sketch");
    await openFromDashboard(page, "Mill two");
    await expect(status).toHaveText("Unsaved changes");

    // Each file still knows its own place, so Save asks for none.
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Saved");
    const saved = await readSavedDesign(mill);
    expect(saved).toMatchObject({ design: { name: "Mill two" } });
    expect(saved.comments.map((thread) => thread.messages[0].body)).toEqual(["Check the mill"]);

    await openFromDashboard(page, "Dock");
    await expect(button(page, "Keep mine")).toBeVisible();
    expect(await readSavedDesign(dock)).toMatchObject({ design: { name: "Outside" } });
  } finally {
    await queueUnsavedClose(restarted, "discard");
    await restarted.close();
  }
});

async function waitForRoom(page: Page) {
  await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });
}

async function leaveRoom(page: Page) {
  await page.getByTestId("share-button").click();
  const left = page.waitForEvent("load");
  await page.getByTestId("share-dialog").getByTestId("leave-room-button").click();
  await left;
  await expect(page.locator("[data-collab-status]")).toHaveCount(0);
  await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
}

async function expectUnsavedMill(page: Page) {
  await openFromDashboard(page, "Mill two");
  await expect(page.locator("header .status")).toHaveText("Unsaved changes");
  await expect(page.locator("[data-comment-pin]")).toHaveCount(1);
}

test("The other files of a tab stay protected when it joins, reloads in and leaves a room", async () => {
  test.setTimeout(120_000);
  const info = test.info();
  const profile = info.outputPath("room-files-profile");
  const mill = info.outputPath("Mill.draftroom");
  await mkdir(profile, { recursive: true });
  await writeFile(mill, makeDoc("Mill"));
  const db = await createE2eDb();
  const collabServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });
  const electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });
  let shareLink = "";

  try {
    const shell = await firstShellPage(electronApp);
    const tabs = shell.locator('[role="tab"]');
    const page = await firstEditorPage(electronApp);
    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    await queueOpen(electronApp, mill);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Mill");
    await renameDocument(page, "Mill two");
    await postComment(page, "Check the mill");
    await page.keyboard.press("Control+Shift+d");
    await button(page, "New file").click();
    await expect(page.getByLabel("Document name")).toHaveValue(/^[A-Z][a-z]+ [a-z]+$/);
    await renameDocument(page, "Shared");

    // Approving the server reloads the tab, and the upload then moves it into the room.
    await page.getByTestId("share-button").click();
    const dialog = page.getByTestId("share-dialog");
    await dialog.getByLabel("Collaboration server").fill(collabServer.url);
    await dialog.getByLabel("Your name").fill("Olive Owner");
    await dialog.getByLabel("Your email").fill("olive@example.test");
    await dialog.getByLabel("Server admin credential").fill(readAdminToken(collabServer));
    await dialog.getByRole("radio", { name: /Anyone with the link can access/ }).click();
    await queueConfirm(electronApp, true);
    const approved = page.waitForEvent("load");
    await dialog.getByTestId("confirm-upload-share").click();
    await approved;
    await waitForRoom(page);
    await dialog.getByTestId("copy-share-link").click();
    await expect(dialog.getByText("Share link copied to clipboard.")).toBeVisible();
    shareLink = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(tabs.first()).toHaveAttribute("data-dirty", "true");

    // Closing asks, and Save does not take a copy of the room for the file that needs it.
    await shell.getByLabel("New tab").click();
    await expect(tabs).toHaveCount(2);
    await queueUnsavedClose(electronApp, "save");
    await tabs.first().locator(".tab-close").click();
    await expect
      .poll(() => electronApp.evaluate(() => globalThis.draftroomTestHarness?.infoDialogs()))
      .toMatchObject([
        {
          message: "Other files in this tab are not saved yet.",
          detail: expect.stringMatching(/^Leave the shared room/),
        },
      ]);
    await expect(tabs).toHaveCount(2);
    await tabs.first().click();

    await reloadTab(page);
    await waitForRoom(page);
    await expect(tabs.first()).toHaveAttribute("data-dirty", "true");
    await leaveRoom(page);
    await expect(page.getByLabel("Document name")).toHaveValue("Shared");
    await expectUnsavedMill(page);

    // Joining from a link replaces the open file only.
    await openFromDashboard(page, "Shared");
    await page.getByTestId("share-button").click();
    await dialog.getByRole("tab", { name: "Open shared link" }).click();
    await dialog.getByLabel("Room or invitation link").fill(shareLink);
    const joined = page.waitForEvent("load");
    await dialog.getByRole("button", { name: "Open room" }).click();
    await joined;
    await waitForRoom(page);
    await expect(tabs.first()).toHaveAttribute("data-dirty", "true");
    // The sign-in of a room is in browser storage, which reaches the disk seconds later by itself.
    await electronApp.evaluate(({ session }) => session.defaultSession.flushStorageData());
    await expect
      .poll(() => readFile(resolve(profile, "window.json"), "utf8"))
      .toContain('"openRoomTabs"');
    await page.waitForTimeout(400);
  } finally {
    await killDesktop(electronApp);
  }

  const restarted = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraEnv: { DRAFTROOM_TEST_CONFIRM_STARTUP: "1" },
  });

  try {
    const page = await firstEditorPage(restarted);
    await waitForRoom(page);
    await leaveRoom(page);
    await expectUnsavedMill(page);
    await page.keyboard.press("Control+s");
    await expect(page.locator("header .status")).toHaveText("Saved");
    expect(await readSavedDesign(mill)).toMatchObject({ design: { name: "Mill two" } });
  } finally {
    await queueUnsavedClose(restarted, "discard");
    await restarted.close();
    await collabServer.close();
    await db.remove();
  }
});
