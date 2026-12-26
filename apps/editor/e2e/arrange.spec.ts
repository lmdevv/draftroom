import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";

const board = {
  ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 480, height: 320 }),
  name: "Board",
  border: { width: 4, color: "#232134" },
  fill: "#232134",
};

const apricot = {
  ...newLayer(
    LayerId.make("apricot"),
    "Rectangle",
    { x: 28, y: 38, width: 64, height: 54 },
    board.id,
  ),
  name: "Apricot",
  fill: "#ff9669",
  radius: 10,
};

const lilac = {
  ...apricot,
  id: LayerId.make("lilac"),
  name: "Lilac",
  fill: "#b6a1ff",
  x: 135,
  y: 136,
  width: 112,
  height: 92,
};

const mint = {
  ...apricot,
  id: LayerId.make("mint"),
  name: "Mint",
  fill: "#7ee5cb",
  x: 354,
  y: 220,
  width: 80,
  height: 64,
};

const layers = [board, mint, apricot, lilac];

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function open(page: Page, items: readonly Layer[] = layers) {
  const sheet: Sheet = { version: 1, name: "Intervals", layers: items };
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "intervals.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, "Board")).toBeVisible();
}

async function select(page: Page, first: string, ...others: string[]) {
  await button(page, first).click();

  await Effect.runPromise(
    Effect.forEach(
      others,
      (name) => Effect.promise(() => button(page, name).click({ modifiers: ["Shift"] })),
      { discard: true },
    ),
  );
}

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function bounds(page: Page, layer: Layer) {
  const rect = await page.locator('[data-id="' + layer.id + '"]').boundingBox();

  if (rect === null) throw new Error("Missing " + layer.name);

  return rect;
}

test("align all six ways inside the border of a rotated frame using the child's visual edges", async ({
  page,
}) => {
  const tile = { ...apricot, rotation: 90 };
  await open(page, [{ ...board, rotation: 90 }, tile]);
  await select(page, "Apricot");
  await page.keyboard.press("Alt+a");
  expect((await saved(page))[1]?.x).toBeCloseTo(-5);
  await page.keyboard.press("Alt+w");
  expect((await saved(page))[1]?.y).toBeCloseTo(5);
  const frame = await bounds(page, board);
  const start = await bounds(page, apricot);
  expect(start.x + start.width).toBeCloseTo(frame.x + frame.width - 4);
  expect(start.y).toBeCloseTo(frame.y + 4);
  await page.keyboard.press("Alt+d");
  expect((await saved(page))[1]?.x).toBeCloseTo(413);
  await page.keyboard.press("Alt+s");
  expect((await saved(page))[1]?.y).toBeCloseTo(253);
  const corner = await saved(page);
  await page.keyboard.press("Alt+h");
  await page.keyboard.press("Alt+v");
  const letters = await saved(page);
  expect(letters).not.toEqual(corner);
  await page.keyboard.press("Alt+d");
  await page.keyboard.press("Alt+s");
  await page.keyboard.press("Alt+Shift+s");
  await page.keyboard.press("Alt+Shift+w");
  expect(await saved(page)).toEqual(letters);
  const centered = await bounds(page, apricot);
  expect(centered.x + centered.width / 2).toBeCloseTo(frame.x + frame.width / 2);
  expect(centered.y + centered.height / 2).toBeCloseTo(frame.y + frame.height / 2);
  await expect(button(page, "Distribute horizontally")).toBeDisabled();
  await button(page, "Align vertical centers").click();
  await button(page, "Undo").click();
  expect((await saved(page))[1]?.y).toBeCloseTo(253);
  await button(page, "Redo").click();
  await page.reload();
  expect((await saved(page))[1]).toMatchObject({ x: 204, y: 129, rotation: 90 });
});

test("arrange uneven siblings by visual order and undo each operation once", async ({
  page,
}, info) => {
  await open(page);
  await select(page, "Mint", "Apricot", "Lilac");
  await page.keyboard.press("Control+Alt+h");
  const horizontal = [board, mint, apricot, { ...lilac, x: 167 }];
  expect(await saved(page)).toEqual(horizontal);
  await page.keyboard.press("Control+Alt+v");
  expect(await saved(page)).toEqual([board, mint, apricot, { ...lilac, x: 167, y: 110 }]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(horizontal);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(layers);
  await button(page, "Redo").click();
  await select(page, "Lilac", "Mint", "Apricot");
  await button(page, "Align vertical centers").click();
  const result = [board, { ...mint, y: 129 }, { ...apricot, y: 134 }, { ...lilac, x: 167, y: 115 }];
  expect(await saved(page)).toEqual(result);
  await expect(page.locator(".bounds")).toHaveCount(3);
  await page.screenshot({ path: info.outputPath("arranged.png") });
  await button(page, "Distribute horizontally").click();
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(horizontal);
  await button(page, "Redo").click();
  await page.reload();
  await expect(button(page, "Board")).toBeVisible();
  expect(await saved(page)).toEqual(result);
});

test("locks, hidden branches and inspector typing leave ineligible positions untouched", async ({
  page,
}) => {
  const protectedTile = { ...mint, locked: true };
  const hidden = { ...board, id: LayerId.make("concealed"), name: "Concealed", hidden: true };

  const nested = {
    ...apricot,
    id: LayerId.make("inside"),
    name: "Inside",
    parent: hidden.id,
    x: 0,
  };

  const initial = [board, apricot, lilac, protectedTile, hidden, nested];
  await open(page, initial);
  await select(page, "Board");
  await expect(button(page, "Align left")).toHaveCount(0);
  await page.keyboard.press("Alt+s");
  await select(page, "Apricot");
  await page.getByLabel("x", { exact: true }).focus();
  await page.keyboard.press("Alt+d");
  await select(page, "Apricot", "Mint");
  await page.keyboard.press("Alt+w");
  expect(await saved(page)).toEqual(initial);
  await select(page, "Mint", "Apricot", "Inside", "Lilac");
  await expect(button(page, "Distribute vertically")).toBeDisabled();
  await page.keyboard.press("Control+Alt+h");
  expect(await saved(page)).toEqual(initial);
  await button(page, "Align left").click();
  expect(await saved(page)).toEqual([
    board,
    apricot,
    { ...lilac, x: 28 },
    protectedTile,
    hidden,
    nested,
  ]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(initial);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("only pinned children in a stack can be aligned, using the rendered parent size", async ({
  page,
}) => {
  const stack: Layer = {
    ...board,
    width: 390,
    widthSizing: { mode: "hug", min: null, max: null },
    layout: { direction: "row", gap: 20, padding: 15, align: "start", justify: "start" },
  };

  const pinned: Layer = { ...mint, x: 20, y: 25, pins: { horizontal: "start", vertical: "start" } };
  const initial = [stack, apricot, lilac, pinned];
  await open(page, initial);
  await select(page, "Lilac");
  await expect(button(page, "Align right")).toHaveCount(0);
  await page.keyboard.press("Alt+d");
  expect(await saved(page)).toEqual(initial);
  const first = await bounds(page, apricot);
  await select(page, "Mint");
  await button(page, "Align right").click();
  const frame = await bounds(page, board);
  const end = await bounds(page, mint);
  expect(frame.width).toBe(234);
  expect(end.x + end.width).toBe(frame.x + frame.width - 4);
  expect(await saved(page)).toEqual([stack, apricot, lilac, { ...pinned, x: 146 }]);
  expect(await bounds(page, apricot)).toEqual(first);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(initial);
});

test("align children across different rotated parents in canvas space", async ({ page }) => {
  const other = {
    ...board,
    id: LayerId.make("other"),
    name: "Other",
    x: 520,
    rotation: 90,
    overflow: "visible" as const,
  };

  const inside = { ...mint, parent: other.id };
  const initial = [board, apricot, other, inside];
  await open(page, initial);
  await select(page, "Apricot", "Mint");
  const fixed = await bounds(page, apricot);
  const before = await bounds(page, inside);
  await button(page, "Align top").click();
  const after = await bounds(page, inside);
  expect(after.y).toBeCloseTo(fixed.y, 1);
  expect(after.x).toBeCloseTo(before.x, 1);
  expect(await bounds(page, apricot)).toEqual(fixed);
  const aligned = (await saved(page))[3];
  expect(aligned?.parent).toBe(other.id);
  expect(aligned?.y).toBeCloseTo(inside.y);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(initial);
});

test("distribute overlapping siblings inside a rotated parent and retain fractional gaps", async ({
  page,
}) => {
  const rotated = { ...board, rotation: -90 };
  const left = { ...apricot, x: 10, width: 100 };
  const middle = { ...lilac, x: 50, width: 72 };
  const right = { ...mint, x: 141, width: 96 };
  const initial = [rotated, right, middle, left];
  await open(page, initial);
  await select(page, "Mint", "Lilac", "Apricot");
  await button(page, "Distribute horizontally").click();
  expect(await saved(page)).toEqual([rotated, right, { ...middle, x: 89.5 }, left]);
  const a = await bounds(page, left);
  const b = await bounds(page, middle);
  const c = await bounds(page, right);
  expect(a.y - b.y - b.height).toBeCloseTo(-20.5, 1);
  expect(b.y - c.y - c.height).toBeCloseTo(-20.5, 1);
  await page.keyboard.press("Control+Alt+h");
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(initial);
});

test("arrangement controls fit the narrow inspector and respect a gesture already in progress", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await open(page);
  await select(page, "Apricot");
  const controls = page.getByRole("group", { name: "Arrange layers" });
  await expect(controls.getByRole("button")).toHaveCount(8);
  await expect(button(page, "Align right")).toHaveAttribute("aria-keyshortcuts", "Alt+D");
  await expect(button(page, "Distribute vertically")).toHaveAttribute(
    "aria-keyshortcuts",
    "Control+Alt+V",
  );
  expect(await controls.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("arrange-narrow.png") });
  const tile = await bounds(page, apricot);
  await page.mouse.move(tile.x + 16, tile.y + 18);
  await page.mouse.down();
  await page.mouse.move(tile.x + 46, tile.y + 18);
  await page.keyboard.press("Alt+d");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await saved(page)).toEqual(layers);
  await page.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: "KeyD",
        key: "∂",
        altKey: true,
        cancelable: true,
      }),
    ),
  );
  expect((await saved(page))[2]?.x).toBe(408);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(layers);
});

test("distribution never swaps the endpoints of a selection with a fully contained layer", async ({
  page,
}) => {
  const wide = { ...apricot, x: 10, width: 240 };
  const inset = { ...lilac, x: 50, width: 20 };
  const edge = { ...mint, x: 110 };
  await open(page, [board, wide, inset, edge]);
  await select(page, "Mint", "Lilac", "Apricot");
  await button(page, "Distribute horizontally").click();
  const result = await saved(page);
  expect(result[1]).toEqual(wide);
  expect(result[3]).toEqual(edge);
  expect(result[2]?.x).toBe(60);
  await page.keyboard.press("Control+Alt+h");
  expect(await saved(page)).toEqual(result);
});
