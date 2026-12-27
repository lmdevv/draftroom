import { expect, test, type Page } from "@playwright/test";
import { Redacted, Result } from "effect";
import { fromSheet, LayerId, newLayer, PageId, type DesignFile } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { parseDesktopLink } from "../src/desktop-link.ts";
import { createE2eDb } from "./collab-fixture.ts";
import { menuItem, pick, savedText } from "./menu.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

declare global {
  interface Window {
    launchedDesktopUrls?: string[];
  }
}

function makeRoomDoc() {
  const board = newLayer(LayerId.make("handoff-board"), "Frame", {
    x: 0,
    y: 0,
    width: 360,
    height: 220,
  });

  const badgeId = LayerId.make("handoff-badge");

  const badge = {
    ...newLayer(badgeId, "Rectangle", { x: 40, y: 40, width: 120, height: 80 }, board.id),
    name: "Room Badge",
    fill: "#0f9d7a",
  };

  const base = fromSheet({ version: 1, name: "Shared Handoff Deck", layers: [] });
  const page2Id = PageId.make("handoff-page-2");

  const doc: DesignFile = {
    ...base,
    pages: [base.pages[0], { id: page2Id, name: "Specs", layers: [board, badge] }],
  };

  return { doc, page2Id, badgeId };
}

test("Main menu disables Open in desktop app for browser-only files and persists Open links in desktop app", async ({
  page,
}, info) => {
  await page.goto("/");
  await expect(page.locator('[data-id="poster"]')).toBeVisible();
  const savedBefore = await savedText(page);

  await button(page, "Main menu").click();
  const openInDesktop = menuItem(page, "Open in desktop app");
  const openLinksToggle = menuItem(page, "Open links in desktop app");

  await expect(openInDesktop).toBeVisible();
  await expect(openInDesktop).toHaveAttribute("aria-disabled", "true");
  await expect(openInDesktop).toContainText("Shared files only");

  await expect(openLinksToggle).toBeVisible();
  await expect(openLinksToggle).toHaveAttribute("role", "menuitemcheckbox");
  await expect(openLinksToggle).toHaveAttribute("aria-checked", "false");

  await page.screenshot({ path: info.outputPath("main-menu-local.png") });

  // Toggle on and verify menu stays open, document is untouched, and setting persists across reload.
  await openLinksToggle.click();
  await expect(openLinksToggle).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  expect(await savedText(page)).toBe(savedBefore);
  await expect(button(page, "Undo")).toBeDisabled();

  await page.reload();
  await expect(page.locator('[data-id="poster"]')).toBeVisible();
  await button(page, "Main menu").click();
  await expect(menuItem(page, "Open links in desktop app")).toHaveAttribute("aria-checked", "true");

  // Toggle back off.
  await pick(page, "Open links in desktop app");
  await expect(menuItem(page, "Open links in desktop app")).toHaveAttribute(
    "aria-checked",
    "false",
  );
});

test("Open in desktop app launches a draftroom:// link with page, layer, and view-only token", async ({
  browser,
}) => {
  const { dbPath, remove } = await createE2eDb();
  const { doc, page2Id, badgeId } = makeRoomDoc();
  let server: CollabServer | undefined;

  try {
    const activeServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
    server = activeServer;
    const room = await activeServer.createRoom({ design: doc });
    const viewerToken = Redacted.value(room.viewerToken);

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await page.addInitScript(() => {
        window.launchedDesktopUrls = [];
        document.addEventListener(
          "click",
          (event) => {
            const target = event.target;

            if (target instanceof HTMLAnchorElement && target.href.startsWith("draftroom://")) {
              event.preventDefault();
              window.launchedDesktopUrls?.push(target.href);
            }
          },
          true,
        );
      });

      const params = new URLSearchParams({
        room: room.roomId,
        token: viewerToken,
        server: activeServer.wsUrl,
        page: page2Id,
        node: badgeId,
      });

      await page.goto("/#" + params.toString());
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('main[data-viewer-mode="true"]')).toBeVisible();
      await expect(button(page, "Room Badge")).toHaveAttribute("aria-pressed", "true");

      await button(page, "Main menu").click();
      const openInDesktop = menuItem(page, "Open in desktop app");
      await expect(openInDesktop).toBeVisible();
      await expect(openInDesktop).not.toHaveAttribute("aria-disabled", "true");
      await expect(menuItem(page, "Open links in desktop app")).toBeVisible();

      await openInDesktop.click();
      await expect(page.locator("output.status")).toContainText("Opening in the desktop app");

      const launched = await page.evaluate(() => window.launchedDesktopUrls ?? []);
      expect(launched).toHaveLength(1);

      const firstUrl = launched[0];

      if (firstUrl === undefined) throw new Error("Expected launched draftroom:// URL");
      const parsed = parseDesktopLink(firstUrl);
      expect(Result.isSuccess(parsed)).toBe(true);

      if (Result.isFailure(parsed) || parsed.success.kind !== "room") {
        throw new Error("Expected room link");
      }

      expect(parsed.success.roomId).toBe(room.roomId);
      expect(parsed.success.wsUrl).toBe(activeServer.wsUrl);
      expect(parsed.success.pageId).toBe(page2Id);
      expect(parsed.success.layerId).toBe(badgeId);
      expect(parsed.success.token !== undefined ? Redacted.value(parsed.success.token) : null).toBe(
        viewerToken,
      );
    } finally {
      await ctx.close();
    }
  } finally {
    if (server !== undefined) await server.close();
    await remove();
  }
});

test("Open links in desktop app hands off room links without connecting until Continue here is clicked", async ({
  browser,
}, info) => {
  const { dbPath, remove } = await createE2eDb();
  const { doc, page2Id, badgeId } = makeRoomDoc();
  let server: CollabServer | undefined;

  try {
    const activeServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
    server = activeServer;
    const room = await activeServer.createRoom({ design: doc });
    const viewerToken = Redacted.value(room.viewerToken);

    const ctx = await browser.newContext();
    const setupPage = await ctx.newPage();

    try {
      // Turn on the setting via the real Main menu.
      await setupPage.goto("/");
      await expect(setupPage.locator('[data-id="poster"]')).toBeVisible();
      await button(setupPage, "Main menu").click();
      await pick(setupPage, "Open links in desktop app");
      await expect(menuItem(setupPage, "Open links in desktop app")).toHaveAttribute(
        "aria-checked",
        "true",
      );
    } finally {
      await setupPage.close();
    }

    // 1. Verify the exact draftroom:// URL is requested, ZERO room WebSockets open before clicking Continue here,
    //    and clicking Continue here loads the room in view-only mode on the linked page and layer.
    const handoffPage = await ctx.newPage();

    try {
      const roomSockets: string[] = [];

      handoffPage.on("websocket", (ws) => {
        if (ws.url().startsWith(activeServer.wsUrl)) roomSockets.push(ws.url());
      });

      await handoffPage.addInitScript(() => {
        window.launchedDesktopUrls = [];
        document.addEventListener(
          "click",
          (event) => {
            const target = event.target;

            if (target instanceof HTMLAnchorElement && target.href.startsWith("draftroom://")) {
              event.preventDefault();
              window.launchedDesktopUrls?.push(target.href);
            }
          },
          true,
        );
      });

      const params = new URLSearchParams({
        room: room.roomId,
        token: viewerToken,
        server: activeServer.wsUrl,
        page: page2Id,
        node: badgeId,
      });

      await handoffPage.goto("/#" + params.toString());
      await expect(
        handoffPage.getByRole("heading", { name: "Opened in the desktop app" }),
      ).toBeVisible();
      await expect(button(handoffPage, "Continue here")).toBeVisible();
      await handoffPage.screenshot({ path: info.outputPath("desktop-handoff.png") });

      // Wait briefly and verify the room NEVER connects in the browser on its own.
      await handoffPage.waitForTimeout(300);
      expect(roomSockets).toEqual([]);
      await expect(handoffPage.locator("[data-collab-status]")).toHaveCount(0);

      const launched = await handoffPage.evaluate(() => window.launchedDesktopUrls ?? []);
      expect(launched).toHaveLength(1);
      const firstUrl = launched[0];

      if (firstUrl === undefined) throw new Error("Expected handoff URL");
      const parsed = parseDesktopLink(firstUrl);
      expect(Result.isSuccess(parsed)).toBe(true);

      // Clicking Continue here loads the room normally and keeps view-only access + target page/layer.
      await button(handoffPage, "Continue here").click();
      await expect(handoffPage.locator('[data-collab-status="synced"]')).toBeVisible({
        timeout: 10_000,
      });
      expect(roomSockets.length).toBeGreaterThanOrEqual(1);
      await expect(handoffPage.locator('main[data-viewer-mode="true"]')).toBeVisible();
      await expect(
        handoffPage.getByRole("button", { name: "Switch to Specs", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(button(handoffPage, "Room Badge")).toHaveAttribute("aria-pressed", "true");
    } finally {
      await handoffPage.close();
    }

    // 2. Without intercepting the protocol click (desktop app not installed), the page must not get stuck.
    const noHandlerPage = await ctx.newPage();

    try {
      const pageErrors: string[] = [];
      noHandlerPage.on("pageerror", (error) => pageErrors.push(error.message));

      const params = new URLSearchParams({
        room: room.roomId,
        token: viewerToken,
        server: activeServer.wsUrl,
      });

      await noHandlerPage.goto("/#" + params.toString());
      await expect(
        noHandlerPage.getByRole("heading", { name: "Opened in the desktop app" }),
      ).toBeVisible();
      await button(noHandlerPage, "Continue here").click();
      await expect(noHandlerPage.locator('[data-collab-status="synced"]')).toBeVisible({
        timeout: 10_000,
      });
      expect(pageErrors).toEqual([]);
    } finally {
      await noHandlerPage.close();
      await ctx.close();
    }
  } finally {
    if (server !== undefined) await server.close();
    await remove();
  }
});
