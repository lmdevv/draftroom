import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function empty(page: Page) {
  await page.goto("/");
  await button(page, "New document").click();
  await expect(page.locator(".camera > [data-id]")).toHaveCount(0);
}

async function expectBoard(page: Page, name: string, width: number, height: number) {
  const root = page.locator(".camera > [data-id]").last();
  await expect(root).toHaveCSS("width", String(width) + "px");
  await expect(root).toHaveCSS("height", String(height) + "px");
  await expect(root).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByTestId("canvas").getByText(name, { exact: true })).toBeVisible();
  await expect(page.getByLabel("Layer name", { exact: true })).toHaveValue(name);
  await expect(button(page, "Select")).toHaveAttribute("aria-pressed", "true");
}

test("Frame offers desktop, tablet, phone and social sizes and places each outside earlier artwork", async ({
  page,
}, info) => {
  await empty(page);

  async function insert(name: string, width: number, height: number, left: number) {
    await page.keyboard.press("f");
    const choice = button(page, name);
    await expect(choice).toBeVisible();

    if (left === 0) await page.screenshot({ path: info.outputPath("ap-sizes.png") });
    await choice.click();
    await expectBoard(page, name, width, height);
    await expect(page.locator(".camera > [data-id]").last()).toHaveCSS("left", String(left) + "px");
  }

  await insert("Desktop", 1440, 900, 0);
  await insert("Portrait tablet", 768, 1024, 1480);
  await insert("Phone", 390, 844, 2288);
  await insert("YouTube thumbnail", 1280, 720, 2718);

  const roots = page.locator(".camera > [data-id]");
  await button(page, "Undo").click();
  await expect(roots).toHaveCount(3);
  await button(page, "Redo").click();
  await expect(roots).toHaveCount(4);
  await page.keyboard.press("Shift+1");
  await page.screenshot({ path: info.outputPath("ap-row.png") });
  await page.reload();
  await expect(roots).toHaveCount(4);
  await expect(roots.last()).toHaveCSS("height", "720px");
});

test("custom artboards validate dimensions, cancel without edits, and keep fill and title on reload", async ({
  page,
}, info) => {
  await empty(page);
  const canvas = page.getByTestId("canvas");
  const width = page.getByLabel("Artboard width");
  const height = page.getByLabel("Artboard height");
  await button(page, "Frame").click();
  await width.fill("0");
  await height.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(width).toHaveAttribute("aria-invalid", "true");
  await expect(height).not.toHaveAttribute("aria-invalid", "true");
  await expect(width).toBeFocused();
  await expect(page.locator(".camera > [data-id]")).toHaveCount(0);
  await height.press("Escape");
  await expect(width).toHaveCount(0);
  await page.keyboard.press("f");
  await width.fill("540");
  await height.fill("360");
  await height.press("Enter");
  await expectBoard(page, "Artboard", 540, 360);
  await button(page, "Undo").click();
  await expect(page.locator(".camera > [data-id]")).toHaveCount(0);
  await button(page, "Redo").click();
  await canvas.getByText("Artboard", { exact: true }).dblclick();
  const title = page.getByLabel("Artboard name");
  await title.fill("Orchard");
  await title.press("Enter");
  const background = await canvas.evaluate((node) => getComputedStyle(node).background);
  await page.getByLabel("Fill hex", { exact: true }).fill("#dd613d");
  await page.getByLabel("Fill hex", { exact: true }).press("Enter");
  const frame = page.locator(".camera > [data-id]");
  await expect(frame).toHaveCSS("background-color", "rgb(221, 97, 61)");
  expect(await canvas.evaluate((node) => getComputedStyle(node).background)).toEqual(background);
  await page.screenshot({ path: info.outputPath("ap-custom.png") });
  await page.reload();
  await expect(frame).toHaveCSS("background-color", "rgb(221, 97, 61)");
  await expect(canvas.getByText("Orchard", { exact: true })).toBeVisible();
});

test("a selected child cannot capture a preset, even in a rotated responsive frame", async ({
  page,
}) => {
  const root: Layer = {
    ...newLayer(LayerId.make("reed"), "Frame", { x: 0, y: 0, width: 50, height: 400 }),
    name: "Reed",
    widthSizing: { mode: "hug", min: null, max: null },
    layout: { direction: "row", gap: 0, padding: 10, align: "start", justify: "start" },
    rotation: 90,
  };

  const child = {
    ...newLayer(LayerId.make("leaf"), "Rectangle", { x: 0, y: 0, width: 180, height: 50 }, root.id),
    name: "Leaf",
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "marsh.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Marsh", layers: [root, child] })),
  });
  await button(page, "Leaf").click();
  await page.keyboard.press("f");
  await button(page, "Square post").press("Enter");
  await expectBoard(page, "Square post", 1080, 1080);
  // The 200 by 400 frame rotates around (100, 200), putting its right edge at 300.
  await expect(page.locator(".camera > [data-id]").last()).toHaveCSS("left", "340px");
  await expect(page.locator('[data-id="reed"] [data-id="leaf"]')).toHaveCount(1);
});

test("the Frame tool still draws custom nested frames on the canvas", async ({ page }) => {
  await empty(page);
  await page.keyboard.press("f");
  await button(page, "Laptop").click();
  await button(page, "Frame").click();
  const parent = page.locator(".camera > [data-id]");
  const box = await parent.boundingBox();

  if (!box) throw new Error("Missing laptop artboard");
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 140, { steps: 4 });
  await page.mouse.up();
  await expect(parent).toHaveCount(1);
  await expect(parent.locator("[data-id]")).toHaveCount(1);
  await expect(page.getByLabel("Artboard width")).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(parent.locator("[data-id]")).toHaveCount(0);
});

test("compact presets stay usable with an invalid height and a repeated size", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 850, height: 560 });
  await empty(page);
  await page.keyboard.press("f");
  const panel = page.getByRole("complementary", { name: "Artboards" });
  const height = panel.getByLabel("Artboard height");
  await height.fill("12.5");
  await button(page, "Create artboard").click();
  await expect(height).toBeFocused();
  await expect(panel.getByRole("alert")).toContainText("height");
  await page.screenshot({ path: info.outputPath("ap-compact.png") });
  const choice = panel.getByRole("button", { name: "YouTube thumbnail" });
  await choice.click();
  await page.keyboard.press("f");
  await choice.click();
  const frames = page.locator('.camera > [data-name="YouTube thumbnail"]');
  await expect(frames).toHaveCount(2);
  await expect(frames.last()).toHaveCSS("left", "1320px");
  await button(page, "Undo").click();
  await expect(frames).toHaveCount(1);
});

for (const [name, width, height] of [
  ["Slide 16:9", 1920, 1080],
  ["Large watch", 208, 248],
  ["A4", 794, 1123],
  ["US Letter", 816, 1056],
] as const)
  test("Frame offers a " + name + " size", async ({ page }, info) => {
    await empty(page);
    await page.keyboard.press("f");
    await button(page, name).scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("ap-more-sizes.png") });
    await button(page, name).click();
    await expectBoard(page, name, width, height);
  });
