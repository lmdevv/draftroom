import { expect, test, type Locator, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { fromSheet, LayerId, newLayer, type DesignFile } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";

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

    await pageB.routeWebSocket(/\/ws$/, (ws) => {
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
      await pageB.getByRole("button", { name: "Zoom in", exact: true }).click();
      await pageB.getByRole("button", { name: "Zoom in", exact: true }).click();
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
      await pageA.getByRole("button", { name: "Zoom out", exact: true }).click();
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
});
