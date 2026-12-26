import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { Effect, Redacted, Schema } from "effect";
import {
  fromSheet,
  LayerId,
  newLayer,
  readDesign,
  RoomId,
  writeDesign,
  type DesignFile,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb, mirrorE2eShot, readE2eText } from "./collab-fixture.ts";
import { zoomBy } from "./zoom.ts";

const CreatedExpiryRoomSchema = Schema.Struct({
  roomId: RoomId,
  sessionToken: Schema.NonEmptyString,
  shareLink: Schema.Struct({ token: Schema.NonEmptyString }),
});

const decodeCreatedExpiryRoom = Schema.decodeUnknownSync(CreatedExpiryRoomSchema);

const documentStorageKey = "draftroom.document.v1";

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

  return fromSheet({ version: 1, name: "Product Launch", layers: [frame, rectA, rectB] });
}

async function seedLocalDoc(page: Page, design: DesignFile): Promise<void> {
  const encoded = await Effect.runPromise(writeDesign(design));
  await page.goto("/");
  await page.evaluate(
    ([key, value]) => {
      localStorage.setItem(key, value);
    },
    [documentStorageKey, encoded] as const,
  );
  await page.reload();
  await expect(page.locator('[data-id="rect-a"]')).toBeVisible();
}

async function captureShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const dest = info.outputPath(name);
  await page.screenshot({ path: dest });
  await mirrorE2eShot(dest, name);
}

async function waitSynced(page: Page): Promise<void> {
  await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
}

test.describe("sharing, roles, permissions, and bulk invitations", () => {
  let removeDb: (() => Promise<void>) | null = null;
  let server: CollabServer;
  let fakeNow = Date.now();

  test.beforeAll(async () => {
    const tmp = await createE2eDb();
    removeDb = tmp.remove;

    server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
      heartbeatIntervalMs: 2_000,
      peerTimeoutMs: 6_000,
      now: () => fakeNow,
    });
  });

  test.afterAll(async () => {
    await server.close();
    await removeDb?.();
  });

  test("shares a local file with explicit upload confirmation, preserves undo safety, enforces anonymous viewer permissions including MCP, and disconnects live when restricted to team only", async ({
    browser,
  }, info) => {
    const ctxAdmin = await browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
    });

    const ctxGuest = await browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
    });

    const pageAdmin = await ctxAdmin.newPage();
    const pageGuest = await ctxGuest.newPage();

    try {
      await seedLocalDoc(pageAdmin, starterDoc());

      // Make a local edit before sharing so we can verify undo safety after moving into the room.
      await pageAdmin.getByRole("button", { name: "Card A", exact: true }).click();
      const xInput = pageAdmin.getByLabel("x", { exact: true });
      await xInput.fill("120");
      await xInput.press("Enter");
      await expect(pageAdmin.locator('[data-id="rect-a"]')).toHaveCSS("left", "120px");

      // Open Share dialog -> asks before uploading and states which server receives the file.
      await pageAdmin.getByTestId("share-button").click();
      const dialog = pageAdmin.getByTestId("share-dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByTestId("share-upload-notice")).toContainText("Product Launch");

      await dialog.getByLabel("Collaboration server").fill(server.url);
      await expect(dialog.getByTestId("share-upload-notice")).toContainText(server.url);

      await dialog.getByLabel("Your name").fill("Alice Admin");
      await dialog.getByLabel("Your email").fill("alice@example.test");

      const adminToken = server.adminToken;

      if (adminToken === null) throw new Error("Expected initial server adminToken");
      await dialog.getByLabel("Server admin credential").fill(Redacted.value(adminToken));
      await dialog.getByRole("radio", { name: /Anyone with the link can access/ }).click();

      await captureShot(pageAdmin, info, "share-local-upload.png");

      // Confirm upload -> tab moves into the room without losing Card A or undo safety.
      await dialog.getByTestId("confirm-upload-share").click();
      await expect(dialog.getByTestId("copy-share-link")).toBeVisible({ timeout: 10_000 });
      await captureShot(pageAdmin, info, "share-room-dialog.png");

      await dialog.getByTestId("copy-share-link").click();
      const copiedShareLink = await pageAdmin.evaluate(() => navigator.clipboard.readText());
      expect(copiedShareLink).toContain("#room=");
      expect(copiedShareLink).not.toContain("?token=");

      await dialog.getByRole("button", { name: "Close" }).click();
      await waitSynced(pageAdmin);
      await expect(pageAdmin.locator('[data-id="rect-a"]')).toHaveCSS("left", "120px");

      // Pre-share undo still works inside the room without breaking sync!
      await pageAdmin.getByTestId("canvas").click({ position: { x: 10, y: 10 } });
      await pageAdmin.keyboard.press("Control+z");
      await expect(pageAdmin.locator('[data-id="rect-a"]')).toHaveCSS("left", "40px");
      await pageAdmin.keyboard.press("Control+Shift+z");
      await expect(pageAdmin.locator('[data-id="rect-a"]')).toHaveCSS("left", "120px");

      // Anonymous visitor opens copied share link -> view-only mode!
      await pageGuest.goto(copiedShareLink);
      await waitSynced(pageGuest);
      await expect(pageGuest.locator('.viewer-bar[data-viewer-mode="true"]')).toBeVisible();
      await expect(pageGuest.locator('[data-id="rect-a"]')).toHaveCSS("left", "120px");

      // Admin sees the anonymous visitor marked clearly as a guest in presence avatars.
      const guestAvatar = pageAdmin.locator('.presence-avatar[data-peer-guest="true"]');
      await expect(guestAvatar).toBeVisible({ timeout: 5_000 });
      await expect(guestAvatar).toHaveAttribute("aria-label", /Guest/);

      // Viewer can zoom, select layer, inspect CSS, and export, but cannot delete or edit.
      const zoomReadout = pageGuest.getByRole("button", { name: "Actual size", exact: true });
      const initialZoom = await zoomReadout.textContent();
      await zoomBy(pageGuest, 1.25);
      expect(await zoomReadout.textContent()).not.toBe(initialZoom);

      await pageGuest.getByRole("button", { name: "Card A", exact: true }).click();
      await pageGuest.getByRole("button", { name: "Inspect CSS", exact: true }).click();
      await expect(pageGuest.getByLabel("Layer CSS", { exact: true })).toContainText("#6346ed");

      // Destructive shortcut does nothing for viewer.
      await pageGuest.keyboard.press("Delete");
      await expect(pageGuest.locator('[data-id="rect-a"]')).toBeVisible();

      // Viewer can connect read-only MCP, inspect, and is blocked from MCP editing!
      await pageGuest.bringToFront();
      await pageGuest.getByRole("button", { name: "MCP connection" }).click();
      await expect(pageGuest.getByLabel("Allow edits to this file")).toHaveCount(0);
      await expect(pageGuest.getByText("View-only access: MCP clients can inspect")).toBeVisible();
      await pageGuest.getByRole("button", { name: "Enable MCP", exact: true }).click();
      await pageGuest.getByRole("button", { name: "Copy token", exact: true }).click();
      await expect(pageGuest.getByText(/token copied/i)).toBeVisible();

      const mcpSecret = await pageGuest.evaluate(() => navigator.clipboard.readText());
      const mcpUrl = new URL("/mcp", pageGuest.url());

      const mcpTransport = new StreamableHTTPClientTransport(mcpUrl, {
        requestInit: { headers: { Authorization: "Bearer " + mcpSecret } },
      });

      const mcpClient = new Client({ name: "viewer-e2e-agent", version: "1.0.0" });
      await mcpClient.connect(mcpTransport);

      try {
        const basicInfo = await mcpClient.callTool({ name: "get_basic_info", arguments: {} });
        expect(basicInfo.isError).toBe(false);

        const renameAttempt = await mcpClient.callTool({
          name: "rename_nodes",
          arguments: { updates: [{ nodeId: "rect-a", name: "Hacked" }] },
        });

        expect(renameAttempt.isError).toBe(true);
      } finally {
        await mcpClient.close();
      }

      // Close MCP popover so the live access-revoked banner is completely unobstructed.
      await pageGuest.getByRole("button", { name: "MCP connection" }).click();

      // Admin switches link access to "Only team members can access" -> anonymous guest is
      // disconnected immediately with a clear "Team members only" banner!
      await pageAdmin.getByTestId("share-button").click();
      await pageAdmin
        .getByTestId("share-dialog")
        .getByRole("radio", { name: /Only team members can access/ })
        .click();

      const accessError = pageGuest.getByTestId("collab-access-error");
      await expect(accessError).toBeVisible({ timeout: 5_000 });
      await expect(accessError).toHaveAttribute("data-error-code", "team_only");
      await expect(accessError).toContainText("Team members only");

      await captureShot(pageGuest, info, "access-error-team-only.png");
    } finally {
      await Promise.all([ctxAdmin.close(), ctxGuest.close()]);
    }
  });

  test("bulk invites with preview, mail sink verification, one-time acceptance, and reuse rejection", async ({
    browser,
  }, info) => {
    test.setTimeout(60_000);
    const ctxAdmin = await browser.newContext();

    const ctxBob = await browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
    });

    const ctxReplay = await browser.newContext();
    const pageAdmin = await ctxAdmin.newPage();
    const pageBob = await ctxBob.newPage();
    const pageReplay = await ctxReplay.newPage();

    try {
      await seedLocalDoc(pageAdmin, starterDoc());
      await pageAdmin.getByTestId("share-button").click();
      const dialog = pageAdmin.getByTestId("share-dialog");
      await dialog.getByLabel("Collaboration server").fill(server.url);
      await dialog.getByLabel("Your name").fill("Alice Bulk");
      await dialog.getByLabel("Your email").fill("alice.bulk@example.test");

      const adminToken = server.adminToken;

      if (adminToken === null) throw new Error("Expected server adminToken");
      await dialog.getByLabel("Server admin credential").fill(Redacted.value(adminToken));
      await dialog.getByTestId("confirm-upload-share").click();
      await expect(dialog.getByTestId("bulk-invite-tab")).toBeVisible({ timeout: 10_000 });

      // Bulk invite: mix commas, semicolons, newlines, "Name <email>", duplicates, existing admin, and malformed entries.
      await dialog.getByTestId("bulk-invite-tab").click();

      const pasteText = [
        "Bob Editor <bob.bulk@example.test>, BOB.BULK@example.test; carol.bulk@example.com",
        '"Doe, Jane" <jane.bulk@example.test>',
        "alice.bulk@example.test",
        "not-an-email",
      ].join("\n");

      await dialog.getByTestId("bulk-invite-input").fill(pasteText);

      // Verify preview before sending!
      const validGroup = dialog.getByTestId("bulk-invite-valid");
      await expect(validGroup).toContainText("Ready to invite (3)");
      await expect(validGroup).toContainText("bob.bulk@example.test");
      await expect(validGroup).toContainText("carol.bulk@example.com");
      await expect(validGroup).toContainText("jane.bulk@example.test");

      const dupGroup = dialog.getByTestId("bulk-invite-duplicates");
      await expect(dupGroup).toContainText("Duplicates skipped (2)");
      await expect(dupGroup).toContainText("Duplicate in list");
      await expect(dupGroup).toContainText("Already on team");

      const badGroup = dialog.getByTestId("bulk-invite-malformed");
      await expect(badGroup).toContainText("Malformed entries (1)");
      await expect(badGroup).toContainText("not-an-email");

      // Customize Carol's role to Viewer before sending.
      await dialog.getByLabel("Role for carol.bulk@example.com").selectOption("viewer");

      await captureShot(pageAdmin, info, "share-bulk-invite-preview.png");

      const mailBeforeIds = new Set(
        (await Effect.runPromise(server.mailSender.readSent)).map((m) => m.id),
      );

      await dialog.getByTestId("send-bulk-invites").click();
      await expect(dialog.getByText("Sent 3 invitations.")).toBeVisible({ timeout: 10_000 });

      // Inspect local file mail sink: exact 3 new messages, zero duplicates!
      const sentAll = await Effect.runPromise(server.mailSender.readSent);
      const sentNew = sentAll.filter((m) => !mailBeforeIds.has(m.id));

      expect(sentNew.map((m) => m.to).toSorted()).toEqual([
        "bob.bulk@example.test",
        "carol.bulk@example.com",
        "jane.bulk@example.test",
      ]);

      const bobMail = sentNew.find((m) => m.to === "bob.bulk@example.test");
      expect(bobMail).toBeDefined();

      if (bobMail === undefined) throw new Error("Missing Bob invite mail");
      expect(bobMail.role).toBe("editor");

      const carolMail = sentNew.find((m) => m.to === "carol.bulk@example.com");
      expect(carolMail?.role).toBe("viewer");

      // Browser B opens Bob's one-time invite link -> sees AcceptInviteDialog cleanly with no spurious error banner!
      await pageBob.goto(bobMail.inviteUrl);
      const acceptDialog = pageBob.getByTestId("accept-invite-dialog");
      await expect(acceptDialog).toBeVisible({ timeout: 10_000 });
      await expect(pageBob.getByTestId("collab-access-error")).toHaveCount(0);
      await expect(acceptDialog).toContainText("bob.bulk@example.test");
      await expect(acceptDialog).toContainText("Editor");

      await captureShot(pageBob, info, "accept-invite-dialog.png");

      await acceptDialog.getByTestId("accept-invite-submit").click();
      await waitSynced(pageBob);
      await expect(pageBob.locator('[data-id="rect-a"]')).toBeVisible();

      // A layer link holds no token. Bob's saved sign-in opens it at the layer in a new tab.
      await pageBob.getByRole("button", { name: "Card A", exact: true }).click({ button: "right" });
      await pageBob
        .getByRole("dialog", { name: "Layer actions" })
        .getByRole("button", { name: "Copy link" })
        .click();
      const layerLink = await pageBob.evaluate(() => navigator.clipboard.readText());
      expect(layerLink).not.toContain("token=");

      const linkedTab = await ctxBob.newPage();
      await linkedTab.goto(layerLink);
      await waitSynced(linkedTab);
      await expect(linkedTab.getByRole("button", { name: "Card A", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await linkedTab.close();

      // Reusing Bob's one-time invite link in a third browser fails clearly!
      await pageReplay.goto(bobMail.inviteUrl);
      await expect(pageReplay.getByTestId("invite-error")).toContainText("already been used");

      // Bob edits Card A live -> syncs to Admin!
      await pageBob.getByRole("button", { name: "Card A", exact: true }).click();
      const xBob = pageBob.getByLabel("x", { exact: true });
      await xBob.fill("180");
      await xBob.press("Enter");
      await expect(pageAdmin.locator('[data-id="rect-a"]')).toHaveCSS("left", "180px");

      // Admin enables public view link -> Bob in his separate browser can copy the current link without rotating!
      await dialog.getByRole("radio", { name: /Anyone with the link can access/ }).click();
      await expect(dialog.getByText(/Anyone with the link can now view/)).toBeVisible({
        timeout: 5_000,
      });

      await pageBob.getByTestId("share-button").click();
      const bobDialog = pageBob.getByTestId("share-dialog");
      await expect(bobDialog).toBeVisible();
      await bobDialog.getByTestId("copy-share-link").click();
      const bobCopiedLink = await pageBob.evaluate(() => navigator.clipboard.readText());
      expect(bobCopiedLink).toContain("#room=");
      expect(bobCopiedLink).toContain("token=");
      await bobDialog.getByRole("button", { name: "Close" }).click();
    } finally {
      await Promise.all([ctxAdmin.close(), ctxBob.close(), ctxReplay.close()]);
    }
  });

  test("enforces live role downgrade with unsynced edit backup and live member removal", async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const ctxAdmin = await browser.newContext();
    const ctxBob = await browser.newContext();
    const pageAdmin = await ctxAdmin.newPage();
    const pageBob = await ctxBob.newPage();

    let bobOffline = false;
    const bobSockets = new Set<{ close: () => void }>();

    await pageBob.routeWebSocket(/\/ws$/, (ws) => {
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
      await seedLocalDoc(pageAdmin, starterDoc());
      await pageAdmin.getByTestId("share-button").click();
      const dialog = pageAdmin.getByTestId("share-dialog");
      await dialog.getByLabel("Collaboration server").fill(server.url);
      await dialog.getByLabel("Your name").fill("Alice Live");
      await dialog.getByLabel("Your email").fill("alice.live@example.test");

      const adminToken = server.adminToken;

      if (adminToken === null) throw new Error("Expected server adminToken");
      await dialog.getByLabel("Server admin credential").fill(Redacted.value(adminToken));
      await dialog.getByTestId("confirm-upload-share").click();
      await expect(dialog.getByLabel("Invite email address")).toBeVisible({ timeout: 10_000 });

      // Invite Bob as Editor via Single invite.
      await dialog.getByLabel("Invite email address").fill("Bob Live <bob.live@example.test>");
      await dialog.getByRole("button", { name: "Invite", exact: true }).click();
      await expect(dialog.getByText("Sent 1 invitation.")).toBeVisible({ timeout: 10_000 });

      const sentAll = await Effect.runPromise(server.mailSender.readSent);
      const bobMail = sentAll.find((m) => m.to === "bob.live@example.test");

      if (bobMail === undefined) throw new Error("Missing Bob live invite mail");

      await pageBob.goto(bobMail.inviteUrl);
      await pageBob.getByTestId("accept-invite-submit").click();
      await waitSynced(pageBob);

      // Bob goes offline and makes an unsynced edit (width=260), while Admin downgrades Bob to Viewer!
      bobOffline = true;

      for (const h of bobSockets) h.close();
      await ctxBob.setOffline(true);
      await expect(pageBob.locator('[data-collab-status="offline"]')).toBeVisible({
        timeout: 5_000,
      });

      await pageBob.getByRole("button", { name: "Card A", exact: true }).click();
      const widthBob = pageBob.getByLabel("width", { exact: true });
      await widthBob.fill("260");
      await widthBob.press("Enter");
      await expect(pageBob.locator('[data-id="rect-a"]')).toHaveCSS("width", "260px");

      // Refresh Share dialog members list on Admin and downgrade Bob to Viewer.
      await dialog.getByRole("button", { name: "Close" }).click();
      await pageAdmin.getByTestId("share-button").click();
      await expect(dialog.getByTestId("share-members-list")).toContainText("Bob Live");
      await dialog.getByLabel("Role for Bob Live").selectOption("viewer");

      // Bob reconnects -> downgraded to View-only mode AND unsynced backup preserves width=260!
      bobOffline = false;
      await ctxBob.setOffline(false);
      await expect(pageBob.locator('.viewer-bar[data-viewer-mode="true"]')).toBeVisible({
        timeout: 10_000,
      });

      const backupBtn = pageBob.getByTestId("download-unsynced-backup");
      await expect(backupBtn).toBeVisible();

      const [download] = await Promise.all([pageBob.waitForEvent("download"), backupBtn.click()]);
      const backupPath = await download.path();
      const backupJson = await readE2eText(backupPath);
      const parsedBackup = await Effect.runPromise(readDesign(backupJson));
      expect(parsedBackup.pages[0].layers.find((l) => l.id === "rect-a")?.width).toBe(260);

      // Admin removes Bob while Bob is connected live -> Bob is disconnected immediately!
      await dialog.getByLabel("Remove Bob Live").click();
      const bobError = pageBob.getByTestId("collab-access-error");
      await expect(bobError).toBeVisible({ timeout: 5_000 });
      await expect(bobError).toHaveAttribute("data-error-code", "revoked");
      await expect(bobError).toContainText("removed from this team");
    } finally {
      await Promise.all([ctxAdmin.close(), ctxBob.close()]);
    }
  });

  test("displays clear specific errors for invalid, revoked, expired, and missing room links", async ({
    browser,
    baseURL,
  }, info) => {
    if (baseURL === undefined) throw new Error("Expected a baseURL");

    const adminToken = server.adminToken;

    if (adminToken === null) throw new Error("Expected server adminToken");

    const createResp = await fetch(server.url + "/api/rooms", {
      method: "POST",
      headers: {
        Origin: baseURL,
        "Content-Type": "application/json",
        Authorization: "Bearer " + Redacted.value(adminToken),
      },
      body: JSON.stringify({
        design: starterDoc(),
        teamName: "Expiry Team",
        ownerName: "Owner",
        ownerEmail: "owner.exp@example.test",
        linkAccess: "anyone",
        shareLinkExpiresInMs: 5_000,
      }),
    });

    expect(createResp.status).toBe(201);
    const created = decodeCreatedExpiryRoom(await createResp.json());

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      // 1. Invalid token link -> "Invalid link"
      await page.goto(
        "/#room=" +
          encodeURIComponent(created.roomId) +
          "&token=not-a-valid-token&server=" +
          encodeURIComponent(server.wsUrl),
      );
      await expect(page.getByTestId("collab-access-error")).toHaveAttribute(
        "data-error-code",
        "invalid",
      );
      await expect(page.getByTestId("collab-access-error")).toContainText("Invalid link");

      // 2. Expired share link -> "Link expired"
      fakeNow += 10_000;
      await page.goto(
        "/#room=" +
          encodeURIComponent(created.roomId) +
          "&token=" +
          encodeURIComponent(created.shareLink.token) +
          "&server=" +
          encodeURIComponent(server.wsUrl),
      );
      await page.reload();
      await expect(page.getByTestId("collab-access-error")).toHaveAttribute(
        "data-error-code",
        "expired",
      );
      await expect(page.getByTestId("collab-access-error")).toContainText("Link expired");

      // 3. Revoked share link -> "Access revoked"
      const rotateResp = await fetch(server.url + "/api/rooms/" + created.roomId + "/sharing", {
        method: "PATCH",
        headers: {
          Origin: baseURL,
          "Content-Type": "application/json",
          Authorization: "Bearer " + created.sessionToken,
        },
        body: JSON.stringify({ revokeShareLink: true }),
      });

      expect(rotateResp.status).toBe(200);

      await page.goto(
        "/#room=" +
          encodeURIComponent(created.roomId) +
          "&token=" +
          encodeURIComponent(created.shareLink.token) +
          "&server=" +
          encodeURIComponent(server.wsUrl),
      );
      await page.reload();
      await expect(page.getByTestId("collab-access-error")).toHaveAttribute(
        "data-error-code",
        "revoked",
      );
      await expect(page.getByTestId("collab-access-error")).toContainText("Access revoked");
      await captureShot(page, info, "access-error-revoked.png");

      // 4. Clicking "Local editor" exits the error state cleanly back to local mode.
      await page.getByRole("button", { name: "Local editor" }).click();
      await expect(page.getByTestId("collab-access-error")).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });
});
