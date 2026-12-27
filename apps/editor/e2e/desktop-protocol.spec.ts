import { resolve } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { Redacted, Schema } from "effect";
import {
  fromSheet,
  LayerId,
  newLayer,
  PageId,
  typographyOf,
  type DesignFile,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { buildDesktopInviteLink, buildDesktopRoomLink } from "../src/desktop-link.ts";
import { createE2eDb, prepareE2eDir, readE2eText, writeE2eText } from "./collab-fixture.ts";
import { readAdminToken, readSentInvites } from "./desktop-collab-fixture.ts";
import { launchDesktop, spawnSecondaryDesktop } from "./electron-launch.ts";
import { menuItem } from "./menu.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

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

async function firstEditorPage(electronApp: ElectronApplication): Promise<Page> {
  return await waitForPageMatching(electronApp, (page) => page.url().includes("?tab="));
}

async function firstShellPage(electronApp: ElectronApplication): Promise<Page> {
  return await waitForPageMatching(electronApp, (page) => page.url().includes("/shell#"));
}

async function editorPageForTab(electronApp: ElectronApplication, tabId: string): Promise<Page> {
  return await waitForPageMatching(electronApp, (page) => page.url().includes("?tab=" + tabId));
}

function makeRoomDesign() {
  const board = newLayer(LayerId.make("proto-board"), "Frame", {
    x: 0,
    y: 0,
    width: 360,
    height: 220,
  });

  const badgeId = LayerId.make("proto-badge");

  const badge = {
    ...newLayer(badgeId, "Rectangle", { x: 40, y: 40, width: 120, height: 80 }, board.id),
    name: "Deep Linked Badge",
    fill: "#2563eb",
  };

  const base = fromSheet({ version: 1, name: "Protocol Shared Deck", layers: [] });
  const page2Id = PageId.make("proto-page-2");

  const doc: DesignFile = {
    ...base,
    pages: [base.pages[0], { id: page2Id, name: "Specs", layers: [board, badge] }],
  };

  return { doc, page2Id, badgeId };
}

function makeLocalDoc(name: string): string {
  const layer = newLayer(LayerId.make("local-sign"), "Text", {
    x: 0,
    y: 0,
    width: 200,
    height: 48,
  });

  return JSON.stringify({
    version: 1,
    name,
    layers: [
      {
        ...layer,
        name: "Sign",
        fontSize: 24,
        text: name,
        typography: { ...typographyOf(layer), family: "Inter Variable" },
      },
    ],
  });
}

test("Desktop app launched with a draftroom:// link asks for server approval, keeps view-only access, navigates to page/layer, and hides browser-only menu entries", async () => {
  test.setTimeout(90_000);
  const info = test.info();
  const deniedProfile = info.outputPath("launch-denied-profile");
  const approvedProfile = info.outputPath("launch-approved-profile");
  await prepareE2eDir(deniedProfile);
  await prepareE2eDir(approvedProfile);

  const db = await createE2eDb();
  let collabServer: CollabServer | undefined;

  try {
    const server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: db.dbPath,
      heartbeatIntervalMs: 2_000,
      peerTimeoutMs: 6_000,
    });

    collabServer = server;
    const { doc, page2Id, badgeId } = makeRoomDesign();
    const room = await server.createRoom({ design: doc });
    const viewerToken = Redacted.value(room.viewerToken);

    const desktopUrl = buildDesktopRoomLink({
      roomId: room.roomId,
      wsUrl: server.wsUrl,
      token: room.viewerToken,
      pageId: page2Id,
      layerId: badgeId,
    });

    // 1. Declining the unapproved server keeps the default local document untouched and never leaks the token.
    const deniedApp = await launchDesktop({
      profileDir: deniedProfile,
      entry: testEntry,
      extraArgs: [desktopUrl],
    });

    try {
      const page = await firstEditorPage(deniedApp);
      await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
      await expect(page.locator("[data-collab-status]")).toHaveCount(0);

      await expect
        .poll(async () => {
          const prompts = await deniedApp.evaluate(
            () => globalThis.draftroomTestHarness?.confirmDialogs() ?? [],
          );

          return prompts.some((item) => (item.detail ?? "").includes(server.url));
        })
        .toBe(true);

      const confirms = await deniedApp.evaluate(
        () => globalThis.draftroomTestHarness?.confirmDialogs() ?? [],
      );

      for (const prompt of confirms) {
        expect(prompt.message).not.toContain(viewerToken);
        expect(prompt.detail ?? "").not.toContain(viewerToken);
      }

      // Neither browser-to-desktop menu item appears inside the desktop app.
      await page.getByRole("button", { name: "Main menu", exact: true }).click();
      await expect(menuItem(page, "Open in desktop app")).toHaveCount(0);
      await expect(menuItem(page, "Open links in desktop app")).toHaveCount(0);
      await page.keyboard.press("Escape");

      const windowJson = await readE2eText(resolve(deniedProfile, "window.json"));
      expect(windowJson).not.toContain(server.url);
      expect(windowJson).not.toContain(viewerToken);
    } finally {
      await deniedApp.close();
    }

    // 2. Approving the server opens the room at the linked page and layer in view-only mode without leaking the token.
    const approvedApp = await launchDesktop({
      profileDir: approvedProfile,
      entry: testEntry,
      extraArgs: [desktopUrl],
      extraEnv: { DRAFTROOM_TEST_CONFIRM_STARTUP: "1" },
    });

    try {
      const shell = await firstShellPage(approvedApp);
      let syncedPage: Page | undefined;

      await expect
        .poll(
          async () => {
            const liveEditors = approvedApp
              .windows()
              .filter((win) => !win.isClosed() && win.url().includes("?tab="));

            const matches = await Promise.all(
              liveEditors.map(async (win) => {
                const count = await win
                  .locator('[data-collab-status="synced"]')
                  .count()
                  .catch(() => 0);

                return count > 0 ? win : undefined;
              }),
            );

            syncedPage = matches.find((win) => win !== undefined);

            return syncedPage !== undefined;
          },
          { timeout: 15_000 },
        )
        .toBe(true);

      if (syncedPage === undefined) throw new Error("Expected synced room tab");
      const page = syncedPage;
      await expect(shell.locator('[role="tab"]')).toHaveCount(1);
      await expect(page.locator('main[data-viewer-mode="true"]')).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Switch to Specs", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        page.getByRole("button", { name: "Deep Linked Badge", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");

      // Token must never appear in the tab URL, window title, or window.json.
      expect(page.url()).not.toContain(viewerToken);

      const title = await approvedApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.getTitle(),
      );

      expect(title ?? "").not.toContain(viewerToken);
      const windowJson = await readE2eText(resolve(approvedProfile, "window.json"));
      expect(windowJson).not.toContain(viewerToken);
    } finally {
      await approvedApp.close();
    }
  } finally {
    if (collabServer !== undefined) await collabServer.close();
    await db.remove();
  }
});

test("Running desktop app handles second-instance links, reuses open room tab, rejects hostile links, and asks before accepting invites", async () => {
  test.setTimeout(90_000);
  const info = test.info();
  const profile = info.outputPath("running-protocol-profile");
  await prepareE2eDir(profile);

  const localFile = info.outputPath("OpenLocal.draftroom");
  await writeE2eText(localFile, makeLocalDoc("OpenLocal"));

  const db = await createE2eDb();
  let collabServer: CollabServer | undefined;

  try {
    const server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: db.dbPath,
      heartbeatIntervalMs: 2_000,
      peerTimeoutMs: 6_000,
    });

    collabServer = server;
    const { doc, page2Id, badgeId } = makeRoomDesign();
    const room = await server.createRoom({ design: doc });
    const editorToken = Redacted.value(room.editorToken);

    // Create a second team room + invitation on the same server to verify invites are never accepted silently.
    const adminToken = readAdminToken(server);

    const createRes = await fetch(server.url + "/api/rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + adminToken,
      },
      body: JSON.stringify({
        design: doc,
        ownerName: "Owner Alice",
        ownerEmail: "owner.alice@example.test",
        linkAccess: "team",
      }),
    });

    const created = Schema.decodeUnknownSync(
      Schema.Struct({
        roomId: Schema.NonEmptyString,
        sessionToken: Schema.NonEmptyString,
      }),
    )(await createRes.json());

    await fetch(server.url + "/api/rooms/" + created.roomId + "/invitations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + created.sessionToken,
      },
      body: JSON.stringify({
        recipients: [{ email: "invitee.bob@example.test", role: "editor" }],
      }),
    });

    const sent = await readSentInvites(server);
    const inviteMail = sent.find((item) => item.to === "invitee.bob@example.test");

    if (inviteMail === undefined) throw new Error("Expected sent invitation");

    const inviteParams = new URLSearchParams(
      inviteMail.inviteUrl.slice(inviteMail.inviteUrl.indexOf("#") + 1),
    );

    const rawInviteToken = inviteParams.get("invite");

    if (rawInviteToken === null) throw new Error("Expected invite token");

    const desktopInviteUrl = buildDesktopInviteLink({
      inviteToken: Redacted.make(rawInviteToken),
      wsUrl: server.wsUrl,
    });

    const roomLinkBase = buildDesktopRoomLink({
      roomId: room.roomId,
      wsUrl: server.wsUrl,
      token: room.editorToken,
    });

    const roomLinkDeep = buildDesktopRoomLink({
      roomId: room.roomId,
      wsUrl: server.wsUrl,
      token: room.editorToken,
      pageId: page2Id,
      layerId: badgeId,
    });

    const electronApp = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraArgs: [localFile],
    });

    try {
      const shell = await firstShellPage(electronApp);
      const tab1 = await firstEditorPage(electronApp);
      await expect(tab1.getByLabel("Draftroom menu")).toBeEnabled();
      await expect(tab1.getByLabel("Document name")).toHaveValue("OpenLocal");

      // 1. Hostile draftroom:// link is rejected with a clear, token-free message and leaves OpenLocal alone.
      const hostileSecret = "hostile-secret-token-999";

      const hostileExit = await spawnSecondaryDesktop({
        profileDir: profile,
        entry: testEntry,
        extraArgs: [
          "draftroom://open?cmd=exec#room=r1&server=ws://evil.example.test/ws&token=" +
            hostileSecret,
        ],
      });

      expect(hostileExit).toBe(0);

      await expect
        .poll(async () => {
          const infos = await electronApp.evaluate(
            () => globalThis.draftroomTestHarness?.infoDialogs() ?? [],
          );

          return infos.some((item) => item.title === "Invalid Draftroom Link");
        })
        .toBe(true);

      const infos = await electronApp.evaluate(
        () => globalThis.draftroomTestHarness?.infoDialogs() ?? [],
      );

      for (const dialog of infos) {
        expect(dialog.detail).not.toContain(hostileSecret);
      }

      await expect(shell.locator('[role="tab"]')).toHaveCount(1);
      await expect(tab1.getByLabel("Document name")).toHaveValue("OpenLocal");

      // 2. Valid draftroom:// link via second-instance asks for server approval, opens room in Tab 2, leaves Tab 1 alone.
      await electronApp.evaluate(() => {
        globalThis.draftroomTestHarness?.queueConfirm(true);
      });

      const openRoomExit = await spawnSecondaryDesktop({
        profileDir: profile,
        entry: testEntry,
        extraArgs: [roomLinkBase],
      });

      expect(openRoomExit).toBe(0);
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);
      const tab2Id = await shell.locator('[role="tab"]').nth(1).getAttribute("data-tab-id");

      if (tab2Id === null) throw new Error("Missing Tab 2");
      const tab2 = await editorPageForTab(electronApp, tab2Id);
      await expect(tab2.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });
      await expect(tab1.getByLabel("Document name")).toHaveValue("OpenLocal");
      expect(tab2.url()).not.toContain(editorToken);

      // 3. Sending a link for the ALREADY OPEN room switches to Tab 2 and navigates to the linked page + layer instead of opening a third tab.
      await shell.locator('[role="tab"]').nth(0).click();
      await expect(shell.locator('[role="tab"]').nth(0)).toHaveAttribute("aria-selected", "true");

      const focusExistingExit = await spawnSecondaryDesktop({
        profileDir: profile,
        entry: testEntry,
        extraArgs: [roomLinkDeep],
      });

      expect(focusExistingExit).toBe(0);
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);
      await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("aria-selected", "true");
      await expect(
        tab2.getByRole("button", { name: "Switch to Specs", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        tab2.getByRole("button", { name: "Deep Linked Badge", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");

      // 4. Invitation link via open-url opens the confirmation dialog and NEVER accepts the invitation silently.
      await electronApp.evaluate(({ app }, url) => {
        app.emit("open-url", { preventDefault: () => undefined }, url);
      }, desktopInviteUrl);

      await expect(shell.locator('[role="tab"]')).toHaveCount(3);
      const tab3Id = await shell.locator('[role="tab"]').nth(2).getAttribute("data-tab-id");

      if (tab3Id === null) throw new Error("Missing Tab 3");
      const tab3 = await editorPageForTab(electronApp, tab3Id);
      await expect(tab3.getByTestId("accept-invite-dialog")).toBeVisible({ timeout: 15_000 });
      await expect(tab3.locator('[data-collab-status="synced"]')).toHaveCount(0);
    } finally {
      await electronApp.close();
    }
  } finally {
    if (collabServer !== undefined) await collabServer.close();
    await db.remove();
  }
});
