import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const original = "72px 12px 54px 0px";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const sticker = (page: Page) => page.locator('[data-name="Sticker"]');

async function open(page: Page, radius = "border-radius:72px 12px 54px 0") {
  const html =
    '<article layer-name="Sticker" style="position:relative;width:360px;height:220px;' +
    radius +
    ';overflow:hidden;background:#183644"><div layer-name="Panel" style="position:absolute;left:0;top:0;width:180px;height:220px;background:#d64b32"></div></article>';

  await page.goto("/");
  await button(page, "New document").click();
  await page
    .getByLabel("Open file")
    .setInputFiles({ name: "sticker.html", mimeType: "text/html", buffer: Buffer.from(html) });
  await expect(sticker(page)).toBeVisible();
}

test("independent corners clip child hits at any zoom, survive undo and reopen", async ({
  page,
}, info) => {
  await open(page);
  const frame = sticker(page);
  await expect(frame).toHaveCSS("border-radius", original);

  const hit = () =>
    frame.evaluate((node) => {
      const box = node.getBoundingClientRect();

      const at = (inset: number) =>
        document
          .elementFromPoint(box.left + box.width * 0.03, box.top + box.height * inset)
          ?.closest("[data-name]")
          ?.getAttribute("data-name");

      return [at(0.05), at(0.95)];
    });

  expect(await hit()).toEqual([undefined, "Panel"]);
  await zoomBy(page, 1.25);
  expect(await hit()).toEqual([undefined, "Panel"]);
  const corner = page.getByLabel("Bottom left radius");
  await corner.fill("120");
  // Escape keeps the entry, as in Paper.
  await corner.press("Escape");
  await expect(corner).toHaveValue("120");
  await button(page, "Undo").click();
  await expect(corner).toHaveValue("0");
  await corner.fill("80");
  await corner.press("Enter");
  await expect(frame).toHaveCSS("border-radius", "72px 12px 54px 80px");
  expect(await hit()).toEqual([undefined, undefined]);
  await page.screenshot({ path: info.outputPath("sticker-edit.png") });
  await button(page, "Undo").click();
  await expect(frame).toHaveCSS("border-radius", original);
  await button(page, "Redo").click();
  await page.reload();
  await expect(frame).toHaveCSS("border-radius", "72px 12px 54px 80px");
  await button(page, "Sticker").click();
  await expect(corner).toHaveValue("80");
  const width = page.getByLabel("width", { exact: true });
  await width.fill("290");
  await width.press("Enter");
  await expect(frame).toHaveCSS("width", "290px");
  await expect(frame).toHaveCSS("border-radius", "72px 12px 54px 80px");
});

test("linking, splitting and applying a pill preserve the other layer and support style paste", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, "border-top-left-radius:108px");
  await expect(sticker(page)).toHaveCSS("border-radius", "108px 0px 0px");
  const toggle = button(page, "Independent corners");
  await toggle.click();
  await expect(page.getByLabel("radius", { exact: true })).toHaveValue("108");
  await toggle.click();
  await expect(page.getByLabel("Bottom right radius")).toHaveValue("108");
  await page.setViewportSize({ width: 720, height: 820 });
  const field = page.getByLabel("Top right radius");
  expect(await field.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  await field.fill("0");
  await field.press("Enter");
  await page.screenshot({ path: info.outputPath("sticker-compact.png") });
  await page.setViewportSize({ width: 1200, height: 820 });
  await button(page, "Copy styles").click();
  await expect(page.locator("output.status")).toHaveText("Copied styles");
  await button(page, "Panel").click();
  await button(page, "Paste styles").click();
  const panel = page.locator('[data-name="Panel"]');
  await expect(panel).toHaveCSS("border-radius", "108px 0px 108px 108px");
  await button(page, "Pill corners").click();
  await expect(panel).toHaveCSS("border-radius", "9999px");
  await expect(sticker(page)).toHaveCSS("border-radius", "108px 0px 108px 108px");
  await button(page, "Undo").click();
  await expect(panel).toHaveCSS("border-radius", "108px 0px 108px 108px");
});

test("downloaded PNG pixels and offline HTML keep asymmetric clipping", async ({
  page,
  browser,
}, info) => {
  await open(page);
  const offline = await browser.newPage({ offline: true });

  async function download(name: string) {
    const pending = page.waitForEvent("download");
    await button(page, name).click();
    const file = await pending;
    const path = info.outputPath(file.suggestedFilename());
    await file.saveAs(path);
    await offline.goto(pathToFileURL(path).href);

    return path;
  }

  try {
    await download("Download PNG");
    const image = offline.locator("img");

    const pixels = await image.evaluate(async (node) => {
      if (!(node instanceof HTMLImageElement)) throw new Error("Missing PNG");
      await node.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 360;
      canvas.height = 220;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Missing context");
      ctx.drawImage(node, 0, 0, 360, 220);
      const alpha = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[3];

      return [alpha(8, 8), alpha(351, 8), alpha(351, 211), alpha(8, 211)];
    });

    expect(pixels).toEqual([0, 255, 0, 255]);
    await image.screenshot({ path: info.outputPath("sticker-png.png") });

    const path = await download("Export HTML");
    await expect(offline.locator("main")).toHaveCSS("border-radius", original);
    await expect(offline.locator("main")).toHaveCSS("overflow", "hidden");
    await button(page, "New document").click();
    await page.getByLabel("Open file").setInputFiles(path);
    await expect(sticker(page)).toHaveCSS("border-radius", original);
    await expect(page.getByLabel("Bottom right radius")).toHaveValue("54");
  } finally {
    await offline.close();
  }
});

test("unsupported elliptical radii report an omission instead of becoming a circular radius", async ({
  page,
}) => {
  await open(page, "border-radius:36px / 8px");
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");
  await expect(sticker(page)).toHaveCSS("border-radius", "0px");
});
