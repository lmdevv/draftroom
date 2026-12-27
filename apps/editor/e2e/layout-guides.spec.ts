import { buffer } from "node:stream/consumers";
import { LayerId, newLayer, type Sheet, type LayoutGuide } from "@draftroom/core";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const deck = {
  ...newLayer(LayerId.make("deck"), "Frame", { x: 0, y: 0, width: 540, height: 360 }),
  name: "Deck",
};

const tab = {
  ...newLayer(LayerId.make("tab"), "Rectangle", { x: 60, y: 60, width: 40, height: 40 }, deck.id),
  name: "Tab",
  fill: "#0e716b",
};

const columns: LayoutGuide = {
  kind: "columns",
  count: 4,
  margin: 30,
  gap: 20,
  color: "#cb3450",
  opacity: 0.25,
  visible: true,
};

const grid: LayoutGuide = { kind: "grid", size: 40, color: "#2550c1", opacity: 0.5, visible: true };

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const overlay = (page: Page, name = "Deck") =>
  page.getByRole("img", { name: "Layout guides for " + name, exact: true });

const set = (page: Page, index: number) =>
  page.getByRole("group", { name: "Layout guide " + String(index), exact: true });

async function open(page: Page, layers: Sheet["layers"] = [deck, tab]) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "deck.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Deck", layers })),
  });
  await button(page, "Deck").click();
  await page.evaluate(() => document.fonts.ready);
}

async function edit(field: Locator, value: string) {
  await field.fill(value);
  await field.press("Enter");
}

async function bounds(element: Locator) {
  const rect = await element.boundingBox();

  if (!rect) throw new Error("Expected visible element");

  return rect;
}

test("guide settings survive undo, redo and reload independently of the view switch", async ({
  page,
}, info) => {
  await open(page);
  const add = button(page, "Add layout guide");
  const show = button(page, "Show layout guides");
  await page.keyboard.press("Shift+g");
  await expect(show).toHaveAttribute("aria-pressed", "false");
  await add.click();
  await expect(show).toHaveAttribute("aria-pressed", "true");
  const first = set(page, 1);
  await expect(first.getByLabel("Type")).toHaveValue("grid");
  await expect(first.getByLabel("Size")).toHaveValue("8");
  await expect(first.getByLabel("Tint %")).toHaveValue("10");
  await first.getByLabel("Type").selectOption("columns");
  await expect(first.getByLabel("Count")).toHaveValue("12");
  await expect(first.getByLabel("Margin")).toHaveValue("0");
  await expect(first.getByLabel("Gutter")).toHaveValue("8");
  await edit(first.getByLabel("Count"), "3");
  await edit(first.getByLabel("Margin"), "30");
  await edit(first.getByLabel("Gutter"), "15");
  await edit(first.getByLabel("Tint %"), "25");
  await edit(first.getByLabel("Guide hex"), "cb3450");
  await first.getByLabel("Guide hex").press("Shift+g");
  await expect(show).toHaveAttribute("aria-pressed", "true");
  await first.getByLabel("Guide hex").press("Escape");
  await add.click();
  await expect(set(page, 2).getByLabel("Type")).toHaveValue("grid");
  await edit(set(page, 2).getByLabel("Size"), "24");
  await edit(set(page, 2).getByLabel("Guide hex"), "2550c1");
  await expect(overlay(page).locator("pattern")).toHaveAttribute("width", "24");
  await page.screenshot({ path: info.outputPath("deck-grid.png") });
  await first.getByRole("button", { name: "Show guide" }).click();
  await page.keyboard.press("Shift+g");
  await expect(overlay(page)).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(overlay(page)).toHaveCount(0);
  await button(page, "Deck").click();
  await show.click();
  await expect(overlay(page).locator("g")).toHaveCount(2);
  await button(page, "Redo").click();
  await expect(overlay(page).locator("g")).toHaveCount(1);
  await page.reload();
  await button(page, "Deck").click();
  await expect(first.getByLabel("Count")).toHaveValue("3");
  await expect(first.getByLabel("Guide hex")).toHaveValue("#cb3450");
  await expect(first.getByLabel("Tint %")).toHaveValue("25");
  await expect(first.getByRole("button", { name: "Show guide" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(overlay(page).locator("pattern")).toHaveAttribute("width", "24");
  await first.getByRole("button", { name: "Show guide" }).click();
  await set(page, 2).getByRole("button", { name: "Remove guide" }).click();
  const bands = overlay(page).locator("rect");
  await expect(bands).toHaveCount(3);
  expect((await bounds(bands.first())).width).toBeCloseTo(150);
  await edit(page.getByLabel("width", { exact: true }), "600");
  expect((await bounds(bands.first())).width).toBeCloseTo(170);
  await first.getByRole("button", { name: "Remove guide" }).click();
  await expect(overlay(page)).toHaveCount(0);
});

test("rows and columns follow the inner frame through pan and zoom", async ({ page }, info) => {
  const rows: LayoutGuide = { ...columns, kind: "rows", count: 3, color: "#245aa8" };
  await open(page, [
    { ...deck, border: { width: 10, color: "#122043" }, layoutGuides: [columns, rows] },
    tab,
  ]);
  const frame = page.locator('[data-id="deck"]');
  const before = await bounds(frame);
  await page.mouse.move(before.x + 80, before.y + 80);
  await page.mouse.wheel(38, 62);
  await expect.poll(async () => (await bounds(frame)).y).toBeLessThan(before.y);
  await zoomBy(page, 1.25);
  const after = await bounds(frame);
  const scale = after.width / deck.width;
  expect(scale).toBeCloseTo(1.25);
  const first = await bounds(overlay(page).locator("g").first().locator("rect").first());
  const last = await bounds(overlay(page).locator("g").last().locator("rect").last());
  expect(first.x - after.x).toBeCloseTo(40 * scale);
  expect(first.width).toBeCloseTo(100 * scale);
  expect(first.height).toBeCloseTo(340 * scale);
  expect(after.y + after.height - last.y - last.height).toBeCloseTo(40 * scale);
  expect(last.height).toBeCloseTo(80 * scale);
  await page.screenshot({ path: info.outputPath("deck-rows.png") });
  await page.keyboard.press("Shift+g");
  await expect(overlay(page)).toHaveCount(0);
  await expect(frame).toBeVisible();
});

test("nested guides track a rotated transparent frame and never intercept clicks", async ({
  page,
}, info) => {
  const inner = {
    ...deck,
    id: LayerId.make("inner"),
    parent: deck.id,
    name: "Insert",
    x: 120,
    y: 80,
    width: 300,
    height: 180,
    opacity: 0,
    rotation: 25,
    layoutGuides: [grid],
  };

  await open(page, [deck, inner]);
  const layer = page.locator('[data-id="inner"]');
  expect(await bounds(overlay(page, "Insert"))).toEqual(await bounds(layer));
  await page.screenshot({ path: info.outputPath("deck-rotate.png") });
  await layer.click({ modifiers: ["Control"] });
  await expect(page.getByLabel("rotation", { exact: true })).toHaveValue("25");
});

async function drag(page: Page, layer: Locator, dx: number, dy: number) {
  const rect = await bounds(layer);
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
}

test("only visible tracks snap free children, with gesture bypass and one undo", async ({
  page,
}, info) => {
  await open(page, [{ ...deck, layoutGuides: [columns, { ...grid, visible: false }] }, tab]);
  await button(page, "Tab").click();
  const node = page.locator('[data-id="tab"]');
  await drag(page, node, 93, 19);
  await expect(node).toHaveCSS("left", "155px");
  await expect(node).toHaveCSS("top", "79px");
  await page.screenshot({ path: info.outputPath("deck-snap.png") });
  await page.keyboard.down("Control");
  await expect(node).toHaveCSS("left", "153px");
  await page.keyboard.up("Control");
  await page.mouse.up();
  await expect(node).toHaveCSS("left", "155px");
  await button(page, "Undo").click();
  await expect(node).toHaveCSS("left", "60px");
  await page.keyboard.press("Shift+g");
  await button(page, "Tab").click();
  await drag(page, node, 93, 19);
  await page.mouse.up();
  await expect(node).toHaveCSS("left", "153px");
});

test("a grid snaps the active resize edge", async ({ page }) => {
  await open(page, [{ ...deck, layoutGuides: [grid] }, tab]);
  await button(page, "Tab").click();
  await drag(page, page.locator('[data-handle="e"]'), 58, 0);
  await page.mouse.up();
  await expect(page.locator('[data-id="tab"]')).toHaveCSS("width", "100px");
});

test("PNG and HTML downloads remain byte-identical after adding guides", async ({ page }) => {
  await open(page);

  async function download(format: "png" | "html") {
    await page.getByLabel("Export format").selectOption(format);
    const pending = page.waitForEvent("download");
    await button(page, "Download " + format.toUpperCase()).click();

    return buffer(await (await pending).createReadStream());
  }

  const png = await download("png");
  const html = await download("html");
  await button(page, "Add layout guide").click();
  await expect(overlay(page)).toBeVisible();
  expect((await download("png")).equals(png)).toBe(true);
  expect((await download("html")).equals(html)).toBe(true);
});

test("small artboards get usable guides and hidden sets stay hidden across global toggles", async ({
  page,
}) => {
  const small = { ...deck, width: 48, height: 48 };
  const second = { ...deck, id: LayerId.make("second"), name: "Back", x: 75, layoutGuides: [grid] };
  await open(page, [small, second]);
  await button(page, "Add layout guide").click();
  const first = set(page, 1);
  await first.getByLabel("Type").selectOption("columns");
  const bands = overlay(page).locator("rect");
  await expect(bands).toHaveCount(12);
  expect((await bounds(bands.first())).width).toBeGreaterThan(0);
  await edit(first.getByLabel("Count"), "0");
  await expect(first.getByLabel("Count")).toHaveValue("1");
  await edit(first.getByLabel("Guide hex"), "oops");
  await expect(first.getByLabel("Guide hex")).toHaveValue("#003880");
  await first.getByRole("button", { name: "Show guide" }).click();
  await expect(overlay(page)).toHaveCount(0);
  await expect(overlay(page, "Back")).toBeVisible();
  await page.keyboard.press("Shift+g");
  await expect(overlay(page, "Back")).toHaveCount(0);
  await page.keyboard.press("Shift+g");
  await expect(overlay(page, "Back")).toBeVisible();
  await expect(overlay(page)).toHaveCount(0);
});
