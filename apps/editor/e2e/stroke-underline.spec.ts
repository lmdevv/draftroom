import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, typographyOf, type Sheet } from "@draftroom/core";
import { comparePixels } from "./compare-pixels.ts";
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
  await expect(page.getByRole("radio", { name: /Below fill/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /Above fill/ })).not.toBeChecked();
  await page.screenshot({ path: info.outputPath("stroke-order-menu.png") });
  await page.getByRole("radio", { name: /Above fill/ }).click();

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
  const pdfPngPath = renderPdfPagePng(pdfPath, 1, info.outputPath("stroke-above-pdf"), 72);
  expect((await readFile(pdfPngPath)).byteLength).toBeGreaterThan(200);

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
      </div>`,
    ),
  });
  await expect(page.locator('[data-name="NoOrder"]')).toHaveCSS("paint-order", "normal");
  await expect(page.locator('[data-name="BelowOrder"]')).toHaveCSS("paint-order", "stroke");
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
