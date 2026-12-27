import { expect, test, type Page } from "@playwright/test";
import { blurFilter, LayerId, newLayer, type Sheet } from "@draftroom/core";
import { zoomBy } from "./zoom.ts";

const frame = {
  ...newLayer(LayerId.make("palette"), "Frame", { x: 0, y: 0, width: 480, height: 320 }),
  name: "Garden",
  fill: "#fff2ce",
};

const sample = {
  ...newLayer(
    LayerId.make("leaf"),
    "Rectangle",
    { x: 200, y: 120, width: 80, height: 80 },
    frame.id,
  ),
  name: "Leaf",
  fill: "#196854",
  border: { color: "#482141", width: 8 },
  locked: true,
};

const chip = {
  ...newLayer(LayerId.make("chip"), "Ellipse", { x: 32, y: 114, width: 90, height: 90 }, frame.id),
  name: "Stone",
  fill: "#d56041",
  border: { color: "#ffdd66", width: 5 },
};

const title = {
  ...newLayer(LayerId.make("caption"), "Text", { x: 110, y: 23, width: 310, height: 58 }, frame.id),
  name: "Title",
  text: "CITRUS",
  fontSize: 46,
  bold: true,
  fill: "#482141",
};

const garden: Sheet = { version: 1, name: "Garden study", layers: [frame, sample, chip, title] };

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const layer = (page: Page, id: string) => page.locator('[data-id="' + id + '"]');

const picker = (page: Page) => page.getByRole("dialog", { name: "Eyedropper" });

async function open(page: Page, doc: Sheet = garden) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "colors.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await expect(button(page, "Garden")).toBeVisible();
  await page.mouse.move(8, 8);
}

async function center(page: Page, id = "leaf") {
  const bounds = await layer(page, id).boundingBox();

  if (bounds === null) throw new Error("Missing swatch");

  return {
    x: Math.floor(bounds.x + bounds.width / 2),
    y: Math.floor(bounds.y + bounds.height / 2),
  };
}

async function ready(page: Page) {
  await expect(picker(page)).toHaveAttribute("aria-busy", "false");
}

async function pixel(page: Page, x: number, y: number) {
  // A one-pixel screenshot clips the neighboring pixels needed by backdrop filters.
  const buffer = await page.screenshot({ scale: "css" });

  return page.evaluate(
    async ({ encoded, left, top }) => {
      const image = new Image();
      image.src = "data:image/png;base64," + encoded;
      await image.decode();
      const ctx = new OffscreenCanvas(1, 1).getContext("2d");

      if (ctx === null) throw new Error("No pixel context");
      ctx.drawImage(image, -left, -top);

      return (
        "#" +
        Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("")
      );
    },
    { encoded: buffer.toString("base64"), left: x, top: y },
  );
}

test("I hides the grid at 800%, previews a locked layer and changes only the selected fill", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Stone").click();
  await page.keyboard.press("Shift+0");
  await page.keyboard.type("===");
  await expect(button(page, "Actual size")).toHaveText("800%");
  const grid = page.locator(".pixel-grid");
  await expect(grid).toBeVisible();
  const at = await center(page);
  expect(await pixel(page, at.x, at.y)).not.toBe(sample.fill);
  await page.keyboard.press("i");
  await ready(page);
  await expect(grid).toHaveCount(0);
  await page.mouse.move(at.x, at.y);
  await expect(picker(page)).toContainText("#196854");
  expect(await pixel(page, at.x, at.y)).toBe(sample.fill);
  await page.screenshot({ path: info.outputPath("pick-grid.png") });
  await page.mouse.click(at.x, at.y);
  await expect(picker(page)).toHaveCount(0);
  await expect(grid).toBeVisible();
  await expect(button(page, "Stone")).toHaveAttribute("aria-pressed", "true");
  const stone = layer(page, "chip");
  await expect(stone).toHaveCSS("background-color", "rgb(25, 104, 84)");
  await expect(stone).toHaveCSS("border", "5px solid rgb(255, 221, 102)");
  await button(page, "Undo").click();
  await expect(stone).toHaveCSS("background-color", "rgb(213, 96, 65)");
  await button(page, "Redo").click();
  await page.reload();
  await expect(stone).toHaveCSS("background-color", "rgb(25, 104, 84)");
});

test("without a selection I copies the composited color and leaves autosave and history alone", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, {
    ...garden,
    layers: [frame, { ...sample, opacity: 0.5, rotation: 25 }, chip, title],
  });
  const at = await center(page);
  const expected = await pixel(page, at.x, at.y);
  expect(expected).not.toBe(sample.fill);
  const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const before = await saved();
  await page.keyboard.press("i");
  await ready(page);
  await page.mouse.move(at.x, at.y);
  await expect(picker(page)).toContainText(expected.toUpperCase());
  await page.screenshot({ path: info.outputPath("pick-blend.png") });
  await page.mouse.click(at.x, at.y);
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(expected.toUpperCase());
  await expect(page.locator("output.status")).toContainText(expected.toUpperCase());
  expect(await saved()).toEqual(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("inspector samples into borders or glyph outlines and reactivates a disabled fill", async ({
  page,
}, info) => {
  await open(page);
  const at = await center(page);
  const stone = layer(page, "chip");
  await button(page, "Stone").click();
  await button(page, "Sample border").click();
  await ready(page);
  await page.mouse.click(at.x, at.y);
  await expect(stone).toHaveCSS("border", "5px solid rgb(25, 104, 84)");
  await expect(stone).toHaveCSS("background-color", "rgb(213, 96, 65)");
  await button(page, "Show fill").click();
  await button(page, "Sample fill").click();
  await ready(page);
  await page.mouse.click(at.x - 36, at.y);
  await expect(stone).toHaveCSS("background-color", "rgb(72, 33, 65)");
  await button(page, "Title").click();
  await button(page, "Sample text stroke").click();
  await ready(page);
  await page.mouse.click(at.x, at.y);
  const text = layer(page, "caption");
  await expect(text).toHaveCSS("-webkit-text-stroke-color", "rgb(25, 104, 84)");
  await expect(text).toHaveCSS("-webkit-text-stroke-width", "1px");
  await expect(text).toHaveCSS("color", "rgb(72, 33, 65)");
  await page.mouse.move(10, 10);
  await page.screenshot({ path: info.outputPath("pick-title.png") });
  await button(page, "Undo").click();
  await expect(text).toHaveCSS("-webkit-text-stroke-width", "0px");
});

test("Escape, blur, outside clicks and identical paint leave history and a disabled grid alone", async ({
  page,
}) => {
  await open(page);
  await button(page, "Stone").click();
  const at = await center(page, "chip");
  await page.keyboard.press("i");
  await ready(page);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.type("==========");
  await button(page, "Pixel grid").click();
  await page.keyboard.press("i");
  await ready(page);
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(button(page, "Pixel grid")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".pixel-grid")).toHaveCount(0);
  await page.keyboard.press("i");
  await ready(page);
  await page.mouse.click(10, 10);
  await expect(picker(page)).toHaveCount(0);
  await page.keyboard.press("i");
  await ready(page);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(picker(page)).toHaveCount(0);
  await expect(button(page, "Stone")).toHaveAttribute("aria-pressed", "true");
  await expect(layer(page, "chip")).toHaveCSS("background-color", "rgb(213, 96, 65)");
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("keyboard sampling joins editable roots in one change and leaves locked paints alone", async ({
  page,
}) => {
  await open(page);
  await button(page, "Stone").click();
  await button(page, "Title").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Leaf").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("i");
  await ready(page);
  const at = await center(page);
  await page.mouse.move(at.x - 31, at.y);
  await expect(picker(page)).toContainText("#196854");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(picker(page)).toContainText("#482141");
  await page.keyboard.press("Enter");
  await expect(layer(page, "chip")).toHaveCSS("background-color", "rgb(72, 33, 65)");
  await expect(layer(page, "leaf")).toHaveCSS("background-color", "rgb(25, 104, 84)");
  await page.keyboard.press("i");
  await ready(page);
  await page.keyboard.press("Enter");
  await expect(layer(page, "caption")).toHaveCSS("color", "rgb(25, 104, 84)");
  await expect(layer(page, "chip")).toHaveCSS("background-color", "rgb(25, 104, 84)");
  await button(page, "Undo").click();
  await expect(layer(page, "caption")).toHaveCSS("color", "rgb(72, 33, 65)");
  await expect(layer(page, "chip")).toHaveCSS("background-color", "rgb(72, 33, 65)");
  await layer(page, "caption").dblclick();
  const editor = page.getByLabel("Edit on canvas");
  await editor.press("i");
  await expect(picker(page)).toHaveCount(0);
  await expect(editor).toBeFocused();
});

test("blocked clipboard reports the sampled value without touching history", async ({ page }) => {
  await page.route("/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "permissions-policy": "clipboard-write=()" },
    });
  });
  await open(page);
  await button(page, "Sample and copy color").click();
  await ready(page);
  await page.keyboard.press("Enter");
  await expect(page.locator("output.status")).toHaveText("Clipboard unavailable. Color #196854");
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test.describe("high density screen", () => {
  test.use({ deviceScaleFactor: 2 });
  test("a scrolled and clipped swatch samples the visible pixels at 125%", async ({
    page,
  }, info) => {
    await open(page, {
      ...garden,
      layers: [
        { ...frame, overflow: "scroll" },
        { ...sample, y: 360 },
        chip,
        title,
        {
          ...sample,
          id: LayerId.make("hidden"),
          name: "Hidden",
          fill: "#881122",
          y: 360,
          hidden: true,
        },
      ],
    });
    await zoomBy(page, 1.25);
    await expect(button(page, "Actual size")).toHaveText("125%");
    await button(page, "Stone").click();
    const scroll = page.locator('[data-id="palette"] > .contents');
    await scroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    const at = await center(page);
    const expected = await pixel(page, at.x, at.y);
    expect(expected).toBe(sample.fill);
    await page.keyboard.press("i");
    await ready(page);
    await page.mouse.move(at.x, at.y - 49);
    await expect(picker(page)).toContainText("#482141");
    await page.mouse.move(at.x, at.y);
    await expect(picker(page)).toContainText(expected.toUpperCase());
    await page.screenshot({ path: info.outputPath("pick-scroll.png"), scale: "css" });
    await page.mouse.click(at.x, at.y);
    await expect(layer(page, "chip")).toHaveCSS("background-color", "rgb(25, 104, 84)");
  });
});

test("the eyedropper samples through a translucent layer with a blurred backdrop", async ({
  page,
}, info) => {
  const glass = {
    ...chip,
    x: 160,
    y: 100,
    width: 160,
    height: 120,
    fill: "#ffffff",
    fillOpacity: 0.25,
    filters: [blurFilter(12, "backdrop")],
  };

  await open(page, { ...garden, layers: [frame, sample, glass, title] });
  await button(page, "Title").click();
  const at = await center(page);
  const x = at.x - 36;
  const expected = await pixel(page, x, at.y);
  expect(expected).not.toBe(glass.fill);
  expect(expected).not.toBe(sample.fill);
  await page.keyboard.press("i");
  await ready(page);
  await page.mouse.move(x, at.y);
  await expect(picker(page)).toContainText(expected.toUpperCase());
  await page.screenshot({ path: info.outputPath("prism-sample.png") });
  await page.mouse.click(x, at.y);
  await expect(page.getByLabel("Fill hex", { exact: true })).toHaveValue(expected);
});
