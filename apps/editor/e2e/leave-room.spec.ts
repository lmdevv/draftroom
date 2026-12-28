import { fromSheet, writeDesign, type Layer } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { expect, test, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import { createE2eDb } from "./collab-fixture.ts";
import {
  board,
  fileNames,
  join,
  leave,
  openFromDisk,
  openFromLibrary,
  openLink,
  row,
  shareFile,
  status,
  synced,
} from "./file-library.ts";
import { addPage, fillStorage, freeStorage, openFiles, pick, savedFiles } from "./menu.ts";

async function removeLayer(page: Page, name: string) {
  await row(page, name).click();
  await page.keyboard.press("Delete");
  await expect(row(page, name)).toHaveCount(0);
}

/** Open another tab, and another file in it, so that this one was used last. */
async function openSecond(page: Page) {
  const other = await page.context().newPage();
  await other.goto("/");
  await openFromDisk(other, "Second", [board("s1")]);

  return other;
}

test.describe("files after leaving a room", () => {
  let server: CollabServer;
  let stop: () => Promise<void>;

  test.beforeEach(async () => {
    const { dbPath, remove } = await createE2eDb();
    server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
    stop = async () => {
      await server.close();
      await remove();
    };
  });

  test.afterEach(() => stop());

  const createRoom = (name: string, layers: readonly Layer[]) =>
    server.createRoom({ design: fromSheet({ version: 1, name, layers }) });

  type Room = Awaited<ReturnType<typeof createRoom>>;

  const link = (room: Room, token = room.editorToken) =>
    "/#" +
    new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(token),
      server: server.wsUrl,
    }).toString();

  for (const way of ["the Share dialog", "its link"] as const)
    test(
      "a room joined through " + way + " never replaces the local file",
      async ({ page }, info) => {
        const room = await createRoom("Room", [board("r1"), board("r2", 1)]);
        await page.goto("/");
        await openFromDisk(page, "Mine", [board("m1"), board("m2", 1)]);

        if (way === "its link") await openLink(page, link(room));
        else await join(page, page.url().split("/#")[0] + link(room));

        await expect(row(page, "r2")).toBeVisible();
        await leave(page);
        await expect(status(page)).toContainText("“Room” is now a file in My files");
        await expect(status(page)).toContainText("“Mine” is unchanged. Open it from My files.");
        await page.screenshot({ path: info.outputPath("left-room.png") });
        await removeLayer(page, "r1");
        expect(await fileNames(page)).toEqual(expect.arrayContaining(["Mine", "Room"]));

        await page.reload();
        await expect(row(page, "r2")).toBeVisible();
        await expect(row(page, "r1")).toHaveCount(0);
        await openFromLibrary(page, "Mine");
        await expect(row(page, "m1")).toBeVisible();
        await expect(row(page, "m2")).toBeVisible();
        await expect(row(page, "r2")).toHaveCount(0);
      },
    );

  const share = (page: Page) => shareFile(page, server);

  test("a shared file stays the same file, also after a reload and a second visit", async ({
    page,
  }) => {
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1"), board("m2", 1), board("m3", 2)]);
    const before = await fileNames(page);
    const room = await share(page);
    await removeLayer(page, "m1");
    await synced(page);
    await page.reload();
    await synced(page);
    await leave(page);
    await expect(status(page)).toHaveText("“Mine” has the last content of the room.");
    await expect(row(page, "m2")).toBeVisible();
    await expect(row(page, "m1")).toHaveCount(0);
    expect(await fileNames(page)).toEqual(before);

    // Another file is open when the person comes back to the room.
    await openFromLibrary(page, "Forma • Poster study");
    await openLink(page, room);
    await removeLayer(page, "m2");
    await synced(page);
    await leave(page);
    await expect(status(page)).toContainText("“Mine” has the last content of the room.");
    expect(await fileNames(page)).toEqual(before);
    await page.reload();
    await expect(row(page, "m3")).toBeVisible();
    await expect(row(page, "m2")).toHaveCount(0);
  });

  test("the comments of the local file and of the room stay with their own file", async ({
    page,
  }) => {
    const room = await createRoom("Room", [board("r1")]);
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1")]);
    await page.locator('[data-id="m1"]').click();
    await page.keyboard.press("c");
    await page.locator('[data-id="m1"]').click();
    const composer = page.getByTestId("comment-composer");
    await composer.getByLabel("New comment").fill("Only in Mine");
    await composer.getByRole("button", { name: "Post", exact: true }).click();
    await expect(page.locator("[data-comment-pin]")).toHaveCount(1);
    await openLink(page, link(room));
    await expect(page.locator("[data-comment-pin]")).toHaveCount(0);
    await leave(page);
    await expect(status(page)).toContainText("“Room” is now a file in My files.");
    await expect(page.locator("[data-comment-pin]")).toHaveCount(0);
    await openFromLibrary(page, "Mine");
    await expect(page.locator("[data-comment-pin]")).toHaveCount(1);
  });

  test("a file edited since it was shared keeps those edits when the room is left again", async ({
    page,
  }) => {
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1"), board("m2", 1)]);
    const room = await share(page);
    await leave(page);
    await removeLayer(page, "m1");
    await openLink(page, room);
    await expect(row(page, "m1")).toBeVisible();
    await leave(page);
    await expect(status(page)).toContainText("“Mine 2” is now a file in My files.");
    expect(await fileNames(page)).toEqual(expect.arrayContaining(["Mine", "Mine 2"]));
    await openFromLibrary(page, "Mine");
    await expect(row(page, "m2")).toBeVisible();
    await expect(row(page, "m1")).toHaveCount(0);
  });

  test("full storage keeps the local file, and the next edit saves the room's content", async ({
    page,
  }) => {
    const room = await createRoom("Room", [board("r1"), board("r2", 1)]);
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1")]);
    const before = await fileNames(page);
    await openLink(page, link(room));
    await page.evaluate(() => {
      const save = localStorage.setItem.bind(localStorage);
      Storage.prototype.setItem = function (key, value) {
        if (document.documentElement.dataset.full !== "no")
          throw new DOMException("Full", "QuotaExceededError");
        save(key, value);
      };
    });
    await leave(page);
    await expect(status(page)).toContainText("“Room” is not saved. Save failed. Download a copy.");
    await expect(status(page)).toContainText("“Mine” is unchanged.");
    expect(await fileNames(page)).toEqual(before);
    await removeLayer(page, "r1");
    await expect(status(page)).toContainText("Save failed");
    expect(await fileNames(page)).toEqual(before);

    await page.evaluate(() => (document.documentElement.dataset.full = "no"));
    await addPage(page);
    await expect(status(page)).toHaveText("Saved locally");
    expect(await fileNames(page)).toEqual(expect.arrayContaining(["Mine", "Room"]));
    await openFromLibrary(page, "Mine");
    await expect(row(page, "m1")).toBeVisible();
  });

  test("the first edit after a full storage saves the last content of a shared file", async ({
    page,
  }) => {
    await page.goto("/");
    await openFromDisk(page, "Own", [board("o1"), board("o2", 1), board("o3", 2)]);
    await share(page);
    await removeLayer(page, "o2");
    await synced(page);
    await openSecond(page);
    // Only the note of the room still says which file this is.
    await page.reload();
    await synced(page);
    await fillStorage(page);
    await leave(page);
    await expect(status(page)).toContainText("“Own” is not saved. Save failed. Download a copy.");
    await freeStorage(page);
    await removeLayer(page, "o1");
    await expect(status(page)).toHaveText("Saved locally");
    await page.reload();
    await expect(page.getByLabel("Document name")).toHaveValue("Own");
    await expect(row(page, "o3")).toBeVisible();
    await expect(row(page, "o2")).toHaveCount(0);
    await expect(row(page, "o1")).toHaveCount(0);
  });

  test("the notice names the file that this tab had open, not the one another tab used", async ({
    page,
  }) => {
    const room = await createRoom("Room", [board("r1")]);
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1")]);
    await openSecond(page);
    await join(page, page.url().split("/#")[0] + link(room));
    await leave(page);
    await expect(status(page)).toHaveText(
      "“Room” is now a file in My files. “Mine” is unchanged. Open it from My files.",
    );
  });

  test("a room that never opens gives back the file that this tab had open", async ({ page }) => {
    const room = await createRoom("Room", [board("r1")]);
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1")]);
    await openSecond(page);
    await page.routeWebSocket(/\/ws\?/, (socket) => void socket.close());
    await page.getByTestId("share-button").click();
    const dialog = page.getByTestId("share-dialog");
    await dialog.getByRole("tab", { name: "Open shared link" }).click();
    await dialog.getByLabel("Room or invitation link").fill(page.url().split("/#")[0] + link(room));
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-collab-status="offline"]')).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await leave(page);
    await expect(status(page)).toHaveText(
      "The shared file never opened here. “Mine” is open instead.",
    );
    await expect(row(page, "m1")).toBeVisible();
  });

  test("the notice tells two files with one name apart", async ({ page }) => {
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1")]);
    const room = await share(page);
    await leave(page);
    await openFromDisk(page, "Mine", [board("n1")]);
    await join(page, room);
    await leave(page);
    await expect(status(page)).toHaveText(
      "“Mine” has the last content of the room. The file that was open before is also named “Mine”. It is unchanged. Open it from My files.",
    );
  });

  test("undo in a room never goes back past joining it", async ({ page }) => {
    const room = await createRoom("Room", [board("r1"), board("r2", 1)]);
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1"), board("m2", 1)]);
    await removeLayer(page, "m2");
    await join(page, page.url().split("/#")[0] + link(room));
    await expect(row(page, "r1")).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row(page, "r1")).toBeVisible();
    await removeLayer(page, "r2");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row(page, "r2")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await leave(page);
    await page.reload();
    await expect(row(page, "r1")).toBeVisible();
    await expect(row(page, "m1")).toHaveCount(0);
    await openFromLibrary(page, "Mine");
    await expect(row(page, "m1")).toBeVisible();
  });

  test("a shared file in an archived folder stays as it is", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(
      ([mine, list]) => {
        localStorage.setItem("draftroom.document.v1", mine);
        localStorage.setItem("draftroom.files.v1", list);
      },
      [
        Effect.runSync(writeDesign(fromSheet({ version: 1, name: "Mine", layers: [board("m1")] }))),
        JSON.stringify({
          directory: {
            current: { id: "mine", folder: "work" },
            files: [],
            folders: [{ id: "work", name: "Work", parent: null }],
          },
        }),
      ] as const,
    );
    await page.goto("about:blank");
    await page.goto("/");
    await expect(row(page, "m1")).toBeVisible();
    await share(page);
    const other = await openSecond(page);
    await openFiles(other);
    await other.getByRole("button", { name: "Work", exact: true }).click({ button: "right" });
    await pick(other, "Archive");
    await expect(other.getByRole("button", { name: "Work", exact: true })).toHaveCount(0);
    const before = new Map(await savedFiles(page)).get("draftroom.document.v1");
    await addPage(page);
    await synced(page);
    await leave(page);
    await expect(status(page)).toContainText("“Mine 2” is now a file in My files.");
    expect(new Map(await savedFiles(page)).get("draftroom.document.v1")).toBe(before);
  });

  test("joining a room asks first when the open file has changes that are not saved", async ({
    page,
  }) => {
    const room = await createRoom("Room", [board("r1")]);
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1"), board("m2", 1)]);
    await fillStorage(page);
    await removeLayer(page, "m2");
    await expect(status(page)).toContainText("Save failed");

    await page.getByTestId("share-button").click();
    const dialog = page.getByTestId("share-dialog");
    await dialog.getByRole("tab", { name: "Open shared link" }).click();
    await dialog.getByLabel("Room or invitation link").fill(page.url().split("/#")[0] + link(room));
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("“Mine” has changes that are not saved.");
    await expect(row(page, "m1")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await synced(page);
    await expect(row(page, "r1")).toBeVisible();
  });

  test("a guest who can only view keeps the file, and loses it with the access", async ({
    page,
  }) => {
    const room = await createRoom("Room", [board("r1")]);
    const viewer = link(room, room.viewerToken);
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1")]);
    await openLink(page, viewer);
    await leave(page);
    await expect(status(page)).toContainText("“Room” is now a file in My files.");
    const names = await fileNames(page);
    expect(names).toEqual(expect.arrayContaining(["Mine", "Room"]));

    // The saved copy of the room still shows, but the link does not open it anymore.
    await page.goto("about:blank");
    await page.goto(viewer.replace(/token=[^&]+/, "token=revoked"));
    await expect(page.getByTestId("collab-access-error")).toBeVisible();
    await page.getByRole("button", { name: "Local editor" }).click();
    await expect(status(page)).toContainText("no copy of it was kept");
    expect(await fileNames(page)).toEqual(names);
  });

  test("a room that never opened leaves the local file open and untouched", async ({ page }) => {
    const room = await createRoom("Room", [board("r1")]);
    await page.goto("/");
    await openFromDisk(page, "Mine", [board("m1"), board("m2", 1)]);
    const before = await fileNames(page);
    await page.routeWebSocket(/\/ws\?/, (socket) => void socket.close());
    await page.goto("about:blank");
    await page.goto(link(room));
    await expect(page.locator('[data-collab-status="offline"]')).toBeVisible();
    await leave(page);
    await expect(row(page, "m1")).toBeVisible();
    await removeLayer(page, "m1");
    await page.reload();
    await expect(row(page, "m2")).toBeVisible();
    await expect(row(page, "m1")).toHaveCount(0);
    expect(await fileNames(page)).toEqual(before);
  });
});
