import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect } from "effect";
import { LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { zoomBy } from "./zoom.ts";
import { savedText } from "./menu.ts";

const rowFrame: Layer = {
  ...newLayer(LayerId.make("row"), "Frame", { x: 40, y: 60, width: 340, height: 150 }),
  name: "Row",
  fill: "#ffffff",
  layout: { direction: "row", gap: 16, padding: 20, align: "center", justify: "start" },
};

const itemA: Layer = {
  ...newLayer(
    LayerId.make("item-a"),
    "Rectangle",
    { x: 0, y: 0, width: 70, height: 80 },
    rowFrame.id,
  ),
  name: "Item A",
  fill: "#6346ed",
  radius: 8,
};

const itemB: Layer = {
  ...newLayer(
    LayerId.make("item-b"),
    "Rectangle",
    { x: 0, y: 0, width: 70, height: 80 },
    rowFrame.id,
  ),
  name: "Item B",
  fill: "#0ea5e9",
  radius: 8,
};

const itemC: Layer = {
  ...newLayer(
    LayerId.make("item-c"),
    "Rectangle",
    { x: 0, y: 0, width: 70, height: 80 },
    rowFrame.id,
  ),
  name: "Item C",
  fill: "#10b981",
  radius: 8,
};

const rotatedFlipped: Layer = {
  ...newLayer(LayerId.make("rf"), "Frame", { x: 460, y: 80, width: 220, height: 130 }),
  name: "Rotated Flipped",
  fill: "#fef3c7",
  rotation: 90,
  flipX: true,
  layout: { direction: "row", gap: 12, padding: 16, align: "center", justify: "start" },
};

const rfA: Layer = {
  ...newLayer(
    LayerId.make("rf-a"),
    "Rectangle",
    { x: 0, y: 0, width: 64, height: 64 },
    rotatedFlipped.id,
  ),
  name: "RF A",
  fill: "#ef4444",
};

const rfB: Layer = {
  ...newLayer(
    LayerId.make("rf-b"),
    "Rectangle",
    { x: 0, y: 0, width: 64, height: 64 },
    rotatedFlipped.id,
  ),
  name: "RF B",
  fill: "#f59e0b",
};

const fixture: Sheet = {
  version: 1,
  name: "Spacing Handles Fixture",
  layers: [rowFrame, itemA, itemB, itemC, rotatedFlipped, rfA, rfB],
};

async function openSheet(page: Page) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "spacing-handles.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await expect(page.getByRole("button", { name: "Row", exact: true })).toBeVisible();
}

async function centerOf(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) throw new Error("Missing bounding box");

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function savedLayer(page: Page, id: LayerId) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing document");

  const design = await Effect.runPromise(readDesign(raw));

  return design.pages[0].layers.find((layer) => layer.id === id);
}

test("drags gap and padding handles with live reflow, readout, Escape cancel, one undo step, zoom, rotation, flip, and unobstructed child clicks", async ({
  page,
}, info) => {
  await openSheet(page);

  await page.getByRole("button", { name: "Row", exact: true }).click();

  // Four padding handles and two gap handles appear for the 3-child flex row.
  await expect(page.locator('[data-spacing-handle="padding-top"]')).toHaveCount(1);
  await expect(page.locator('[data-spacing-handle="padding-right"]')).toHaveCount(1);
  await expect(page.locator('[data-spacing-handle="padding-bottom"]')).toHaveCount(1);
  await expect(page.locator('[data-spacing-handle="padding-left"]')).toHaveCount(1);
  await expect(page.locator('[data-spacing-handle="gap"]')).toHaveCount(2);

  // Clicking a child directly selects the child (handles do NOT block selecting children).
  const itemBCenter = await centerOf(page.locator('[data-id="item-b"]'));
  await page.mouse.click(itemBCenter.x, itemBCenter.y);
  await expect(page.locator('.item[aria-pressed="true"]')).toHaveText(["Item B"]);

  // Reselect Row and drag the first gap handle: shows readout, reflows live, Escape cancels without history.
  await page.getByRole("button", { name: "Row", exact: true }).click();
  const beforeItemB = await page.locator('[data-id="item-b"]').boundingBox();

  if (beforeItemB === null) throw new Error("Missing Item B box");

  const gapHandle = page.locator('[data-spacing-handle="gap"]').first();
  const gapStart = await centerOf(gapHandle);
  await page.mouse.move(gapStart.x, gapStart.y);
  await page.mouse.down();
  await page.mouse.move(gapStart.x + 12, gapStart.y, { steps: 4 });

  await expect(page.getByTestId("spacing-reading")).toHaveText("Gap · 40px");
  const previewItemB = await page.locator('[data-id="item-b"]').boundingBox();

  if (previewItemB === null) throw new Error("Missing preview Item B box");
  expect(previewItemB.x).toBeCloseTo(beforeItemB.x + 24, 0);
  await page.screenshot({ path: info.outputPath("spacing-gap-dragging.png") });

  // Escape cancels live preview with zero history entries.
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.getByTestId("spacing-reading")).toHaveCount(0);
  const cancelledItemB = await page.locator('[data-id="item-b"]').boundingBox();
  expect(cancelledItemB?.x).toBeCloseTo(beforeItemB.x, 0);

  // Drag gap handle again and commit on mouse up -> ONE undo step.
  await page.mouse.move(gapStart.x, gapStart.y);
  await page.mouse.down();
  await page.mouse.move(gapStart.x + 10, gapStart.y, { steps: 4 });
  await page.mouse.up();
  expect((await savedLayer(page, rowFrame.id))?.layout?.gap).toBe(36);

  await page.keyboard.press("Control+z");
  expect((await savedLayer(page, rowFrame.id))?.layout?.gap).toBe(16);

  // Zoom in (125%) and drag left padding handle -> scales accurately with zoom and edits left edge independently.
  await zoomBy(page, 1.25);
  await page.getByRole("button", { name: "Row", exact: true }).click();
  const padLeft = page.locator('[data-spacing-handle="padding-left"]');
  const padStart = await centerOf(padLeft);
  await page.mouse.move(padStart.x, padStart.y);
  await page.mouse.down();
  await page.mouse.move(padStart.x + 12.5, padStart.y, { steps: 4 });
  await expect(page.getByTestId("spacing-reading")).toHaveText("Left padding · 40px");
  await page.mouse.up();

  const afterPad = await savedLayer(page, rowFrame.id);
  expect(afterPad?.layout?.paddingSides?.left).toBe(40);
  expect(afterPad?.layout?.padding).toBe(20);
  await page.keyboard.press("Control+z");
  expect((await savedLayer(page, rowFrame.id))?.layout?.paddingSides).toBeUndefined();

  // Works on rotated + flipped flex frame (rotation: 90, flipX: true => local +x points UP in world space).
  await page.getByRole("button", { name: "Actual size", exact: true }).click();
  await page.getByRole("button", { name: "Rotated Flipped", exact: true }).click();
  const rfGap = page.locator('[data-spacing-handle="gap"]').first();
  await expect(rfGap).toBeVisible();
  const rfStart = await centerOf(rfGap);
  await page.mouse.move(rfStart.x, rfStart.y);
  await page.mouse.down();
  await page.mouse.move(rfStart.x, rfStart.y - 9, { steps: 4 });
  await expect(page.getByTestId("spacing-reading")).toHaveText("Gap · 30px");
  await page.screenshot({ path: info.outputPath("spacing-rotated-flipped.png") });
  await page.mouse.up();
  expect((await savedLayer(page, rotatedFlipped.id))?.layout?.gap).toBe(30);
});

test("the handle and the field show and write the same gap where children overlap", async ({
  page,
}) => {
  await openSheet(page);
  await page.getByRole("button", { name: "Row", exact: true }).click();
  const field = page.getByLabel("Gap", { exact: true });
  await field.fill("-20");
  await field.press("Enter");
  await expect(field).toHaveValue("-20");
  const handle = page.locator('[data-spacing-handle="gap"]').first();
  await expect(handle).toHaveAttribute("title", "Gap · -20px");
  const start = await centerOf(handle);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 4, start.y, { steps: 4 });
  await expect(page.getByTestId("spacing-reading")).toHaveText("Gap · -12px");
  await page.mouse.up();
  await expect(field).toHaveValue("-12");
  expect((await savedLayer(page, rowFrame.id))?.layout?.gap).toBe(-12);
  expect((await savedLayer(page, itemC.id))?.otherStyles).toBeUndefined();

  await page.keyboard.press("Control+z");
  await expect(field).toHaveValue("-20");
  const again = await centerOf(handle);
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await page.mouse.move(again.x + 14, again.y, { steps: 4 });
  await page.mouse.up();
  await expect(field).toHaveValue("8");

  // From a gap above zero, the same drag goes below it.
  const third = await centerOf(handle);
  await page.mouse.move(third.x, third.y);
  await page.mouse.down();
  await page.mouse.move(third.x - 10, third.y, { steps: 4 });
  await expect(page.getByTestId("spacing-reading")).toHaveText("Gap · -12px");
  await page.mouse.up();
  await expect(field).toHaveValue("-12");
  await field.press("ArrowDown");
  await expect(field).toHaveValue("-13");
});
