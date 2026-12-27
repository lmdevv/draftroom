import { resolve } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { Redacted, Schema } from "effect";
import {
  fromSheet,
  LayerId,
  newLayer,
  PageId,
  RoomId,
  typographyOf,
  type DesignFile,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { buildDesktopInviteLink, buildDesktopRoomLink } from "../src/desktop-link.ts";
import {
  createE2eDb,
  prepareE2eDir,
  readE2eText,
  startStaticEditorServer,
  writeE2eText,
} from "./collab-fixture.ts";
import { readAdminToken, readSentInvites } from "./desktop-collab-fixture.ts";
import { launchDesktop, spawnSecondaryDesktop } from "./electron-launch.ts";
import { menuItem, pick } from "./menu.ts";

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

/** Links as the operating system delivers them to a running app. */
async function openLinks(electronApp: ElectronApplication, urls: readonly string[]) {
  await electronApp.evaluate(({ app }, links) => {
    for (const url of links) app.emit("open-url", { preventDefault: () => undefined }, url);
  }, urls);
}

function questions(electronApp: ElectronApplication): Promise<number> {
  return electronApp.evaluate(() => globalThis.draftroomTestHarness?.confirmDialogs().length ?? 0);
}

function answer(electronApp: ElectronApplication, allow: boolean): Promise<void> {
  return electronApp.evaluate((_electron, value) => {
    globalThis.draftroomTestHarness?.queueConfirm(value);
  }, allow);
}

function infoTitles(electronApp: ElectronApplication): Promise<readonly string[]> {
  return electronApp.evaluate(
    () => globalThis.draftroomTestHarness?.infoDialogs().map((item) => item.title) ?? [],
  );
}

/** Keep new tabs on their first request, so that a test can act while they load. */
function holdPages(electronApp: ElectronApplication, hold: boolean): Promise<void> {
  return electronApp.evaluate(({ session }, holding) => {
    session.defaultSession.webRequest.onBeforeRequest(
      holding
        ? (details, done) => {
            if (details.resourceType !== "mainFrame") done({});
          }
        : null,
    );
  }, hold);
}

async function lastTabPage(electronApp: ElectronApplication, shell: Page): Promise<Page> {
  const tabId = await shell.locator('[role="tab"]').last().getAttribute("data-tab-id");

  if (tabId === null) throw new Error("Expected a tab ID");

  return await editorPageForTab(electronApp, tabId);
}

const synced = (page: Page) => page.locator('[data-collab-status="synced"]');

const readOnly = (page: Page) => page.locator('main[data-viewer-mode="true"]');

/** Three pages, so that a link to any but the first shows where it went. */
function threePages(name: string) {
  const base = fromSheet({ version: 1, name, layers: [] });
  const second = PageId.make("link-second");
  const third = PageId.make("link-third");

  const doc: DesignFile = {
    ...base,
    pages: [
      base.pages[0],
      { id: second, name: "Second", layers: [] },
      { id: third, name: "Third", layers: [] },
    ],
  };

  return { doc, second, third };
}

const openPage = (page: Page, name: string) =>
  page.getByRole("button", { name: "Switch to " + name, exact: true });

test("Closing a linked tab while it loads affects only that link", async () => {
  test.setTimeout(90_000);
  const profile = test.info().outputPath("closing-profile");
  await prepareE2eDir(profile);
  const db = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });

  try {
    const { doc } = threePages("Closing Deck");

    const links = await Promise.all(
      [1, 2, 3].map(async () => {
        const room = await server.createRoom({ design: doc });

        return buildDesktopRoomLink({
          roomId: room.roomId,
          wsUrl: server.wsUrl,
          token: room.editorToken,
        });
      }),
    );

    const [atLaunch = "", whileRunning = "", afterwards = ""] = links;

    const electronApp = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraArgs: [atLaunch],
      extraEnv: { DRAFTROOM_TEST_HOLD_CONFIRM: "1" },
    });

    try {
      const shell = await firstShellPage(electronApp);
      const tabs = shell.locator('[role="tab"]');

      const closeLast = () =>
        tabs
          .last()
          .getByRole("button", { name: /^Close/ })
          .click();

      await expect.poll(() => questions(electronApp)).toBe(1);

      // 1. The link that started the app.
      await holdPages(electronApp, true);
      await answer(electronApp, true);
      await expect(tabs).toHaveCount(2);
      await closeLast();
      await expect(tabs).toHaveCount(1);

      // 2. A link in the running app.
      await openLinks(electronApp, [whileRunning]);
      await expect(tabs).toHaveCount(2);
      await closeLast();
      await expect(tabs).toHaveCount(1);

      // 3. The next link still opens, and nobody sees an error about the closed tabs.
      await holdPages(electronApp, false);
      await openLinks(electronApp, [afterwards]);
      await expect(tabs).toHaveCount(2);
      await expect(synced(await lastTabPage(electronApp, shell))).toBeVisible({ timeout: 15_000 });
      expect(await infoTitles(electronApp)).toEqual([]);
    } finally {
      await electronApp.close();
    }
  } finally {
    await server.close();
    await db.remove();
  }
});

test("A link with a better token gives an open tab its rights and never takes rights away", async () => {
  test.setTimeout(90_000);
  const profile = test.info().outputPath("token-profile");
  await prepareE2eDir(profile);
  const db = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });

  try {
    const { doc, second, third } = threePages("Token Deck");
    const room = await server.createRoom({ design: doc });

    const link = (token: Redacted.Redacted, pageId: PageId) =>
      buildDesktopRoomLink({ roomId: room.roomId, wsUrl: server.wsUrl, token, pageId });

    const electronApp = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraArgs: [link(Redacted.make("made-up-token"), second)],
      extraEnv: { DRAFTROOM_TEST_CONFIRM_STARTUP: "1" },
    });

    try {
      const shell = await firstShellPage(electronApp);

      await expect
        .poll(() => electronApp.windows().some((page) => page.url().includes("?tab=")))
        .toBe(true);
      await expect.poll(() => questions(electronApp)).toBe(1);
      await expect(shell.locator('[role="tab"]')).toHaveCount(1);
      const page = await lastTabPage(electronApp, shell);

      // 1. A wrong token is replaced by a view-only one.
      await expect(page.getByTestId("collab-access-error")).toBeVisible({ timeout: 15_000 });
      await openLinks(electronApp, [link(room.viewerToken, second)]);
      await expect(synced(page)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("collab-access-error")).toHaveCount(0);
      await expect(readOnly(page)).toBeVisible();
      await expect(openPage(page, "Second")).toHaveAttribute("aria-current", "page");

      // 2. A link that allows editing replaces the view-only one.
      await openLinks(electronApp, [link(room.editorToken, third)]);
      await expect(readOnly(page)).toHaveCount(0, { timeout: 15_000 });
      await expect(openPage(page, "Third")).toHaveAttribute("aria-current", "page");
      await page.getByLabel("Document name").fill("Edited After The Link");
      await page.getByLabel("Document name").press("Enter");
      await expect(synced(page)).toBeVisible();

      // 3. A view-only link moves the tab to its page and leaves the rights alone.
      await openLinks(electronApp, [link(room.viewerToken, second)]);
      await expect(openPage(page, "Second")).toHaveAttribute("aria-current", "page");
      await page.waitForTimeout(500);
      await expect(readOnly(page)).toHaveCount(0);
      await expect(page.getByLabel("Document name")).toHaveValue("Edited After The Link");

      // 4. The better token survives a reload of the tab.
      await page.reload();
      await expect(synced(page)).toBeVisible({ timeout: 15_000 });
      await expect(readOnly(page)).toHaveCount(0);
      await expect(shell.locator('[role="tab"]')).toHaveCount(1);
    } finally {
      await electronApp.close();
    }
  } finally {
    await server.close();
    await db.remove();
  }
});

test("The latest link's page opens in a tab whose room is still connecting", async () => {
  test.setTimeout(90_000);
  const profile = test.info().outputPath("connecting-profile");
  await prepareE2eDir(profile);
  const db = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });

  try {
    const { doc, second, third } = threePages("Connecting Deck");
    const room = await server.createRoom({ design: doc });

    const link = (pageId: PageId) =>
      buildDesktopRoomLink({
        roomId: room.roomId,
        wsUrl: server.wsUrl,
        token: room.editorToken,
        pageId,
      });

    // 1. Two quick links to a room that no tab has open yet.
    const firstRun = await launchDesktop({ profileDir: profile, entry: testEntry });

    try {
      const shell = await firstShellPage(firstRun);
      const blank = await firstEditorPage(firstRun);
      await expect(blank.getByLabel("Draftroom menu")).toBeEnabled();
      await answer(firstRun, true);
      await openLinks(firstRun, [link(second), link(third)]);
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);
      const page = await lastTabPage(firstRun, shell);
      await expect(synced(page)).toBeVisible({ timeout: 15_000 });
      await expect(openPage(page, "Third")).toHaveAttribute("aria-current", "page");
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);
      await shell
        .locator('[role="tab"]')
        .first()
        .getByRole("button", { name: /^Close/ })
        .click();
      await expect(shell.locator('[role="tab"]')).toHaveCount(1);
    } finally {
      await firstRun.close();
    }

    // 2. A link that starts the app, whose room is in a restored tab.
    const secondRun = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraArgs: [link(second)],
    });

    try {
      const shell = await firstShellPage(secondRun);
      await expect(shell.locator('[role="tab"]')).toHaveCount(1);
      const page = await lastTabPage(secondRun, shell);
      await expect(synced(page)).toBeVisible({ timeout: 15_000 });
      await expect(openPage(page, "Second")).toHaveAttribute("aria-current", "page");
    } finally {
      await secondRun.close();
    }
  } finally {
    await server.close();
    await db.remove();
  }
});

test("Repeated links ask once, and made-up rooms cannot fill the window with tabs", async () => {
  test.setTimeout(90_000);
  const profile = test.info().outputPath("repeated-profile");
  await prepareE2eDir(profile);
  const db = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });

  try {
    const room = await server.createRoom({ design: threePages("Repeated Deck").doc });

    const link = buildDesktopRoomLink({
      roomId: room.roomId,
      wsUrl: server.wsUrl,
      token: room.editorToken,
    });

    const electronApp = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraEnv: { DRAFTROOM_TEST_HOLD_CONFIRM: "1" },
    });

    try {
      const shell = await firstShellPage(electronApp);
      const blank = await firstEditorPage(electronApp);
      await expect(blank.getByLabel("Draftroom menu")).toBeEnabled();

      // 1. Twenty copies of one link are one question, also just after the answer.
      await openLinks(
        electronApp,
        Array.from({ length: 20 }, () => link),
      );
      await expect.poll(() => questions(electronApp)).toBe(1);
      await answer(electronApp, false);
      await openLinks(electronApp, [link, link]);
      await blank.waitForTimeout(500);
      expect(await questions(electronApp)).toBe(1);

      // 2. A second click some seconds later is a new question.
      await blank.waitForTimeout(5_000);
      await openLinks(electronApp, [link]);
      await expect.poll(() => questions(electronApp)).toBe(2);
      await answer(electronApp, true);
      await expect(shell.locator('[role="tab"]')).toHaveCount(2);
      await expect(synced(await lastTabPage(electronApp, shell))).toBeVisible({ timeout: 15_000 });

      // 3. Rooms that do not exist, on a server that is allowed.
      const fakeLink = (index: number) =>
        buildDesktopRoomLink({
          roomId: RoomId.make("made-up-" + String(index)),
          wsUrl: server.wsUrl,
          token: Redacted.make("made-up"),
        });

      await openLinks(electronApp, [1, 2, 3].map(fakeLink));
      await expect(shell.locator('[role="tab"]')).toHaveCount(5);
      await openLinks(electronApp, [4, 5].map(fakeLink));
      await expect(shell.locator('[role="tab"]')).toHaveCount(7);
      await openLinks(electronApp, [6, 7, 8].map(fakeLink));
      await expect.poll(() => infoTitles(electronApp)).toEqual(["Draftroom Links Ignored"]);
      await expect(shell.locator('[role="tab"]')).toHaveCount(7);

      // 4. A room that is already open still comes to the front.
      await openLinks(electronApp, [link]);
      await expect(shell.locator('[role="tab"]').nth(1)).toHaveAttribute("aria-selected", "true");
    } finally {
      await electronApp.close();
    }
  } finally {
    await server.close();
    await db.remove();
  }
});

test("A signed-in editor who opens the desktop app is told to sign in there and can", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const info = test.info();
  const profile = info.outputPath("sign-in-profile");
  await prepareE2eDir(profile);
  const db = await createE2eDb();
  const webServer = await startStaticEditorServer();

  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });

  const context = await browser.newContext();

  try {
    const created = Schema.decodeUnknownSync(
      Schema.Struct({ roomId: Schema.NonEmptyString, sessionToken: Schema.NonEmptyString }),
    )(
      await (
        await fetch(server.url + "/api/rooms", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + readAdminToken(server),
          },
          body: JSON.stringify({
            design: threePages("Sign In Deck").doc,
            ownerName: "Owner Alice",
            ownerEmail: "owner.alice@example.test",
            linkAccess: "team",
          }),
        })
      ).json(),
    );

    const invite = async (email: string) => {
      await fetch(server.url + "/api/rooms/" + created.roomId + "/invitations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + created.sessionToken,
        },
        body: JSON.stringify({ recipients: [{ email, role: "editor" }] }),
      });

      const mail = (await readSentInvites(server)).find((item) => item.to === email);

      if (mail === undefined) throw new Error("Expected an invitation");

      return mail.inviteUrl;
    };

    // 1. Bob accepts an invitation in the browser and edits there.
    const web = await context.newPage();

    await web.addInitScript(() => {
      window.launchedDesktopUrls = [];
      document.addEventListener(
        "click",
        (event) => {
          const { target } = event;

          if (target instanceof HTMLAnchorElement && target.href.startsWith("draftroom://")) {
            event.preventDefault();
            window.launchedDesktopUrls?.push(target.href);
          }
        },
        true,
      );
    });
    const firstInvite = await invite("bob@example.test");
    await web.goto(webServer.url + "/" + firstInvite.slice(firstInvite.indexOf("#")));
    await web.getByTestId("accept-invite-dialog").getByLabel("Display name").fill("Bob");
    await web.getByTestId("accept-invite-submit").click();
    await expect(synced(web)).toBeVisible({ timeout: 15_000 });
    await expect(readOnly(web)).toHaveCount(0);

    // 2. "Open in desktop app" makes a link without Bob's session.
    await web.getByRole("button", { name: "Main menu", exact: true }).click();
    await pick(web, "Open in desktop app");
    const [url] = await web.evaluate(() => window.launchedDesktopUrls ?? []);

    if (url === undefined) throw new Error("Expected a desktop link");

    const sessions = await web.evaluate(
      () => localStorage.getItem("draftroom.collab.sessions.v1") ?? "",
    );

    const session = /"sessionToken":"([^"]+)"/.exec(sessions)?.[1];

    if (session === undefined) throw new Error("Expected Bob's session");
    expect(url).not.toContain(session);

    const electronApp = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraArgs: [url],
      extraEnv: { DRAFTROOM_TEST_CONFIRM_STARTUP: "1" },
    });

    try {
      // 3. The desktop app says that Bob has to sign in here.
      const shell = await firstShellPage(electronApp);
      await expect.poll(() => questions(electronApp)).toBe(1);
      await expect(shell.locator('[role="tab"]')).toHaveCount(1);
      const page = await lastTabPage(electronApp, shell);
      const notice = page.getByTestId("collab-sign-in");
      await expect(notice).toBeVisible({ timeout: 15_000 });
      await expect(notice).toContainText("Sign in here to open this file");
      await expect(notice).toContainText(server.url);
      await expect(page.getByTestId("collab-access-error")).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("sign-in-needed.png") });

      // 4. Another invitation signs the desktop app in, and the same file opens for editing.
      await notice.getByLabel("Invitation link").fill(await invite("bob.desktop@example.test"));
      await notice.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByTestId("accept-invite-submit").click();
      await expect(synced(page)).toBeVisible({ timeout: 15_000 });
      await expect(notice).toHaveCount(0);
      await expect(readOnly(page)).toHaveCount(0);
      await page.getByLabel("Document name").fill("Edited On The Desktop");
      await page.getByLabel("Document name").press("Enter");
      await expect(web.getByLabel("Document name")).toHaveValue("Edited On The Desktop");
      expect(page.url()).not.toContain(session);
    } finally {
      await electronApp.close();
    }
  } finally {
    await context.close();
    await server.close();
    await webServer.close();
    await db.remove();
  }
});
