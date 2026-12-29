import { activePage, LayerId, newLayer, readDesign, type Sheet } from "@draftroom/core";
import { Effect } from "effect";
import { expect, test, type Page, type Locator } from "@playwright/test";

const tag = {
  ...newLayer(LayerId.make("tag"), "Rectangle", { x: 0, y: 0, width: 88, height: 72 }),
  radius: 14,
  fill: "#d74724",
  name: "Tag",
};

const card = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 150, y: 0, width: 174, height: 120 }),
  name: "Card",
  fill: "#234868",
  radius: 14,
};

const dot = {
  ...tag,
  id: LayerId.make("dot"),
  name: "Dot",
  x: 20,
  y: 20,
  width: 40,
  height: 40,
  parent: card.id,
  fill: "#f6dc85",
};

const secret = { ...dot, id: LayerId.make("hidden"), hidden: true, name: "Draft", x: 80 };

async function open(page: Page, layers: Sheet["layers"] = [tag]) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "flags.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Flags", layers })),
  });
  const first = page.locator('[data-id="tag"]');
  await expect(first).toBeVisible();

  return first;
}

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing Flags file");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function startDrag(page: Page, node: Locator, dx: number, dy: number) {
  const box = await node.boundingBox();

  if (!box) throw new Error("Missing Flag");

  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

test("Alt-drag leaves the original, selects the copy and commits one undoable edit", async ({
  page,
}, info) => {
  const original = await open(page);
  const tags = page.locator('[data-name="Tag"]');
  const before = await saved(page);
  await page.keyboard.down("Alt");
  await startDrag(page, original, 132, 0);
  await expect(tags).toHaveCount(2);
  await expect(original).toHaveCSS("left", "0px");
  await expect(tags.last()).toHaveCSS("left", "132px");
  const id = await tags.last().getAttribute("data-id");
  await expect(page.locator('[data-bounds="' + id + '"]')).toHaveCount(1);
  expect(id).not.toBe("tag");
  expect(await saved(page)).toEqual(before);
  await page.screenshot({ path: info.outputPath("dup-preview.png") });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(tags.last()).toHaveAttribute("data-id", String(id));
  expect(await saved(page)).toEqual([tag, { ...tag, id, x: 132 }]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(before);
  await button(page, "Redo").click();
  await page.reload();
  await expect(tags).toHaveCount(2);
  await expect(tags.last()).toHaveCSS("left", "132px");
});

test("Alt toggles at rest, Escape cancels and releasing Alt finishes an ordinary move", async ({
  page,
}) => {
  const original = await open(page);
  const tags = page.locator('[data-name="Tag"]');
  await startDrag(page, original, 120, 42);
  await expect(original).toHaveCSS("left", "120px");
  await page.keyboard.down("Alt");
  await expect(tags).toHaveCount(2);
  const preview = await tags.last().getAttribute("data-id");
  await page.keyboard.up("Alt");
  await expect(tags).toHaveCount(1);
  await page.keyboard.down("Alt");
  await expect(tags.last()).toHaveAttribute("data-id", String(preview));
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.keyboard.up("Alt");
  expect(await saved(page)).toEqual([tag]);
  await page.keyboard.down("Alt");
  await startDrag(page, original, 98, 0);
  await page.keyboard.up("Alt");
  await page.mouse.up();
  expect(await saved(page)).toEqual([{ ...tag, x: 98 }]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([tag]);
  await original.click({ modifiers: ["Alt"] });
  await expect(tags).toHaveCount(1);
});

test("Duplicate repeats the last drag offset and compounds rotation until selection changes", async ({
  page,
}, info) => {
  const original = await open(page);
  await page.keyboard.down("Alt");
  await startDrag(page, original, 112, 36);
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const rotation = page.getByLabel("rotation", { exact: true });
  await rotation.fill("15");
  await rotation.press("Enter");
  await page.keyboard.press("Control+d");
  await button(page, "Duplicate").click();
  const poses = (await saved(page)).map(({ x, y, rotation: angle }) => [x, y, angle]);
  expect(poses).toEqual([
    [0, 0, 0],
    [112, 36, 15],
    [224, 72, 30],
    [336, 108, 45],
  ]);
  await page.screenshot({ path: info.outputPath("dup-repeat.png") });
  await original.click();
  await page.keyboard.press("Control+d");
  // A copy sits directly above the layer it was made from.
  expect((await saved(page))[1]).toMatchObject({ x: 0, y: 0, rotation: 0 });
});

test("a title drag copies selected branches with independent IDs and hidden descendants", async ({
  page,
}, info) => {
  const first = await open(page, [tag, card, dot, secret]);
  const title = page.getByTestId("canvas").getByText("Card", { exact: true });
  await first.click();
  await title.click({ modifiers: ["Shift"] });
  await page.keyboard.down("Alt");
  await startDrag(page, title, 0, 168);
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const layers = await saved(page);
  // Each copy sits directly above its source.
  expect(layers.slice(0, 1).concat(layers.slice(2, 5))).toEqual([tag, card, dot, secret]);
  expect(layers).toHaveLength(8);
  expect(new Set(layers.map((layer) => layer.id)).size).toBe(8);
  expect(layers[1]).toMatchObject({ name: "Tag", x: 0, y: 168 });
  expect(layers[5]).toMatchObject({ name: "Card", x: 150, y: 168, parent: null });
  expect(layers[6]).toMatchObject({ name: "Dot", x: 20, y: 20, parent: layers[5]?.id });
  expect(layers[7]).toMatchObject({ name: "Draft", hidden: true, parent: layers[5]?.id });
  await expect(page.locator('[data-name="Draft"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("dup-branches.png") });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([tag, card, dot, secret]);
});

test("a drag copy enters a rotated artboard without changing or snapping the original", async ({
  page,
}, info) => {
  const target = { ...card, rotation: 25, width: 320, height: 300 };
  const source = { ...tag, x: -23.75, y: 30.5, rotation: 5 };
  const first = await open(page, [source, target]);
  const board = page.locator('[data-id="card"]');
  const copy = board.locator('[data-name="Tag"]');
  const start = await first.boundingBox();
  const end = await board.boundingBox();

  if (!start || !end) throw new Error("Missing source or destination");
  const dx = end.x + end.width / 2 - start.x - start.width / 2;
  const dy = end.y + end.height / 2 - start.y - start.height / 2;
  await button(page, "Snap to pixels").click();
  await page.keyboard.down("Alt");
  await startDrag(page, first, dx, dy);
  await expect(board).toHaveAttribute("data-drop-target", "true");
  await expect(copy).toHaveCount(1);
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const result = await saved(page);
  expect(result[0]).toEqual(source);
  expect(result[2]).toMatchObject({ name: "Tag", parent: "card", rotation: -20 });
  const placed = await copy.boundingBox();

  if (!placed) throw new Error("Missing tag inside frame");
  expect(placed.x - start.x).toBeCloseTo(dx, 1);
  expect(placed.y - start.y).toBeCloseTo(dy, 1);
  await page.screenshot({ path: info.outputPath("dup-rotated.png") });
  await page.keyboard.press("Control+z");
  expect(await saved(page)).toEqual([source, target]);
});

test("a flex copy previews and commits in the chosen slot with its branch intact", async ({
  page,
}, info) => {
  const stack = {
    ...card,
    x: 0,
    width: 500,
    height: 150,
    layout: { direction: "row", gap: 10, padding: 20, align: "start", justify: "start" } as const,
  };

  const source = { ...tag, parent: stack.id, kind: "Frame" as const };
  const leaf = { ...dot, parent: source.id, x: 8, y: 8, width: 20, height: 20 };

  const blue = {
    ...tag,
    parent: stack.id,
    id: LayerId.make("blue"),
    name: "Blue",
    fill: "#70bce4",
  };

  const green = { ...blue, id: LayerId.make("green"), name: "Green", fill: "#60c596" };
  const layers = [stack, source, leaf, blue, green];
  const first = await open(page, layers);
  await page.keyboard.down("Alt");
  await startDrag(page, first, 155, 0);
  const tiles = page.locator('[data-id="card"] > .contents > [data-id]');
  await expect(tiles).toHaveCount(4);
  await expect(tiles.nth(2)).toHaveAttribute("data-insertion", "row");
  await page.screenshot({ path: info.outputPath("dup-stack.png") });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const result = await saved(page);
  expect(result.map((layer) => layer.name)).toEqual([
    "Card",
    "Tag",
    "Dot",
    "Blue",
    "Tag",
    "Dot",
    "Green",
  ]);
  expect(result[5]?.parent).toBe(result[4]?.id);
  expect(result[4]?.id).not.toEqual(source.id);
  await expect(first.locator('[data-id="dot"]')).toHaveCount(1);
  await page.keyboard.press("Control+z");
  expect(await saved(page)).toEqual(layers);
});

test("Shift constrains a copy and Space keeps the original parent during a frame crossing", async ({
  page,
}) => {
  const first = await open(page, [tag, card]);
  await page.keyboard.down("Alt");
  await startDrag(page, first, 180, 20);
  await page.keyboard.down("Space");
  await page.keyboard.down("Shift");
  const bounds = await first.boundingBox();

  if (!bounds) throw new Error("Missing original");
  await page.mouse.move(bounds.x + 244, bounds.y + 50);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await page.keyboard.up("Space");
  await page.keyboard.up("Alt");
  const result = await saved(page);
  expect(result).toHaveLength(3);
  expect(result[0]).toEqual(tag);
  expect(result[1]).toMatchObject({ x: 200, y: 0, parent: null });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([tag, card]);
});

test("moving the selected duplicate sets the next copy's full offset", async ({ page }) => {
  const original = await open(page);
  await original.click();
  await page.keyboard.press("Control+d");
  const tags = page.locator('[data-name="Tag"]');
  await expect(tags).toHaveCount(2);
  await startDrag(page, tags.last(), 112, 36);
  await page.mouse.up();
  await page.keyboard.press("Control+d");
  expect((await saved(page)).map(({ x, y }) => [x, y])).toEqual([
    [0, 0],
    [112, 36],
    [224, 72],
  ]);
});
