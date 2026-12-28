import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { fromSheet, LayerId, newLayer, type Sheet } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const sheet: Sheet = {
  version: 1,
  name: "HabitsRoom",
  layers: [
    {
      ...newLayer(LayerId.make("note"), "Text", { x: 80, y: 80, width: 320, height: 56 }),
      name: "Note",
      text: "Harbor",
      fontSize: 28,
    },
    {
      ...newLayer(LayerId.make("card"), "Rectangle", { x: 80, y: 170, width: 120, height: 80 }),
      name: "Card",
      fill: "#2563eb",
    },
    {
      ...newLayer(LayerId.make("secret"), "Text", { x: 80, y: 280, width: 260, height: 48 }),
      name: "Secret",
      text: "Hidden copy",
      hidden: true,
    },
    {
      ...newLayer(LayerId.make("stack"), "Frame", { x: 260, y: 80, width: 260, height: 180 }),
      name: "Stack",
      fill: "#f4f4f8",
      layout: { direction: "row", padding: 16, gap: 12, align: "start", justify: "start" },
    },
    {
      ...newLayer(
        LayerId.make("chip"),
        "Rectangle",
        { x: 0, y: 0, width: 80, height: 60 },
        LayerId.make("stack"),
      ),
      name: "Chip",
      fill: "#6346ed",
    },
    {
      ...newLayer(LayerId.make("floater"), "Rectangle", {
        x: 260,
        y: 300,
        width: 70,
        height: 50,
      }),
      name: "Floater",
      fill: "#f59e0b",
    },
  ],
};

let removeDb: (() => Promise<void>) | undefined;

let server: CollabServer;

let ann: Page;

let bob: Page;

test.beforeAll(async () => {
  const { dbPath, remove } = await createE2eDb();
  removeDb = remove;
  server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
});

test.afterAll(async () => {
  await server.close();
  await removeDb?.();
});

test.beforeEach(async ({ browser }) => {
  const room = await server.createRoom({ design: fromSheet(sheet) });

  const join = async (name: string, color: string) => {
    const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
    const page = await context.newPage();

    const invite = new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(room.editorToken),
      server: server.wsUrl,
      name,
      color,
    });

    await page.goto("/#" + invite.toString());
    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

    return page;
  };

  [ann, bob] = await Promise.all([join("Ann", "#6346ed"), join("Bob", "#10b981")]);
});

test.afterEach(async () => {
  await Promise.all([ann.context().close(), bob.context().close()]);
});

test("text blur checkpoint syncs across a room and Ann undoes only her own edit", async () => {
  await button(ann, "Note").click();
  await ann.keyboard.press("Enter");
  const field = ann.getByLabel("Edit on canvas");
  await expect(field).toBeFocused();
  await ann.keyboard.press("End");
  await ann.keyboard.type(" watch");

  // Switching to another tab blurs Ann's window, keeping editing open while syncing the checkpoint.
  const blank = await ann.context().newPage();
  await blank.goto("about:blank");
  await blank.bringToFront();

  await expect(bob.locator('[data-id="note"]')).toHaveText("Harbor watch");

  // Bob independently recolors Card using loose color text while Ann's text editor stays open.
  await button(bob, "Card").click();
  const bobFill = bob.getByLabel("Fill hex", { exact: true });
  await bobFill.fill("background: #ef4444;");
  await bobFill.press("Enter");
  await expect(ann.locator('[data-id="card"]')).toHaveCSS("background-color", "rgb(239, 68, 68)");

  // Ann returns, still editing, commits, and undoes ONLY her text edit.
  await ann.bringToFront();
  await blank.close();
  await expect(field).toBeVisible();
  await ann.keyboard.press("Escape");

  await ann.keyboard.press("Control+z");
  await expect(ann.locator('[data-id="note"]')).toHaveText("Harbor");
  await expect(bob.locator('[data-id="note"]')).toHaveText("Harbor");
  await expect(ann.locator('[data-id="card"]')).toHaveCSS("background-color", "rgb(239, 68, 68)");
  await expect(bob.locator('[data-id="card"]')).toHaveCSS("background-color", "rgb(239, 68, 68)");
});

test("revealing hidden text on Enter and Mod-dropping into a flex frame sync to peers", async () => {
  // Ann reveals and edits the hidden text layer via Enter.
  await button(ann, "Secret").click();
  await ann.keyboard.press("Enter");
  const field = ann.getByLabel("Edit on canvas");
  await expect(field).toBeFocused();
  await ann.keyboard.press("End");
  await ann.keyboard.type(" live");
  await ann.keyboard.press("Escape");

  await expect(bob.locator('[data-id="secret"]')).toBeVisible();
  await expect(bob.locator('[data-id="secret"]')).toHaveText("Hidden copy live");

  // Ann drops Floater into Stack while holding Control -> Absolute inside Stack on both peers.
  await ann.keyboard.press("Shift+Escape");
  await ann.keyboard.press("Shift+1");
  const stackBox = await ann.locator('[data-id="stack"]').boundingBox();
  const floaterBox = await ann.locator('[data-id="floater"]').boundingBox();

  if (stackBox === null || floaterBox === null) throw new Error("Missing room drop geometry");

  await ann.mouse.move(floaterBox.x + floaterBox.width / 2, floaterBox.y + floaterBox.height / 2);
  await ann.mouse.down();
  await ann.keyboard.down("Control");
  await ann.mouse.move(stackBox.x + stackBox.width * 0.72, stackBox.y + stackBox.height * 0.65, {
    steps: 8,
  });
  await ann.mouse.up();
  await ann.keyboard.up("Control");

  await expect(ann.locator('[data-id="stack"] [data-id="floater"]')).toHaveCount(1);
  await expect(bob.locator('[data-id="stack"] [data-id="floater"]')).toHaveCount(1);
  await expect(button(bob, "Floater").getByTitle("Absolute position")).toBeVisible();
});
