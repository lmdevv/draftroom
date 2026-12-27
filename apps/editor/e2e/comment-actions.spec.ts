import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  EmailAddress,
  LayerId,
  newLayer,
  PageId,
  RoomId,
  type AccessRole,
  type DesignFile,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb, mirrorE2eShot } from "./collab-fixture.ts";

async function captureShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const dest = info.outputPath(name);
  await page.screenshot({ path: dest });
  await mirrorE2eShot(dest, name);
}

function twoPageDoc(): DesignFile {
  const page1 = PageId.make("page-home");
  const page2 = PageId.make("page-specs");

  const homeBoard = {
    ...newLayer(LayerId.make("home-board"), "Frame", { x: 0, y: 0, width: 480, height: 320 }),
    name: "Home Board",
  };

  const homeCard = {
    ...newLayer(
      LayerId.make("home-card"),
      "Rectangle",
      { x: 48, y: 48, width: 160, height: 100 },
      homeBoard.id,
    ),
    name: "Hero Card",
    fill: "#6346ed",
  };

  const distantBoard = {
    ...newLayer(LayerId.make("specs-board"), "Frame", {
      x: 1600,
      y: 1200,
      width: 420,
      height: 280,
    }),
    name: "Distant Specs",
    fill: "#0f9d7a",
  };

  return {
    version: 2,
    name: "Comment Actions Deck",
    activePageId: page1,
    pages: [
      { id: page1, name: "Home", layers: [homeBoard, homeCard] },
      { id: page2, name: "Specs", layers: [distantBoard] },
    ],
  };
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

  if (rect === null) throw new Error("Expected visible element");

  return rect;
}

async function waitSynced(page: Page) {
  await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
}

async function createComment(page: Page, target: Locator, body: string) {
  await page.keyboard.press("c");
  const targetBox = await box(target);
  await page.mouse.click(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2);
  const composer = page.getByTestId("comment-composer");
  await expect(composer).toBeVisible();
  await composer.getByLabel("New comment").fill(body);
  await composer.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByTestId("comment-thread-popover")).toBeVisible();
}

async function createTeamRoom(server: CollabServer, design: DesignFile) {
  const roomId = RoomId.make(
    "e2e-comment-actions-" + String(Date.now()) + "-" + String(Math.random()).slice(2, 8),
  );

  return await Effect.runPromise(
    Effect.gen(function* () {
      yield* server.store.createRoom(roomId, design);

      const owner = yield* server.members.createTeamWithOwner({
        teamName: "Actions Team",
        ownerEmail: EmailAddress.make("admin@example.test"),
        ownerName: "Admin Ada",
      });

      yield* server.members.attachRoomToTeam({
        roomId,
        teamId: owner.teamId,
        linkAccess: "team",
        createdBy: owner.member.principalId,
      });

      const addMember = (email: string, displayName: string, role: AccessRole) =>
        server.store.exclusive(
          server.members.upsertMemberAndIssueSessionTx({
            teamId: owner.teamId,
            email: EmailAddress.make(email),
            displayName,
            role,
          }),
        );

      const alice = yield* addMember("alice@example.test", "Alice", "editor");
      const bob = yield* addMember("bob@example.test", "Bob", "viewer");

      return {
        roomId,
        adminToken: Redacted.value(owner.sessionToken),
        aliceToken: Redacted.value(alice.sessionToken),
        bobToken: Redacted.value(bob.sessionToken),
      };
    }),
  );
}

test.describe("comment thread actions", () => {
  test("supports card and panel thread menus, panel resolve, manual unread across reload, keyboard, deep links across pages, and confirmed delete without undo pollution", async ({
    page,
    context,
  }, info) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    // Load two-page file locally.
    await page.getByLabel("Open file", { exact: true }).setInputFiles({
      name: "comment-actions.draftroom.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(twoPageDoc())),
    });

    await expect(page.locator('[data-id="home-card"]')).toBeVisible();

    // Add a thread on Page 1.
    await createComment(page, page.locator('[data-id="home-card"]'), "Home spacing check");
    const homePopover = page.getByTestId("comment-thread-popover");
    await homePopover.getByRole("button", { name: "Close thread" }).click();
    await expect(homePopover).toBeHidden();

    // Switch to Page 2 ("Specs") and add a thread on the distant artboard.
    await page.getByRole("button", { name: "Switch to Specs", exact: true }).click();
    await expect(page.locator('[data-id="specs-board"]')).toBeVisible();
    await createComment(page, page.locator('[data-id="specs-board"]'), "Specs contrast check");

    const card = page.getByTestId("comment-thread-popover");
    await expect(card).toBeVisible();

    // Open "Comment thread actions" menu from the open card and inspect screenshot.
    const cardMenuButton = card.getByRole("button", { name: "Comment thread actions" });
    await cardMenuButton.click();
    const menu = page.getByRole("menu", { name: "Comment thread actions" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Mark as unread" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Delete comment" })).toBeVisible();
    await captureShot(page, info, "comment-card-actions-menu.png");

    // Keyboard: ArrowDown moves through items, Escape closes ONLY the menu (card stays open!) and returns focus.
    await expect(menu.getByRole("menuitem", { name: "Mark as unread" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Copy link" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(card).toBeVisible();
    await expect(cardMenuButton).toBeFocused();

    // Re-open via keyboard (Enter), navigate to Copy link, activate via Enter.
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Copy link" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu).toBeHidden();
    await expect(page.getByRole("status")).toContainText("this browser only");

    const specsLink = await page.evaluate(() => navigator.clipboard.readText());
    expect(specsLink).toContain("#file=");
    expect(specsLink).toContain("&page=page-specs");
    expect(specsLink).toContain("&comment=");
    expect(specsLink).not.toContain("token=");

    // "Mark as unread" from the open card leaves the card open without marking it read again,
    // and updates the pin, panel row, and toolbar unread count at once!
    await cardMenuButton.click();
    await menu.getByRole("menuitem", { name: "Mark as unread" }).click();
    await expect(card).toBeVisible();

    const specsPin = page.locator("[data-comment-pin]").first();
    await expect(specsPin).toHaveAttribute("data-comment-unread", "true");
    await expect(page.getByTestId("comments-unread-badge")).toHaveText("1");

    // Closing the card keeps the thread unread.
    await card.getByRole("button", { name: "Close thread" }).click();
    await expect(card).toBeHidden();
    await expect(specsPin).toHaveAttribute("data-comment-unread", "true");
    await expect(page.getByTestId("comments-unread-badge")).toHaveText("1");

    // Reload: manual unread mark persists across reload!
    await page.reload();
    await expect(page.getByTestId("comments-unread-badge")).toHaveText("1");

    // Open the Comments panel and check the unread row, per-row resolve button, and per-row menu button.
    await page.getByTestId("comments-panel-toggle").click();
    const panel = page.getByTestId("comments-panel");
    await expect(panel).toBeVisible();

    const specsRow = panel
      .locator("[data-comment-list-item]")
      .filter({ hasText: "Specs contrast check" });

    await expect(specsRow).toHaveAttribute("data-comment-unread", "true");
    await expect(specsRow).toContainText("Unread");
    await expect(specsRow.getByRole("button", { name: "Resolve comment" })).toBeVisible();
    await expect(specsRow.getByRole("button", { name: "Comment thread actions" })).toBeVisible();
    await captureShot(page, info, "comment-panel-row-actions.png");

    // Switch back to Home before opening the Specs comment link in a new tab ->
    // proves the link switches pages, centers the distant pin, and opens the card!
    await page.getByRole("button", { name: "Switch to Home", exact: true }).click();
    await expect(page.getByRole("button", { name: "Switch to Home", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );

    const linkTab = await context.newPage();

    try {
      await linkTab.setViewportSize({ width: 1280, height: 800 });
      await linkTab.goto(specsLink);
      await expect(
        linkTab.getByRole("button", { name: "Switch to Specs", exact: true }),
      ).toHaveAttribute("aria-current", "page");

      const linkedCard = linkTab.getByTestId("comment-thread-popover");
      await expect(linkedCard).toBeVisible();
      await expect(linkedCard).toContainText("Specs contrast check");

      const stageBox = await box(linkTab.locator("main"));
      const pinBox = await box(linkTab.locator("[data-comment-pin]").first());
      const pinCenterX = pinBox.x + pinBox.width / 2;
      const pinCenterY = pinBox.y + pinBox.height / 2;
      expect(Math.abs(pinCenterX - (stageBox.x + stageBox.width / 2))).toBeLessThan(80);
      expect(Math.abs(pinCenterY - (stageBox.y + stageBox.height / 2))).toBeLessThan(80);
    } finally {
      await linkTab.close();
    }

    // Back in original tab: opening the thread clears the manual unread mark.
    await specsRow.locator(".comments-panel-item-open").click();
    await expect(page.getByTestId("comment-thread-popover")).toBeVisible();
    await expect(specsRow).toHaveAttribute("data-comment-unread", "false");
    await expect(page.getByTestId("comments-unread-badge")).toHaveCount(0);

    // Resolve and reopen from the panel row's own resolve button.
    await specsRow.getByRole("button", { name: "Resolve comment" }).click();
    await expect(page.getByTestId("comment-resolved-toast")).toBeVisible();
    await expect(specsRow).toHaveCount(0);

    await panel.getByRole("switch", { name: "Show resolved" }).click();
    await expect(specsRow).toBeVisible();
    await expect(specsRow).toHaveAttribute("data-comment-status", "resolved");
    await specsRow.getByRole("button", { name: "Reopen comment" }).click();
    await expect(specsRow).toHaveAttribute("data-comment-status", "open");

    // Mark as unread from the panel row menu.
    await specsRow.getByRole("button", { name: "Comment thread actions" }).click();
    await menu.getByRole("menuitem", { name: "Mark as unread" }).click();
    await expect(specsRow).toHaveAttribute("data-comment-unread", "true");
    await expect(page.getByTestId("comments-unread-badge")).toHaveText("1");

    // Copy link from the panel row menu.
    await specsRow.getByRole("button", { name: "Comment thread actions" }).click();
    await menu.getByRole("menuitem", { name: "Copy link" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("&comment=");

    // Delete comment from the panel row menu: Escape cancels and keeps it, Confirm removes it permanently.
    await specsRow.getByRole("button", { name: "Comment thread actions" }).click();
    await menu.getByRole("menuitem", { name: "Delete comment" }).click();
    const confirmDialog = page.getByTestId("comment-delete-dialog");
    await expect(confirmDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(confirmDialog).toBeHidden();
    await expect(specsRow).toBeVisible();

    await specsRow.getByRole("button", { name: "Comment thread actions" }).click();
    await menu.getByRole("menuitem", { name: "Delete comment" }).click();
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(specsRow).toBeVisible();

    await specsRow.getByRole("button", { name: "Comment thread actions" }).click();
    await menu.getByRole("menuitem", { name: "Delete comment" }).click();
    await expect(confirmDialog).toBeVisible();
    await captureShot(page, info, "comment-delete-dialog.png");
    await confirmDialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(specsRow).toHaveCount(0);
    await expect(page.getByTestId("comments-unread-badge")).toHaveCount(0);

    // Other thread on Home is untouched; Undo does NOT bring the deleted thread back.
    await expect(
      panel.locator("[data-comment-list-item]").filter({ hasText: "Home spacing check" }),
    ).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(specsRow).toHaveCount(0);

    // Opening the link to the deleted thread opens its page ("Specs") and reports it clearly.
    const deletedLinkTab = await context.newPage();

    try {
      await deletedLinkTab.goto(specsLink);
      await expect(
        deletedLinkTab.getByRole("button", { name: "Switch to Specs", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(deletedLinkTab.getByRole("status")).toContainText(
        "linked comment could not be found",
      );
    } finally {
      await deletedLinkTab.close();
    }
  });

  test("syncs deletions live across collaborators, keeps manual unread local, omits tokens in links, and hides delete from non-author viewers", async ({
    browser,
  }) => {
    const tmp = await createE2eDb();

    const server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
      heartbeatIntervalMs: 2_000,
      peerTimeoutMs: 6_000,
    });

    const ctxAlice = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctxBob = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctxAdmin = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    try {
      await ctxBob.grantPermissions(["clipboard-read", "clipboard-write"]);
      const room = await createTeamRoom(server, twoPageDoc());

      const pageAlice = await ctxAlice.newPage();
      const pageBob = await ctxBob.newPage();
      const pageAdmin = await ctxAdmin.newPage();

      await Promise.all([
        pageAlice.goto(roomUrl(server.wsUrl, room.roomId, room.aliceToken, "Alice", "#6346ed")),
        pageBob.goto(roomUrl(server.wsUrl, room.roomId, room.bobToken, "Bob", "#e04f5f")),
        pageAdmin.goto(roomUrl(server.wsUrl, room.roomId, room.adminToken, "Ada", "#0f9d7a")),
      ]);

      await Promise.all([waitSynced(pageAlice), waitSynced(pageBob), waitSynced(pageAdmin)]);

      // Alice creates a thread on Home.
      await createComment(
        pageAlice,
        pageAlice.locator('[data-id="home-card"]'),
        "Alice live thread",
      );

      // Bob (viewer) sees it live, opens it (clears unread), then opens Comment thread actions:
      // NO "Delete comment" item in either card or panel, and panel resolve is disabled.
      const bobPin = pageBob.locator("[data-comment-pin]").first();
      await expect(bobPin).toBeVisible();
      await bobPin.click();

      const bobCard = pageBob.getByTestId("comment-thread-popover");
      await expect(bobCard).toBeVisible();
      await expect(pageBob.getByTestId("comments-unread-badge")).toHaveCount(0);

      await bobCard.getByRole("button", { name: "Comment thread actions" }).click();
      const bobMenu = pageBob.getByRole("menu", { name: "Comment thread actions" });
      await expect(bobMenu.getByRole("menuitem", { name: "Mark as unread" })).toBeVisible();
      await expect(bobMenu.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
      await expect(bobMenu.getByRole("menuitem", { name: "Delete comment" })).toHaveCount(0);

      // Copy link in a room never embeds any token and shows the honest access notice.
      await bobMenu.getByRole("menuitem", { name: "Copy link" }).click();
      await expect(pageBob.locator("output.status")).toContainText(
        "already have access to this file",
      );
      const copiedRoomLink = await pageBob.evaluate(() => navigator.clipboard.readText());
      expect(copiedRoomLink).toContain("#room=" + room.roomId);
      expect(copiedRoomLink).toContain("&comment=");
      expect(copiedRoomLink).not.toContain("token=");
      expect(copiedRoomLink).not.toContain(room.bobToken);

      // Bob marks Alice's thread as unread -> leaves card open, unread ONLY for Bob, not Alice!
      await bobCard.getByRole("button", { name: "Comment thread actions" }).click();
      await bobMenu.getByRole("menuitem", { name: "Mark as unread" }).click();
      await expect(bobCard).toBeVisible();
      await expect(bobPin).toHaveAttribute("data-comment-unread", "true");
      await expect(pageBob.getByTestId("comments-unread-badge")).toHaveText("1");
      await expect(pageAlice.getByTestId("comments-unread-badge")).toHaveCount(0);

      // Bob opens the panel -> panel resolve is disabled for viewer, and panel menu also omits Delete comment.
      await pageBob.getByTestId("comments-panel-toggle").click();

      const bobRow = pageBob
        .getByTestId("comments-panel")
        .locator("[data-comment-list-item]")
        .first();

      await expect(bobRow.getByRole("button", { name: "Resolve comment" })).toBeDisabled();
      await bobRow.getByRole("button", { name: "Comment thread actions" }).click();
      await expect(bobMenu.getByRole("menuitem", { name: "Delete comment" })).toHaveCount(0);
      await pageBob.keyboard.press("Escape");

      // Alice deletes her thread from her open card -> disappears live for Bob and Admin, and stays gone on reload!
      const aliceCard = pageAlice.getByTestId("comment-thread-popover");
      await aliceCard.getByRole("button", { name: "Comment thread actions" }).click();
      await pageAlice
        .getByRole("menu", { name: "Comment thread actions" })
        .getByRole("menuitem", { name: "Delete comment" })
        .click();
      await pageAlice
        .getByTestId("comment-delete-dialog")
        .getByRole("button", { name: "Delete", exact: true })
        .click();

      await expect(pageAlice.locator("[data-comment-pin]")).toHaveCount(0);
      await expect(pageBob.locator("[data-comment-pin]")).toHaveCount(0);
      await expect(pageBob.getByTestId("comments-unread-badge")).toHaveCount(0);
      await expect(pageAdmin.locator("[data-comment-pin]")).toHaveCount(0);

      // Reload Bob -> deleted thread does not return.
      await pageBob.reload();
      await waitSynced(pageBob);
      await expect(pageBob.locator("[data-comment-pin]")).toHaveCount(0);

      // Bob (viewer) creates his own thread: Bob sees Delete comment on his own thread,
      // non-author editor Alice does NOT see Delete comment, while Admin Ada CAN delete Bob's thread live!
      await createComment(pageBob, pageBob.locator('[data-id="home-card"]'), "Bob viewer thread");
      await expect(pageAlice.locator("[data-comment-pin]")).toHaveCount(1);
      await expect(pageAdmin.locator("[data-comment-pin]")).toHaveCount(1);

      await pageBob
        .getByTestId("comment-thread-popover")
        .getByRole("button", { name: "Comment thread actions" })
        .click();
      await expect(
        pageBob
          .getByRole("menu", { name: "Comment thread actions" })
          .getByRole("menuitem", { name: "Delete comment" }),
      ).toBeVisible();
      await pageBob.keyboard.press("Escape");

      await pageAlice.locator("[data-comment-pin]").first().click();
      await pageAlice
        .getByTestId("comment-thread-popover")
        .getByRole("button", { name: "Comment thread actions" })
        .click();
      await expect(
        pageAlice
          .getByRole("menu", { name: "Comment thread actions" })
          .getByRole("menuitem", { name: "Delete comment" }),
      ).toHaveCount(0);
      await pageAlice.keyboard.press("Escape");

      await pageAdmin.locator("[data-comment-pin]").first().click();
      await pageAdmin
        .getByTestId("comment-thread-popover")
        .getByRole("button", { name: "Comment thread actions" })
        .click();
      await pageAdmin
        .getByRole("menu", { name: "Comment thread actions" })
        .getByRole("menuitem", { name: "Delete comment" })
        .click();
      await pageAdmin
        .getByTestId("comment-delete-dialog")
        .getByRole("button", { name: "Delete", exact: true })
        .click();

      await expect(pageAdmin.locator("[data-comment-pin]")).toHaveCount(0);
      await expect(pageBob.locator("[data-comment-pin]")).toHaveCount(0);
      await expect(pageAlice.locator("[data-comment-pin]")).toHaveCount(0);
    } finally {
      await Promise.all([ctxAlice.close(), ctxBob.close(), ctxAdmin.close()]);
      await server.close();
      await tmp.remove();
    }
  });
});
