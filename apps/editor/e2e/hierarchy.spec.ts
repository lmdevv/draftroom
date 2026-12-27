import { expect, test, type Locator, type Page } from "@playwright/test";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { zoomBy } from "./zoom.ts";

const left = {
  ...newLayer(LayerId.make("left"), "Frame", { x: 0, y: 0, width: 260, height: 260 }),
  name: "Source",
  overflow: "visible" as const,
};

const right = {
  ...left,
  id: LayerId.make("right"),
  x: 350,
  name: "Target",
  layout: { direction: "row", gap: 12, padding: 14, align: "start", justify: "start" } as const,
};

const first = {
  ...newLayer(LayerId.make("first"), "Rectangle", { x: 22, y: 30, width: 50, height: 36 }, left.id),
  name: "Badge",
  fill: "#f76539",
  pins: { horizontal: "end", vertical: "start" } as const,
};

const second = {
  ...newLayer(LayerId.make("second"), "Ellipse", { x: 98, y: 117, width: 70, height: 62 }, left.id),
  name: "Circle",
};

const third = {
  ...first,
  id: LayerId.make("third"),
  name: "Tile",
  parent: right.id,
  pins: null,
  fill: "#56b3a6",
};

const doc: Sheet = { version: 1, name: "Tree study", layers: [left, first, second, right, third] };

async function open(page: Page, sheet: Sheet = doc) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "tree.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(page.locator('[data-id="left"]')).toBeVisible();
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function bounds(node: Locator) {
  const box = await node.boundingBox();

  if (box === null) throw new Error("Expected visible layer");

  return box;
}

test("drag a free-frame layer with edge pins into a stack flow and out to the canvas at 125% zoom", async ({
  page,
}, info) => {
  await open(page);
  await zoomBy(page, 1.25);
  const badge = page.locator('[data-id="first"]');
  const target = page.locator('[data-id="right"]');
  const initial = await bounds(badge);
  const tile = await bounds(page.locator('[data-id="third"]'));
  const destination = await bounds(target);

  const x = destination.x + 115,
    y = destination.y + 165;

  // Grab the middle, clear of the edges that resize a selected layer.
  const grip = { x: initial.width / 2, y: initial.height / 2 };
  await page.mouse.move(initial.x + grip.x, initial.y + grip.y);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 8 });
  await expect(target).toHaveAttribute("data-drop-target", "true");
  await expect(page.locator('[data-id="third"]')).toHaveAttribute("data-insertion", "row-end");
  await page.screenshot({ path: info.outputPath("drop.png") });
  await page.mouse.up();
  await expect(target.locator('[data-id="first"]')).toHaveCount(1);
  await expect(page.getByLabel("Position", { exact: true })).toHaveValue("flow");
  const joined = await bounds(badge);
  expect(joined.x).toBeCloseTo(tile.x + tile.width + 12 * 1.25, 1);
  expect(joined.y).toBeCloseTo(tile.y, 1);
  expect(await bounds(page.locator('[data-id="third"]'))).toEqual(tile);
  await page.mouse.move(joined.x + joined.width / 2, joined.y + joined.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y - 260, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.camera > [data-id="first"]')).toHaveCount(1);
  await button(page, "Undo").click();
  await expect(target.locator('[data-id="first"]')).toHaveCount(1);
  await button(page, "Undo").click();
  expect(await bounds(badge)).toEqual(initial);
  await button(page, "Redo").click();
  await page.reload();
  await expect(target.locator('[data-id="first"]')).toHaveCount(1);
});

test("group freeform siblings, rotate and ungroup without shifting children", async ({
  page,
}, info) => {
  await open(page);
  const badge = page.locator('[data-id="first"]');
  const circle = page.locator('[data-id="second"]');
  const before = await bounds(badge);
  await badge.click();
  await circle.click({ modifiers: ["Shift"] });
  await page.keyboard.press("Control+g");
  const group = page.locator("[data-group=true]");
  await expect(group.locator("[data-id]")).toHaveCount(2);
  expect(await bounds(badge)).toEqual(before);
  const rotation = page.getByLabel("rotation", { exact: true });
  await rotation.fill("30");
  await rotation.press("Enter");
  const turned = await bounds(badge);
  const other = await bounds(circle);
  await page.screenshot({ path: info.outputPath("group.png") });
  await button(page, "Ungroup").click();
  await expect(group).toHaveCount(0);
  const after = await bounds(badge);
  const next = await bounds(circle);
  expect(after.x).toBeCloseTo(turned.x, 1);
  expect(after.y).toBeCloseTo(turned.y, 1);
  expect(next.x).toBeCloseTo(other.x, 1);
  expect(next.y).toBeCloseTo(other.y, 1);
  await button(page, "Undo").click();
  await group.click({ position: { x: 70, y: 65 } });
  await page.keyboard.press("Delete");
  await expect(badge).toHaveCount(0);
  await expect(circle).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(group.locator("[data-id]")).toHaveCount(2);
});

test("moving from a rotated scroll frame in Layers preserves screen geometry", async ({ page }) => {
  const source = { ...left, rotation: 15, overflow: "scroll" as const };
  await open(page, {
    ...doc,
    layers: [
      source,
      { ...first, y: 140 },
      { ...second, y: 370 },
      { ...left, id: right.id, x: right.x, name: right.name, rotation: -10 },
      third,
    ],
  });
  const scroller = page.locator('[data-id="left"] > .contents');
  await scroller.evaluate((element) => {
    element.scrollTop = 60;
  });
  const badge = page.locator('[data-id="first"]');
  const before = await bounds(badge);
  await button(page, "Badge").dragTo(button(page, "Target"));
  await expect(page.locator('[data-id="right"] [data-id="first"]')).toHaveCount(1);
  const after = await bounds(badge);
  expect(after.x).toBeCloseTo(before.x, 1);
  expect(after.y).toBeCloseTo(before.y, 1);
  expect(after.width).toBeCloseTo(before.width, 1);
  expect(after.height).toBeCloseTo(before.height, 1);
});

test("Layers rejects cyclic and locked moves and can lift a child to the canvas", async ({
  page,
}, info) => {
  const nested = { ...left, parent: left.id, id: LayerId.make("nested"), name: "Nested" };
  await open(page, {
    ...doc,
    layers: [left, nested, { ...first, parent: nested.id }, { ...right, locked: true }, third],
  });
  const badge = page.locator('[data-id="first"]');
  const before = await bounds(badge);
  await button(page, "Source").dragTo(button(page, "Nested"));
  await button(page, "Badge").dragTo(button(page, "Target"));
  await expect(
    page.locator('.camera > [data-id="left"] [data-id="nested"] [data-id="first"]'),
  ).toHaveCount(1);
  await expect(button(page, "Tile")).toHaveAttribute("draggable", "false");
  await button(page, "Badge").hover();
  await page.mouse.down();
  await page.mouse.move(120, 400, { steps: 6 });
  const drop = page.getByTestId("drop-root");
  await drop.hover();
  await expect(drop).toHaveAttribute("data-drop-target", "true");
  await page.screenshot({ path: info.outputPath("tree.png") });
  await page.mouse.up();
  await expect(page.locator('.camera > [data-id="first"]')).toHaveCount(1);
  expect(await bounds(badge)).toEqual(before);
  await expect(drop).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(page.locator('[data-id="nested"] [data-id="first"]')).toHaveCount(1);
});

test("Layers lists back to front, so dropping below a sibling brings the whole branch forward", async ({
  page,
}) => {
  await open(page);
  const source = button(page, "Source");
  const tileRow = page.locator(".row").filter({ has: button(page, "Tile") });
  const rows = page.locator("[data-row]");
  await expect(rows.first()).toHaveAttribute("data-row", "left");
  const height = (await tileRow.boundingBox())?.height ?? 0;
  // Left of Tile's icon on its bottom gap targets root depth after Target.
  await source.dragTo(tileRow, { targetPosition: { x: 8, y: height - 2 } });
  await expect(rows.first()).not.toHaveAttribute("data-row", "left");
  const roots = page.locator(".camera > [data-id]");
  await expect(roots.last()).toHaveAttribute("data-id", "left");
  await expect(roots.last().locator("[data-id]")).toHaveCount(2);
  await expect(roots).toHaveCount(2);
  await button(page, "Undo").click();
  await expect(roots.first()).toHaveAttribute("data-id", "left");
  await expect(roots).toHaveCount(2);
});

test("Command or Ctrl with Backspace ungroups without deleting layers or intercepting text edits", async ({
  page,
}, info) => {
  await open(page);
  const badge = page.locator('[data-id="first"]');
  const circle = page.locator('[data-id="second"]');
  await badge.click();
  await circle.click({ modifiers: ["Shift"] });
  await page.keyboard.press("Control+g");
  const group = page.locator("[data-group=true]");
  await expect(group).toHaveCount(1);
  const rotation = page.getByLabel("rotation", { exact: true });
  await rotation.fill("23");
  await rotation.press("Enter");
  const label = page.getByLabel("Layer name", { exact: true });
  await label.fill("Two words");
  await label.press(process.platform === "darwin" ? "Meta+Backspace" : "Control+Backspace");
  await expect(group).toHaveCount(1);
  await expect(label).toHaveValue(process.platform === "darwin" ? "" : "Two ");
  await label.press("Escape");
  const before = await bounds(badge);
  await page.keyboard.press("Meta+Backspace");
  await expect(group).toHaveCount(0);
  expect((await bounds(badge)).x).toBeCloseTo(before.x, 1);
  expect((await bounds(badge)).y).toBeCloseTo(before.y, 1);
  await expect(button(page, "Badge")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Circle")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("keys-ungroup.png") });
  await button(page, "Undo").click();
  await expect(group.locator("[data-id]")).toHaveCount(2);
  await button(page, "Group").first().click();
  await page.keyboard.press("Control+Backspace");
  await expect(group).toHaveCount(0);
  await badge.click();
  await page.keyboard.press("Control+Backspace");
  await expect(badge).toBeVisible();
  await button(page, "Undo").click();
  await expect(group.locator("[data-id]")).toHaveCount(2);
  await button(page, "Group").first().click();
  await page.keyboard.press("Control+Shift+g");
  await expect(group).toHaveCount(0);
  await expect(button(page, "Circle")).toHaveAttribute("aria-pressed", "true");
});
