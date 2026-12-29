import { expect, test, type Page, type Locator } from "@playwright/test";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";

const strip = {
  ...newLayer(LayerId.make("strip"), "Frame", { x: 0, y: 0, width: 400, height: 160 }),
  layout: { direction: "row", padding: 20, gap: 10, align: "start", justify: "start" } as const,
  name: "Strip",
};

const card = {
  ...newLayer(LayerId.make("card"), "Rectangle", { x: 10, y: 10, width: 70, height: 40 }, strip.id),
  name: "Card",
  fill: "#00ac94",
};

const tab = {
  ...card,
  id: LayerId.make("tab"),
  name: "Tab",
  fill: "#7a5bf5",
  width: 100,
  height: 60,
};

const sheet: Sheet = { version: 1, name: "Spring", layers: [strip, card, tab] };

async function open(page: Page, fixture: Sheet = sheet) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "spring.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await expect(page.locator('[data-id="strip"]')).toBeVisible();
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function set(page: Page, name: string, value: string) {
  const input = page.getByLabel(name, { exact: true });
  await input.fill(value);
  await input.press("Enter");
}

async function size(node: Locator) {
  const box = await node.boundingBox();

  if (box === null) throw new Error("Missing layer");

  return { width: box.width, height: box.height };
}

test("fill shares remaining space, stretches and respects editable limits", async ({
  page,
}, info) => {
  await open(page);
  const left = page.locator('[data-id="card"]');
  const right = page.locator('[data-id="tab"]');

  async function fill(item: string) {
    await button(page, item).click();
    await page.getByLabel("Width sizing").selectOption("fill");
    await page.getByLabel("Height sizing").selectOption("fill");
  }

  await fill("Card");
  await fill("Tab");
  expect(await size(left)).toEqual({ width: 175, height: 120 });
  expect(await size(right)).toEqual({ width: 175, height: 120 });
  await page.getByText("Size limits", { exact: true }).click();
  await set(page, "Max width", "140");
  await set(page, "Min width", "100");
  await set(page, "Min width", "155");
  await expect(page.getByLabel("Min width")).toHaveValue("100");
  expect(await size(right)).toEqual({ width: 140, height: 120 });
  expect(await size(left)).toEqual({ width: 210, height: 120 });
  await page.screenshot({ path: info.outputPath("fill.png") });
  await button(page, "Strip").click();
  await set(page, "width", "210");
  expect(await size(left)).toEqual({ width: 60, height: 120 });
  expect(await size(right)).toEqual({ width: 100, height: 120 });
  await button(page, "Undo").click();
  await page.reload();
  await expect(right).toBeVisible();
  expect(await size(right)).toEqual({ width: 140, height: 120 });
  await button(page, "Tab").click();
  await page.getByLabel("Width sizing").selectOption("fixed");
  await expect(page.getByLabel("width", { exact: true })).toHaveValue("100");
  expect(await size(right)).toEqual({ width: 100, height: 120 });
});

test("hug adapts to changing content, stack direction, deletion and undo", async ({
  page,
}, info) => {
  await open(page);
  const frame = page.locator('[data-id="strip"]');
  await button(page, "Strip").click();
  await page.getByLabel("Width sizing").selectOption("hug");
  await page.getByLabel("Height sizing").selectOption("hug");
  expect(await size(frame)).toEqual({ width: 220, height: 100 });
  await button(page, "Card").click();
  await set(page, "width", "120");
  expect(await size(frame)).toEqual({ width: 270, height: 100 });
  await button(page, "Duplicate").click();
  expect(await size(frame)).toEqual({ width: 400, height: 100 });
  await button(page, "Delete").click();
  expect(await size(frame)).toEqual({ width: 270, height: 100 });
  await button(page, "Strip").click();
  await page.getByLabel("Direction").selectOption("column");
  expect(await size(frame)).toEqual({ width: 160, height: 150 });
  await page.screenshot({ path: info.outputPath("hug.png") });
  await button(page, "Undo").click();
  expect(await size(frame)).toEqual({ width: 270, height: 100 });
});

test("hugged text grows its frame on inline edits and reverts in one undo", async ({ page }) => {
  const hug = { mode: "hug", min: null, max: null } as const;

  const label = {
    ...card,
    kind: "Text" as const,
    text: "Ink",
    fontSize: 22,
    widthSizing: hug,
    heightSizing: hug,
  };

  await open(page, {
    ...sheet,
    layers: [{ ...strip, widthSizing: hug, heightSizing: hug }, label],
  });
  const frame = page.locator('[data-id="strip"]');
  await page.evaluate(() => document.fonts.ready);
  const before = await size(frame);
  const text = page.locator('[data-id="card"]');
  await text.dblclick();
  const input = page.getByLabel("Edit on canvas");
  await expect(input).toBeVisible();
  await input.fill("Ink and graphite\nDecember");
  await input.press("Escape");
  const after = await size(frame);
  expect(after.width).toBeGreaterThan(before.width);
  expect(after.height).toBeGreaterThan(before.height);
  await button(page, "Undo").click();
  expect(await size(frame)).toEqual(before);
});

test("a fill layer keeps its rendered size when leaving flow", async ({ page }) => {
  const fill = { mode: "fill", min: null, max: null } as const;
  await open(page, {
    ...sheet,
    layers: [strip, { ...card, widthSizing: fill, heightSizing: fill }, tab],
  });
  const item = page.locator('[data-id="card"]');
  const before = await item.boundingBox();
  expect(before).toMatchObject({ width: 250, height: 120 });
  await button(page, "Card").click();
  await page.getByLabel("Position", { exact: true }).selectOption("absolute");
  expect(await item.boundingBox()).toEqual(before);
  await button(page, "Undo").click();
  expect(await item.boundingBox()).toEqual(before);
});

test("fit uses rendered dimensions when a stack hugs large children", async ({ page }) => {
  const hug = { mode: "hug", min: null, max: null } as const;
  await open(page, {
    ...sheet,
    layers: [{ ...strip, widthSizing: hug }, { ...card, width: 1800 }, tab],
  });
  await page.keyboard.press("Shift+1");
  const frame = await page.locator('[data-id="strip"]').boundingBox();
  const stage = await page.locator("main").boundingBox();

  if (frame === null || stage === null) throw new Error("Expected a visible frame and canvas");
  expect(frame.x).toBeGreaterThan(stage.x);
  expect(frame.x + frame.width).toBeLessThan(stage.x + stage.width);
});

test("manual resize starts at the rendered width and keeps vertical fill", async ({ page }) => {
  const fill = { mode: "fill", min: null, max: null } as const;
  await open(page, {
    ...sheet,
    layers: [strip, { ...card, widthSizing: fill, heightSizing: fill }, tab],
  });
  await button(page, "Card").click();
  const layer = page.locator('[data-id="card"]');
  await page.locator('[data-resize="card"][data-handle="se"]').hover();
  const box = await layer.boundingBox();

  if (box === null) throw new Error("Missing card");
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 50, box.y + box.height, { steps: 6 });
  await page.mouse.up();
  expect(await size(layer)).toEqual({ width: 200, height: 120 });
  await button(page, "Strip").click();
  await set(page, "height", "200");
  expect(await size(layer)).toEqual({ width: 200, height: 160 });
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  expect(await size(layer)).toEqual({ width: 250, height: 120 });
});

test("keyboard resize starts at rendered fill, respects limits and leaves untouched axes responsive", async ({
  page,
}) => {
  const fill = { mode: "fill", min: null, max: null } as const;
  await open(page, {
    ...sheet,
    layers: [strip, { ...card, widthSizing: { ...fill, min: 247 }, heightSizing: fill }, tab],
  });
  const left = page.locator('[data-id="card"]');
  await button(page, "Card").click();
  expect(await size(left)).toEqual({ width: 250, height: 120 });
  // The card is in a row, so the arrow moves it one place and adds its own undo step.
  await page.keyboard.press("ArrowRight");
  expect(await size(left)).toEqual({ width: 250, height: 120 });
  await page.keyboard.press("Control+Shift+ArrowLeft");
  expect(await size(left)).toEqual({ width: 247, height: 120 });
  await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");
  await expect(page.getByLabel("Height sizing")).toHaveValue("fill");
  await page.keyboard.press("Control+ArrowLeft");
  await page.keyboard.press("Control+z");
  expect(await size(left)).toEqual({ width: 250, height: 120 });
  await button(page, "Card").click();
  await expect(page.getByLabel("Width sizing")).toHaveValue("fill");
  await page.keyboard.press("Control+z");
  await expect(left).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(left).toHaveCount(0);
});
