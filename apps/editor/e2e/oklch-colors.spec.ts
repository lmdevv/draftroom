import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const poster = `<article layer-name="Spectrum" style="display:flex;width:440px;height:180px;background:#18181b">
  <div layer-name="Swatch" style="width:110px;height:180px;background:tomato"></div>
  <div layer-name="Emerald" style="width:110px;height:180px;background:oklch(0.7 0.25 145 / 0.75);border:4px solid lch(68 110 140)"></div>
  <div layer-name="Sunset" style="width:110px;height:180px;background:linear-gradient(90deg, oklch(0.7 0.28 145), lab(55 95 75));box-shadow:0px 2px 6px oklch(0.65 0.28 29 / 0.5)"></div>
  <p layer-name="Caption" style="color:lab(55 95 75)">Wide</p>
</article>`;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const layer = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

function tab(page: Page, paint: string, name: string) {
  return page
    .getByRole("tablist", { name: paint + " space" })
    .getByRole("tab", { name, exact: true });
}

async function download(page: Page, action: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();

  return pending;
}

async function source(page: Page, action: string) {
  const file = await download(page, action);

  return readFile(await file.path(), "utf8");
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "spectrum.html",
    mimeType: "text/html",
    buffer: Buffer.from(poster),
  });
  await expect(layer(page, "Swatch")).toBeVisible();
});

test("edits OKLCH channels, warns on gamut overflow, and parses pasted OKLCH, LCH, Lab and named colors", async ({
  page,
}, info) => {
  await button(page, "Swatch").click();
  const swatch = layer(page, "Swatch");
  // Named CSS color `tomato` imported cleanly into sRGB.
  await expect(tab(page, "Fill", "sRGB")).toHaveAttribute("aria-selected", "true");
  await expect(field(page, "Fill hex")).toHaveValue("#ff6347");

  // Type a named CSS color into the color field.
  await field(page, "Fill hex").fill("rebeccapurple");
  await field(page, "Fill hex").press("Enter");
  await expect(swatch).toHaveCSS("background-color", "rgb(102, 51, 153)");

  // Switch to OKLCH tab and edit L, C, H channels with live gamut feedback.
  await tab(page, "Fill", "OKLCH").click();
  await expect(tab(page, "Fill", "OKLCH")).toHaveAttribute("aria-selected", "true");
  await expect(field(page, "Fill channels")).toContainText("Within sRGB");

  await field(page, "Fill L").fill("0.7");
  await field(page, "Fill C").fill("0.28");
  await field(page, "Fill H").fill("145");
  await expect(field(page, "Fill channels")).toContainText("Outside sRGB");
  await field(page, "Fill H").press("Enter");
  await expect(swatch).toHaveCSS("background-color", "oklch(0.7 0.28 145)");

  // Push chroma beyond Display P3 and verify the stronger gamut warning.
  await field(page, "Fill C").fill("0.37");
  await expect(field(page, "Fill channels")).toContainText("Outside Display P3");
  await field(page, "Fill C").press("Enter");
  await expect(swatch).toHaveCSS("background-color", "oklch(0.7 0.37 145)");
  await field(page, "Fill CSS").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("oklch-picker-gamut.png") });

  // Undo & redo preserve exact OKLCH coordinates.
  await button(page, "Undo").click();
  await expect(swatch).toHaveCSS("background-color", "oklch(0.7 0.28 145)");
  await button(page, "Redo").click();
  await expect(swatch).toHaveCSS("background-color", "oklch(0.7 0.37 145)");

  // Re-select Swatch after undo/redo and paste wide-gamut LCH and Lab values without losing gamut.
  await button(page, "Swatch").click();
  await field(page, "Fill CSS").fill("lch(68 110 140)");
  await field(page, "Fill CSS").press("Enter");
  await expect(tab(page, "Fill", "OKLCH")).toHaveAttribute("aria-selected", "true");
  await expect(field(page, "Fill channels")).toContainText(/Outside (?:sRGB|Display P3)/);

  await field(page, "Fill CSS").fill("lab(55 95 75)");
  await field(page, "Fill CSS").press("Enter");
  await expect(tab(page, "Fill", "OKLCH")).toHaveAttribute("aria-selected", "true");
  await expect(field(page, "Fill channels")).toContainText(/Outside (?:sRGB|Display P3)/);

  // Paste OKLCH directly from the sRGB tab too.
  await tab(page, "Fill", "sRGB").click();
  await expect(tab(page, "Fill", "sRGB")).toHaveAttribute("aria-selected", "true");
  await field(page, "Fill hex").fill("oklch(0.68 0.26 145)");
  await field(page, "Fill hex").press("Enter");
  await expect(tab(page, "Fill", "OKLCH")).toHaveAttribute("aria-selected", "true");
  await expect(swatch).toHaveCSS("background-color", "oklch(0.68 0.26 145)");

  // Duplicate preserves the OKLCH fill without clipping to sRGB.
  await button(page, "Duplicate").click();
  await expect(layer(page, "Swatch")).toHaveCount(2);
  await expect(layer(page, "Swatch").nth(1)).toHaveCSS("background-color", "oklch(0.68 0.26 145)");

  // Survives page reload (saved document round trip).
  await page.reload();
  await button(page, "Swatch").first().click();
  await expect(tab(page, "Fill", "OKLCH")).toHaveAttribute("aria-selected", "true");
  await expect(layer(page, "Swatch").first()).toHaveCSS("background-color", "oklch(0.68 0.26 145)");
});

test("preserves wide OKLCH, LCH and Lab colors across import, copy and all export formats", async ({
  page,
  browser,
}, info) => {
  await button(page, "Emerald").click();
  const emerald = layer(page, "Emerald");
  const expectedFill = "oklch(0.7 0.25 145 / 0.75)";
  await expect(tab(page, "Fill", "OKLCH")).toHaveAttribute("aria-selected", "true");
  await expect(emerald).toHaveCSS("background-color", expectedFill);
  await expect(tab(page, "Border", "OKLCH")).toHaveAttribute("aria-selected", "true");

  // CSS inspector, TSX, Tailwind and SVG exports preserve OKLCH.
  await button(page, "Inspect CSS").click();
  expect(await field(page, "Layer CSS").inputValue()).toContain(
    "background-color: " + expectedFill,
  );
  const format = field(page, "Export format");
  await format.selectOption("tsx");
  expect(await source(page, "Download TSX")).toContain(expectedFill);
  await format.selectOption("tailwind");
  expect(await source(page, "Download TSX")).toContain("bg-[oklch(0.7_0.25_145_/_0.75)]");
  await format.selectOption("svg");
  expect(await source(page, "Download SVG")).toContain('fill="oklch(0.7 0.25 145)"');

  // Offline HTML export preserves OKLCH fills and Lab-imported text color.
  await button(page, "Spectrum").click();
  const html = info.outputPath("spectrum.html");
  await (await download(page, "Export HTML")).saveAs(html);
  const offline = await browser.newPage({ offline: true, javaScriptEnabled: false });

  try {
    await offline.goto(pathToFileURL(html).href);
    await expect(offline.locator('[layer-name="Emerald"]')).toHaveCSS(
      "background-color",
      expectedFill,
    );
    await expect(offline.locator('[layer-name="Caption"]')).toHaveCSS("color", /^oklch\(/);
  } finally {
    await offline.close();
  }
});
