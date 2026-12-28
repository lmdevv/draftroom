import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { chooseLayer } from "./menu.ts";

const poster = `<article layer-name="Lantern" style="display:flex;width:440px;height:180px;background:#222222">
  <div layer-name="Paper" style="width:110px;height:180px;background:#777777"></div>
  <div layer-name="Flame" style="width:110px;height:180px;background:color(display-p3 1 0 0 / .625);border:4px solid color(display-p3 0 1 0)"></div>
  <div layer-name="Glow" style="width:110px;height:180px;background:linear-gradient(90deg,color(display-p3 1 0 0),#ffffff);box-shadow:0px 1px 4px color(display-p3 0 1 0 / .25)"></div>
  <div layer-name="Veil" style="width:16px;height:180px;background:color(display-p3 0 1 0 / 0)"></div>
  <p layer-name="Title" style="color:color(display-p3 1 0 0);-webkit-text-stroke:1px color(display-p3 0 1 0)">Light</p>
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
    name: "lantern.html",
    mimeType: "text/html",
    buffer: Buffer.from(poster),
  });
  await expect(layer(page, "Paper")).toBeVisible();
});

test("detects the authored space, previews a P3 edit and commits all channels together", async ({
  page,
}, info) => {
  await button(page, "Paper").click();
  const paper = layer(page, "Paper");
  await expect(tab(page, "Fill", "sRGB")).toHaveAttribute("aria-selected", "true");
  await field(page, "Fill hex").fill("808080");
  await field(page, "Fill hex").press("Enter");
  await expect(paper).toHaveCSS("background-color", "rgb(128, 128, 128)");
  await tab(page, "Fill", "sRGB").press("ArrowRight");
  await expect(tab(page, "Fill", "Display P3")).toBeFocused();
  await page.keyboard.press("Enter");
  const gray = "color(display-p3 0.501961 0.501961 0.501961)";
  await expect(paper).toHaveCSS("background-color", gray);
  await expect(field(page, "Fill channels")).toContainText("Within sRGB");
  await field(page, "Fill R").fill("1.2");
  await expect(field(page, "Fill channels")).toContainText("Use values from 0 to 1");
  await field(page, "Fill R").press("Enter");
  await expect(field(page, "Fill R")).toHaveValue("0.501961");
  await field(page, "Fill R").fill("1");
  await field(page, "Fill G").fill("0");
  await field(page, "Fill B").fill("0");
  await expect(field(page, "Fill channels")).toContainText("Outside sRGB");
  await expect(paper).toHaveCSS("background-color", gray);
  await field(page, "Fill B").press("Enter");
  const red = "color(display-p3 1 0 0)";
  await expect(paper).toHaveCSS("background-color", red);
  await button(page, "Undo").click();
  await expect(paper).toHaveCSS("background-color", gray);
  await button(page, "Redo").click();
  await expect(paper).toHaveCSS("background-color", red);
  await page.reload();
  await button(page, "Paper").click();
  await expect(tab(page, "Fill", "Display P3")).toHaveAttribute("aria-selected", "true");
  await expect(paper).toHaveCSS("background-color", red);
  await expect(tab(page, "Border", "sRGB")).toHaveAttribute("aria-selected", "true");
  await field(page, "Fill R").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("lantern-p3.png") });
  await tab(page, "Fill", "sRGB").click();
  await expect(field(page, "Fill hex")).toHaveValue("#ff0000");
  await button(page, "Undo").click();
  await expect(paper).toHaveCSS("background-color", red);
});

test("preserves imported P3 alpha in CSS, React, Tailwind, SVG and offline HTML", async ({
  page,
  browser,
}, info) => {
  await button(page, "Veil").click();
  await expect(field(page, "Fill opacity")).toHaveValue("0");
  await expect(field(page, "Fill G")).toHaveValue("1");
  await button(page, "Paper").click();
  await expect(tab(page, "Fill", "sRGB")).toHaveAttribute("aria-selected", "true");
  await button(page, "Flame").click();
  const flame = layer(page, "Flame");
  const red = "color(display-p3 1 0 0 / 0.625)";
  await expect(tab(page, "Fill", "Display P3")).toHaveAttribute("aria-selected", "true");
  await expect(flame).toHaveCSS("background-color", red);
  await expect(flame).toHaveCSS("border-top-color", "color(display-p3 0 1 0)");
  await expect(tab(page, "Border", "Display P3")).toHaveAttribute("aria-selected", "true");
  await button(page, "Inspect CSS").click();
  expect(await field(page, "Layer CSS").inputValue()).toContain("background-color: " + red);
  const format = field(page, "Export format");
  await format.selectOption("tsx");
  expect(await source(page, "Download TSX")).toContain(red);
  await format.selectOption("tailwind");
  expect(await source(page, "Download TSX")).toContain("bg-[color(display-p3_1_0_0_/_0.625)]");
  await format.selectOption("svg");
  expect(await source(page, "Download SVG")).toContain('fill="color(display-p3 1 0 0)"');
  await button(page, "Lantern").click();
  const html = info.outputPath("lantern.html");
  await (await download(page, "Export HTML")).saveAs(html);
  const offline = await browser.newPage({ offline: true, javaScriptEnabled: false });

  try {
    await offline.goto(pathToFileURL(html).href);
    await expect(offline.locator('[layer-name="Flame"]')).toHaveCSS("background-color", red);
    await expect(offline.locator('[layer-name="Title"]')).toHaveCSS(
      "-webkit-text-stroke-color",
      "color(display-p3 0 1 0)",
    );
  } finally {
    await offline.close();
  }
});

test("edits P3 gradient stops, shadows, text strokes and bound tokens", async ({ page }, info) => {
  await button(page, "Glow").click();
  await expect(tab(page, "Stop 1", "Display P3")).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, "Shadow 1", "Display P3")).toHaveAttribute("aria-selected", "true");
  await field(page, "Shadow 1 B").fill("0.125");
  await field(page, "Shadow 1 B").press("Enter");
  await expect(layer(page, "Glow")).toHaveCSS(
    "box-shadow",
    /color\(display-p3 0 1 0.125 \/ 0.25\)/,
  );
  await field(page, "Stop 1 B").fill("0.25");
  await field(page, "Stop 1 B").press("Enter");
  await expect(layer(page, "Glow")).toHaveCSS("background-image", /color\(display-p3 1 0 0.25\)/);
  await button(page, "Add gradient stop").click();

  // Browsers mix wide colors in Oklab, so the new stop has to carry the color that was drawn there.
  const drawn = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color =
      "color(from color-mix(in oklab, color(display-p3 1 0 0.25), #ffffff) display-p3 r g b)";
    const { color } = getComputedStyle(probe);
    probe.remove();

    return Number(color.split(" ")[2]);
  });

  expect(Number(await field(page, "Stop 2 G").inputValue())).toBeCloseTo(drawn, 3);
  await button(page, "Title").click();
  await expect(tab(page, "Text stroke", "Display P3")).toHaveAttribute("aria-selected", "true");
  await field(page, "Text stroke B").fill("0.25");
  await field(page, "Text stroke B").press("Enter");
  await expect(layer(page, "Title")).toHaveCSS(
    "-webkit-text-stroke-color",
    "color(display-p3 0 1 0.25)",
  );
  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Signal");
  await button(page, "Save token").click();
  await button(page, "Edit color token").click();
  await expect(tab(page, "Token", "Display P3")).toHaveAttribute("aria-selected", "true");
  await page.setViewportSize({ width: 900, height: 780 });
  await field(page, "Token B").fill("0.251234");
  await button(page, "Save token").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("token-p3.png") });
  await button(page, "Save token").click();
  await expect(layer(page, "Title")).toHaveCSS("color", "color(display-p3 1 0 0.251234)");
  await chooseLayer(page, button(page, "Lantern"), "Theme");
  expect(await source(page, "Download theme CSS")).toContain("color(display-p3 1 0 0.251234)");
});

test("exports a PNG whose pixels retain out-of-sRGB red", async ({ page }) => {
  await button(page, "Flame").click();
  await field(page, "Fill opacity").fill("100");
  await field(page, "Fill opacity").press("Enter");
  const png = await readFile(await (await download(page, "Download PNG")).path());

  const pixel = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const ctx = document.createElement("canvas").getContext("2d", { colorSpace: "display-p3" });

    if (!ctx) throw new Error("Missing P3 canvas");
    ctx.drawImage(image, 0, 0);

    return Array.from(ctx.getImageData(32, 32, 1, 1, { colorSpace: "display-p3" }).data);
  }, png.toString("base64"));

  expect(pixel).toEqual([255, 0, 0, 255]);
});
