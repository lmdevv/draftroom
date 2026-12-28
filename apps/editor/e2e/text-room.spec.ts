import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { fromSheet, LayerId, newLayer, typographyOf, type Layer } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { inTurn } from "./in-turn.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const editor = (page: Page) => page.getByLabel("Edit on canvas");

const words = (page: Page, id: string) => page.locator('[data-id="' + id + '"] .copy');

const holderId = LayerId.make("holder");

const note: Layer = {
  ...newLayer(LayerId.make("note"), "Text", { x: 20, y: 20, width: 380, height: 64 }, holderId),
  name: "Note",
  text: "Harbor light",
  fontSize: 32,
};

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Rectangle", { x: 80, y: 420, width: 160, height: 120 }),
  name: "Card",
  fill: "#2563eb",
};

const layers: readonly Layer[] = [
  {
    ...newLayer(holderId, "Frame", { x: 60, y: 60, width: 440, height: 160 }),
    name: "Holder",
    fill: "#ffffff",
  },
  note,
  card,
  {
    ...newLayer(LayerId.make("hug"), "Text", { x: 400, y: 320, width: 180, height: 40 }),
    name: "Hug",
    text: "Middle",
    fontSize: 32,
    typography: { ...typographyOf(note), align: "center" },
    widthSizing: { mode: "hug", min: null, max: null },
    heightSizing: { mode: "hug", min: null, max: null },
  },
];

let removeDb: (() => Promise<void>) | undefined;

let server: CollabServer;

let ann: Page;

let bob: Page;

let invite: (name: string) => string;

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
  const room = await server.createRoom({
    design: fromSheet({ version: 1, name: "Room", layers }),
  });

  invite = (name) =>
    new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(room.editorToken),
      server: server.wsUrl,
      name,
      color: "#6346ed",
    }).toString();

  const join = async (name: string) => {
    const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
    const page = await context.newPage();
    await page.goto("/#" + invite(name));
    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });

    return page;
  };

  [ann, bob] = await Promise.all([join("Ann"), join("Bob")]);
});

test.afterEach(async () => {
  await Promise.all([ann.context().close(), bob.context().close()]);
});

async function openText(page: Page, name: string) {
  await button(page, name).click();
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("End");
}

async function boxOf(page: Page, id: string) {
  const box = await page.locator('[data-id="' + id + '"]').boundingBox();

  if (box === null) throw new Error("Missing " + id);

  return box;
}

test("typing keeps and shows the moves that others make", async () => {
  const before = await boxOf(ann, "hug");
  await openText(ann, "Hug");
  await ann.keyboard.type("a");
  await expect(words(bob, "hug")).toHaveText("Middlea");

  await button(bob, "Hug").click();
  await inTurn(Array.from({ length: 4 }), () => bob.keyboard.press("Shift+ArrowDown"));
  await expect.poll(async () => (await boxOf(ann, "hug")).y).toBeCloseTo(before.y + 32, 0);

  await ann.keyboard.type("bbb");
  await expect(words(bob, "hug")).toHaveText("Middleabbb");
  await button(bob, "Hug").click();
  await bob.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await boxOf(bob, "hug")).y).toBeCloseTo(before.y + 32, 0);
  await ann.keyboard.type("c");
  await ann.keyboard.press("Escape");
  await expect(words(bob, "hug")).toHaveText("Middleabbbc");

  await inTurn([ann, bob], async (page) => {
    const after = await boxOf(page, "hug");
    expect(after.y).toBeCloseTo(before.y + 32, 0);
    expect(after.x + after.width / 2).toBeCloseTo(before.x + before.width / 2 + 8, 0);
  });

  // Ann takes back her words, and nothing of Bob.
  await ann.keyboard.press("Control+z");
  await expect(words(bob, "hug")).toHaveText("Middle");
  await expect.poll(async () => (await boxOf(bob, "hug")).y).toBeCloseTo(before.y + 32, 0);
});

test("typing keeps and shows the size, style and name that others set", async () => {
  await openText(ann, "Note");
  await ann.keyboard.type(" one");

  await button(bob, "Note").click();
  await bob.getByLabel("width", { exact: true }).fill("300");
  await bob.keyboard.press("Enter");
  await button(bob, "Italic").click();
  await bob.getByLabel("Layer name", { exact: true }).fill("Headline");
  await bob.keyboard.press("Enter");
  await button(bob, "Holder").click();
  await bob.keyboard.press("Shift+ArrowDown");

  await expect(editor(ann)).toBeVisible();
  await expect.poll(async () => (await boxOf(ann, "note")).width).toBeCloseTo(300, 0);
  await expect(editor(ann)).toHaveCSS("font-style", "italic");
  await ann.keyboard.type(" two");
  await ann.keyboard.press("Escape");

  await inTurn([ann, bob], async (page) => {
    await expect(words(page, "note")).toHaveText("Harbor light one two");
    await expect(button(page, "Headline")).toBeVisible();
    expect((await boxOf(page, "note")).width).toBeCloseTo(300, 0);
    await expect(words(page, "note")).toHaveCSS("font-style", "italic");
  });
});

test("typing goes on when someone puts the text into a stack", async () => {
  await openText(ann, "Hug");
  await ann.keyboard.type(" one");
  await button(bob, "Hug").click();
  await bob.keyboard.press("Shift+a");
  await expect(ann.locator('[data-id] [data-id="hug"]')).toHaveCount(1);

  await expect(editor(ann)).toBeFocused();
  await ann.keyboard.type(" two");
  await ann.keyboard.press("Escape");
  await expect(words(bob, "hug")).toHaveText("Middle one two");
});

test("a deleted frame tells the person and gives the typed text back", async () => {
  await openText(ann, "Note");
  await ann.keyboard.type(" and a careful sentence");
  await button(bob, "Holder").click();
  await bob.keyboard.press("Delete");

  await expect(editor(ann)).toHaveCount(0);
  const notice = ann.getByText("was deleted while you were typing");
  await expect(notice).toContainText("Harbor light and a careful sentence");
  await expect(ann.getByRole("heading", { name: "Canvas", exact: true })).toBeVisible();
  await ann.screenshot({ path: test.info().outputPath("deleted-while-typing.png") });

  await button(ann, "Card").click();
  await expect(ann.locator(".selection-overlay [data-handle]")).not.toHaveCount(0);

  await bob.keyboard.press("Control+z");
  await expect(words(ann, "note")).toBeVisible();
  await expect(editor(ann)).toHaveCount(0);
});

test("new text in a frame that someone deletes is given back too", async () => {
  await ann.keyboard.press("t");
  const holder = await boxOf(ann, "holder");
  await ann.mouse.click(holder.x + 60, holder.y + 120);
  await ann.keyboard.type("Fresh words");
  await button(bob, "Holder").click();
  await bob.keyboard.press("Delete");
  await expect(editor(ann)).toHaveCount(0);

  await expect(ann.getByText("was deleted while you were typing")).toContainText("Fresh words");
  await button(ann, "Card").click();
  await expect(ann.locator(".selection-overlay [data-handle]")).not.toHaveCount(0);
});

test("others never get an emptied text", async () => {
  await openText(ann, "Hug");
  await editor(ann).fill("");
  await ann.waitForTimeout(2500);
  await expect(words(bob, "hug")).toHaveText("Middle");
  await ann.keyboard.press("Escape");
  await expect(bob.locator('[data-id="hug"]')).toHaveCount(0);
  await ann.keyboard.press("Control+z");
  await expect(words(bob, "hug")).toHaveText("Middle");
});

test("a reload in the middle of a word keeps it in the room", async () => {
  await openText(ann, "Note");
  await ann.keyboard.type(" quick");
  await ann.reload();
  await expect(ann.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });
  await expect(words(ann, "note")).toHaveText("Harbor light quick");
  await expect(words(bob, "note")).toHaveText("Harbor light quick");
});

test("Enter closes no comment window that holds something typed", async () => {
  await button(ann, "Card").click();
  await ann.keyboard.press("c");
  await ann.mouse.click(900, 700);
  const composer = ann.getByTestId("comment-composer");
  const draft = composer.getByLabel("New comment");
  await draft.fill("A careful comment");

  // After a drag by the title a person types on.
  const head = await composer.locator(".comment-composer-head").boundingBox();

  if (head === null) throw new Error("Missing title");
  await ann.mouse.move(head.x + 40, head.y + head.height / 2);
  await ann.mouse.down();
  await ann.mouse.move(head.x + 90, head.y - 40, { steps: 4 });
  await ann.mouse.up();
  await expect(draft).toBeFocused();
  await ann.keyboard.type("!");
  await expect(draft).toHaveValue("A careful comment!");

  await draft.evaluate((element) => element.blur());
  await ann.keyboard.press("Enter");
  await expect(draft).toHaveValue("A careful comment!");
  await expect(draft).toBeFocused();
  await composer.getByRole("button", { name: "Post", exact: true }).click();
  await expect(composer).toHaveCount(0);

  const thread = ann.getByTestId("comment-thread-popover");

  if ((await thread.count()) === 0) await ann.locator(".comment-pin").first().click();
  const reply = thread.locator("textarea").last();
  await reply.fill("A careful reply");
  await reply.evaluate((element) => element.blur());
  await ann.keyboard.press("Enter");
  await expect(reply).toHaveValue("A careful reply");
  await expect(reply).toBeFocused();

  // An empty window still closes.
  await reply.fill("");
  await reply.evaluate((element) => element.blur());
  await ann.keyboard.press("Enter");
  await expect(thread).toHaveCount(0);
});

test("typed text stays when the page goes into another room or out of it", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
  const page = await context.newPage();
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "local.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ version: 1, name: "Local", layers: [{ ...note, parent: null }] }),
    ),
  });
  await openText(page, "Note");
  await page.keyboard.type(" at home");
  const local = new URL(page.url()).hash;
  await page.evaluate((hash) => {
    location.hash = hash;
  }, invite("Cleo"));
  await page.reload();
  await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });
  await expect(words(page, "note")).toHaveText("Harbor light");

  await openText(page, "Note");
  await page.keyboard.type(" in the room");
  await page.evaluate((hash) => {
    location.hash = hash;
  }, local);
  await page.reload();
  await expect(words(bob, "note")).toHaveText("Harbor light in the room");
  await context.close();
});

test("a layer that goes away while its color picker is open leaves no broken window", async () => {
  await button(ann, "Card").click();
  await button(ann, "Color").click();
  const picker = ann.locator("dialog.color-popover");
  await expect(picker).toBeVisible();
  await button(bob, "Card").click();
  await bob.keyboard.press("Delete");

  await expect(picker).toHaveCount(0);
  await expect(ann.getByRole("heading", { name: "Canvas", exact: true })).toBeVisible();
  await button(ann, "Hug").click();
  await expect(ann.locator(".selection-overlay [data-handle]")).not.toHaveCount(0);
  await bob.keyboard.press("Control+z");
  await expect(ann.locator('[data-id="card"]')).toHaveCSS("background-color", "rgb(37, 99, 235)");
});

test("Control while resizing a frame keeps its children in place for everyone", async () => {
  await button(ann, "Holder").click();
  const before = await boxOf(ann, "note");
  const grip = await ann.locator('[data-resize="holder"][data-handle="nw"]').boundingBox();

  if (grip === null) throw new Error("Missing handle");
  await ann.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await ann.mouse.down();
  await ann.keyboard.down("Control");
  await ann.mouse.move(grip.x - 30, grip.y - 20, { steps: 4 });

  // Someone else moves the text in the meantime.
  await button(bob, "Note").click();
  await bob.keyboard.press("Shift+ArrowDown");
  await ann.mouse.up();
  await ann.keyboard.up("Control");

  await inTurn([ann, bob], async (page) => {
    await expect.poll(async () => (await boxOf(page, "note")).x).toBeCloseTo(before.x, 0);
    await expect.poll(async () => (await boxOf(page, "holder")).width).toBeGreaterThan(460);
  });
  expect((await boxOf(ann, "note")).y).toBeCloseTo((await boxOf(bob, "note")).y, 0);
});
