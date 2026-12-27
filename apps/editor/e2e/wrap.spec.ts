import { expect, test, type Locator, type Page } from "@playwright/test";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { zoomBy } from "./zoom.ts";

const sheetFrame = {
  ...newLayer(LayerId.make("canvas"), "Frame", { x: 0, y: 0, width: 480, height: 375 }),
  name: "Canvas sheet",
  fill: "#f5eddc",
};

const row = { direction: "row", align: "center", justify: "start", gap: 12, padding: 12 } as const;

const green = {
  ...newLayer(
    LayerId.make("green"),
    "Frame",
    { x: 30, y: 32, width: 132, height: 75 },
    sheetFrame.id,
  ),
  name: "Green card",
  fill: "#206453",
  layout: row,
  radius: 12,
};

const blue = { ...green, id: LayerId.make("blue"), name: "Blue card", fill: "#4243bd", x: 190 };

const star = {
  ...newLayer(LayerId.make("star"), "Ellipse", { x: 0, y: 0, width: 40, height: 40 }, green.id),
  fill: "#feab55",
  name: "Orange disc",
};

const moon = {
  ...star,
  id: LayerId.make("moon"),
  parent: blue.id,
  fill: "#a0efe7",
  name: "Mint disc",
};

const stripe = {
  ...newLayer(
    LayerId.make("stripe"),
    "Rectangle",
    { x: 30, y: 300, width: 270, height: 14 },
    sheetFrame.id,
  ),
  fill: "#ea5038",
  name: "Stripe",
};

const poster: Sheet = {
  version: 1,
  name: "Two cards",
  layers: [sheetFrame, green, star, blue, moon, stripe],
};

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function node(page: Page, id: string) {
  return page.locator('[data-id="' + id + '"]');
}

async function bounds(object: Locator) {
  const rect = await object.boundingBox();

  if (rect === null) throw new Error("Expected visible content");

  return rect;
}

async function open(page: Page, sheet: Sheet = poster) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "cards.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(node(page, "canvas")).toBeVisible();
}

async function selectCards(page: Page) {
  await button(page, "Blue card").click();
  await button(page, "Green card").click({ modifiers: ["ControlOrMeta"] });
}

async function set(page: Page, label: string, value: string) {
  const field = page.getByLabel(label, { exact: true });
  await field.fill(value);
  await field.press("Enter");
}

test("wrap existing stacks in document order, then change direction, gap and undo", async ({
  page,
}, info) => {
  await open(page);
  await selectCards(page);
  const before = await bounds(node(page, "star"));
  const other = await bounds(node(page, "moon"));
  await page.keyboard.press("Shift+a");
  const wrap = page.locator('[data-name="Frame"]');
  await expect(wrap).toHaveCount(1);
  await expect(wrap.locator(":scope > .contents > .object").first()).toHaveAttribute(
    "data-id",
    "green",
  );
  await expect(wrap.locator('[data-id="blue"] [data-id="moon"]')).toHaveCount(1);
  await expect(wrap).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect(await bounds(node(page, "star"))).toEqual(before);
  expect(await bounds(node(page, "moon"))).toEqual(other);
  await expect(page.getByLabel("Gap", { exact: true })).toHaveValue("28");
  await button(page, "Undo").click();
  await expect(wrap).toHaveCount(0);
  expect(await bounds(node(page, "moon"))).toEqual(other);
  await button(page, "Redo").click();
  await page.locator(".left").getByRole("button", { name: "Frame", exact: true }).click();
  await page.getByLabel("Direction").selectOption("column");
  await set(page, "Gap", "16");
  expect(await bounds(node(page, "moon"))).toMatchObject({ x: before.x, y: before.y + 91 });
  expect(await bounds(wrap)).toMatchObject({ width: 132, height: 166 });
  await page.screenshot({ path: info.outputPath("wrapped.png") });
  await page.reload();
  await expect(wrap).toHaveCount(1);
  await page.locator(".left").getByRole("button", { name: "Frame", exact: true }).click();
  await page.keyboard.press("Alt+Shift+a");
  await expect(page.getByLabel("Direction")).toHaveValue("free");
  expect(await bounds(node(page, "moon"))).toMatchObject({ x: before.x, y: before.y + 91 });
  expect(await bounds(wrap)).toMatchObject({ width: 132, height: 166 });
  await button(page, "Undo").click();
  await expect(wrap.locator(":scope > .contents")).toHaveAttribute("data-layout", "column");
});

test("wrap a rotated pair in a transparent frame at zoom and toggle its fill", async ({
  page,
}, info) => {
  await open(page, {
    ...poster,
    layers: [
      sheetFrame,
      { ...green, rotation: 25 },
      star,
      { ...blue, rotation: -10 },
      moon,
      stripe,
    ],
  });
  await zoomBy(page, 1.25);
  await selectCards(page);
  const before = await bounds(node(page, "star"));
  const other = await bounds(node(page, "moon"));
  await button(page, "Wrap in frame").click();
  const frame = page.locator('[data-name="Frame"]');
  await expect(frame.locator('[data-kind="Frame"]')).toHaveCount(2);
  const after = await bounds(node(page, "star"));
  const next = await bounds(node(page, "moon"));
  expect(after.x).toBeCloseTo(before.x, 1);
  expect(after.y).toBeCloseTo(before.y, 1);
  expect(next.x).toBeCloseTo(other.x, 1);
  expect(next.y).toBeCloseTo(other.y, 1);
  const fill = button(page, "Show fill");
  await expect(fill).toHaveAttribute("aria-pressed", "false");
  await fill.click();
  await expect(frame).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.screenshot({ path: info.outputPath("wrap-frame.png") });
  await button(page, "Undo").click();
  await expect(frame).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await button(page, "Undo").click();
  await expect(frame).toHaveCount(0);
  expect(await bounds(node(page, "star"))).toEqual(before);
});

test("wrap and remove flex in an existing column without shifting siblings", async ({ page }) => {
  await open(page, {
    ...poster,
    layers: [
      { ...sheetFrame, layout: { ...row, direction: "column", gap: 15 } },
      green,
      star,
      blue,
      moon,
      stripe,
    ],
  });
  await selectCards(page);
  const before = await bounds(node(page, "moon"));
  const outside = await bounds(node(page, "stripe"));
  await button(page, "Wrap in flex").click();
  await expect(page.getByLabel("Direction")).toHaveValue("column");
  await expect(page.getByLabel("Gap", { exact: true })).toHaveValue("15");
  expect(await bounds(node(page, "moon"))).toEqual(before);
  expect(await bounds(node(page, "stripe"))).toEqual(outside);
  await button(page, "Remove flex").click();
  expect(await bounds(node(page, "moon"))).toEqual(before);
  expect(await bounds(node(page, "stripe"))).toEqual(outside);
  await page.reload();
  await expect(node(page, "moon")).toHaveCount(1);
  expect(await bounds(node(page, "moon"))).toEqual(before);
});

test("remove flex preserves fractional offsets and stretched sizes", async ({ page }) => {
  const fill = { mode: "fill", min: null, max: null } as const;
  await open(page, {
    ...poster,
    layers: [
      { ...sheetFrame, height: 376, layout: row },
      { ...green, widthSizing: fill },
      star,
      blue,
      moon,
    ],
  });
  const before = await bounds(node(page, "green"));
  const other = await bounds(node(page, "moon"));
  await button(page, "Canvas sheet").click();
  await page.keyboard.press("Alt+Shift+a");
  await expect(page.getByLabel("Direction")).toHaveValue("free");
  expect(await bounds(node(page, "green"))).toEqual(before);
  expect(await bounds(node(page, "moon"))).toEqual(other);
});

test("a single layer can be wrapped and mixed parent selections are left alone", async ({
  page,
}) => {
  await open(page);
  await button(page, "Stripe").click();
  await button(page, "Mint disc").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Shift+f");
  const wrap = page.locator('[data-name="Frame"]');
  await expect(wrap).toHaveCount(0);
  await expect(button(page, "Wrap in frame")).toHaveCount(0);
  await button(page, "Stripe").click();
  const before = await bounds(node(page, "stripe"));
  await page.keyboard.press("Control+Alt+g");
  await expect(wrap.locator('[data-id="stripe"]')).toHaveCount(1);
  expect(await bounds(node(page, "stripe"))).toEqual(before);
});

test("removing flex on a rotated, zoomed and scrolled stack preserves its visible child", async ({
  page,
}) => {
  await open(page, {
    ...poster,
    layers: [
      { ...sheetFrame, rotation: 12, width: 231, height: 210, overflow: "scroll", layout: row },
      green,
      star,
      blue,
      moon,
      stripe,
    ],
  });
  await zoomBy(page, 1.25);
  const viewport = node(page, "canvas").locator(":scope > .contents");
  await viewport.evaluate((element) => {
    element.scrollLeft = 95;
  });
  const before = await bounds(node(page, "moon"));
  await button(page, "Canvas sheet").click();
  await button(page, "Remove flex").click();
  expect(await viewport.evaluate((element) => element.scrollLeft)).toBe(95);
  const after = await bounds(node(page, "moon"));
  expect(after.x).toBeCloseTo(before.x, 1);
  expect(after.y).toBeCloseTo(before.y, 1);
});

// Gap, padding, size and alignment were read from Paper on 2026-12-26 for a 300 by 200 frame.
const flows = [
  { name: "no children", boxes: [], direction: "row", gap: 16, size: [300, 200], at: [] },
  {
    name: "a row in reverse order",
    boxes: [
      [120, 20, 80, 40],
      [20, 20, 50, 40],
    ],
    direction: "row",
    gap: 50,
    size: [220, 80],
    at: [
      [20, 20],
      [120, 20],
    ],
  },
  {
    name: "a centered row",
    boxes: [
      [20, 20, 50, 80],
      [90, 40, 50, 40],
    ],
    direction: "row",
    gap: 20,
    size: [160, 120],
    at: [
      [20, 20],
      [90, 40],
    ],
  },
  {
    name: "a column aligned to the end",
    boxes: [
      [20, 20, 100, 40],
      [70, 80, 50, 40],
    ],
    direction: "column",
    gap: 20,
    size: [140, 140],
    at: [
      [20, 20],
      [70, 80],
    ],
  },
  {
    name: "a diagonal with equal room",
    boxes: [
      [20, 20, 50, 40],
      [120, 110, 50, 40],
    ],
    direction: "column",
    gap: 50,
    size: [90, 170],
    at: [
      [20, 20],
      [20, 110],
    ],
  },
  {
    name: "one child",
    boxes: [[20, 30, 50, 40]],
    direction: "column",
    gap: 30,
    size: [90, 100],
    at: [[20, 30]],
  },
] as const;

for (const flow of flows)
  test("adds flex to a frame itself with " + flow.name, async ({ page }) => {
    const board = {
      ...newLayer(LayerId.make("canvas"), "Frame", { x: 0, y: 0, width: 300, height: 200 }),
      name: "Board",
    };

    const children = flow.boxes.map(([x, y, width, height], index) =>
      newLayer(
        LayerId.make("item-" + String(index)),
        "Rectangle",
        { x, y, width, height },
        board.id,
      ),
    );

    await open(page, { ...poster, layers: [board, ...children] });
    await button(page, "Actual size").click();
    await button(page, "Board").click();
    await page.keyboard.press("Shift+a");
    await expect(page.getByLabel("Direction")).toHaveValue(flow.direction);
    await expect(page.getByLabel("Gap", { exact: true })).toHaveValue(String(flow.gap));
    await expect(page.locator(".camera [data-id]")).toHaveCount(children.length + 1);
    const frame = await bounds(node(page, "canvas"));
    expect([frame.width, frame.height]).toEqual(flow.size);

    const at = await node(page, "canvas")
      .locator('[data-kind="Rectangle"]')
      .evaluateAll((items) =>
        items.map((item) => {
          const box = item.getBoundingClientRect();

          return [box.x, box.y];
        }),
      );

    expect(at.map(([x = 0, y = 0]) => [x - frame.x, y - frame.y])).toEqual(flow.at);

    // A frame that already flows is wrapped.
    await page.keyboard.press("Shift+a");
    await expect(page.locator(".camera [data-id]")).toHaveCount(children.length + 2);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    expect(await bounds(node(page, "canvas"))).toMatchObject({ width: 300, height: 200 });
  });
