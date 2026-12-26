import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { fromSheet, LayerId, newLayer, PageId, type DesignFile } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const cardHtml =
  '<article layer-name="Distant Board" style="width:240px;height:140px;background:#2563eb;border-radius:12px"><p layer-name="Headline" style="color:#ffffff;font-size:24px">Deep Linked</p></article>';

test("copies and opens local layer and page links, brings target into view, and reports deleted targets", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await button(page, "New document").click();

  // Create Page 2 and place a layer far away from the origin so camera focus is observable.
  await button(page, "Add page").click();
  await expect(page.getByRole("button", { name: "Switch to Page 2", exact: true })).toBeVisible();
  await field(page, "Open file").setInputFiles({
    name: "distant.html",
    mimeType: "text/html",
    buffer: Buffer.from(cardHtml),
  });
  await expect(page.locator('[data-name="Distant Board"]')).toBeVisible();

  await field(page, "x").fill("2400");
  await field(page, "x").press("Enter");
  await field(page, "y").fill("1800");
  await field(page, "y").press("Enter");

  // Copy page link from Page actions menu and verify local-browser-only warning.
  await button(page, "Page actions").click();
  await page
    .getByRole("dialog", { name: "Page actions" })
    .getByRole("button", { name: "Copy link" })
    .click();
  await expect(page.getByRole("status")).toContainText("this browser only");
  const pageLink = await page.evaluate(() => navigator.clipboard.readText());
  expect(pageLink).toContain("#file=");
  expect(pageLink).toContain("&page=");
  expect(pageLink).not.toContain("token=");

  // Copy layer link from the Layers sidebar right-click menu.
  await button(page, "Headline").click({ button: "right" });
  const layerMenu = page.getByRole("dialog", { name: "Layer actions" });
  await expect(layerMenu).toBeVisible();
  await layerMenu.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("status")).toContainText("this browser only");
  const layerLink = await page.evaluate(() => navigator.clipboard.readText());
  expect(layerLink).toContain("#file=");
  expect(layerLink).toContain("&page=");
  expect(layerLink).toContain("&node=");

  // Switch back to Canvas page (Page 1), then open the copied layer link in a new tab.
  await page.getByRole("button", { name: "Switch to Canvas", exact: true }).click();
  await expect(page.locator('[data-name="Distant Board"]')).toHaveCount(0);

  const tab = await context.newPage();

  try {
    await tab.goto(layerLink);
    await expect(
      tab.getByRole("button", { name: "Switch to Page 2", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(tab.getByRole("button", { name: "Headline", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Verify the distant layer was brought inside the visible stage viewport.
    const stageBox = await tab.locator("main").boundingBox();
    const targetBox = await tab.locator('[data-name="Headline"]').boundingBox();
    expect(stageBox).not.toBeNull();
    expect(targetBox).not.toBeNull();

    if (stageBox !== null && targetBox !== null) {
      expect(targetBox.x + targetBox.width).toBeGreaterThan(stageBox.x);
      expect(targetBox.x).toBeLessThan(stageBox.x + stageBox.width);
      expect(targetBox.y + targetBox.height).toBeGreaterThan(stageBox.y);
      expect(targetBox.y).toBeLessThan(stageBox.y + stageBox.height);
    }

    await tab.screenshot({ path: info.outputPath("layer-link-selected.png") });

    // Delete the linked layer, then reopen the layer link -> opens the file with a clear message.
    await tab.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(tab.locator('[data-name="Headline"]')).toHaveCount(0);

    await tab.goto("about:blank");
    await tab.goto(layerLink);
    await expect(tab.getByRole("status")).toContainText("linked layer could not be found");
    await tab.screenshot({ path: info.outputPath("layer-link-deleted.png") });

    // Delete Page 2, then reopen the page link -> opens the file with a clear message.
    await tab.getByRole("button", { name: "Page actions", exact: true }).click();
    await tab.getByRole("button", { name: "Delete page", exact: true }).click();
    await expect(tab.getByRole("button", { name: "Switch to Page 2", exact: true })).toHaveCount(0);

    await tab.goto("about:blank");
    await tab.goto(pageLink);
    await expect(tab.getByRole("status")).toContainText("linked page could not be found");

    // Link pointing to a local file from another browser/computer reports clearly.
    await tab.goto("about:blank");
    await tab.goto("/#file=other-computer-file&page=canvas&node=missing");
    await expect(tab.getByRole("status")).toContainText("only stored in the browser");
  } finally {
    await tab.close();
  }
});

test("shared room links omit room tokens and resolve beside room auth fragments", async ({
  browser,
}) => {
  const { dbPath, remove } = await createE2eDb();

  const board = newLayer(LayerId.make("room-board"), "Frame", {
    x: 0,
    y: 0,
    width: 400,
    height: 260,
  });

  const badge = {
    ...newLayer(
      LayerId.make("room-badge"),
      "Rectangle",
      { x: 40, y: 40, width: 120, height: 80 },
      board.id,
    ),
    name: "Room Badge",
    fill: "#0f9d7a",
  };

  const base = fromSheet({ version: 1, name: "Shared Deck", layers: [] });
  const page2Id = PageId.make("room-page-2");

  const seedDoc: DesignFile = {
    ...base,
    pages: [base.pages[0], { id: page2Id, name: "Specs", layers: [board, badge] }],
  };

  let server: CollabServer | undefined;

  try {
    const activeServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
    server = activeServer;

    const room = await activeServer.createRoom({ design: seedDoc });
    const token = Redacted.value(room.editorToken);

    const ctx = await browser.newContext();
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await ctx.newPage();

    try {
      // Open room with target page + layer right alongside room auth params.
      const params = new URLSearchParams({
        room: room.roomId,
        token,
        server: activeServer.wsUrl,
        name: "Alice",
        color: "#2563eb",
        page: page2Id,
        node: badge.id,
      });

      await page.goto("/#" + params.toString());
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
      await expect(
        page.getByRole("button", { name: "Switch to Specs", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("button", { name: "Room Badge", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      // Copy link from the layer menu inside the room -> names the server, never the room token.
      await page.getByRole("button", { name: "Room Badge", exact: true }).click({
        button: "right",
      });
      await page
        .getByRole("dialog", { name: "Layer actions" })
        .getByRole("button", { name: "Copy link" })
        .click();
      await expect(page.locator("output.status")).toContainText("access to this file");

      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toContain("#room=" + room.roomId);
      expect(copied).toContain("page=" + page2Id);
      expect(copied).toContain("node=" + badge.id);
      expect(copied).not.toContain(token);
      expect(copied).not.toContain("token=");
      expect(new URLSearchParams(new URL(copied).hash.slice(1)).get("server")).toBe(
        activeServer.wsUrl,
      );

      // Someone without access is refused by the room itself instead of being shown its content.
      const guestContext = await browser.newContext();
      const guest = await guestContext.newPage();

      try {
        await guest.goto(copied);
        await expect(guest.getByTestId("collab-access-error")).toBeVisible();
        await expect(guest.getByRole("button", { name: "Room Badge", exact: true })).toHaveCount(0);
      } finally {
        await guestContext.close();
      }
    } finally {
      await ctx.close();
    }
  } finally {
    if (server !== undefined) await server.close();
    await remove();
  }
});
