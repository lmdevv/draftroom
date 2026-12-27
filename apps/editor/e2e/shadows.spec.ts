import { pathToFileURL } from "node:url";
import { test, expect, type Page } from "@playwright/test";

const stack =
  "inset 3px 5px 12px 1px rgba(255,235,190,0.7),12px 20px 24px -4px rgba(89,49,26,0.55)";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const tile = (page: Page) => page.locator('[data-name="Clay"]');

const paint = (page: Page) => tile(page).evaluate((node) => getComputedStyle(node).boxShadow);

const row = (page: Page, index: number) =>
  page.getByRole("group", { name: "Shadow " + String(index), exact: true });

async function open(page: Page, shadow = stack, extra = "") {
  const html =
    '<article layer-name="Wall" style="width:456px;height:320px;position:relative;background:#f1e4d2;color:#332211"><div layer-name="Clay" style="position:absolute;left:78px;top:54px;width:300px;height:192px;border-radius:28px;background:#da7548;box-shadow:' +
    shadow +
    '"></div>' +
    extra +
    "</article>";

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "clay.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(tile(page)).toBeVisible();
}

async function edit(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

test("Clay edits an ordered stack, hides individual shadows and undoes removal", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Clay").click();
  expect(await paint(page)).toBe(
    "rgba(255, 235, 190, 0.7) 3px 5px 12px 1px inset, rgba(89, 49, 26, 0.55) 12px 20px 24px -4px",
  );
  await expect(field(page, "Shadow 2 Spread")).toHaveValue("-4");
  await page.locator(".shadow-controls").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("clay-edit.png") });
  await edit(page, "Shadow 2 X", "-12.5");
  await edit(page, "Shadow 2 Y", "-16");
  await edit(page, "Shadow 2 Blur", "-1");
  await edit(page, "Shadow 2 Spread", "6");
  await edit(page, "Shadow 2 opacity", "45");
  await field(page, "Shadow 2 hex").fill("#762baa");
  await field(page, "Shadow 2 hex").press("Enter");
  await field(page, "Shadow 2 type").selectOption("inner");
  await row(page, 2).getByRole("button", { name: "Move up" }).click();
  const first = "rgba(118, 43, 170, 0.45) -12.5px -16px 0px 6px inset";
  expect((await paint(page)).startsWith(first)).toBe(true);
  await row(page, 2).getByRole("button", { name: "Show shadow" }).click();
  await expect(tile(page)).toHaveCSS("box-shadow", first);
  await page.reload();
  await button(page, "Clay").click();
  await expect(tile(page)).toHaveCSS("box-shadow", first);
  await row(page, 1).getByRole("button", { name: "Remove shadow" }).click();
  await expect(tile(page)).toHaveCSS("box-shadow", "none");
  await button(page, "Undo").click();
  await expect(tile(page)).toHaveCSS("box-shadow", first);
  await button(page, "Clay").click();
  await button(page, "Add shadow").click();
  await expect(field(page, "Shadow 3 type")).toHaveValue("drop");
  await page.setViewportSize({ width: 900, height: 780 });
  await page.locator(".shadow-controls").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("clay-narrow.png") });
});

test("style paste to text carries current color, defaults, transparent paint and hidden entries", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(
    page,
    "1px 2px, inset 0 0 4px transparent, -1px 0 teal",
    '<p layer-name="Label" style="position:absolute;top:264px;left:40px">Clay</p>',
  );
  await button(page, "Clay").click();
  await expect(field(page, "Shadow 2 opacity")).toHaveValue("0");
  await row(page, 3).getByRole("button", { name: "Show shadow" }).click();
  await button(page, "Copy styles").click();
  await expect(page.locator("output.status")).toHaveText("Copied styles");
  await button(page, "Label").click();
  await button(page, "Paste styles").click();
  await expect(field(page, "Shadow 3 hex")).toHaveValue("#008080");
  await expect(page.locator('[data-name="Label"]')).toHaveCSS(
    "box-shadow",
    "rgb(51, 34, 17) 1px 2px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 4px 0px inset",
  );
});

test("a partially unsupported stack reports the omission and keeps the fill", async ({ page }) => {
  await open(page, "0 2px red, 1em 0 blue");
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");
  await expect(tile(page)).toHaveCSS("box-shadow", "none");
  await expect(tile(page)).toHaveCSS("background-color", "rgb(218, 117, 72)");
});

test("offline HTML and PNG preserve the inner light, soft shadow and parent clipping", async ({
  page,
  browser,
}, info) => {
  await open(
    page,
    stack,
    '<div style="position:absolute;left:4px;top:4px;width:30px;height:30px;overflow:hidden"><div style="width:20px;height:20px;background:white;box-shadow:16px 0 black"></div></div>',
  );
  const offline = await browser.newPage({ offline: true });

  try {
    const download = page.waitForEvent("download");
    await button(page, "Download PNG").click();
    const png = info.outputPath("clay-tile.png");
    await (await download).saveAs(png);
    await offline.goto(pathToFileURL(png).href);

    const pixels = await offline.locator("img").evaluate(async (node) => {
      if (!(node instanceof HTMLImageElement)) throw new Error("Missing image");
      await node.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 456;
      canvas.height = 320;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Missing context");
      ctx.drawImage(node, 0, 0, 456, 320);
      const sample = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);

      return {
        body: sample(200, 160),
        inner: sample(200, 56),
        outer: sample(200, 250),
        fade: sample(200, 266),
        clipped: sample(36, 14),
        edge: sample(31, 14),
      };
    });

    expect(pixels.body).toEqual([218, 117, 72, 255]);
    expect(pixels.inner[1]).toBeGreaterThan(150);
    expect(pixels.outer[0]).toBeLessThan(200);
    expect(pixels.fade[0]).toBeGreaterThan(pixels.outer[0] ?? 255);
    expect(pixels.fade[0]).toBeLessThan(241);
    expect(pixels.edge).toEqual([0, 0, 0, 255]);
    expect(pixels.clipped).toEqual([241, 228, 210, 255]);
    const next = page.waitForEvent("download");
    await button(page, "Export HTML").click();
    const html = info.outputPath("wall.html");
    await (await next).saveAs(html);
    await offline.goto(pathToFileURL(html).href);
    const expected = await paint(page);
    await expect(offline.locator("main")).toHaveCSS("box-shadow", "none");
    await expect(offline.locator('[layer-name="Clay"]')).toHaveCSS("box-shadow", expected);
    await button(page, "New document").click();
    await field(page, "Open file").setInputFiles(html);
    await expect(tile(page)).toHaveCSS("box-shadow", expected);
  } finally {
    await offline.close();
  }
});
