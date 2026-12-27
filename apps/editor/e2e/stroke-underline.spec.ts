import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, typographyOf, type Sheet } from "@draftroom/core";
import { comparePixels, differentShare } from "./compare-pixels.ts";
import { renderPdfPagePng } from "./pdf-verify.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

async function download(page: Page, action: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();

  return pending;
}

async function openSheet(page: Page, sheet: Sheet) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "stroke-underline.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await page.evaluate(() => document.fonts.ready);
}

test("switches text stroke above and below fill across UI, HTML import, exports and pixel output", async ({
  page,
  browser,
}, info) => {
  const board = {
    ...newLayer(LayerId.make("board"), "Frame", { x: 20, y: 20, width: 260, height: 120 }),
    name: "Board",
    fill: "#ffffff",
  };

  const headline = {
    ...newLayer(
      LayerId.make("headline"),
      "Text",
      { x: 16, y: 20, width: 228, height: 80 },
      board.id,
    ),
    name: "Headline",
    text: "BOLD",
    fontSize: 64,
    bold: true,
    fill: "#facc15",
    typography: { ...typographyOf({ bold: true }), weight: 800, lineHeight: "72px" },
    textStroke: { width: 8, color: "#111827" },
  };

  await openSheet(page, { version: 1, name: "Stroke Order", layers: [board, headline] });

  const text = page.locator('[data-id="headline"]');
  await expect(text).toHaveCSS("paint-order", "stroke");

  await page.keyboard.press("Shift+Escape");
  await page.mouse.move(2, 2);

  const belowShot = await page
    .locator('[data-id="board"]')
    .screenshot({ path: info.outputPath("stroke-below-canvas.png") });

  // Open Text stroke order menu: Below fill is checked; switch to Above fill.
  await button(page, "Headline").click();
  await button(page, "Text stroke order").click();
  await expect(page.getByRole("menuitemradio", { name: /Below fill/ })).toBeChecked();
  await expect(page.getByRole("menuitemradio", { name: /Above fill/ })).not.toBeChecked();
  await page.screenshot({ path: info.outputPath("stroke-order-menu.png") });
  await page.getByRole("menuitemradio", { name: /Above fill/ }).click();

  await expect(text).toHaveCSS("paint-order", "normal");

  await page.keyboard.press("Shift+Escape");
  await page.mouse.move(2, 2);

  const aboveShot = await page
    .locator('[data-id="board"]')
    .screenshot({ path: info.outputPath("stroke-above-canvas.png") });

  // Above fill visibly covers more of the yellow glyph interior than below fill.
  expect(aboveShot.equals(belowShot)).toBe(false);

  // CSS, React, Tailwind omit paint-order when Above fill.
  await button(page, "Headline").click();
  await button(page, "Inspect CSS").click();
  const cssAbove = await field(page, "Layer CSS").inputValue();
  expect(cssAbove).toContain("-webkit-text-stroke-width: 8px;");
  expect(cssAbove).not.toContain("paint-order:");

  const format = field(page, "Export format");
  await format.selectOption("tsx");
  const tsxAbove = await readFile(await (await download(page, "Download TSX")).path(), "utf8");
  expect(tsxAbove).not.toContain("paintOrder");

  await format.selectOption("tailwind");
  const twAbove = await readFile(await (await download(page, "Download TSX")).path(), "utf8");
  expect(twAbove).not.toContain("paint-order");

  // Compare Above-fill canvas against 1x PNG, SVG, offline HTML, and PDF exports.
  await button(page, "Board").click();
  await format.selectOption("png");
  await field(page, "Export scale").selectOption("1");
  const pngFile = await download(page, "Download PNG");
  const pngPath = info.outputPath("stroke-above-export.png");
  await pngFile.saveAs(pngPath);
  await comparePixels(page, aboveShot, await readFile(pngPath), 260, 120);

  await format.selectOption("svg");
  const svgPath = info.outputPath("stroke-above-export.svg");
  await (await download(page, "Download SVG")).saveAs(svgPath);

  const htmlPath = info.outputPath("stroke-above-export.html");
  await (await download(page, "Export HTML")).saveAs(htmlPath);

  await format.selectOption("pdf");
  const pdfPath = info.outputPath("stroke-above-export.pdf");
  await (await download(page, "Download PDF")).saveAs(pdfPath);

  const printed = await readFile(
    renderPdfPagePng(pdfPath, 1, info.outputPath("stroke-above-pdf"), 96),
  );

  // Only edges differ from the canvas, while a stroke below the fill looks clearly different.
  expect(await differentShare(page, aboveShot, printed)).toBeLessThan(0.03);
  expect(await differentShare(page, belowShot, printed)).toBeGreaterThan(0.1);

  const offline = await browser.newPage({
    offline: true,
    javaScriptEnabled: false,
    viewport: { width: 400, height: 300 },
  });

  try {
    await offline.goto(pathToFileURL(svgPath).href);
    const svgShot = await offline.locator("svg").screenshot();
    await comparePixels(page, aboveShot, svgShot, 260, 120);

    await offline.goto(pathToFileURL(htmlPath).href);
    await expect(offline.locator('[layer-name="Headline"]')).toHaveCSS("paint-order", "normal");
    const htmlShot = await offline.locator('[layer-name="Board"]').screenshot();
    await comparePixels(page, aboveShot, htmlShot, 260, 120);
  } finally {
    await offline.close();
  }

  // Undo restores Below fill in one step; hide/show preserves Above fill.
  await button(page, "Headline").click();
  await button(page, "Undo").click();
  await expect(text).toHaveCSS("paint-order", "stroke");
  await button(page, "Redo").click();
  await expect(text).toHaveCSS("paint-order", "normal");
  await button(page, "Show text stroke").click();
  await expect(text).toHaveCSS("-webkit-text-stroke-width", "0px");
  await button(page, "Show text stroke").click();
  await expect(text).toHaveCSS("-webkit-text-stroke-width", "8px");
  await expect(text).toHaveCSS("paint-order", "normal");

  // HTML import: stroke without paint-order imports as Above fill; with paint-order: stroke imports as Below fill.
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "paint-order.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      `<div style="width:300px;height:140px;background:#fff">
        <p layer-name="NoOrder" style="color:#facc15;font-size:32px;-webkit-text-stroke:3px #111827">Above</p>
        <p layer-name="BelowOrder" style="color:#facc15;font-size:32px;-webkit-text-stroke:3px #111827;paint-order:stroke">Below</p>
        <p layer-name="Struck">One <u style="text-decoration:line-through">two</u></p>
      </div>`,
    ),
  });
  await expect(page.locator('[data-name="NoOrder"]')).toHaveCSS("paint-order", "normal");
  await expect(page.locator('[data-name="BelowOrder"]')).toHaveCSS("paint-order", "stroke");
  await expect(page.locator('[data-name="Struck"]').getByText("two", { exact: true })).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
});

test("underline supports opacity, empty default offset, and separate hide/show and remove with one undo step", async ({
  page,
}, info) => {
  const board = {
    ...newLayer(LayerId.make("u-board"), "Frame", { x: 20, y: 20, width: 300, height: 120 }),
    name: "Card",
    fill: "#ffffff",
  };

  const title = {
    ...newLayer(
      LayerId.make("u-title"),
      "Text",
      { x: 16, y: 24, width: 240, height: 60 },
      board.id,
    ),
    name: "Link",
    text: "Underlined copy",
    fontSize: 28,
    fill: "#111827",
  };

  await openSheet(page, { version: 1, name: "Underline", layers: [board, title] });
  await button(page, "Link").click();

  const copy = page.locator('[data-id="u-title"] .copy');
  await page.keyboard.press("Control+u");
  await expect(copy).toHaveCSS("text-decoration-line", "underline");

  // Offset starts empty until set; thickness defaults to 1.
  await expect(field(page, "Underline thickness")).toHaveValue("1");
  await expect(field(page, "Underline offset")).toHaveValue("");

  // Set custom color and 50% opacity.
  const hex = field(page, "Underline color hex");
  await hex.fill("#e11d48");
  await hex.press("Enter");
  await expect(copy).toHaveCSS("text-decoration-color", "rgb(225, 29, 72)");

  const opacity = field(page, "Underline opacity");
  await opacity.fill("50");
  await opacity.press("Enter");
  await expect(copy).toHaveCSS("text-decoration-color", "rgba(225, 29, 72, 0.5)");

  await opacity.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("underline-opacity.png") });

  // Hide underline color keeps color & opacity stored while reverting rendered color to text fill.
  await button(page, "Show underline color").click();
  await expect(copy).toHaveCSS("text-decoration-color", "rgb(17, 24, 39)");
  await expect(hex).toHaveValue("#e11d48");
  await expect(opacity).toHaveValue("50");

  // Show underline color restores translucent rose.
  await button(page, "Show underline color").click();
  await expect(copy).toHaveCSS("text-decoration-color", "rgba(225, 29, 72, 0.5)");

  // Hide underline removes decoration on canvas while retaining color/opacity/thickness.
  await button(page, "Show underline").click();
  await expect(copy).toHaveCSS("text-decoration-line", "none");
  await expect(hex).toHaveValue("#e11d48");
  await expect(opacity).toHaveValue("50");

  // One Undo restores visible underline with translucent color.
  await button(page, "Undo").click();
  await expect(copy).toHaveCSS("text-decoration-line", "underline");
  await expect(copy).toHaveCSS("text-decoration-color", "rgba(225, 29, 72, 0.5)");

  // Remove underline color resets to Auto; Undo restores it.
  await button(page, "Remove underline color").click();
  await expect(copy).toHaveCSS("text-decoration-color", "rgb(17, 24, 39)");
  await expect(hex).toHaveValue("");
  await button(page, "Undo").click();
  await expect(copy).toHaveCSS("text-decoration-color", "rgba(225, 29, 72, 0.5)");

  // Remove underline clears underline completely; Undo restores it.
  await button(page, "Remove underline").click();
  await expect(copy).toHaveCSS("text-decoration-line", "none");
  await button(page, "Undo").click();
  await expect(copy).toHaveCSS("text-decoration-line", "underline");
  await expect(copy).toHaveCSS("text-decoration-color", "rgba(225, 29, 72, 0.5)");
});

const strokedText = (id: string, y: number, fill: string) => ({
  ...newLayer(LayerId.make(id), "Text", { x: 40, y, width: 240, height: 50 }),
  name: id,
  text: id,
  fontSize: 32,
  fill,
  typography: { ...typographyOf({ bold: false }), decoration: "underline" as const },
});

test("underline opacity on several texts keeps the color of each one", async ({ page }) => {
  await openSheet(page, {
    version: 1,
    name: "Underlines",
    layers: [strokedText("Red", 40, "#ff0000"), strokedText("Blue", 120, "#0000ff")],
  });
  await button(page, "Red").click();
  await button(page, "Blue").click({ modifiers: ["ControlOrMeta"] });
  const opacity = field(page, "Underline opacity");
  await opacity.fill("50");
  await opacity.press("Enter");

  const line = (id: string) => page.locator('[data-id="' + id + '"] .copy');
  await expect(line("Red")).toHaveCSS("text-decoration-color", "rgba(255, 0, 0, 0.5)");
  await expect(line("Blue")).toHaveCSS("text-decoration-color", "rgba(0, 0, 255, 0.5)");

  await button(page, "Undo").click();
  await expect(line("Red")).toHaveCSS("text-decoration-color", "rgb(255, 0, 0)");
  await expect(line("Blue")).toHaveCSS("text-decoration-color", "rgb(0, 0, 255)");
});

test("the stroke order, shadow and text settings work from the keyboard and the canvas ignores their keys", async ({
  page,
}, info) => {
  await openSheet(page, {
    version: 1,
    name: "Keys",
    layers: [
      {
        ...strokedText("Sign", 60, "#facc15"),
        textStroke: { width: 4, color: "#111827" },
        shadows: [
          {
            inset: false,
            visible: true,
            x: 4,
            y: 4,
            blur: 0,
            spread: 0,
            color: "#0000ff",
            opacity: 1,
          },
        ],
      },
    ],
  });
  await button(page, "Sign").click();
  const sign = page.locator('[data-id="Sign"]');
  const x = page.getByRole("spinbutton", { name: "x", exact: true });
  const left = await x.inputValue();
  const option = (name: RegExp) => page.getByRole("menuitemradio", { name });

  const order = button(page, "Text stroke order");
  await order.focus();
  await page.keyboard.press("Enter");
  await expect(option(/^Below fill/)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(option(/^Above fill/)).toBeFocused();
  await page.keyboard.press("End");
  await expect(option(/^Below fill/)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(option(/^Above fill/)).toBeFocused();
  await page.screenshot({ path: info.outputPath("stroke-order-keyboard.png") });
  await page.keyboard.press("Enter");
  await expect(order).toBeFocused();
  await expect(sign).toHaveCSS("paint-order", "normal");
  await page.keyboard.press("Space");
  await expect(option(/^Above fill/)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect(option(/^Above fill/)).toBeHidden();
  await expect(order).toBeFocused();
  await expect(sign).toHaveCSS("paint-order", "normal");

  const shadow = button(page, "Shadow settings");
  await shadow.focus();
  await page.keyboard.press("Space");
  await expect(option(/^Box shadow/)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.screenshot({ path: info.outputPath("shadow-type-keyboard.png") });
  await page.keyboard.press("Space");
  await expect(shadow).toBeFocused();
  await expect(sign).toHaveCSS("filter", /drop-shadow/);

  const settings = button(page, "Text settings");
  const panel = page.getByRole("region", { name: "Formatting" });

  const choice = (group: string, name: string) =>
    panel.getByRole("group", { name: group, exact: true }).getByRole("button", { name });

  await settings.focus();
  await page.keyboard.press("Enter");
  await expect(choice("Alignment", "Left")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(choice("Alignment", "Center")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-id="Sign"] .copy')).toHaveCSS("text-align", "center");
  await page.keyboard.press("Home");
  await expect(button(page, "Close formatting")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(settings).toBeFocused();
  await page.keyboard.press("Space");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();

  // The layer neither moved nor opened for typing.
  await expect(x).toHaveValue(left);
  await expect(page.locator(".inline-text")).toHaveCount(0);
});
