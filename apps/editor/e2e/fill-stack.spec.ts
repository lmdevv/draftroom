import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const tile = (page: Page) => page.locator('[data-name="Tidepool"]');

const rows = (page: Page) => page.getByRole("button", { name: /^Edit fill \d+$/ });

const original = [36, 86, 120, 255];

async function change(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

async function save(page: Page, action: string, extension: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();
  const path = test.info().outputPath("Tidepool." + extension);
  await (await pending).saveAs(path);

  return path;
}

async function sample(page: Page) {
  await field(page, "Export scale").selectOption("1");
  const path = await save(page, "Download PNG", "png");
  const output = await page.context().newPage();
  await output.goto(pathToFileURL(path).href);

  const pixels = await output.locator("img").evaluate(async (el) => {
    if (!(el instanceof HTMLImageElement)) throw new Error("Missing export");
    await el.decode();
    const canvas = document.createElement("canvas");
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const ctx = canvas.getContext("2d");

    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(el, 0, 0);
    const pixel = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);

    return { middle: pixel(152, 92), edge: pixel(2, 92), corner: pixel(0, 0) };
  });

  await output.close();
  expect(pixels.edge).toEqual([18, 52, 86, 255]);
  expect(pixels.corner).toEqual([0, 0, 0, 0]);

  return pixels.middle;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "Tidepool.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<div layer-name="Tidepool" style="width:304px;height:184px;border-radius:20px;background:#245678;border:4px solid #123456"></div>',
    ),
  });
  await expect(tile(page)).toHaveCSS("background-color", "rgb(36, 86, 120)");
});

test("move and toggle independent paints, undo, reload and reopen exported HTML", async ({
  page,
}, info) => {
  await button(page, "Add fill").click();
  await expect(rows(page)).toHaveCount(2);
  await expect(page.locator(".camera [data-id]")).toHaveCount(1);
  await field(page, "Color").fill("#e69238");
  await change(page, "Fill opacity", "50");
  await button(page, "Edit fill 2").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("tidepool-paints.png") });
  const blended = await sample(page);
  expect([132, 133, 134]).toContain(blended[0]);
  expect([115, 116, 117]).toContain(blended[1]);
  expect([87, 88, 89]).toContain(blended[2]);
  expect(blended[3]).toBe(255);
  await zoomBy(page, 1.25);
  const box = await tile(page).boundingBox();

  if (!box) throw new Error("Missing zoomed layer");
  expect(box.width).toBeGreaterThan(304);
  const shot = await tile(page).screenshot();

  const painted = await page.evaluate(async (encoded) => {
    const img = new Image();
    img.src = "data:image/png;base64," + encoded;
    await img.decode();
    const ctx = document.createElement("canvas").getContext("2d");

    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(img, -Math.floor(img.width / 2), -Math.floor(img.height / 2));

    return Array.from(ctx.getImageData(0, 0, 1, 1).data);
  }, shot.toString("base64"));

  expect(painted).toEqual(blended);
  await button(page, "Move fill 1 down").click();
  await expect(button(page, "Edit fill 2")).toHaveAttribute("aria-pressed", "true");
  expect(await sample(page)).toEqual(original);
  await button(page, "Show fill 1").click();
  const faded = await sample(page);
  expect([127, 128]).toContain(faded[3]);
  await button(page, "Undo").click();
  await button(page, "Tidepool").click();
  expect(await sample(page)).toEqual(original);
  await button(page, "Undo").click();
  await button(page, "Tidepool").click();
  expect(await sample(page)).toEqual(blended);
  await page.reload();
  await button(page, "Tidepool").click();
  await expect(rows(page)).toHaveCount(2);
  await expect(field(page, "Color")).toHaveValue("#245678");
  const html = await save(page, "Export HTML", "html");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(html);
  await expect(rows(page)).toHaveCount(2);
  expect(await sample(page)).toEqual(blended);
  await button(page, "Remove fill 2").click();
  await expect(rows(page)).toHaveCount(0);
  await expect(field(page, "Fill opacity")).toHaveValue("50");
  expect(await sample(page)).toEqual(faded);
});

test("the active gradient uses canvas handles and a moved token still drives CSS", async ({
  page,
}, info) => {
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Lagoon");
  await button(page, "Save token").click();
  await button(page, "Add fill").click();
  await field(page, "Fill type").selectOption("linear");
  await change(page, "Gradient angle", "90");
  await change(page, "Fill opacity", "70");
  await field(page, "Stop 1 color").fill("#ef8754");
  await button(page, "Edit gradient on canvas").click();
  const point = page.locator('[data-gradient-stop="0"]');
  await expect(point).toBeVisible();
  const rect = await point.boundingBox();

  if (!rect) throw new Error("Missing gradient start");
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2 + 48, rect.y + rect.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(Number(await field(page, "Stop 1 position").inputValue())).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1100, height: 740 });
  await zoomBy(page, 0.8);
  await button(page, "Edit fill 1").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("tidepool-gradient.png") });
  await button(page, "Move fill 2 up").click();
  await expect(point).toHaveCount(0);
  await expect(field(page, "Color")).toHaveValue("#245678");
  await field(page, "Export format").selectOption("css");
  const css = await readFile(await save(page, "Download CSS", "css"), "utf8");
  expect(css).toContain("linear-gradient(var(--color-");
  expect(css).toContain("90deg");
  await button(page, "Edit fill 2").click();
  await expect(field(page, "Fill opacity")).toHaveValue("70");
  await button(page, "Remove fill 2").click();
  await expect(tile(page)).toHaveCSS("background-color", "rgb(36, 86, 120)");
});

test("image fills survive web export and a hidden image never leaks into HTML", async ({
  page,
}) => {
  const src = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 60;
    canvas.height = 40;
    const ctx = canvas.getContext("2d");

    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#ff8033";
    ctx.fillRect(0, 0, 60, 40);

    return canvas.toDataURL();
  });

  await button(page, "Add fill").click();
  await field(page, "Fill type").selectOption("image");
  const pending = page.waitForEvent("filechooser");
  await button(page, "Replace image").click();
  await (
    await pending
  ).setFiles({
    name: "Dune.png",
    mimeType: "image/png",
    buffer: Buffer.from(src.slice(src.indexOf(",") + 1), "base64"),
  });
  await expect(button(page, "Replace image").locator("img")).toHaveAttribute("src", src);
  await field(page, "Image fit").selectOption("contain");
  await change(page, "Fill opacity", "50");
  const before = await sample(page);
  expect(before).not.toEqual(original);
  await button(page, "Show fill 1").click();
  expect(await readFile(await save(page, "Export HTML", "html"), "utf8")).not.toContain(src);
  await button(page, "Show fill 1").click();
  const html = await save(page, "Export HTML", "html");
  expect((await readFile(html, "utf8")).split(src)).toHaveLength(2);
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(html);
  await button(page, "Edit fill 1").click();
  await expect(field(page, "Image fit")).toHaveValue("contain");
  expect(await sample(page)).toEqual(before);
  await expect(field(page, "Fill opacity")).toHaveValue("50");
});

test("three text paints clip to letters, remain editable and travel together in HTML", async ({
  page,
}, info) => {
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "Inlet.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<p layer-name="Inlet" style="font-size:68px;width:340px;height:100px;font-weight:700;color:#245678">Inlet</p>',
    ),
  });
  const label = page.locator('[data-name="Inlet"]');
  await button(page, "Add fill").click();
  await field(page, "Color").fill("#e69238");
  await change(page, "Fill opacity", "50");
  await button(page, "Add fill").click();
  await field(page, "Fill type").selectOption("linear");
  await field(page, "Stop 1 color").fill("#2fd6ca");
  await change(page, "Fill opacity", "80");
  await expect(rows(page)).toHaveCount(3);
  await expect(label).toHaveCSS("background-clip", "text, text, text");
  const before = await label.evaluate((el) => getComputedStyle(el).backgroundImage);
  await button(page, "Edit fill 2").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("tidepool-text.png") });
  const html = await save(page, "Export HTML", "html");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(html);
  await expect(rows(page)).toHaveCount(3);
  await expect(label).toHaveCSS("background-image", before);
  await expect(label).toHaveCSS("background-clip", "text, text, text");
  await label.dblclick();
  await expect(field(page, "Edit on canvas")).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await field(page, "Edit on canvas").fill("Channel");
  await field(page, "Edit on canvas").press("Control+Enter");
  await expect(label).toHaveText("Channel");
  await expect(label).toHaveCSS("background-image", before);
});

test("per-fill Multiply blends within the layer only, matches PNG, keeps mode across hide/reorder/HTML, and works on text", async ({
  page,
}, info) => {
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "BlendScene.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<div layer-name="Stage" style="position:relative;width:360px;height:220px;background:#ffff00"><div layer-name="Chip" style="position:absolute;left:40px;top:30px;width:200px;height:120px;background:#80c0ff"></div></div>',
    ),
  });

  const chip = page.locator('[data-name="Chip"]');
  await chip.click();
  await button(page, "Add fill").click();
  await field(page, "Color").fill("#ff8080");
  await expect(rows(page)).toHaveCount(2);

  // Only non-bottom fills have the blend mode drop button.
  await expect(button(page, "Blend mode for fill 1")).toBeVisible();
  await expect(button(page, "Blend mode for fill 2")).toHaveCount(0);
  await expect(button(page, "Blend mode for fill 1")).not.toHaveAttribute("data-blended", "true");

  // Open the menu and verify all 17 modes appear in Paper's exact order.
  await button(page, "Blend mode for fill 1").click();

  const labels = await page
    .getByRole("menu", { name: "Fill 1 blend mode" })
    .getByRole("menuitemradio")
    .allTextContents();

  expect(labels).toEqual([
    "Normal",
    "Darken",
    "Multiply",
    "Color Burn",
    "Lighten",
    "Screen",
    "Plus Lighter",
    "Color Dodge",
    "Overlay",
    "Soft Light",
    "Hard Light",
    "Difference",
    "Exclusion",
    "Hue",
    "Saturation",
    "Color",
    "Luminosity",
  ]);
  await page.screenshot({ path: info.outputPath("fill-blend-menu.png") });

  // Pick Multiply (one undo step) and verify icon highlights, CSS matches, and canvas + PNG pixels equal multiplied color.
  await page
    .getByRole("menu", { name: "Fill 1 blend mode" })
    .getByRole("menuitemradio", { name: "Multiply", exact: true })
    .click();
  await expect(button(page, "Blend mode for fill 1")).toHaveAttribute("data-blended", "true");
  await expect(chip).toHaveCSS("background-blend-mode", "multiply, normal");
  await page.screenshot({ path: info.outputPath("fill-blend-active.png") });

  const sampleBuffer = async (buf: Buffer) =>
    page.evaluate(async (encoded) => {
      const img = new Image();
      img.src = "data:image/png;base64," + encoded;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Canvas unavailable");
      ctx.drawImage(img, 0, 0);

      return Array.from(
        ctx.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data,
      );
    }, buf.toString("base64"));

  // #ff8080 (255,128,128) * #80c0ff (128,192,255) = (128, 96, 128); yellow #ffff00 behind must not affect it.
  const canvasPixel = await sampleBuffer(await chip.screenshot());
  expect(canvasPixel[0]).toBeGreaterThanOrEqual(127);
  expect(canvasPixel[0]).toBeLessThanOrEqual(129);
  expect(canvasPixel[1]).toBeGreaterThanOrEqual(95);
  expect(canvasPixel[1]).toBeLessThanOrEqual(97);
  expect(canvasPixel[2]).toBeGreaterThanOrEqual(127);
  expect(canvasPixel[2]).toBeLessThanOrEqual(129);
  expect(canvasPixel[3]).toBe(255);

  await field(page, "Export scale").selectOption("1");
  const pngPath = await save(page, "Download PNG", "png");
  const pngPixel = await sampleBuffer(await readFile(pngPath));
  expect(pngPixel).toEqual(canvasPixel);

  // Hiding and re-showing fill 1 preserves its Multiply mode.
  await button(page, "Show fill 1").click();
  await expect(chip).toHaveCSS("background-blend-mode", "normal");
  await button(page, "Show fill 1").click();
  await expect(chip).toHaveCSS("background-blend-mode", "multiply, normal");
  expect(await sampleBuffer(await chip.screenshot())).toEqual(canvasPixel);

  // Moving fill 1 to the bottom hides its blend control and disables its effect; moving back up restores it.
  await button(page, "Move fill 1 down").click();
  await expect(button(page, "Blend mode for fill 2")).toHaveCount(0);
  await expect(chip).toHaveCSS("background-blend-mode", "normal, normal");
  const unblendedPixel = await sampleBuffer(await chip.screenshot());
  expect(unblendedPixel).toEqual([128, 192, 255, 255]);

  await button(page, "Move fill 2 up").click();
  await expect(button(page, "Blend mode for fill 1")).toHaveAttribute("data-blended", "true");
  await expect(chip).toHaveCSS("background-blend-mode", "multiply, normal");

  // One-step undo of a blend mode choice.
  await button(page, "Blend mode for fill 1").click();
  await page
    .getByRole("menu", { name: "Fill 1 blend mode" })
    .getByRole("menuitemradio", { name: "Screen", exact: true })
    .click();
  await expect(chip).toHaveCSS("background-blend-mode", "screen, normal");
  await button(page, "Undo").click();
  await chip.click();
  await expect(chip).toHaveCSS("background-blend-mode", "multiply, normal");

  // HTML export and plain CSS import round trip.
  const htmlPath = await save(page, "Export HTML", "html");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(htmlPath);
  await expect(page.locator('[data-name="Chip"]')).toHaveCSS(
    "background-blend-mode",
    "multiply, normal",
  );

  // Plain CSS (without Draftroom metadata) imports background-blend-mode into fills.
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "PlainCss.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<div layer-name="PlainBlend" style="width:180px;height:100px;background-image:linear-gradient(#ff8080, #ff8080), linear-gradient(#80c0ff, #80c0ff);background-blend-mode:multiply, normal"></div>',
    ),
  });
  const plainBlend = page.locator('[data-name="PlainBlend"]');
  await expect(plainBlend).toHaveCSS("background-blend-mode", "multiply, normal");
  await expect(rows(page)).toHaveCount(2);
  await expect(button(page, "Blend mode for fill 1")).toHaveAttribute("data-blended", "true");

  // Text layers also support per-fill blend modes.
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "BlendText.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<p layer-name="Headline" style="font-size:64px;width:240px;height:90px;font-weight:900;color:#80c0ff">██</p>',
    ),
  });
  const headline = page.locator('[data-name="Headline"]');
  await button(page, "Add fill").click();
  await field(page, "Color").fill("#ff8080");
  await button(page, "Blend mode for fill 1").click();
  await page
    .getByRole("menu", { name: "Fill 1 blend mode" })
    .getByRole("menuitemradio", { name: "Multiply", exact: true })
    .click();
  await expect(headline).toHaveCSS("background-blend-mode", "multiply, normal");
});
