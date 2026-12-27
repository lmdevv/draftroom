import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { fromSheet, RoomId } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";

const roomId = RoomId.make("same-room-id");

const synced = (page: Page) => page.locator('[data-collab-status="synced"]');

const documentName = (page: Page) => page.getByLabel("Document name");

type SharedServer = { readonly server: CollabServer; readonly hash: string };

/** Two servers can have the same room ID, for example when one was set up from a copy. */
async function startWithRoom(dbPath: string, name: string): Promise<SharedServer> {
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });

  const room = await server.createRoom({
    roomId,
    design: fromSheet({ version: 1, name, layers: [] }),
  });

  const params = new URLSearchParams({
    room: roomId,
    token: Redacted.value(room.editorToken),
    server: server.wsUrl,
  });

  return { server, hash: "/#" + params.toString() };
}

async function openRoom(context: BrowserContext, hash: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(hash);

  return page;
}

test("Offline edits go only to the server they were made on", async ({ browser }) => {
  const [firstDb, secondDb] = await Promise.all([createE2eDb(), createE2eDb()]);
  const first = await startWithRoom(firstDb.dbPath, "First Server");
  const second = await startWithRoom(secondDb.dbPath, "Second Server");
  const port = Number(new URL(first.server.url).port);
  const context = await browser.newContext();
  let restarted: CollabServer | undefined;

  try {
    // Edit while the first server is away, then close the tab.
    const page = await openRoom(context, first.hash);
    await expect(synced(page)).toBeVisible({ timeout: 10_000 });
    await first.server.close();
    await expect(page.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });
    await documentName(page).fill("Made For The First");
    await documentName(page).press("Enter");
    await page.waitForTimeout(200);
    await page.close();

    const other = await openRoom(context, second.hash);
    await expect(synced(other)).toBeVisible({ timeout: 10_000 });
    await other.waitForTimeout(300);
    await expect(documentName(other)).toHaveValue("Second Server");
    await other.close();

    restarted = await startCollabServer({ host: "127.0.0.1", port, dbPath: firstDb.dbPath });
    const back = await openRoom(context, first.hash);
    await expect(synced(back)).toBeVisible({ timeout: 10_000 });
    await expect(documentName(back)).toHaveValue("Made For The First");
  } finally {
    await context.close();
    await restarted?.close();
    await second.server.close();
    await firstDb.remove();
    await secondDb.remove();
  }
});

/** An unsent edit as the version before saved it, by room ID alone. */
function saveOldEdit(page: Page, name: string): Promise<void> {
  return page.evaluate(
    ({ room, value }) =>
      new Promise<void>((done, fail) => {
        const request = indexedDB.open("draftroom.collab.v2", 1);
        request.addEventListener("error", () => fail(new Error("Could not open the old database")));
        request.addEventListener("upgradeneeded", () => {
          request.result.createObjectStore("rooms", { keyPath: "roomId" });
          request.result
            .createObjectStore("tabs", { keyPath: "key" })
            .createIndex("byRoom", "roomId", { unique: false });
        });
        request.addEventListener("success", () => {
          const db = request.result;
          const tx = db.transaction(["rooms", "tabs"], "readwrite");
          const clientId = "old-tab";
          tx.objectStore("rooms").put({ version: 2, roomId: room, lastSeq: 0, confirmed: null });
          tx.objectStore("tabs").put({
            version: 2,
            key: room + ":" + clientId,
            roomId: room,
            clientId,
            nextOpSeq: 2,
            pending: [{ opId: { clientId, seq: 1 }, ops: [{ op: "doc.name", value }] }],
          });
          tx.addEventListener("complete", () => {
            db.close();
            done();
          });
        });
      }),
    { room: roomId, value: name },
  );
}

test("Edits saved by an earlier version wait until the person names their server", async ({
  browser,
}, info) => {
  const [firstDb, secondDb] = await Promise.all([createE2eDb(), createE2eDb()]);
  const first = await startWithRoom(firstDb.dbPath, "First Server");
  const second = await startWithRoom(secondDb.dbPath, "Second Server");
  const context = await browser.newContext();

  try {
    const setup = await openRoom(context, "/");
    await saveOldEdit(setup, "Old Offline Name");
    await setup.close();

    // The wrong server gets nothing while nobody has decided.
    const other = await openRoom(context, second.hash);
    await expect(synced(other)).toBeVisible({ timeout: 10_000 });
    const notice = other.getByTestId("collab-unclaimed");
    await expect(notice).toContainText("1 unsent edit");
    await expect(notice).toContainText(second.server.url);
    await expect(documentName(other)).toHaveValue("Second Server");
    await other.screenshot({ path: info.outputPath("unsent-edits.png") });
    await notice.getByRole("button", { name: "Not now", exact: true }).click();
    await expect(notice).toHaveCount(0);
    await other.close();

    const page = await openRoom(context, first.hash);
    await expect(synced(page)).toBeVisible({ timeout: 10_000 });
    const question = page.getByTestId("collab-unclaimed");
    await question.getByRole("button", { name: "Send to this server", exact: true }).click();
    await expect(documentName(page)).toHaveValue("Old Offline Name");
    await expect(question).toHaveCount(0);

    // The server has the edit, and nobody asks again.
    const stranger = await browser.newContext();

    try {
      const seen = await openRoom(stranger, first.hash);
      await expect(synced(seen)).toBeVisible({ timeout: 10_000 });
      await expect(documentName(seen)).toHaveValue("Old Offline Name");
    } finally {
      await stranger.close();
    }

    await page.reload();
    await expect(synced(page)).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(300);
    await expect(question).toHaveCount(0);
    const again = await openRoom(context, second.hash);
    await expect(synced(again)).toBeVisible({ timeout: 10_000 });
    await expect(documentName(again)).toHaveValue("Second Server");
  } finally {
    await context.close();
    await first.server.close();
    await second.server.close();
    await firstDb.remove();
    await secondDb.remove();
  }
});
