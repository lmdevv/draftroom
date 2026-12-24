import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { test, expect, type Page } from "@playwright/test";

const prism =
  '<article layer-name="Prism" style="position:relative;width:480px;height:320px;background:linear-gradient(90deg, #163b57 50%,#ffc279 50%)">' +
  '<div layer-name="Glass" style="position:absolute;left:100px;top:40px;width:280px;height:104px;background:rgba(255,255,255,0.25);border-radius:18px;backdrop-filter:blur(15px)"></div>' +
  '<div layer-name="Ink" style="position:absolute;left:100px;top:176px;width:280px;height:104px;background:#e44961;mix-blend-mode:multiply;filter:blur(8px);border-radius:18px;box-shadow:2px 8px 8px rgba(0,0,0,.4)"></div></article>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const layer = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

async function open(page: Page, html = prism) {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "prism.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(layer(page, "Prism")).toBeVisible();
}

async function edit(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

test("Prism separates fill alpha from layer opacity and keeps selection handles sharp", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Glass").click();
  await expect(field(page, "Fill opacity")).toHaveValue("25");
  await expect(field(page, "Backdrop blur")).toHaveValue("15");
  await edit(page, "Fill opacity", "40");
  await edit(page, "Backdrop blur", "6.5");
  const glass = layer(page, "Glass");
  await expect(glass).toHaveCSS("background-color", "rgba(255, 255, 255, 0.4)");
  await expect(glass).toHaveCSS("opacity", "1");
  await expect(glass).toHaveCSS("backdrop-filter", "blur(6.5px)");
  await button(page, "Undo").click();
  await expect(glass).toHaveCSS("backdrop-filter", "blur(15px)");
  await button(page, "Ink").click();
  const ink = layer(page, "Ink");
  await expect(field(page, "Blend mode")).toHaveValue("multiply");
  await expect(ink).toHaveCSS("filter", "blur(8px)");
  await expect(page.locator(".selection-overlay .bounds")).toBeVisible();
  await page.locator(".compositing").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("prism-ink.png") });
  await page.setViewportSize({ width: 900, height: 780 });
  await page.screenshot({ path: info.outputPath("prism-narrow.png") });
  await field(page, "Blend mode").selectOption("screen");
  await edit(page, "Layer blur", "-1");
  await expect(ink).toHaveCSS("filter", "none");
  await page.reload();
  await expect(ink).toHaveCSS("mix-blend-mode", "screen");
  await expect(ink).toHaveCSS("filter", "none");
});

test("swapping translucent text and stroke moves both alphas and keeps layer opacity", async ({
  page,
}) => {
  await open(
    page,
    '<p layer-name="Prism" style="color:rgba(20,40,60,.7);-webkit-text-stroke:2px rgba(80,100,120,.35);opacity:.9">Glass</p>',
  );
  const label = layer(page, "Prism");
  await expect(field(page, "Text stroke opacity")).toHaveValue("35");
  await edit(page, "Text stroke opacity", "60");
  await page.keyboard.press("Shift+x");
  await expect(label).toHaveCSS("color", "rgba(80, 100, 120, 0.6)");
  await expect(label).toHaveCSS("-webkit-text-stroke-color", "rgba(20, 40, 60, 0.7)");
  await expect(label).toHaveCSS("opacity", "0.9");
});

test("gradient opacity multiplies each stop independently of the border", async ({ page }) => {
  await open(
    page,
    '<article layer-name="Prism" style="width:200px;height:200px;background:linear-gradient(90deg,rgba(10,20,30,.25),#fff);border:3px solid rgba(60,70,80,.4)"></article>',
  );
  const tile = layer(page, "Prism");
  await expect(field(page, "Border opacity")).toHaveValue("40");
  await edit(page, "Fill opacity", "60");
  await expect(tile).toHaveCSS(
    "background-image",
    "linear-gradient(90deg, rgba(10, 20, 30, 0.15) 0%, rgba(255, 255, 255, 0.6) 100%)",
  );
  await edit(page, "Border opacity", "30");
  await edit(page, "Border width", "5");
  await expect(tile).toHaveCSS("border", "5px solid rgba(60, 70, 80, 0.3)");
  await expect(field(page, "Stop 1 opacity")).toHaveValue("25");
});

test("filter chains and unsupported units report a partial import", async ({ page }) => {
  await open(
    page,
    prism.replace("blur(8px)", "blur(8px) contrast(2)").replace("blur(15px)", "blur(1em)"),
  );
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");
  await expect(layer(page, "Ink")).toHaveCSS("filter", "none");
  await expect(layer(page, "Ink")).toHaveCSS("mix-blend-mode", "multiply");
  await expect(layer(page, "Glass")).toHaveCSS("backdrop-filter", "none");
});

async function comparePixels(page: Page, expected: Buffer, actual: Buffer) {
  const difference = await page.evaluate(
    async ([reference, result]) => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 320;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Missing canvas");

      const pixels = async (data: string) => {
        const img = new Image();
        img.src = "data:image/png;base64," + data;
        await img.decode();

        if (img.naturalWidth !== 480 || img.naturalHeight !== 320)
          throw new Error("Unexpected image dimensions");
        ctx.clearRect(0, 0, 480, 320);
        ctx.drawImage(img, 0, 0);

        return ctx.getImageData(0, 0, 480, 320).data;
      };

      const a = await pixels(reference);
      const b = await pixels(result);

      return a.reduce(
        (max, channel, index) => Math.max(max, Math.abs(channel - (b[index] ?? -255))),
        0,
      );
    },
    [expected.toString("base64"), actual.toString("base64")] as const,
  );

  // Chromium rounds a few antialiased corners differently when rasterizing SVG foreignObject.
  expect(difference).toBeLessThanOrEqual(2);
}

const nested = prism
  .replace("mix-blend-mode:multiply", "opacity:.7;mix-blend-mode:multiply")
  .replace(
    "</div></article>",
    '<div layer-name="Stripe" style="position:absolute;left:32px;top:24px;width:196px;height:56px;background:#52b4bc"></div></div></article>',
  );

for (const [name, markup] of [
  ["prism", prism],
  ["nested", nested],
] as const) {
  test(
    name + " live canvas, offline HTML and downloaded pixels agree with native CSS",
    async ({ page, browser }, info) => {
      await open(page, markup);
      await page.keyboard.press("Escape");
      await page.mouse.move(2, 2);
      const offline = await browser.newPage({ offline: true });

      try {
        await offline.setContent(markup);

        const reference = await offline
          .locator("article")
          .screenshot({ path: info.outputPath(name + "-css.png") });

        const compare = (image: Buffer) => comparePixels(offline, reference, image);
        await compare(
          await layer(page, "Prism").screenshot({ path: info.outputPath(name + "-stage.png") }),
        );
        await button(page, "Prism").click();
        const next = page.waitForEvent("download");
        await button(page, "Export HTML").click();
        const html = info.outputPath("prism.html");
        await (await next).saveAs(html);
        await offline.goto(pathToFileURL(html).href);
        await compare(
          await offline.locator("main").screenshot({ path: info.outputPath(name + "-html.png") }),
        );
        await field(page, "Export scale").selectOption("1");
        const pending = page.waitForEvent("download");
        await button(page, "Download PNG").click();
        const png = info.outputPath(name + "-png.png");
        await (await pending).saveAs(png);
        await compare(await readFile(png));
      } finally {
        await offline.close();
      }
    },
  );
}
