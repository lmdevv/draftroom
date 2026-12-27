import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";

const frame: Layer = {
  ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 380, height: 220 }),
  name: "Stage",
  fill: "#183653",
};

const swatch: Layer = {
  ...newLayer(
    LayerId.make("swatch"),
    "Rectangle",
    { x: 24, y: 24, width: 140, height: 110 },
    frame.id,
  ),
  name: "Swatch",
  fill: "#cc6633",
  radius: 12,
};

const heading: Layer = {
  ...newLayer(LayerId.make("heading"), "Text", { x: 184, y: 40, width: 170, height: 60 }, frame.id),
  name: "Title",
  text: "Filters",
  fontSize: 36,
  bold: true,
  fill: "#fff5d6",
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const node = (page: Page, id: string) => page.locator('[data-id="' + id + '"]');

async function open(page: Page) {
  const sheet: Sheet = { version: 1, name: "Filters", layers: [frame, swatch, heading] };
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "filters.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, "Stage")).toBeVisible();
}

test("Filters panel supports all 16 layer and backdrop types, drag reorder, visibility, remove and single-step undo on boxes and text", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Swatch").click();
  await page.locator(".filter-controls").scrollIntoViewIfNeeded();

  // Add first filter (defaults to Layer blur 4px)
  await button(page, "Add filter").click();
  const type1 = field(page, "Filter 1 type");
  const options = await type1.locator("option").allTextContents();

  expect(options).toEqual([
    "Blur",
    "Brightness",
    "Contrast",
    "Grayscale",
    "Hue rotate",
    "Invert",
    "Saturation",
    "Sepia",
    "Backdrop blur",
    "Backdrop brightness",
    "Backdrop contrast",
    "Backdrop grayscale",
    "Backdrop hue rotate",
    "Backdrop invert",
    "Backdrop saturation",
    "Backdrop sepia",
  ]);

  const box = node(page, "swatch");
  await expect(box).toHaveCSS("filter", "blur(4px)");

  // Switch first filter to Invert (100%)
  await type1.selectOption("layer:invert");
  await expect(box).toHaveCSS("filter", "invert(1)");

  // Add second filter as Blur, the first kind not in use, then switch to Brightness at 50%
  await button(page, "Add filter").click();
  await expect(field(page, "Filter 2 type")).toHaveValue("layer:blur");
  await field(page, "Filter 2 type").selectOption("layer:brightness");
  const value2 = field(page, "Filter 2 value");
  await value2.fill("50");
  await value2.press("Enter");
  await expect(box).toHaveCSS("filter", "invert(1) brightness(0.5)");

  // Add third filter as Backdrop blur 10px
  await button(page, "Add filter").click();
  await field(page, "Filter 3 type").selectOption("backdrop:blur");
  const value3 = field(page, "Filter 3 value");
  await value3.fill("10");
  await value3.press("Enter");
  await expect(box).toHaveCSS("backdrop-filter", "blur(10px)");

  await page.screenshot({ path: info.outputPath("filters-panel.png") });

  // Drag row 2 (Brightness 50%) above row 1 (Invert 100%) -> changes CSS filter order in one undo step
  await field(page, "Reorder filter 2").dragTo(page.locator('[data-filter-index="0"]'));
  await expect(box).toHaveCSS("filter", "brightness(0.5) invert(1)");

  // One Undo restores previous order
  await button(page, "Undo").click();
  await expect(box).toHaveCSS("filter", "invert(1) brightness(0.5)");

  // One Redo restores reordered stack
  await button(page, "Redo").click();
  await expect(box).toHaveCSS("filter", "brightness(0.5) invert(1)");

  // Toggle visibility off on Filter 1 (Brightness) -> only invert remains rendered, row stays in panel
  await button(page, "Swatch").click();
  await button(page, "Show filter 1").click();
  await expect(button(page, "Show filter 1")).toHaveAttribute("aria-pressed", "false");
  await expect(box).toHaveCSS("filter", "invert(1)");

  // Undo visibility toggle in one step
  await button(page, "Undo").click();
  await expect(box).toHaveCSS("filter", "brightness(0.5) invert(1)");

  // Remove Filter 1 in one step
  await button(page, "Swatch").click();
  await button(page, "Remove filter 1").click();
  await expect(box).toHaveCSS("filter", "invert(1)");
  await expect(page.locator(".filter-row")).toHaveCount(2);

  // Persist across reload
  await page.reload();
  await expect(node(page, "swatch")).toHaveCSS("filter", "invert(1)");
  await expect(node(page, "swatch")).toHaveCSS("backdrop-filter", "blur(10px)");

  // Also available on Text layers
  await button(page, "Title").click();
  await page.locator(".filter-controls").scrollIntoViewIfNeeded();
  await button(page, "Add filter").click();
  await field(page, "Filter 1 type").selectOption("layer:hue-rotate");
  const textValue = field(page, "Filter 1 value");
  await textValue.fill("120");
  await textValue.press("Enter");
  await expect(node(page, "heading")).toHaveCSS("filter", "hue-rotate(120deg)");
  await button(page, "Undo").click();
  await expect(node(page, "heading")).toHaveCSS("filter", "hue-rotate(90deg)");
});
