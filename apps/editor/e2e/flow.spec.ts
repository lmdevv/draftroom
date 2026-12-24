import { expect, test, type Page, type Locator } from "@playwright/test";
import { Effect } from "effect";
import { readSheet, LayerId, newLayer, type Sheet } from "@draftroom/core";

const frame = {
  ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 400, height: 300 }),
  name: "Gallery",
};

const card = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 25, y: 24, width: 80, height: 60 }, frame.id),
  name: "Card",
  fill: "#ffcbaa",
};

const dot = {
  ...newLayer(LayerId.make("dot"), "Ellipse", { x: 10, y: 12, width: 30, height: 30 }, card.id),
  name: "Dot",
  fill: "#ee6340",
};

const tile = {
  ...newLayer(
    LayerId.make("tile"),
    "Rectangle",
    { x: 150, y: 20, width: 100, height: 80 },
    frame.id,
  ),
  name: "Tile",
  fill: "#6957df",
};

const art: Sheet = { version: 1, name: "Stack study", layers: [frame, card, dot, tile] };

async function open(page: Page, sheet: Sheet) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "stack.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await page.getByRole("button", { name: "Gallery", exact: true }).click();
}

async function bounds(object: Locator) {
  const rect = await object.boundingBox();

  if (rect === null) throw new Error("Layer must be visible");

  return rect;
}

async function metric(page: Page, name: string, value: string) {
  const field = page.getByLabel(name, { exact: true });
  await field.fill(value);
  await field.press("Enter");
}

test("switch frame direction, align, space and resize layers, then restore free coordinates", async ({
  page,
}, info) => {
  await open(page, art);
  const parent = await bounds(page.locator('[data-id="board"]'));
  const first = page.locator('[data-id="card"]');
  const second = page.locator('[data-id="tile"]');
  const direction = page.getByLabel("Direction", { exact: true });
  await direction.selectOption("row");
  await metric(page, "Gap", "24");
  await metric(page, "Padding", "20");
  await page.getByLabel("Align", { exact: true }).selectOption("center");
  expect(await bounds(first)).toMatchObject({ x: parent.x + 20, y: parent.y + 120 });
  expect(await bounds(second)).toMatchObject({ x: parent.x + 124, y: parent.y + 110 });
  await page.getByLabel("Justify", { exact: true }).selectOption("space-between");
  expect((await bounds(second)).x).toBe(parent.x + 280);
  await direction.selectOption("column");
  expect(await bounds(second)).toMatchObject({ x: parent.x + 150, y: parent.y + 200 });
  await page.getByLabel("Justify", { exact: true }).selectOption("start");
  await page.screenshot({ path: info.outputPath("stack.png") });
  await page.getByRole("button", { name: "Card", exact: true }).click();
  await metric(page, "height", "90");
  expect((await bounds(second)).y).toBe(parent.y + 134);

  const row = page
    .locator(".row")
    .filter({ has: page.getByRole("button", { name: "Card", exact: true }) });

  await row.getByLabel("Hide").click();
  expect((await bounds(second)).y).toBe(parent.y + 20);
  await row.getByLabel("Show").click();
  await page.reload();
  await page.getByRole("button", { name: "Gallery", exact: true }).click();
  await expect(direction).toHaveValue("column");
  expect((await bounds(second)).y).toBe(parent.y + 134);
  await direction.selectOption("free");
  expect(await bounds(first)).toMatchObject({ x: parent.x + 25, y: parent.y + 24 });
  expect(await bounds(second)).toMatchObject({ x: parent.x + 150, y: parent.y + 20 });
});

test("preview a stack insertion and commit the nested subtree once", async ({ page }, info) => {
  await open(page, art);
  await page.getByLabel("Direction", { exact: true }).selectOption("row");
  const first = page.locator('[data-id="card"]');
  const second = page.locator('[data-id="tile"]');
  const start = await bounds(first);
  const end = await bounds(second);
  await page.mouse.move(start.x + 65, start.y + 35);
  await page.mouse.down();
  await page.mouse.move(end.x + 82, end.y + 40, { steps: 5 });
  await expect(first).toHaveAttribute("data-insertion", "row");
  await page.screenshot({ path: info.outputPath("insert.png") });
  await page.mouse.up();
  expect((await bounds(second)).x).toBe(start.x);
  expect((await bounds(first)).x).toBe(start.x + 112);
  const dotLayer = first.locator('[data-id="dot"]');
  expect((await bounds(dotLayer)).x).toBe(start.x + 122);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(await bounds(first)).toEqual(start);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  expect((await bounds(first)).x).toBe(start.x + 112);
  await page.keyboard.press("r");
  await page.mouse.click(start.x + 174, start.y + 32);
  const nested = first.locator('[data-kind="Rectangle"]');
  await expect(nested).toHaveCSS("left", "12px");
  await expect(nested).toHaveCSS("top", "-18px");
});

test("rounded clipping, visible overflow and scroll change hit testing", async ({ page }, info) => {
  await open(page, {
    ...art,
    layers: [
      { ...frame, radius: 60 },
      { ...tile, x: 0, y: 0 },
      { ...card, x: 370, y: 210, height: 170 },
    ],
  });
  const box = await bounds(page.locator('[data-id="board"]'));
  const overflow = page.getByLabel("Overflow", { exact: true });

  const at = async (x: number, y: number) =>
    page.evaluate(
      ({ left, top }) =>
        document.elementFromPoint(left, top)?.closest("[data-id]")?.getAttribute("data-id"),
      { left: box.x + x, top: box.y + y },
    );

  expect(await at(3, 3)).toBeUndefined();
  expect(await at(412, 230)).toBeUndefined();
  await overflow.selectOption("visible");
  expect(await at(3, 3)).toBe("tile");
  expect(await at(412, 230)).toBe("card");
  await overflow.selectOption("hidden");
  expect(await at(412, 230)).toBeUndefined();
  await page.screenshot({ path: info.outputPath("clip.png") });
  await overflow.selectOption("scroll");
  await page.mouse.move(box.x + 220, box.y + 150);
  await page.mouse.wheel(0, 70);
  const content = page.locator('[data-id="board"] > .contents');
  await expect.poll(async () => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await bounds(page.locator('[data-id="board"]'))).toEqual(box);
});

test("resizing a flow child preserves its freeform origin in the saved file", async ({ page }) => {
  await open(page, {
    ...art,
    layers: [
      {
        ...frame,
        layout: { direction: "row", padding: 15, gap: 18, align: "center", justify: "start" },
      },
      card,
      dot,
      tile,
    ],
  });
  await page.getByRole("button", { name: "Card", exact: true }).click();
  const handle = await bounds(page.locator('[data-id="card"] > .bounds .grip'));
  const second = page.locator('[data-id="tile"]');
  const initial = await bounds(second);
  await page.mouse.move(handle.x + 5, handle.y + 5);
  await page.mouse.down();
  await page.mouse.move(handle.x + 30, handle.y + 5, { steps: 4 });
  await page.mouse.up();
  expect((await bounds(second)).x).toBe(initial.x + 25);
  const saved = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const file = await Effect.runPromise(readSheet(saved));
  expect(file.layers.find((item) => item.id === card.id)).toMatchObject({
    x: 25,
    y: 24,
    width: 105,
  });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(await bounds(second)).toEqual(initial);
});
