import { pathToFileURL } from "node:url";
import { test, expect, type Page } from "@playwright/test";

const sunrise = "linear-gradient(125deg,#183644 0%,rgba(222,80,54,0.7) 42%,#ffd680 100%)";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const art = (page: Page) => page.locator('[data-name="Dawn"]');

const background = (page: Page) =>
  art(page).evaluate((node) => getComputedStyle(node).backgroundImage);

async function open(page: Page, paint = sunrise, content = "") {
  const html =
    '<article layer-name="Dawn" style="position:relative;width:420px;height:240px;border-radius:32px;background:' +
    paint +
    '">' +
    content +
    "</article>";

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "dawn.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(art(page)).toBeVisible();
}

async function edit(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

test("Dawn imports editable stops, changes direction and restores the hidden fill", async ({
  page,
}, info) => {
  await open(page);
  expect(await background(page)).toContain("rgba(222, 80, 54, 0.7) 42%");
  await expect(field(page, "Gradient angle")).toHaveValue("125");
  await expect(field(page, "Stop 2 opacity")).toHaveValue("70");
  await edit(page, "Gradient angle", "90");
  await edit(page, "Stop 2 position", "36");
  await edit(page, "Stop 2 opacity", "60");
  await field(page, "Stop 2 color").fill("#fe5646");
  expect(await background(page)).toContain("rgba(254, 86, 70, 0.6) 36%");
  await button(page, "Add gradient stop").click();
  await expect(field(page, "Stop 3 position")).toHaveValue("68");
  await expect(field(page, "Stop 3 opacity")).toHaveValue("80");
  await expect(field(page, "Stop 3 color")).toHaveValue("#ffa66a");
  await button(page, "Reverse gradient").click();
  await expect(field(page, "Stop 3 position")).toHaveValue("64");
  await button(page, "Undo").click();
  await button(page, "Dawn").click();
  await expect(field(page, "Stop 3 position")).toHaveValue("68");
  await button(page, "Remove gradient stop 3").click();
  await page.locator(".gradient-editor").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("dawn-linear.png") });
  const paint = await background(page);
  await button(page, "Show fill").click();
  await expect(art(page)).toHaveCSS("background-image", "none");
  await page.reload();
  await button(page, "Dawn").click();
  await button(page, "Show fill").click();
  expect(await background(page)).toBe(paint);
  await page.keyboard.press("Shift+x");
  expect(await background(page)).toBe(paint);
});

test("convert solid fills and keep stop colors while changing radial and conic centers", async ({
  page,
}, info) => {
  await open(page, "#163045");
  const type = field(page, "Fill type");
  await type.selectOption("linear");
  await expect(field(page, "Stop 1 color")).toHaveValue("#163045");
  await expect(button(page, "Remove gradient stop 1")).toBeDisabled();
  await field(page, "Stop 2 color").fill("#fcc449");
  await type.selectOption("radial");
  await field(page, "Shape").selectOption("circle");
  await edit(page, "Gradient center X", "25");
  await edit(page, "Gradient center Y", "65");
  expect(await background(page)).toContain("radial-gradient(circle at 25% 65%");
  await type.selectOption("conic");
  await edit(page, "Gradient angle", "35");
  expect(await background(page)).toContain("conic-gradient(from 35deg at 25% 65%");
  await page.setViewportSize({ width: 900, height: 780 });
  await page.locator(".gradient-editor").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("dawn-conic.png") });
  await type.selectOption("solid");
  await expect(field(page, "Color")).toHaveValue("#163045");
  await expect(art(page)).toHaveCSS("background-image", "none");
  await button(page, "Undo").click();
  expect(await background(page)).toContain("conic-gradient(");
});

test("copying a gradient to text clips to editable glyphs and survives HTML import", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(
    page,
    "linear-gradient(to right,teal,red,orange)",
    '<p layer-name="Title" style="position:absolute;left:10px;top:60px;font-size:72px;font-weight:800;width:400px;height:120px">Aurora</p>',
  );
  await expect(field(page, "Stop 2 position")).toHaveValue("50");
  await button(page, "Copy styles").click();
  await expect(page.locator("output.status")).toHaveText("Copied styles");
  await button(page, "Show fill").click();
  await button(page, "Title").click();
  await button(page, "Paste styles").click();
  const title = page.locator('[data-name="Title"]');
  await expect(title).toHaveCSS("background-clip", "text");
  await expect(title).toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await page.screenshot({ path: info.outputPath("dawn-text.png") });
  const pending = page.waitForEvent("download");
  await button(page, "Export HTML").click();
  const path = info.outputPath("title.html");
  await (await pending).saveAs(path);
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(path);
  await expect(title).toHaveAttribute("data-kind", "Text");
  await expect(title).toHaveCSS("background-clip", "text");
  await expect(field(page, "Gradient angle")).toHaveValue("90");
  await expect(title).toHaveText("Aurora");
});

test("downloaded PNG and offline HTML preserve clipping, alpha and color direction", async ({
  page,
  browser,
}, info) => {
  await open(page, "linear-gradient(90deg,#183644 25%,rgba(222,80,54,0.5) 75%)");
  const offline = await browser.newPage({ offline: true });

  try {
    const pending = page.waitForEvent("download");
    await button(page, "Download PNG").click();
    const path = info.outputPath("dawn.png");
    await (await pending).saveAs(path);
    await offline.goto(pathToFileURL(path).href);
    const image = offline.locator("img");

    const pixels = await image.evaluate(async (node) => {
      if (!(node instanceof HTMLImageElement)) throw new Error("Missing PNG");
      await node.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 420;
      canvas.height = 240;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Missing context");
      ctx.drawImage(node, 0, 0, 420, 240);
      const sample = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);

      return { corner: sample(0, 0), left: sample(80, 120), right: sample(340, 120) };
    });

    expect(pixels.corner[3]).toBe(0);
    expect(pixels.left).toEqual([24, 54, 68, 255]);
    expect(pixels.right[3]).toBe(128);
    expect(pixels.right[0]).toBeCloseTo(222, -1);
    await image.screenshot({ path: info.outputPath("dawn-png.png") });
    const next = page.waitForEvent("download");
    await button(page, "Export HTML").click();
    const html = info.outputPath("dawn.html");
    await (await next).saveAs(html);
    await offline.goto(pathToFileURL(html).href);
    await expect(offline.locator("main")).toHaveCSS("background-image", await background(page));
  } finally {
    await offline.close();
  }
});

test("radial and conic CSS keep off-center positions and coincident stops", async ({ page }) => {
  await open(page, "radial-gradient(circle at 25% 65%, #fff, #008 40%, #880 40%, transparent)");
  await expect(field(page, "Shape")).toHaveValue("circle");
  await expect(field(page, "Gradient center Y")).toHaveValue("65");
  await expect(field(page, "Stop 3 position")).toHaveValue("40");
  await expect(field(page, "Stop 4 opacity")).toHaveValue("0");
  await open(page, "conic-gradient(from 115deg at 60% 40%,#f00,teal,#f00)");
  await expect(field(page, "Gradient angle")).toHaveValue("115");
  await expect(field(page, "Gradient center X")).toHaveValue("60");
  await expect(field(page, "Stop 2 position")).toHaveValue("50");
});

test("unsupported gradient units report an omission and keep the underlying solid color", async ({
  page,
}) => {
  await open(page, "linear-gradient(red 2px,blue 120px) #abcdab");
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");
  await expect(art(page)).toHaveCSS("background-color", "rgb(171, 205, 171)");
  await expect(field(page, "Fill type")).toHaveValue("solid");
});
