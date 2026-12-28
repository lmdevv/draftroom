import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { fromSheet, LayerId, newLayer, type Layer } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { canvasLayer, selectLayer } from "./color-picker-page.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const box = (id: string, x: number): Layer => ({
  ...newLayer(LayerId.make(id), "Rectangle", { x, y: 0, width: 90, height: 90 }),
  name: id,
  fill: "#0f9d7a",
});

const design = fromSheet({
  version: 1,
  name: "Room",
  layers: [box("Quay", 0), box("Mole", 140)],
});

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
  const room = await server.createRoom({ design });

  const join = async (name: string) => {
    const page = await (
      await browser.newContext({ viewport: { width: 1484, height: 1066 } })
    ).newPage();

    const invite = new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(room.editorToken),
      server: server.wsUrl,
      name,
      color: "#6346ed",
    });

    await page.goto("/#" + invite.toString());
    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

    return page;
  };

  [ann, bob] = await Promise.all([join("Ann"), join("Bob")]);
  await holdDecoding(ann);
});

test.afterEach(async () => {
  await Promise.all([ann.context().close(), bob.context().close()]);
});

/** Keep pictures loading until the test lets them finish. */
const holdDecoding = (page: Page) =>
  page.evaluate(() => {
    window.Image = class extends Image {
      override async decode() {
        await super.decode();
        await new Promise<void>((resolve) =>
          window.addEventListener("finish-decode", () => resolve(), { once: true }),
        );
      }
    };
  });

const finishDecoding = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("finish-decode")));

const picture = {
  name: "Kite.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
};

const leftOf = (page: Page, name: string) =>
  canvasLayer(page, name).evaluate((element) => Number.parseFloat(getComputedStyle(element).left));

const fillOf = (page: Page, name: string) =>
  canvasLayer(page, name).evaluate((element) => getComputedStyle(element).backgroundImage);

async function nudge(page: Page, name: string) {
  const before = await leftOf(page, name);
  await selectLayer(page, name);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => leftOf(page, name)).toBeGreaterThan(before);

  return leftOf(page, name);
}

test("a picture still lands when another person edits while it loads", async () => {
  await ann.getByLabel("Image files", { exact: true }).setInputFiles(picture);
  await expect(ann.getByTestId("image-placeholder")).toHaveCount(1);
  const moved = await nudge(bob, "Quay");
  await expect.poll(() => leftOf(ann, "Quay")).toBe(moved);
  await finishDecoding(ann);
  await expect(canvasLayer(ann, "Kite")).toHaveCount(1);
  await expect(canvasLayer(bob, "Kite")).toHaveCount(1);
  await expect(ann.getByTestId("image-placeholder")).toHaveCount(0);

  // Undo takes back the picture and leaves the other person's change.
  await button(ann, "Undo").click();
  await expect(canvasLayer(bob, "Kite")).toHaveCount(0);
  expect(await leftOf(bob, "Quay")).toBe(moved);
});

test("a picture fills the chosen layer, unless another person changed that fill meanwhile", async () => {
  const chooseFill = async (name: string) => {
    await selectLayer(ann, name);
    await ann.getByLabel("Fill type", { exact: true }).selectOption("image");
    await expect.poll(() => fillOf(bob, name)).toContain("data:image");
    const chooser = ann.waitForEvent("filechooser");
    await button(ann, "Replace image").click();
    await (await chooser).setFiles(picture);
  };

  const ownFill = "data:image/png;base64," + picture.buffer.toString("base64").slice(0, 60);
  await chooseFill("Quay");
  await nudge(bob, "Quay");
  await finishDecoding(ann);
  await expect.poll(() => fillOf(bob, "Quay")).toContain(ownFill);

  await chooseFill("Mole");
  await selectLayer(bob, "Mole");
  await bob.getByLabel("Fill type", { exact: true }).selectOption("solid");
  await expect.poll(() => fillOf(ann, "Mole")).toBe("none");
  await finishDecoding(ann);
  await expect(ann.getByText("Document changed. Import the image again.")).toBeVisible();
  expect(await fillOf(bob, "Mole")).toBe("none");
});
