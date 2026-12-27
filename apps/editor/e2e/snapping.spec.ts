import { activePage, LayerId, newLayer, readDesign, type Sheet } from "@draftroom/core";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect } from "effect";
import { zoomBy } from "./zoom.ts";

const board = {
  ...newLayer(LayerId.make("stock"), "Frame", { x: 0, y: 0, width: 80, height: 56 }),
  name: "Stock",
  fill: "#193642",
};

const tile = {
  ...newLayer(
    LayerId.make("tile"),
    "Rectangle",
    { x: 10.25, y: 9.75, width: 16.5, height: 10.25 },
    board.id,
  ),
  name: "Tile",
  fill: "#7ee5cb",
  radius: 2,
};

const stamp = {
  ...tile,
  id: LayerId.make("stamp"),
  name: "Stamp",
  x: 46.625,
  y: 13.125,
  fill: "#ff9981",
};

const sample: Sheet = { name: "Registration", version: 1, layers: [board, tile, stamp] };

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function box(element: Locator) {
  const rect = await element.boundingBox();

  if (rect === null) throw new Error("Missing layer bounds");

  return rect;
}

async function open(page: Page, sheet: Sheet = sample) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "registration.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await button(page, "Stock").click();
  await page.keyboard.press("Shift+2");
  await page.keyboard.press("Shift+0");
  await page.keyboard.type("===");
  await expect(button(page, "Actual size")).toHaveText("800%");
}

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("No saved file");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function drag(page: Page, element: Locator, dx: number, dy: number) {
  const rect = await box(element);
  const x = Math.round(rect.x + rect.width / 2);
  const y = Math.round(rect.y + rect.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 3 });
  await page.mouse.up();
}

test("snap changes apply to the next gesture and leave grid visibility and numeric edits alone", async ({
  page,
}, info) => {
  await open(page);
  const snap = button(page, "Snap to pixels");
  const grid = button(page, "Pixel grid");
  const block = page.locator('[data-id="tile"]');
  const before = await box(block);
  await expect(snap).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+Shift+'");
  await expect(snap).toHaveAttribute("aria-pressed", "false");
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+'");
  await expect(grid).toHaveAttribute("aria-pressed", "false");
  await expect(snap).toHaveAttribute("aria-pressed", "false");
  await page.mouse.move(before.x + 24, before.y + 24);
  await page.mouse.down();
  await page.mouse.move(before.x + 27, before.y + 22);
  expect((await box(block)).x).toBeCloseTo(before.x + 3, 1);
  await page.keyboard.press("Control+Shift+'");
  await page.mouse.up();
  await expect(snap).toHaveAttribute("aria-pressed", "true");
  expect((await saved(page))[1]).toMatchObject({ x: 10.625, y: 9.5 });
  const x = page.getByLabel("x", { exact: true });
  // Fields show two decimals and leave the exact position alone until it is edited.
  await expect(x).toHaveValue("10.63");
  await x.focus();
  await x.blur();
  await drag(page, block, 5, 0);
  expect((await saved(page))[1]).toMatchObject({ x: 11, y: 9.5 });
  await drag(page, block, 1, 0);
  await button(page, "Undo").click();
  expect((await saved(page))[1]).toMatchObject({ x: 10.625, y: 9.5 });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(sample.layers);
  await button(page, "Redo").click();
  await button(page, "Redo").click();
  await button(page, "Tile").click();
  await x.fill("12.25");
  await x.press("Enter");
  await expect(x).toHaveValue("12.25");
  expect((await saved(page))[1]).toMatchObject({ x: 12.25, y: 9.5 });
  await grid.click();
  await snap.click();
  await page.screenshot({ path: info.outputPath("fractional.png") });
  await page.reload();
  await expect(snap).toHaveAttribute("aria-pressed", "true");
  expect((await saved(page))[1]).toMatchObject({ x: 12.25, y: 9.5 });
});

test("high zoom draws tiny fractional layers and resizes only the dragged axis", async ({
  page,
}) => {
  await open(page);
  const snap = button(page, "Snap to pixels");
  const stock = await box(page.locator('[data-id="stock"]'));
  await snap.click();
  await button(page, "Rectangle").click();
  await page.mouse.move(stock.x + 465, stock.y + 273);
  await page.mouse.down();
  await page.mouse.move(stock.x + 456, stock.y + 262);
  await page.mouse.up();
  expect((await saved(page)).at(-1)).toMatchObject({
    kind: "Rectangle",
    parent: "stock",
    x: 57,
    y: expect.closeTo(32.75, 5),
    width: 1.125,
    height: 1.375,
  });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(sample.layers);
  await button(page, "Tile").click();
  const grip = page.locator('[data-resize="tile"][data-handle="se"]');
  await drag(page, grip, 3, 0);
  expect((await saved(page))[1]).toMatchObject({ width: 16.875, height: 10.25, x: 10.25, y: 9.75 });
  await snap.click();
  await drag(page, grip, 3, 0);
  expect((await saved(page))[1]).toMatchObject({ width: 17, height: 10.25, x: 10.25, y: 9.75 });
  await button(page, "Undo").click();
  expect((await saved(page))[1]).toMatchObject({ width: 16.875, height: 10.25 });
  await button(page, "Redo").click();
  expect((await saved(page))[1]).toMatchObject({ width: 17, height: 10.25 });
});

test("a rotated parent uses its local pixel axes at fractional zoom", async ({ page }) => {
  await open(page, { ...sample, layers: [{ ...board, rotation: 90 }, tile, stamp] });
  await button(page, "Actual size").click();
  await zoomBy(page, 1.25);
  await expect(button(page, "Actual size")).toHaveText("125%");
  await page.keyboard.press("Meta+Shift+'");
  await expect(button(page, "Snap to pixels")).toHaveAttribute("aria-pressed", "false");
  const block = page.locator('[data-id="tile"]');
  await drag(page, block, 3, -4);
  const moved = (await saved(page))[1];
  expect(moved?.x).toBeCloseTo(7.05);
  expect(moved?.y).toBeCloseTo(7.35);
  await button(page, "Snap to pixels").click();
  await drag(page, block, 0, 4);
  const snapped = (await saved(page))[1];
  expect(snapped?.x).toBe(10);
  expect(snapped?.y).toBeCloseTo(7.35);
  await button(page, "Undo").click();
  expect((await saved(page))[1]).toEqual(moved);
  await button(page, "Redo").click();
  expect((await saved(page))[1]).toEqual(snapped);
  await button(page, "Tile").click();
  const grip = page.locator('[data-resize][data-handle="se"]');
  await drag(page, grip, 0, 4);
  expect((await saved(page))[1]).toMatchObject({ width: 20, height: 10.25 });
  await button(page, "Snap to pixels").click();
  await drag(page, grip, -2, 0);
  const resized = (await saved(page))[1];
  expect(resized?.width).toBe(20);
  expect(resized?.height).toBeCloseTo(11.85);
  await button(page, "Undo").click();
  expect((await saved(page))[1]).toMatchObject({ width: 20, height: 10.25 });
});

test("snapping a selection keeps fractional distances between siblings", async ({ page }) => {
  await open(page);
  await button(page, "Tile").click();
  await button(page, "Stamp").click({ modifiers: ["ControlOrMeta"] });
  await drag(page, page.locator('[data-id="tile"]'), 6, 5);
  const layers = await saved(page);
  expect(layers[1]).toMatchObject({ x: 11, y: 10 });
  expect(layers[2]).toMatchObject({ x: 47.375, y: 13.375 });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(sample.layers);
});

const second = { ...board, id: LayerId.make("second"), name: "Second", x: 130 };

async function fitPair(page: Page, sheet: Sheet) {
  await open(page, sheet);
  await page.keyboard.press("Shift+1");
  await button(page, "Actual size").click();
  await zoomBy(page, 1.25);
  await expect(button(page, "Actual size")).toHaveText("125%");
  await button(page, "Tile").click();
}

test("selected layers in different frames travel together across rotated axes", async ({
  page,
}) => {
  const layers = [
    board,
    tile,
    { ...second, rotation: 90 },
    { ...stamp, parent: second.id, x: 20, y: 25 },
  ];

  await fitPair(page, { ...sample, layers });
  await button(page, "Stamp").click({ modifiers: ["ControlOrMeta"] });
  const block = page.locator('[data-id="tile"]');
  const mark = page.locator('[data-id="stamp"]');
  const start = await box(block);
  const other = await box(mark);
  await drag(page, block, 6, 4);
  const moved = await saved(page);
  expect(moved[1]).toMatchObject({ x: 15, y: 13 });
  expect(moved[3]?.x).toBeCloseTo(23.25);
  expect(moved[3]?.y).toBeCloseTo(20.25);
  const end = await box(block);
  const after = await box(mark);
  expect(end.x - start.x).toBeCloseTo(after.x - other.x, 1);
  expect(end.y - start.y).toBeCloseTo(after.y - other.y, 1);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(layers);
});

test("drops snap in the destination frame and preserve fractional positions with snapping off", async ({
  page,
}) => {
  const layers = [board, tile, second];
  await fitPair(page, { ...sample, layers });
  const block = page.locator('[data-id="tile"]');
  await drag(page, block, 164, 0);
  expect((await saved(page)).find((layer) => layer.id === tile.id)).toMatchObject({
    parent: second.id,
    x: 11,
    y: 10,
  });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(layers);
  await button(page, "Snap to pixels").click();
  await drag(page, block, 164, 0);
  const dropped = (await saved(page)).find((layer) => layer.id === tile.id);
  expect(dropped?.parent).toBe(second.id);
  expect(dropped?.x).toBeCloseTo(11.45);
  expect(dropped?.y).toBeCloseTo(9.75);
});

test("canvas roots snap only on the moving axis and respect Shift during a drag", async ({
  page,
}) => {
  const root = { ...board, x: -32.25, y: -29.375 };
  await open(page, { ...sample, layers: [root] });
  await button(page, "Actual size").click();
  await zoomBy(page, 1.25);
  const stock = page.locator('[data-id="stock"]');
  await drag(page, stock, 4, 0);
  expect((await saved(page))[0]).toMatchObject({ x: -29, y: -29.375 });
  await button(page, "Snap to pixels").click();
  const before = await box(stock);
  const x = Math.round(before.x + 22);
  const y = Math.round(before.y + 22);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.keyboard.down("Shift");
  await page.mouse.move(x + 2, y - 4);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  const moved = (await saved(page))[0];
  expect(moved?.x).toBe(-29);
  expect(moved?.y).toBeCloseTo(-32.575);
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([root]);
});
