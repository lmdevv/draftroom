import { buffer } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";
import { menuItem, pick } from "./menu.ts";

const print = {
  ...newLayer(LayerId.make("print"), "Rectangle", { x: 0, y: 0, width: 320, height: 160 }),
  radius: 32,
  fill: "#187f76",
  name: "Print",
  opacity: 0.6,
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const width = (page: Page) => page.getByLabel("Export width");

const height = (page: Page) => page.getByLabel("Export height");

const format = (page: Page) => page.getByLabel("Export format");

const scale = (page: Page) => page.getByLabel("Export scale");

async function open(page: Page, layers: Sheet["layers"] = [print]) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "print.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Print", layers })),
  });
  await button(page, "Print").click();
  await expect(width(page)).toBeVisible();
}

async function edit(page: Page, axis: "width" | "height", pixels: number) {
  const field = axis === "width" ? width(page) : height(page);
  await field.fill(String(pixels));
  await field.press("Enter");
}

async function png(page: Page) {
  const pending = page.waitForEvent("download");
  await button(page, "Download PNG").click();
  const file = await buffer(await (await pending).createReadStream());

  return [file.readUInt32BE(16), file.readUInt32BE(20)];
}

test("width and height link proportionally for files and PNG shortcuts without changing history", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await expect(width(page)).toHaveValue("640");
  await expect(height(page)).toHaveValue("320");
  const saved = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  await edit(page, "width", 401);
  await expect(height(page)).toHaveValue("201");
  await expect(scale(page)).toHaveValue("custom");
  expect(await png(page)).toEqual([401, 201]);
  await edit(page, "height", 103);
  await expect(width(page)).toHaveValue("206");
  await page.keyboard.press("Control+Shift+c");
  await expect(page.locator("output.status")).toHaveText("Copied PNG");

  const size = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();

    if (!item) throw new Error("Missing image");
    const image = await createImageBitmap(await item.getType("image/png"));

    return [image.width, image.height];
  });

  expect(size).toEqual([206, 103]);
  await page.locator('[data-id="print"]').click({ button: "right" });
  await pick(page, "Copy as");
  await expect(menuItem(page, "Copy as PNG")).toContainText("103 px high");
  await page.screenshot({ path: info.outputPath("print-menu.png") });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await scale(page).selectOption("3");
  await expect(width(page)).toHaveValue("960");
  expect(await png(page)).toEqual([960, 480]);
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(saved);
  await button(page, "Undo").click();
  await expect(page.locator('[data-id="print"]')).toHaveCount(0);
});

test("AVIF decodes offline with odd dimensions, transparent corners and translucent paint", async ({
  page,
}, info) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(".wasm")) requests.push(request.url());
  });
  await open(page);
  await format(page).selectOption("avif");
  await edit(page, "width", 253);
  await expect(height(page)).toHaveValue("127");
  await page.locator(".export-controls").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("print-avif.png") });
  expect(requests).toEqual([]);
  const pending = page.waitForEvent("download");
  await button(page, "Download AVIF").click();
  await expect(page.locator("output.status")).toHaveText("Downloaded Print.avif", {
    timeout: 10000,
  });
  const file = await pending;
  expect(file.suggestedFilename()).toBe("Print.avif");
  const bytes = await buffer(await file.createReadStream());
  expect(bytes.toString("ascii", 4, 12)).toBe("ftypavif");
  const path = info.outputPath("Print.avif");
  await file.saveAs(path);
  const offline = await page.context().browser()?.newPage({ offline: true });

  if (!offline) throw new Error("Missing offline browser");

  try {
    await offline.goto(pathToFileURL(path).href);

    const decoded = await offline.locator("img").evaluate(async (element) => {
      if (!(element instanceof HTMLImageElement)) throw new Error("Missing AVIF");
      await element.decode();
      const target = document.createElement("canvas");
      target.width = element.naturalWidth;
      target.height = element.naturalHeight;
      const ctx = target.getContext("2d");

      if (!ctx) throw new Error("Missing context");
      ctx.drawImage(element, 0, 0);

      return {
        size: [target.width, target.height],
        corner: ctx.getImageData(0, 0, 1, 1).data[3],
        center: Array.from(ctx.getImageData(126, 63, 1, 1).data),
      };
    });

    expect(decoded.size).toEqual([253, 127]);
    expect(decoded.corner).toBe(0);
    expect(decoded.center[3]).toBeCloseTo(153, -1);
    expect(decoded.center[1]).toBeCloseTo(127, -1);
    await offline.locator("img").screenshot({ path: info.outputPath("print-decoded.png") });
  } finally {
    await offline.close();
  }
});

test("the target uses measured fill dimensions and rotated bounds at any canvas zoom", async ({
  page,
}) => {
  const parent = {
    ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 300, height: 240 }),
    layout: { direction: "row", padding: 20, gap: 0, align: "center", justify: "center" } as const,
  };

  const child = {
    ...print,
    parent: parent.id,
    rotation: 90,
    widthSizing: { mode: "fill", min: null, max: null } as const,
  };

  await open(page, [parent, child]);
  await zoomBy(page, 1.25);
  await expect(width(page)).toHaveValue("320");
  await expect(height(page)).toHaveValue("520");
  await edit(page, "width", 80);
  await expect(height(page)).toHaveValue("130");
  expect(await png(page)).toEqual([80, 130]);
  await page.getByLabel("rotation", { exact: true }).fill("0");
  await page.getByLabel("rotation", { exact: true }).press("Enter");
  await expect(height(page)).toHaveValue("49");
  expect(await png(page)).toEqual([80, 49]);
});

test("oversized targets and failed AVIF worker loads leave PNG export usable", async ({ page }) => {
  await open(page);
  await format(page).selectOption("avif");
  await edit(page, "height", 10000);
  await button(page, "Download AVIF").click();
  await expect(page.locator("output.status")).toHaveText(
    "Image too large. Reduce the scale or layer size.",
  );
  await scale(page).selectOption("1");
  await page.context().route("**/*.wasm*", (route) => route.abort());
  await button(page, "Download AVIF").click();
  await expect(page.locator("output.status")).toHaveText(
    "Image export failed. Try another format.",
  );
  await format(page).selectOption("png");
  expect(await png(page)).toEqual([320, 160]);
});
