import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { fromSheet, LayerId, newLayer, type Layer } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import {
  canvasLayer,
  channel,
  holdSlider,
  openPicker,
  picker,
  selectLayer,
  valueField,
} from "./color-picker-page.ts";

const area = "Saturation and brightness";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const box = (id: string, x: number, patch: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), "Rectangle", { x, y: 0, width: 90, height: 90 }),
  name: id,
  ...patch,
});

const shadow = (color: string, y: number) => ({
  x: 0,
  y,
  blur: 0,
  spread: 0,
  color,
  opacity: 1,
  inset: false,
  visible: true,
});

const design = fromSheet({
  version: 1,
  name: "Room",
  layers: [
    box("Solid", 0, { fill: "#0f9d7a" }),
    box("Shade", 120, { fill: "#eeeeee", shadows: [shadow("#ff0000", 4), shadow("#0000ff", 9)] }),
    box("Ramp", 240, {
      fill: {
        kind: "linear",
        angle: 90,
        stops: [
          { color: "#ff0000", opacity: 1, position: 0 },
          { color: "#00ff00", opacity: 1, position: 50 },
          { color: "#0000ff", opacity: 1, position: 100 },
        ],
      },
    }),
  ],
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
    const page = await (await browser.newContext()).newPage();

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
});

test.afterEach(async () => {
  await Promise.all([ann.context().close(), bob.context().close()]);
});

const fillOf = (page: Page, name: string) =>
  canvasLayer(page, name).evaluate((element) => getComputedStyle(element).backgroundColor);

test("drops a drag when someone removes its shadow or gradient stop", async () => {
  await selectLayer(ann, "Shade");
  await selectLayer(bob, "Shade");
  await openPicker(ann, "Shadow 1 color");
  await holdSlider(ann, area, [0.3, 0.3], [0.8, 0.6]);
  await button(bob, "Remove shadow").first().click();
  await expect(picker(ann)).toHaveCount(0);
  await ann.mouse.up();
  const left = "rgb(0, 0, 255) 0px 9px 0px 0px";
  await expect(canvasLayer(ann, "Shade")).toHaveCSS("box-shadow", left);
  await expect(canvasLayer(bob, "Shade")).toHaveCSS("box-shadow", left);

  await selectLayer(ann, "Ramp");
  await selectLayer(bob, "Ramp");
  await openPicker(ann, "Stop 1 color");
  await holdSlider(ann, area, [0.3, 0.3], [0.8, 0.6]);
  await button(bob, "Remove gradient stop 1").click();
  await expect(picker(ann)).toHaveCount(0);
  await ann.mouse.up();
  await expect(ann.getByLabel("Stop 1 hex", { exact: true })).toHaveValue("#00ff00");
  await expect(ann.getByLabel("Stop 2 hex", { exact: true })).toHaveValue("#0000ff");
});

test("follows its fill when someone puts another one on top", async () => {
  await selectLayer(ann, "Solid");
  await selectLayer(bob, "Solid");
  await openPicker(ann, "Color");
  await holdSlider(ann, area, [0.3, 0.3], [0.8, 0.6]);
  await button(bob, "Add fill").click();
  await expect(button(ann, "Edit fill 2")).toBeVisible();
  await expect(picker(ann)).toBeVisible();
  await ann.mouse.up();
  const color = await ann.getByLabel("Fill hex", { exact: true }).inputValue();
  expect(color).not.toBe("#0f9d7a");
  await button(bob, "Edit fill 2").click();
  await expect(bob.getByLabel("Fill hex", { exact: true })).toHaveValue(color);
  await button(bob, "Edit fill 1").click();
  await expect(bob.getByLabel("Fill hex", { exact: true })).not.toHaveValue(color);
});

test("continues from someone else's color after a canceled drag", async () => {
  await selectLayer(ann, "Solid");
  await selectLayer(bob, "Solid");
  await openPicker(ann, "Color");
  await holdSlider(ann, area, [0.3, 0.3], [0.8, 0.6]);
  const hex = bob.getByLabel("Fill hex", { exact: true });
  await hex.fill("#123456");
  await hex.press("Enter");
  await expect(ann.getByLabel("Fill hex", { exact: true })).toHaveValue("#123456");
  await ann.keyboard.press("Escape");
  await ann.mouse.up();
  await expect(picker(ann)).toBeVisible();
  await expect(valueField(ann)).toHaveValue("123456 / 100%");
  await channel(ann, "sRGB red").press("ArrowUp");
  await expect.poll(() => fillOf(ann, "Solid")).toBe("rgb(19, 52, 86)");
  await expect.poll(() => fillOf(bob, "Solid")).toBe("rgb(19, 52, 86)");
});
