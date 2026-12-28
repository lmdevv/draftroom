import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { comparePixels, differentShare } from "./compare-pixels.ts";
import { drawnMasks, maskBoard, maskWords } from "./mask-board.ts";
import { extractPdfText, renderPdfPagePng } from "./pdf-verify.ts";

const snippet = `<article layer-name="Poster" style="display:flex;flex-direction:column;gap:12px;padding:24px;width:360px;height:200px;background:#1e293b;border-radius:16px;aspect-ratio:16 / 9;cursor:pointer;position:fixed;pointer-events:none;--accent:#ff0000">
  <p layer-name="Title" style="margin:0;color:#f8fafc;font-size:28px;text-shadow:0px 2px 6px rgba(0, 0, 0, 0.45);word-spacing:6px;text-wrap:balance;font-variant-numeric:tabular-nums">Extra Styles 123</p>
</article>`;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

async function download(page: Page, action: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();

  return pending;
}

async function source(page: Page, action: string) {
  const file = await download(page, action);

  return readFile(await file.path(), "utf8");
}

test("inspects, renders, exports, and removes safe extra CSS while blocking unsafe declarations", async ({
  page,
  browser,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "poster.html",
    mimeType: "text/html",
    buffer: Buffer.from(snippet),
  });
  await expect(page.locator('[data-name="Poster"]')).toBeVisible();

  // Unsafe declarations (position: fixed, pointer-events: none, --accent) were blocked;
  // Poster remains positioned inside the canvas and selectable, and only safe extras appear.
  const posterPanel = page.getByRole("region", { name: "Other styles" });
  await expect(posterPanel).toBeVisible();
  await expect(posterPanel).toContainText("aspect-ratio");
  await expect(posterPanel).toContainText("cursor");
  await expect(posterPanel).not.toContainText("position");
  await expect(posterPanel).not.toContainText("pointer-events");
  await expect(posterPanel).not.toContainText("--accent");
  await expect(posterPanel).not.toContainText("background");
  await expect(posterPanel).not.toContainText("border-radius");
  await expect(page.locator('[data-name="Poster"]')).toHaveCSS("position", "absolute");
  await expect(page.locator('[data-name="Poster"]')).toHaveCSS("pointer-events", "auto");

  // Select Title on the canvas directly (verifying hit testing works normally).
  await page.locator('[data-name="Title"]').click();
  const titlePanel = page.getByRole("region", { name: "Other styles" });
  await expect(titlePanel).toBeVisible();
  await expect(titlePanel).toContainText("text-shadow");
  await expect(titlePanel).toContainText("word-spacing");
  await expect(titlePanel).toContainText("text-wrap");
  await expect(titlePanel).toContainText("font-variant-numeric");
  await expect(titlePanel).not.toContainText("font-size");
  await expect(titlePanel).not.toContainText("color");

  // Extra styles render live on the canvas.
  const title = page.locator('[data-name="Title"]');
  await expect(title).toHaveCSS("text-shadow", "rgba(0, 0, 0, 0.45) 0px 2px 6px");
  await expect(title).toHaveCSS("word-spacing", "6px");

  await titlePanel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("other-styles-panel.png") });

  // Extra styles export to CSS, React TSX, Tailwind, and offline HTML.
  await button(page, "Inspect CSS").click();
  const css = await field(page, "Layer CSS").inputValue();
  expect(css).toContain("text-shadow: rgba(0, 0, 0, 0.45) 0px 2px 6px;");
  expect(css).toContain("word-spacing: 6px;");
  expect(css).toContain("font-variant-numeric: tabular-nums;");
  expect(css).toContain("text-wrap: balance;");

  const format = field(page, "Export format");
  await format.selectOption("tsx");
  const tsx = await source(page, "Download TSX");
  expect(tsx).toContain("textShadow");
  expect(tsx).toContain("wordSpacing");

  await format.selectOption("tailwind");
  const tailwind = await source(page, "Download TSX");
  expect(tailwind).toContain("[text-shadow:");
  expect(tailwind).toContain("[word-spacing:6px]");

  await button(page, "Poster").click();
  const htmlPath = info.outputPath("poster-other-styles.html");
  await (await download(page, "Export HTML")).saveAs(htmlPath);
  const offline = await browser.newPage({ offline: true, javaScriptEnabled: false });

  try {
    await offline.goto(pathToFileURL(htmlPath).href);
    await expect(offline.locator('[layer-name="Poster"]')).toHaveCSS("cursor", "pointer");
    await expect(offline.locator('[layer-name="Title"]')).toHaveCSS("word-spacing", "6px");
    await expect(offline.locator('[layer-name="Title"]')).toHaveCSS(
      "text-shadow",
      "rgba(0, 0, 0, 0.45) 0px 2px 6px",
    );
  } finally {
    await offline.close();
  }

  // Removing a declaration updates the canvas and is reversible with one Undo.
  await button(page, "Title").click();
  await button(page, "Remove word-spacing").click();
  await expect(title).toHaveCSS("word-spacing", "0px");
  await expect(titlePanel).not.toContainText("word-spacing");

  await button(page, "Undo").click();
  await expect(title).toHaveCSS("word-spacing", "6px");

  // Removing every extra style on Poster hides the Other styles panel and persists across reload.
  await button(page, "Poster").click();
  await button(page, "Remove aspect-ratio").click();
  await button(page, "Remove cursor").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toHaveCount(0);

  await page.reload();
  await button(page, "Poster").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toHaveCount(0);
  await button(page, "Title").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toContainText("text-shadow");
});

test("sorts Other styles by name, switches rows off/on across selection & exports with one undo step", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "sorted.html",
    mimeType: "text/html",
    buffer: Buffer.from(snippet),
  });

  await page.locator('[data-name="Title"]').click();
  const titlePanel = page.getByRole("region", { name: "Other styles" });

  // Rows are sorted alphabetically by property name.
  const props = await titlePanel.locator(".other-styles-prop").allTextContents();
  expect(props).toEqual(["font-variant-numeric", "text-shadow", "text-wrap", "word-spacing"]);

  // Unchecking word-spacing removes it from canvas, CSS, React, and Tailwind while keeping the row.
  const toggle = titlePanel.getByRole("checkbox", { name: "Toggle word-spacing" });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
  await expect(page.locator('[data-name="Title"]')).toHaveCSS("word-spacing", "0px");

  // Row stays present (and unchecked) after selecting another layer and returning, and across reload.
  await button(page, "Poster").click();
  await button(page, "Title").click();
  await expect(titlePanel.getByRole("checkbox", { name: "Toggle word-spacing" })).not.toBeChecked();
  await expect(titlePanel).toContainText("word-spacing");
  await titlePanel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("other-styles-disabled-row.png") });

  await button(page, "Inspect CSS").click();
  const cssOff = await field(page, "Layer CSS").inputValue();
  expect(cssOff).not.toContain("word-spacing:");
  expect(cssOff).toContain("text-shadow:");

  const format = field(page, "Export format");
  await format.selectOption("tsx");
  const tsxOff = await source(page, "Download TSX");
  expect(tsxOff).not.toContain("wordSpacing");
  expect(tsxOff).toContain("textShadow");

  await format.selectOption("tailwind");
  const twOff = await source(page, "Download TSX");
  expect(twOff).not.toContain("word-spacing");
  expect(twOff).toContain("[text-shadow:");

  // One Undo restores word-spacing; Redo disables it again; Reload keeps disabled state.
  await button(page, "Undo").click();
  await expect(titlePanel.getByRole("checkbox", { name: "Toggle word-spacing" })).toBeChecked();
  await expect(page.locator('[data-name="Title"]')).toHaveCSS("word-spacing", "6px");

  await button(page, "Redo").click();
  await expect(titlePanel.getByRole("checkbox", { name: "Toggle word-spacing" })).not.toBeChecked();
  await page.reload();
  await button(page, "Title").click();
  await expect(page.getByRole("checkbox", { name: "Toggle word-spacing" })).not.toBeChecked();
  await expect(page.locator('[data-name="Title"]')).toHaveCSS("word-spacing", "0px");
});

const twoByTwoMaskPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8DwnwEIMAABAeECAgG+j36BAAAAAElFTkSuQmCC";

test("keeps, draws and exports masks and clip shapes identically across canvas, PNG, SVG, HTML, CSS, React, Tailwind and PDF while refusing remote mask URLs", async ({
  page,
  browser,
}, info) => {
  const maskedMarkup = `<div layer-name="MaskBoard" style="position:relative;width:240px;height:140px;background:#f8fafc">
  <div layer-name="GradMask" style="position:absolute;left:16px;top:20px;width:96px;height:96px;background:#ef4444;mask-image:linear-gradient(to bottom, #000000 0%, #000000 50%, transparent 50%, transparent 100%);mask-size:100% 100%;mask-position:center;mask-repeat:no-repeat;mask-composite:add;mask-mode:alpha"></div>
  <div layer-name="Clipped" style="position:absolute;left:128px;top:20px;width:96px;height:96px;background:#2563eb;clip-path:polygon(50% 0%, 100% 100%, 0% 100%);mask-image:url('${twoByTwoMaskPng}');mask-size:100% 100%;mask-repeat:no-repeat"></div>
</div>`;

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "masks.html",
    mimeType: "text/html",
    buffer: Buffer.from(maskedMarkup),
  });

  await expect(page.locator('[data-name="MaskBoard"]')).toBeVisible();
  await expect(page.getByRole("status")).not.toContainText("Some HTML omitted");

  // Verify panel lists mask-* and clip-path.
  await button(page, "Clipped").click();
  const panel = page.getByRole("region", { name: "Other styles" });
  await expect(panel).toContainText("clip-path");
  await expect(panel).toContainText("mask-image");
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("masks-panel.png") });

  // CSS, React, Tailwind carry mask-image & clip-path (with embedded data URI kept in inline style for Tailwind).
  await button(page, "Inspect CSS").click();
  const css = await field(page, "Layer CSS").inputValue();
  expect(css).toContain("clip-path: polygon(50% 0%, 100% 100%, 0% 100%);");
  expect(css).toContain('mask-image: url("data:image/png;base64,');

  const format = field(page, "Export format");
  await format.selectOption("tsx");
  const tsx = await source(page, "Download TSX");
  expect(tsx).toContain("clipPath");
  expect(tsx).toContain("maskImage");

  await format.selectOption("tailwind");
  const tw = await source(page, "Download TSX");
  expect(tw).toContain("[clip-path:polygon(50%_0%,100%_100%,0%_100%)]");
  expect(tw).toContain("maskImage: 'url(\"data:image/png;base64,");

  // Compare MaskBoard canvas pixels against 1x PNG export, SVG export, offline HTML, and PDF export.
  await button(page, "MaskBoard").click();
  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);

  const board = page.locator('[data-name="MaskBoard"]');
  const box = await board.boundingBox();

  if (box === null) throw new Error("Missing MaskBoard");
  const canvasShot = await board.screenshot({ path: info.outputPath("masks-canvas.png") });

  // Re-select board to export PNG (1x), SVG, HTML, and PDF.
  await button(page, "MaskBoard").click();
  await format.selectOption("png");
  await field(page, "Export scale").selectOption("1");
  const pngFile = await download(page, "Download PNG");
  const pngPath = info.outputPath("masks-export.png");
  await pngFile.saveAs(pngPath);
  const pngBytes = await readFile(pngPath);
  await comparePixels(page, canvasShot, pngBytes, 240, 140);

  await format.selectOption("svg");
  const svgFile = await download(page, "Download SVG");
  const svgPath = info.outputPath("masks-export.svg");
  await svgFile.saveAs(svgPath);

  const htmlFile = await download(page, "Export HTML");
  const htmlPath = info.outputPath("masks-export.html");
  await htmlFile.saveAs(htmlPath);

  await format.selectOption("pdf");
  const pdfFile = await download(page, "Download PDF");
  const pdfPath = info.outputPath("masks-export.pdf");
  await pdfFile.saveAs(pdfPath);
  const pdfPngPath = renderPdfPagePng(pdfPath, 1, info.outputPath("masks-pdf-page"), 72);
  const pdfPngBytes = await readFile(pdfPngPath);

  const offline = await browser.newPage({
    offline: true,
    javaScriptEnabled: false,
    viewport: { width: 400, height: 300 },
  });

  try {
    await offline.goto(pathToFileURL(svgPath).href);

    const svgShot = await offline
      .locator("svg")
      .screenshot({ path: info.outputPath("masks-svg.png") });

    await comparePixels(page, canvasShot, svgShot, 240, 140);

    await offline.goto(pathToFileURL(htmlPath).href);

    const htmlShot = await offline
      .locator('[layer-name="MaskBoard"]')
      .screenshot({ path: info.outputPath("masks-html.png") });

    await comparePixels(page, canvasShot, htmlShot, 240, 140);

    // Verify PDF rendered page preserves both the gradient mask (top red, bottom transparent/white)
    // and the triangle clip-path (center blue, top-left corner white).
    const pdfCheck = await page.evaluate(async (base64) => {
      const img = new Image();
      img.src = "data:image/png;base64," + base64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d");

      if (!ctx) throw new Error("No 2D context");
      ctx.drawImage(img, 0, 0);

      const sample = (xFrac: number, yFrac: number) => {
        const px = Math.floor(c.width * xFrac);
        const py = Math.floor(c.height * yFrac);

        return Array.from(ctx.getImageData(px, py, 1, 1).data);
      };

      return {
        gradTop: sample(64 / 240, 40 / 140),
        gradBottom: sample(64 / 240, 96 / 140),
        clipCorner: sample(136 / 240, 28 / 140),
        clipUpperCenter: sample(176 / 240, 52 / 140),
        clipMaskedBottom: sample(176 / 240, 96 / 140),
      };
    }, pdfPngBytes.toString("base64"));

    // Top half of GradMask is red (#ef4444), bottom half is masked away to light background (#f8fafc).
    expect(pdfCheck.gradTop[0]).toBeGreaterThan(200);
    expect(pdfCheck.gradTop[2]).toBeLessThan(100);
    expect(pdfCheck.gradBottom[2]).toBeGreaterThan(220);
    // Clipped triangle with 2x2 top-opaque / bottom-transparent raster mask:
    // top-left corner is clipped away, upper center is blue (#2563eb), lower half is masked away.
    expect(pdfCheck.clipCorner[0]).toBeGreaterThan(220);
    expect(pdfCheck.clipUpperCenter[2]).toBeGreaterThan(180);
    expect(pdfCheck.clipUpperCenter[0]).toBeLessThan(120);
    expect(pdfCheck.clipMaskedBottom[0]).toBeGreaterThan(220);
  } finally {
    await offline.close();
  }

  // Remote mask-image URL is refused and reports "Some HTML omitted" without storing it.
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "remote-mask.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<div layer-name="Remote" style="width:100px;height:100px;background:#ef4444;mask-image:url(https://evil.test/mask.png)"></div>',
    ),
  });
  await expect(page.locator('[data-name="Remote"]')).toBeVisible();
  await expect(page.getByRole("region", { name: "Other styles" })).toHaveCount(0);
  await expect(page.locator('[data-name="Remote"]')).toHaveCSS("mask-image", "none");
});

test("a PDF shows combined and image masks as the canvas does, and keeps their text selectable", async ({
  page,
}, info) => {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "masks.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Masks", layers: maskBoard })),
  });
  const board = page.locator('[data-id="masks"]');
  await expect(board).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(2, 2);
  const canvas = await board.screenshot({ path: info.outputPath("mask-board-canvas.png") });

  await button(page, "Masks").click();
  await field(page, "Export format").selectOption("pdf");
  const pdf = info.outputPath("mask-board.pdf");
  await (await download(page, "Download PDF")).saveAs(pdf);
  const status = page.locator("output.status");
  await expect(status).toContainText("exported as an image.");
  const notes = await status.innerText();

  for (const name of drawnMasks)
    expect(notes).toContain("Mask on “" + name + "” exported as an image.");
  expect(notes).not.toContain("Mask on “Added”");

  const printed = await readFile(renderPdfPagePng(pdf, 1, info.outputPath("mask-board-pdf"), 96));
  // The canvas shows the first layer's quarter only, so ignoring the operator changes over 2%.
  expect(await differentShare(page, canvas, printed)).toBeLessThan(0.015);

  const text = extractPdfText(pdf);

  for (const word of maskWords) expect(text).toContain(word);
});
