import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { Effect, Redacted, Schema } from "effect";
import { fromSheet, LayerId, newLayer, writeDesign, type DesignFile } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb, mirrorE2eShot, startOAuthCallback } from "./collab-fixture.ts";

const documentStorageKey = "draftroom.document.v1";

function starterDoc(): DesignFile {
  const frame = {
    ...newLayer(LayerId.make("board-1"), "Frame", { x: 0, y: 0, width: 520, height: 340 }),
    name: "Hero Board",
  };

  const card = {
    ...newLayer(
      LayerId.make("card-1"),
      "Rectangle",
      { x: 40, y: 40, width: 160, height: 100 },
      frame.id,
    ),
    name: "Feature Card",
    fill: "#6346ed",
  };

  return fromSheet({ version: 1, name: "Cloud MCP Demo", layers: [frame, card] });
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
  await expect(page.locator('[data-id="card-1"]')).toBeVisible();
}

const decodeRegistration = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ client_id: Schema.NonEmptyString })),
);

const decodeRoom = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ roomId: Schema.NonEmptyString, sessionToken: Schema.NonEmptyString }),
  ),
);

/** Create a shared file over HTTP and return its owner's session. */
async function shareRoomAsAlice(server: CollabServer) {
  if (server.adminToken === null) throw new Error("Expected the server admin credential");

  const created = await fetch(server.url + "/api/rooms", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + Redacted.value(server.adminToken),
    },
    body: JSON.stringify({
      design: starterDoc(),
      teamName: "OAuth Team",
      ownerName: "Alice Admin",
      ownerEmail: "alice.oauth@example.test",
    }),
  });

  return decodeRoom(await created.text());
}

function roomUrl(server: CollabServer, roomId: string, token: string): string {
  const params = new URLSearchParams({
    room: roomId,
    token,
    server: server.wsUrl,
    name: "Alice Admin",
    color: "#6346ed",
  });

  return "/#" + params.toString();
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));

  return Buffer.from(digest).toString("base64url");
}

async function captureShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const dest = info.outputPath(name);
  await page.screenshot({ path: dest });
  await mirrorE2eShot(dest, name);
}

test.describe("remote MCP agent credentials in the Share dialog", () => {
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

  test("creates an agent credential in the Share dialog, shows live edits and presence from a remote MCP client, records last use, and stops access on revoke", async ({
    browser,
  }, info) => {
    const context = await browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
    });

    const page = await context.newPage();

    try {
      await seedLocalDoc(page, starterDoc());

      // 1. Share the document to create a room on the collaboration server.
      await page.getByTestId("share-button").click();
      const dialog = page.getByTestId("share-dialog");
      await expect(dialog).toBeVisible();

      await dialog.getByLabel("Collaboration server").fill(server.url);
      await dialog.getByLabel("Your name").fill("Alice Admin");
      await dialog.getByLabel("Your email").fill("alice.mcp@example.test");

      const adminToken = server.adminToken;

      if (adminToken === null) throw new Error("Expected initial server adminToken");
      await dialog.getByLabel("Server admin credential").fill(Redacted.value(adminToken));
      await dialog.getByTestId("confirm-upload-share").click();

      // Wait for room Share dialog with Remote MCP agents section.
      const agentSection = dialog.getByTestId("agent-credentials-section");
      await expect(agentSection).toBeVisible({ timeout: 10_000 });
      await expect(dialog.getByTestId("agent-mcp-url")).toContainText(server.mcpUrl);

      // 2. Create an Editor agent credential with 24h expiry.
      await agentSection.getByLabel("Agent name").fill("Cloud Reviewer");
      await agentSection.getByLabel("Agent role").selectOption("editor");
      await agentSection.getByLabel("Agent expiry").selectOption("24h");
      await agentSection.getByTestId("create-agent-credential").click();

      // Verify one-time token reveal banner and list row.
      const reveal = agentSection.getByTestId("agent-token-reveal");
      await expect(reveal).toBeVisible();
      await expect(reveal).toContainText("Shown once");

      await agentSection.getByTestId("copy-agent-token").click();
      const copiedToken = await page.evaluate(() => navigator.clipboard.readText());
      expect(copiedToken.startsWith("drmcp_")).toBe(true);

      const list = agentSection.getByTestId("agent-credentials-list");
      await expect(list).toContainText("Cloud Reviewer");
      await expect(list).toContainText("Never used");

      await captureShot(page, info, "remote-mcp-share-created.png");

      // Close Share dialog so we can watch the remote agent's live edit & presence on the canvas.
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

      // 3. Connect a real MCP client over HTTP to the collaboration server's /mcp endpoint.
      const transport = new StreamableHTTPClientTransport(new URL(server.mcpUrl), {
        requestInit: { headers: { Authorization: "Bearer " + copiedToken } },
      });

      const client = new Client({ name: "CloudE2E", version: "1.0.0" });
      await client.connect(transport);

      try {
        // Remote MCP agent appears in presence avatars in the open editor!
        const agentAvatar = page.locator('.presence-avatar[aria-label*="MCP agent"]');
        await expect(agentAvatar).toBeVisible({ timeout: 5_000 });

        // Remote agent renames and restyles Feature Card -> live update in open editor!
        const styleRes = await client.callTool({
          name: "update_styles",
          arguments: {
            updates: [
              { nodeIds: ["card-1"], styles: { width: "260px", backgroundColor: "#0f9d7a" } },
            ],
          },
        });

        expect(styleRes.isError).toBe(false);
        await expect(page.locator('[data-id="card-1"]')).toHaveCSS("width", "260px", {
          timeout: 5_000,
        });

        const renameRes = await client.callTool({
          name: "rename_nodes",
          arguments: { updates: [{ nodeId: "card-1", name: "Agent Updated Card" }] },
        });

        expect(renameRes.isError).toBe(false);
        await expect(
          page.getByRole("button", { name: "Agent Updated Card", exact: true }),
        ).toBeVisible({ timeout: 5_000 });

        // 4. Reopen Share dialog -> credential shows "Last used", token is NOT shown again, then Revoke!
        await page.getByTestId("share-button").click();
        await expect(dialog).toBeVisible();
        await expect(dialog.getByTestId("agent-token-reveal")).toHaveCount(0);
        await expect(dialog.getByTestId("agent-credentials-list")).toContainText("Last used");

        await dialog.getByTestId("revoke-agent-credential").click();
        await expect(dialog.getByTestId("agent-credentials-list")).toContainText("Revoked");
        await captureShot(page, info, "remote-mcp-share-revoked.png");

        // Close Share dialog -> agent presence avatar is gone immediately!
        await dialog.getByRole("button", { name: "Close" }).click();
        await expect(agentAvatar).toHaveCount(0, { timeout: 5_000 });

        // Next call from the revoked agent fails immediately!
        let callFailed = false;

        try {
          await client.callTool({ name: "get_basic_info", arguments: {} });
        } catch {
          callFailed = true;
        }

        expect(callFailed).toBe(true);
      } finally {
        await client.close().catch(() => undefined);
      }
    } finally {
      await context.close();
    }
  });

  test("lets a member who became a Viewer revoke their agent but not add one", async ({
    page,
  }, info) => {
    const room = await shareRoomAsAlice(server);

    const created = await fetch(server.url + "/api/rooms/" + room.roomId + "/agent-credentials", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({ name: "Night Shift", role: "editor" }),
    });

    expect(created.status).toBe(201);

    server.store.database
      .prepare(
        "UPDATE team_members SET role = 'viewer' WHERE member_id IN (SELECT created_by_member_id FROM agent_credentials WHERE room_id = ?)",
      )
      .run(room.roomId);

    await page.goto(roomUrl(server, room.roomId, room.sessionToken));
    await page.getByTestId("share-button").click();
    const section = page.getByTestId("agent-credentials-section");
    await expect(section.getByTestId("agent-credentials-list")).toContainText("Night Shift");
    await expect(section.getByTestId("create-agent-credential")).toHaveCount(0);
    await expect(section.getByRole("button", { name: "Get sign-in code" })).toHaveCount(0);
    await captureShot(page, info, "remote-mcp-viewer.png");
    await section.getByRole("button", { name: "Revoke Night Shift" }).click();
    await expect(section.getByTestId("agent-credentials-list")).toContainText("Revoked");
  });

  test("signs an MCP client in through the browser and names where access is sent", async ({
    page,
  }, info) => {
    const room = await shareRoomAsAlice(server);
    const verifier = "v".repeat(64);
    const callback = await startOAuthCallback();

    try {
      const registered = await fetch(server.url + "/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_name: "Claude", redirect_uris: [callback.url] }),
      });

      const { client_id: clientId } = decodeRegistration(await registered.text());
      const authorize = new URL(server.url + "/oauth/authorize");

      authorize.search = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: callback.url,
        code_challenge: await pkceChallenge(verifier),
        code_challenge_method: "S256",
        scope: "mcp:read",
        state: "browser-state",
      }).toString();

      await page.goto(roomUrl(server, room.roomId, room.sessionToken));
      await page.getByTestId("share-button").click();
      await page.getByRole("button", { name: "Get sign-in code" }).click();
      const code = await page.getByTestId("agent-sign-in-code").locator("code").innerText();
      await captureShot(page, info, "remote-mcp-sign-in-code.png");

      await page.goto(authorize.href);
      await page.getByLabel("Sign-in code").fill(code);
      await page.getByRole("button", { name: "Continue" }).click();

      // Anyone can register a client called "Claude". The address is what the person can check.
      await expect(page.getByText(new URL(callback.url).host)).toBeVisible();
      await captureShot(page, info, "remote-mcp-consent.png");
      await page.getByRole("button", { name: "Approve access" }).click();
      await expect(page.getByText("Signed in. You can close this page.")).toBeVisible();

      const returned = new URL(page.url());
      expect(returned.searchParams.get("state")).toBe("browser-state");

      const exchanged = await fetch(server.url + "/oauth/token", {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: returned.searchParams.get("code") ?? "",
          redirect_uri: callback.url,
          client_id: clientId,
          code_verifier: verifier,
        }),
      });

      expect(exchanged.status).toBe(200);
    } finally {
      await callback.close();
    }
  });
});
