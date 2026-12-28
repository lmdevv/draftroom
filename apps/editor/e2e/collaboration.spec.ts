import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  activePage,
  fromSheet,
  LayerId,
  newLayer,
  readDesign,
  type DesignFile,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb, readE2eText } from "./collab-fixture.ts";
import { pick } from "./menu.ts";
import { zoomBy } from "./zoom.ts";

function starterDoc(): DesignFile {
  const frame = newLayer(LayerId.make("board-1"), "Frame", {
    x: 0,
    y: 0,
    width: 520,
    height: 360,
  });

  const rectA = {
    ...newLayer(
      LayerId.make("rect-a"),
      "Rectangle",
      { x: 40, y: 40, width: 120, height: 90 },
      frame.id,
    ),
    name: "Card A",
    fill: "#6346ed",
  };

  const rectB = {
    ...newLayer(
      LayerId.make("rect-b"),
      "Rectangle",
      { x: 240, y: 40, width: 120, height: 90 },
      frame.id,
    ),
    name: "Card B",
    fill: "#0f9d7a",
  };

  return fromSheet({ version: 1, name: "Shared Board", layers: [frame, rectA, rectB] });
}

function roomUrl(
  wsUrl: string,
  roomId: string,
  token: string,
  name: string,
  color: string,
): string {
  const params = new URLSearchParams({
    room: roomId,
    token,
    server: wsUrl,
    name,
    color,
  });

  return "/#" + params.toString();
}

async function box(element: Locator) {
  const rect = await element.boundingBox();

  if (rect === null) throw new Error("Expected a visible element");

  return rect;
}

async function waitSynced(page: Page) {
  await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
}

test.describe("multiplayer collaboration and live presence", () => {
  let removeDb: (() => Promise<void>) | null = null;
  let server: CollabServer;

  test.beforeAll(async () => {
    const tmp = await createE2eDb();
    removeDb = tmp.remove;

    server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
      heartbeatIntervalMs: 2_000,
      peerTimeoutMs: 6_000,
    });
  });

  test.afterAll(async () => {
    await server.close();
    await removeDb?.();
  });

  test.describe("layer list rename in a shared room", () => {
    let alice: Page;
    let bob: Page;
    let close: () => Promise<void>;

    test.beforeEach(async ({ browser }) => {
      const loose = {
        ...newLayer(LayerId.make("loose"), "Rectangle", { x: 600, y: 0, width: 80, height: 80 }),
        name: "Loose",
      };

      const { layers } = activePage(starterDoc());

      const room = await server.createRoom({
        design: fromSheet({ version: 1, name: "Shared Board", layers: [...layers, loose] }),
      });

      const token = Redacted.value(room.editorToken);
      const ctxA = await browser.newContext();
      const ctxB = await browser.newContext();
      close = () => Promise.all([ctxA.close(), ctxB.close()]).then(() => undefined);
      alice = await ctxA.newPage();
      bob = await ctxB.newPage();
      await Promise.all([
        alice.goto(roomUrl(server.wsUrl, room.roomId, token, "Alice", "#6346ed")),
        bob.goto(roomUrl(server.wsUrl, room.roomId, token, "Bob", "#e04f5f")),
      ]);
      await Promise.all([waitSynced(alice), waitSynced(bob)]);
    });

    test.afterEach(() => close());

    test("ends when someone locks, hides or deletes the layer, and stays closed", async () => {
      const field = alice.getByLabel("Rename layer");
      const card = alice.locator('[data-row="rect-a"]');
      const loose = alice.locator('[data-row="loose"]');

      const toggle = (layer: string, name: string) =>
        bob
          .locator(".row")
          .filter({ has: bob.locator(`[data-row="${layer}"]`) })
          .getByRole("button", { name, exact: true })
          .click();

      const blockWhileRenaming = async (layer: string, block: string, release: string) => {
        await card.dblclick();
        await field.fill("Typed");
        await toggle(layer, block);
        await expect(field).toHaveCount(0);
        await expect(alice.locator("output.status")).toContainText(
          "“" +
            (layer === "board-1" ? "Frame" : "Card A") +
            "” was " +
            (block === "Lock" ? "locked" : "hidden") +
            " by someone else. The name “Typed” was not saved.",
        );
        await expect(card).toBeFocused();
        await expect(loose).toHaveAttribute("draggable", "true");
        await toggle(layer, release);
        await expect(card).toHaveAttribute("draggable", "true");
        await expect(field).toHaveCount(0);
        await expect(card).toHaveText("Card A");
      };

      await blockWhileRenaming("rect-a", "Lock", "Unlock");
      await blockWhileRenaming("rect-a", "Hide", "Show");
      await blockWhileRenaming("board-1", "Lock", "Unlock");
      await blockWhileRenaming("board-1", "Hide", "Show");

      await card.dblclick();
      await field.fill("Hero");
      await bob.locator('[data-row="rect-a"]').click();
      await bob.keyboard.press("Delete");
      await expect(field).toHaveCount(0);
      await expect(alice.locator("output.status")).toContainText(
        "“Card A” was deleted by someone else. The name “Hero” was not saved.",
      );
      await expect(alice.locator('[data-row="rect-b"]')).toBeFocused();
      await expect(loose).toHaveAttribute("draggable", "true");
      await bob.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(card).toHaveAttribute("draggable", "true");
      await expect(field).toHaveCount(0);
    });

    test("says nothing when no name was typed, but gives the focus back", async () => {
      const field = alice.getByLabel("Rename layer");
      const card = alice.locator('[data-row="rect-a"]');
      const status = alice.locator("output.status");
      const before = await status.allInnerTexts();
      await card.dblclick();
      await expect(field).toBeFocused();
      await bob
        .locator(".row")
        .filter({ has: bob.locator('[data-row="rect-a"]') })
        .getByRole("button", { name: "Lock", exact: true })
        .click();
      await expect(field).toHaveCount(0);
      await expect(card).toBeFocused();
      expect(await status.allInnerTexts()).toEqual(before);
    });

    test("keeps the name someone else gave the layer when the field was not edited", async () => {
      const field = alice.getByLabel("Rename layer");
      const card = alice.locator('[data-row="rect-a"]');

      const renameMeanwhile = async (key: "Escape" | "Enter", name: string) => {
        await card.dblclick();
        await expect(field).toBeFocused();
        await bob.locator('[data-row="rect-a"]').dblclick();
        await bob.getByLabel("Rename layer").fill(name);
        await bob.getByLabel("Rename layer").press("Enter");
        await expect(alice.locator('[data-id="rect-a"]')).toHaveAttribute("data-name", name);
        await field.press(key);
        await expect(card).toHaveText(name);
        // This edit reaches Bob after any name that closing the field would have sent.
        await alice.locator('[data-row="loose"]').dblclick();
        await field.fill("After " + name);
        await field.press("Enter");
        await expect(bob.locator('[data-row="loose"]')).toHaveText("After " + name);
        await expect(bob.locator('[data-row="rect-a"]')).toHaveText(name);
      };

      await renameMeanwhile("Escape", "Harbor");
      await renameMeanwhile("Enter", "Lantern");
    });
  });

  test("converges disjoint edits and distinct properties on one layer across two browser contexts", async ({
    browser,
  }) => {
    const room = await server.createRoom({ design: starterDoc() });
    const editorToken = Redacted.value(room.editorToken);

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await Promise.all([
        pageA.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Alice", "#6346ed")),
        pageB.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Bob", "#e04f5f")),
      ]);

      await Promise.all([waitSynced(pageA), waitSynced(pageB)]);
      await expect(pageA.locator('[data-id="rect-a"]')).toBeVisible();
      await expect(pageB.locator('[data-id="rect-b"]')).toBeVisible();

      // 1. Disjoint edits: Alice moves Card A (x=100), Bob moves Card B (y=150).
      await pageA.getByRole("button", { name: "Card A", exact: true }).click();
      const xInputA = pageA.getByLabel("x", { exact: true });
      await xInputA.fill("100");
      await xInputA.press("Enter");

      await pageB.getByRole("button", { name: "Card B", exact: true }).click();
      const yInputB = pageB.getByLabel("y", { exact: true });
      await yInputB.fill("150");
      await yInputB.press("Enter");

      await expect(pageA.locator('[data-id="rect-a"]')).toHaveCSS("left", "100px");
      await expect(pageB.locator('[data-id="rect-a"]')).toHaveCSS("left", "100px");
      await expect(pageA.locator('[data-id="rect-b"]')).toHaveCSS("top", "150px");
      await expect(pageB.locator('[data-id="rect-b"]')).toHaveCSS("top", "150px");

      // 2. Distinct properties on the SAME layer (Card A): Alice edits width=200, Bob edits height=140.
      await pageB.getByRole("button", { name: "Card A", exact: true }).click();
      const widthInputA = pageA.getByLabel("width", { exact: true });
      const heightInputB = pageB.getByLabel("height", { exact: true });

      await Promise.all([
        widthInputA.fill("200").then(() => widthInputA.press("Enter")),
        heightInputB.fill("140").then(() => heightInputB.press("Enter")),
      ]);

      await expect(pageA.locator('[data-id="rect-a"]')).toHaveCSS("width", "200px");
      await expect(pageA.locator('[data-id="rect-a"]')).toHaveCSS("height", "140px");
      await expect(pageB.locator('[data-id="rect-a"]')).toHaveCSS("width", "200px");
      await expect(pageB.locator('[data-id="rect-a"]')).toHaveCSS("height", "140px");
    } finally {
      await Promise.all([ctxA.close(), ctxB.close()]);
    }
  });

  test("a shared inspector edit and undo preserve another editor's field on the same layer", async ({
    page,
    browser,
  }) => {
    const room = await server.createRoom({ design: starterDoc() });
    const token = Redacted.value(room.editorToken);
    const peer = await browser.newPage();

    try {
      await Promise.all([
        page.goto(roomUrl(server.wsUrl, room.roomId, token, "Alice", "#6346ed")),
        peer.goto(roomUrl(server.wsUrl, room.roomId, token, "Bob", "#e04f5f")),
      ]);
      await Promise.all([waitSynced(page), waitSynced(peer)]);
      await page.getByRole("button", { name: "Card A", exact: true }).click();
      await page
        .getByRole("button", { name: "Card B", exact: true })
        .click({ modifiers: ["ControlOrMeta"] });
      await peer.getByRole("button", { name: "Card B", exact: true }).click();
      const x = page.getByLabel("x", { exact: true });
      const height = peer.getByLabel("height", { exact: true });
      await Promise.all([x.fill("72"), height.fill("148")]);
      await Promise.all([x.press("Enter"), height.press("Enter")]);
      const a = peer.locator('[data-id="rect-a"]');
      const b = peer.locator('[data-id="rect-b"]');
      await expect(a).toHaveCSS("left", "72px");
      await expect(b).toHaveCSS("left", "72px");
      await expect(page.locator('[data-id="rect-b"]')).toHaveCSS("height", "148px");
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(a).toHaveCSS("left", "40px");
      await expect(b).toHaveCSS("left", "240px");
      await expect(b).toHaveCSS("height", "148px");
      await page.getByLabel("Shape", { exact: true }).selectOption("Ellipse");
      await expect(a).toHaveCSS("border-radius", "50%");
      await expect(b).toHaveCSS("border-radius", "50%");
      await expect(b).toHaveCSS("height", "148px");
    } finally {
      await peer.close();
    }
  });

  test("merges offline edits on reconnect and isolates local undo from remote edits", async ({
    browser,
  }) => {
    const room = await server.createRoom({ design: starterDoc() });
    const editorToken = Redacted.value(room.editorToken);

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    let bobOffline = false;
    const bobSockets = new Set<{ close: () => void }>();

    await pageB.routeWebSocket(/\/ws\?/, (ws) => {
      if (bobOffline) {
        void ws.close();

        return;
      }

      const upstream = ws.connectToServer();

      const handle = {
        close: () => {
          void ws.close();
          void upstream.close();
        },
      };

      bobSockets.add(handle);
      ws.onClose(() => bobSockets.delete(handle));
      upstream.onClose(() => bobSockets.delete(handle));
    });

    try {
      await Promise.all([
        pageA.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Alice", "#6346ed")),
        pageB.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Bob", "#e04f5f")),
      ]);

      await Promise.all([waitSynced(pageA), waitSynced(pageB)]);

      // Bob goes offline (sever active WebSocket + block reconnects), edits Card B width=210
      // while Alice edits Card A x=95 online.
      bobOffline = true;

      for (const handle of bobSockets) handle.close();
      await ctxB.setOffline(true);
      await expect(pageB.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 5_000 });

      await pageB.getByRole("button", { name: "Card B", exact: true }).click();
      const widthB = pageB.getByLabel("width", { exact: true });
      await widthB.fill("210");
      await widthB.press("Enter");
      await expect(pageB.locator('[data-id="rect-b"]')).toHaveCSS("width", "210px");

      await pageA.getByRole("button", { name: "Card A", exact: true }).click();
      const xA = pageA.getByLabel("x", { exact: true });
      await xA.fill("95");
      await xA.press("Enter");
      await expect(pageA.locator('[data-id="rect-a"]')).toHaveCSS("left", "95px");

      // Bob reconnects -> both offline and online edits merge cleanly!
      bobOffline = false;
      await ctxB.setOffline(false);
      await waitSynced(pageB);
      await waitSynced(pageA);

      await expect(pageA.locator('[data-id="rect-b"]')).toHaveCSS("width", "210px");
      await expect(pageB.locator('[data-id="rect-b"]')).toHaveCSS("width", "210px");
      await expect(pageA.locator('[data-id="rect-a"]')).toHaveCSS("left", "95px");
      await expect(pageB.locator('[data-id="rect-a"]')).toHaveCSS("left", "95px");

      // Undo isolation: Alice presses Ctrl+Z -> ONLY Alice's x=95 reverts to 40;
      // Bob's width=210 on Card B survives untouched on BOTH clients!
      await pageA.getByTestId("canvas").click({ position: { x: 10, y: 10 } });
      await pageA.keyboard.press("Control+z");

      await expect(pageA.locator('[data-id="rect-a"]')).toHaveCSS("left", "40px");
      await expect(pageB.locator('[data-id="rect-a"]')).toHaveCSS("left", "40px");
      await expect(pageA.locator('[data-id="rect-b"]')).toHaveCSS("width", "210px");
      await expect(pageB.locator('[data-id="rect-b"]')).toHaveCSS("width", "210px");
    } finally {
      await Promise.all([ctxA.close(), ctxB.close()]);
    }
  });

  test("renders accurate world-space cursors at different zoom, selection outlines, Shift+M, cursor chat, viewport follow, disconnect cleanup, and zero history pollution", async ({
    browser,
  }, info) => {
    const room = await server.createRoom({ design: starterDoc() });
    const editorToken = Redacted.value(room.editorToken);

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await Promise.all([
        pageA.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Alice", "#6346ed")),
        pageB.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Bob", "#e04f5f")),
      ]);

      await Promise.all([waitSynced(pageA), waitSynced(pageB)]);

      // Both avatars visible in top right.
      await expect(pageA.locator("[data-peer-avatar]")).toHaveCount(1);
      await expect(pageB.locator("[data-peer-avatar]")).toHaveCount(1);

      // Zoom Bob in twice so Bob's viewport zoom differs substantially from Alice's (100% vs 156%).
      await zoomBy(pageB, 1.25);
      await zoomBy(pageB, 1.25);
      await expect(pageB.getByRole("button", { name: "Actual size", exact: true })).not.toHaveText(
        "100%",
      );

      // Alice selects Card A and hovers over the exact center of Card A.
      await pageA.getByRole("button", { name: "Card A", exact: true }).click();
      const cardABoxOnA = await box(pageA.locator('[data-id="rect-a"]'));

      await pageA.mouse.move(
        cardABoxOnA.x + cardABoxOnA.width / 2,
        cardABoxOnA.y + cardABoxOnA.height / 2,
      );

      // Bob sees Alice's cursor AND selection outline at the exact zoomed screen coordinates of Card A!
      const cursorOnB = pageB.locator("[data-peer-cursor]");
      await expect(cursorOnB).toBeVisible();
      await expect(cursorOnB).toContainText("Alice");

      const selectionOnB = pageB.locator('[data-peer-selection][data-layer-id="rect-a"]');
      await expect(selectionOnB).toBeVisible();

      const cardABoxOnB = await box(pageB.locator('[data-id="rect-a"]'));
      const cursorBoxOnB = await box(cursorOnB);
      const expectedX = cardABoxOnB.x + cardABoxOnB.width / 2;
      const expectedY = cardABoxOnB.y + cardABoxOnB.height / 2;

      expect(Math.abs(cursorBoxOnB.x - expectedX)).toBeLessThan(4);
      expect(Math.abs(cursorBoxOnB.y - expectedY)).toBeLessThan(4);

      // Cursor chat via `/` in Alice appears as a bubble beside Alice's cursor in Bob.
      await pageA.keyboard.press("/");
      const chatInput = pageA.getByLabel("Cursor chat");
      await expect(chatInput).toBeVisible();
      await chatInput.fill("Look at Card A");
      await chatInput.press("Enter");
      await expect(pageB.locator("[data-peer-chat]")).toHaveText("Look at Card A");

      // The empty canvas offers it on right-click too, where the menu opened.
      const canvasA = await box(pageA.locator("main"));
      await pageA.mouse.click(canvasA.x + 60, canvasA.y + 200, { button: "right" });
      await pick(pageA, "Cursor chat");
      await expect(chatInput).toBeFocused();
      const chatBox = await box(chatInput);
      expect(Math.abs(chatBox.x - canvasA.x - 60)).toBeLessThan(40);
      await chatInput.press("Escape");
      await expect(chatInput).toHaveCount(0);
      await pageA.getByRole("button", { name: "Card A", exact: true }).click();

      await pageB.screenshot({ path: info.outputPath("presence-overlay.png") });

      // Clicking Bob's avatar in Alice follows Bob's zoomed viewport until Alice moves!
      const bobZoomText = await pageB
        .getByRole("button", { name: "Actual size", exact: true })
        .textContent();

      await pageA.locator("[data-peer-avatar]").first().click();
      await expect(pageA.getByRole("button", { name: "Actual size", exact: true })).toHaveText(
        bobZoomText ?? "156%",
      );
      await expect(pageA.locator(".presence-following-pill")).toContainText("Following Bob");

      // Moving Alice's viewport stops following immediately.
      await zoomBy(pageA, 0.8);
      await expect(pageA.locator(".presence-following-pill")).toHaveCount(0);

      // Presence updates (cursor, selection, cursor chat, follow) NEVER enable Undo!
      await expect(pageA.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
      await expect(pageB.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();

      // Shift+M in Bob hides Alice's cursor without interrupting live edits!
      await pageB.keyboard.press("Shift+M");
      await expect(cursorOnB).toHaveCount(0);

      const widthA = pageA.getByLabel("width", { exact: true });
      await widthA.fill("175");
      await widthA.press("Enter");
      await expect(pageB.locator('[data-id="rect-a"]')).toHaveCSS("width", "175px");

      // Shift+M again restores Alice's cursor.
      await pageA.getByTestId("canvas").hover();
      await pageB.keyboard.press("Shift+M");
      await expect(cursorOnB).toBeVisible();

      // Closing Alice promptly cleans up Alice's cursor, selection highlight, and avatar in Bob!
      await ctxA.close();
      await expect(pageB.locator("[data-peer-cursor]")).toHaveCount(0, { timeout: 5_000 });
      await expect(pageB.locator("[data-peer-selection]")).toHaveCount(0, { timeout: 5_000 });
      await expect(pageB.locator("[data-peer-avatar]")).toHaveCount(0, { timeout: 5_000 });
    } finally {
      await Promise.all([ctxA.close().catch(() => undefined), ctxB.close()]);
    }
  });

  test("enforces read-only viewer role on room join", async ({ browser }) => {
    const room = await server.createRoom({ design: starterDoc() });
    const viewerToken = Redacted.value(room.viewerToken);

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await page.goto(roomUrl(server.wsUrl, room.roomId, viewerToken, "Guest", "#0891b2"));
      await waitSynced(page);
      await expect(page.locator('[data-viewer-mode="true"]').first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Switch to editing" })).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test("gives two tabs in one context and a duplicated tab distinct identities without losing edits", async ({
    browser,
  }) => {
    const room = await server.createRoom({ design: starterDoc() });
    const editorToken = Redacted.value(room.editorToken);
    const url = roomUrl(server.wsUrl, room.roomId, editorToken, "Alice", "#6346ed");

    // ONE browser context shared across all tabs (shares IndexedDB + Web Locks + origin).
    const ctx = await browser.newContext();
    const tab1 = await ctx.newPage();
    const tab2 = await ctx.newPage();

    try {
      await Promise.all([tab1.goto(url), tab2.goto(url)]);
      await Promise.all([waitSynced(tab1), waitSynced(tab2)]);

      // Seed sessionStorage on tab1 to simulate a duplicated tab that copies sessionStorage.
      await tab1.evaluate(() => {
        sessionStorage.setItem("draftroom.dup.probe", "copied-from-tab1");
      });

      const copiedSession = await tab1.evaluate(() => Object.entries(sessionStorage));

      // Both live tabs edit concurrently: neither edit may be dropped as a duplicate OpId!
      await tab1.getByRole("button", { name: "Card A", exact: true }).click();
      const x1 = tab1.getByLabel("x", { exact: true });
      await x1.fill("111");
      await x1.press("Enter");

      await tab2.getByRole("button", { name: "Card B", exact: true }).click();
      const y2 = tab2.getByLabel("y", { exact: true });
      await y2.fill("222");
      await y2.press("Enter");

      await expect(tab1.locator('[data-id="rect-a"]')).toHaveCSS("left", "111px");
      await expect(tab2.locator('[data-id="rect-a"]')).toHaveCSS("left", "111px");
      await expect(tab1.locator('[data-id="rect-b"]')).toHaveCSS("top", "222px");
      await expect(tab2.locator('[data-id="rect-b"]')).toHaveCSS("top", "222px");

      // Open a duplicated tab with identical URL and copied sessionStorage while tab1 stays live.
      const tabDup = await ctx.newPage();
      await tabDup.addInitScript((entries: readonly (readonly [string, string])[]) => {
        for (const [k, v] of entries) sessionStorage.setItem(k, v);
      }, copiedSession);

      await tabDup.goto(url);
      await waitSynced(tabDup);

      await tab1.getByRole("button", { name: "Card A", exact: true }).click();
      await tabDup.getByRole("button", { name: "Card A", exact: true }).click();

      const w1 = tab1.getByLabel("width", { exact: true });
      const hDup = tabDup.getByLabel("height", { exact: true });

      await Promise.all([
        w1.fill("190").then(() => w1.press("Enter")),
        hDup.fill("135").then(() => hDup.press("Enter")),
      ]);

      await expect(tab1.locator('[data-id="rect-a"]')).toHaveCSS("width", "190px");
      await expect(tab1.locator('[data-id="rect-a"]')).toHaveCSS("height", "135px");
      await expect(tabDup.locator('[data-id="rect-a"]')).toHaveCSS("width", "190px");
      await expect(tabDup.locator('[data-id="rect-a"]')).toHaveCSS("height", "135px");
    } finally {
      await ctx.close();
    }
  });

  test("preserves offline edits in IndexedDB across closing and reopening a tab", async ({
    browser,
  }) => {
    const room = await server.createRoom({ design: starterDoc() });
    const editorToken = Redacted.value(room.editorToken);
    const url = roomUrl(server.wsUrl, room.roomId, editorToken, "Alice", "#6346ed");

    const ctx = await browser.newContext();
    const observerCtx = await browser.newContext();
    const observer = await observerCtx.newPage();

    try {
      await observer.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Observer", "#0f9d7a"));
      await waitSynced(observer);

      const tab1 = await ctx.newPage();
      let offline = false;
      const sockets = new Set<{ close: () => void }>();

      await tab1.routeWebSocket(/\/ws\?/, (ws) => {
        if (offline) {
          void ws.close();

          return;
        }

        const upstream = ws.connectToServer();

        const handle = {
          close: () => {
            void ws.close();
            void upstream.close();
          },
        };

        sockets.add(handle);
        ws.onClose(() => sockets.delete(handle));
        upstream.onClose(() => sockets.delete(handle));
      });

      await tab1.goto(url);
      await waitSynced(tab1);

      // Go offline, edit Card A x=177, wait for IndexedDB queue commit, then CLOSE tab1.
      offline = true;

      for (const handle of sockets) handle.close();
      await ctx.setOffline(true);
      await expect(tab1.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 5_000 });

      await tab1.getByRole("button", { name: "Card A", exact: true }).click();
      const xInput = tab1.getByLabel("x", { exact: true });
      await xInput.fill("177");
      await xInput.press("Enter");
      await expect(tab1.locator('[data-id="rect-a"]')).toHaveCSS("left", "177px");

      // Confirm pending patch is durably written to IndexedDB before closing tab1.
      await expect
        .poll(async () =>
          tab1.evaluate(
            async (savedRoom) => {
              const db = await new Promise<IDBDatabase>((resolve, reject) => {
                const req = indexedDB.open("draftroom.collab.v3", 1);
                req.addEventListener("success", () => resolve(req.result), { once: true });
                req.addEventListener("error", () => reject(req.error), { once: true });
              });

              const rows = await new Promise<readonly { readonly pending?: readonly object[] }[]>(
                (resolve, reject) => {
                  const tx = db.transaction("tabs", "readonly");
                  const req = tx.objectStore("tabs").index("byRoom").getAll(savedRoom);
                  req.addEventListener("success", () => resolve(req.result), { once: true });
                  req.addEventListener("error", () => reject(req.error), { once: true });
                },
              );

              db.close();

              return rows.reduce((sum, row) => sum + (row.pending?.length ?? 0), 0);
            },
            ["http://" + new URL(server.wsUrl).host, room.roomId],
          ),
        )
        .toBeGreaterThan(0);

      await tab1.close();

      // Reopen a fresh tab in the same browser context after network returns -> adopts queue & syncs!
      await ctx.setOffline(false);
      const tab2 = await ctx.newPage();
      await tab2.goto(url);
      await waitSynced(tab2);

      await expect(tab2.locator('[data-id="rect-a"]')).toHaveCSS("left", "177px");
      await expect(observer.locator('[data-id="rect-a"]')).toHaveCSS("left", "177px", {
        timeout: 10_000,
      });
    } finally {
      await Promise.all([ctx.close(), observerCtx.close()]);
    }
  });

  test("syncs 200 offline edits made in one go on reconnect without dropping any", async ({
    browser,
  }) => {
    // The server accepts 60 edits a second, so the edits and the sync need more than the default.
    test.setTimeout(60_000);
    const room = await server.createRoom({ design: starterDoc() });
    const editorToken = Redacted.value(room.editorToken);

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    let aliceOffline = false;
    const aliceSockets = new Set<{ close: () => void }>();

    await pageA.routeWebSocket(/\/ws\?/, (ws) => {
      if (aliceOffline) {
        void ws.close();

        return;
      }

      const upstream = ws.connectToServer();

      const handle = {
        close: () => {
          void ws.close();
          void upstream.close();
        },
      };

      aliceSockets.add(handle);
      ws.onClose(() => aliceSockets.delete(handle));
      upstream.onClose(() => aliceSockets.delete(handle));
    });

    try {
      await Promise.all([
        pageA.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Alice", "#6346ed")),
        pageB.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Bob", "#e04f5f")),
      ]);

      await Promise.all([waitSynced(pageA), waitSynced(pageB)]);

      aliceOffline = true;

      for (const handle of aliceSockets) handle.close();
      await ctxA.setOffline(true);
      await expect(pageA.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 5_000 });

      // Select Card A (initial x=40) and nudge right 200 times while offline -> 200 distinct patches!
      await pageA.getByRole("button", { name: "Card A", exact: true }).click();

      await pageA.evaluate(
        () =>
          new Promise<void>((resolve) => {
            let remaining = 200;

            function tick(): void {
              if (remaining <= 0) {
                resolve();

                return;
              }

              remaining -= 1;
              window.dispatchEvent(
                new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
              );
              setTimeout(tick, 0);
            }

            tick();
          }),
      );

      await expect(pageA.locator('[data-id="rect-a"]')).toHaveCSS("left", "240px", {
        timeout: 15_000,
      });

      // Reconnect -> server back-pressure delivers all 200 edits in order without losing any!
      aliceOffline = false;
      await ctxA.setOffline(false);
      await expect(pageA.locator('[data-collab-status="synced"]')).toBeVisible({
        timeout: 20_000,
      });
      await expect(pageB.locator('[data-id="rect-a"]')).toHaveCSS("left", "240px", {
        timeout: 20_000,
      });
    } finally {
      await Promise.all([ctxA.close(), ctxB.close()]);
    }
  });

  test("selecting and moving hundreds of layers works in a room", async ({ browser }) => {
    const layers = Array.from({ length: 300 }, (_, index) => ({
      ...newLayer(LayerId.make("tile-" + String(index)), "Rectangle", {
        x: (index % 20) * 30,
        y: Math.floor(index / 20) * 30,
        width: 20,
        height: 20,
      }),
      name: "Tile " + String(index),
    }));

    const room = await server.createRoom({
      design: fromSheet({ version: 1, name: "Tiles", layers }),
    });

    const token = Redacted.value(room.editorToken);
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const errors: string[] = [];
    pageA.on("pageerror", (error) => errors.push(error.message));

    try {
      await Promise.all([
        pageA.goto(roomUrl(server.wsUrl, room.roomId, token, "Alice", "#6346ed")),
        pageB.goto(roomUrl(server.wsUrl, room.roomId, token, "Bob", "#e04f5f")),
      ]);

      await Promise.all([waitSynced(pageA), waitSynced(pageB)]);
      await expect(pageA.locator('.camera [data-name="Tile 299"]')).toBeAttached();
      const last = pageB.locator('.camera [data-name="Tile 299"]');
      const before = await box(last);
      await pageA.keyboard.press("Control+a");
      await pageA.keyboard.press("Shift+ArrowRight");
      await expect.poll(async () => (await box(last)).x - before.x).toBeCloseTo(8, 0);
      await waitSynced(pageA);
      expect(errors).toEqual([]);
    } finally {
      await Promise.all([ctxA.close(), ctxB.close()]);
    }
  });

  test("syncs a multi-MiB image edit between two clients", async ({ browser }) => {
    const room = await server.createRoom({ design: starterDoc() });
    const editorToken = Redacted.value(room.editorToken);

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await Promise.all([
        pageA.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Alice", "#6346ed")),
        pageB.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Bob", "#e04f5f")),
      ]);

      await Promise.all([waitSynced(pageA), waitSynced(pageB)]);

      // Generate a real ~3 MiB PNG (1024x1024 pseudo-random RGBA noise so PNG stays > 2.5 MiB).
      const pngBase64 = await pageA.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 1024;
        canvas.height = 1024;
        const ctx = canvas.getContext("2d");

        if (ctx === null) throw new Error("Canvas unavailable");
        const img = ctx.createImageData(1024, 1024);
        let seed = 0x12345678;

        for (let i = 0; i < img.data.length; i += 4) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          img.data[i] = seed & 255;
          img.data[i + 1] = (seed >>> 8) & 255;
          img.data[i + 2] = (seed >>> 16) & 255;
          img.data[i + 3] = 255;
        }

        ctx.putImageData(img, 0, 0);
        const url = canvas.toDataURL("image/png");

        return url.slice(url.indexOf(",") + 1);
      });

      const buffer = Buffer.from(pngBase64, "base64");
      expect(buffer.byteLength).toBeGreaterThan(2 * 1024 * 1024);

      await pageA.locator('input[aria-label="Image files"]').setInputFiles({
        name: "BigPhoto.png",
        mimeType: "image/png",
        buffer,
      });

      await expect(pageA.locator('[data-name="BigPhoto"]')).toBeVisible({ timeout: 10_000 });
      await waitSynced(pageA);
      await expect(pageB.locator('[data-name="BigPhoto"]')).toBeVisible({ timeout: 15_000 });
    } finally {
      await Promise.all([ctxA.close(), ctxB.close()]);
    }
  });

  test("refuses file switches inside a room and offers unsynced backup download on viewer downgrade", async ({
    browser,
  }, info) => {
    const room = await server.createRoom({ design: starterDoc() });
    const editorToken = Redacted.value(room.editorToken);
    const viewerToken = Redacted.value(room.viewerToken);

    const ctx = await browser.newContext();

    try {
      const tab1 = await ctx.newPage();
      let offline = false;
      const sockets = new Set<{ close: () => void }>();

      await tab1.routeWebSocket(/\/ws\?/, (ws) => {
        if (offline) {
          void ws.close();

          return;
        }

        const upstream = ws.connectToServer();

        const handle = {
          close: () => {
            void ws.close();
            void upstream.close();
          },
        };

        sockets.add(handle);
        ws.onClose(() => sockets.delete(handle));
        upstream.onClose(() => sockets.delete(handle));
      });

      await tab1.goto(roomUrl(server.wsUrl, room.roomId, editorToken, "Alice", "#6346ed"));
      await waitSynced(tab1);

      // Clicking "New document" inside a room must refuse cleanly and preserve the room document!
      await tab1.getByRole("button", { name: "New document", exact: true }).click();
      await expect(tab1.locator("output.status")).toContainText("Leave the collaborative room");
      await expect(tab1.locator('[data-id="rect-a"]')).toBeVisible();

      // Make an offline edit, confirm it is persisted in IndexedDB, then close tab1.
      offline = true;

      for (const handle of sockets) handle.close();
      await ctx.setOffline(true);
      await expect(tab1.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 5_000 });

      await tab1.getByRole("button", { name: "Card A", exact: true }).click();
      const xInput = tab1.getByLabel("x", { exact: true });
      await xInput.fill("188");
      await xInput.press("Enter");
      await expect(tab1.locator('[data-id="rect-a"]')).toHaveCSS("left", "188px");

      await expect
        .poll(async () =>
          tab1.evaluate(
            async (savedRoom) => {
              const db = await new Promise<IDBDatabase>((resolve, reject) => {
                const req = indexedDB.open("draftroom.collab.v3", 1);
                req.addEventListener("success", () => resolve(req.result), { once: true });
                req.addEventListener("error", () => reject(req.error), { once: true });
              });

              const rows = await new Promise<readonly { readonly pending?: readonly object[] }[]>(
                (resolve, reject) => {
                  const tx = db.transaction("tabs", "readonly");
                  const req = tx.objectStore("tabs").index("byRoom").getAll(savedRoom);
                  req.addEventListener("success", () => resolve(req.result), { once: true });
                  req.addEventListener("error", () => reject(req.error), { once: true });
                },
              );

              db.close();

              return rows.reduce((sum, row) => sum + (row.pending?.length ?? 0), 0);
            },
            ["http://" + new URL(server.wsUrl).host, room.roomId],
          ),
        )
        .toBeGreaterThan(0);

      await tab1.close();

      // Reopen the room with a viewer token (simulating role downgrade) -> warning + downloadable backup!
      await ctx.setOffline(false);
      const tab2 = await ctx.newPage();
      await tab2.goto(roomUrl(server.wsUrl, room.roomId, viewerToken, "Alice", "#6346ed"));
      await waitSynced(tab2);

      const backupBtn = tab2.getByTestId("download-unsynced-backup");
      await expect(backupBtn).toBeVisible();
      await expect(tab2.locator("output.status")).toContainText("Read-only access");

      // Server view shows original x=40, while the downloaded backup contains offline x=188!
      await expect(tab2.locator('[data-id="rect-a"]')).toHaveCSS("left", "40px");

      const downloadPromise = tab2.waitForEvent("download");
      await backupBtn.click();
      const dl = await downloadPromise;
      const outPath = info.outputPath("unsynced-backup.draftroom.json");
      await dl.saveAs(outPath);

      const raw = await readE2eText(outPath);
      const parsed = Effect.runSync(readDesign(raw));
      const backedUpCard = parsed.pages[0].layers.find((layer) => layer.id === "rect-a");
      expect(backedUpCard?.x).toBe(188);
    } finally {
      await ctx.close();
    }
  });
});
