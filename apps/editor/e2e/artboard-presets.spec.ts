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

/** Choose a size in its group. Groups are closed when the panel opens. */
async function pick(page: Page, group: string, name: string) {
  const panel = page.getByRole("complementary", { name: "Artboards" });
  await panel.locator("summary", { hasText: group }).click();
  await panel.getByRole("button", { name, exact: true }).click();
}

async function left(page: Page, index: number) {
  const root = page.locator(".camera > [data-id]").nth(index);

  return parseFloat(await root.evaluate((node) => getComputedStyle(node).left));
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

test("Frame offers desktop, tablet, phone and social sizes and places each beside the last", async ({
  page,
}, info) => {
  await empty(page);

  const boards = [
    ["Desktop", "MacBook Air", 1280, 832],
    ["Tablet", "iPad mini 8.3″", 744, 1133],
    ["Phone", "iPhone 16e", 390, 844],
    ["Social media", "YouTube thumbnail", 1280, 720],
  ] as const;

  async function insert([group, name, width, height]: (typeof boards)[number]) {
    await page.keyboard.press("f");
    await pick(page, group, name);
    await expectBoard(page, name, width, height);
  }

  await insert(boards[0]);
  await insert(boards[1]);
  await insert(boards[2]);
  await insert(boards[3]);

  // Each one stands 20 px to the right of the last.
  expect(await left(page, 1)).toBe((await left(page, 0)) + 1300);
  expect(await left(page, 2)).toBe((await left(page, 1)) + 764);
  expect(await left(page, 3)).toBe((await left(page, 2)) + 410);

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
  await page.locator("summary", { hasText: "Social media" }).press("Enter");
  await button(page, "Instagram square").press("Enter");
  await expectBoard(page, "Instagram square", 1080, 1080);
  await expect(page.locator('[data-id="reed"] [data-id="leaf"]')).toHaveCount(1);
  const reed = await page.locator('[data-id="reed"]').boundingBox();
  const board = await page.locator(".camera > [data-id]").last().boundingBox();

  if (!reed || !board) throw new Error("Missing artboards");
  // The rotated frame is 400 wide and 200 high on screen. The new one must not cover any of it.
  expect(board.x >= reed.x + reed.width || board.y >= reed.y + reed.height).toBe(true);
});

test("the Frame tool still draws custom nested frames on the canvas", async ({ page }) => {
  await empty(page);
  await page.keyboard.press("f");
  await pick(page, "Desktop", "MacBook Air");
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
  await pick(page, "Social media", "YouTube thumbnail");
  await page.keyboard.press("f");
  await pick(page, "Social media", "YouTube thumbnail");
  const frames = page.locator('.camera > [data-name="YouTube thumbnail"]');
  await expect(frames).toHaveCount(2);
  expect(await left(page, 1)).toBe((await left(page, 0)) + 1300);
  await button(page, "Undo").click();
  await expect(frames).toHaveCount(1);
});

for (const [group, name, width, height] of [
  ["Presentation", "Slide 16:9", 1920, 1080],
  ["Smartwatch", "Apple Watch 46mm", 208, 248],
  ["Paper", "A4", 595, 842],
  ["Paper", "Letter", 612, 792],
] as const)
  test("Frame offers a " + name + " size", async ({ page }, info) => {
    await empty(page);
    await page.keyboard.press("f");
    await pick(page, group, name);
    await expectBoard(page, name, width, height);
    await page.keyboard.press("f");
    await page.locator("summary", { hasText: group }).click();
    await page.screenshot({ path: info.outputPath("ap-more-sizes.png") });
  });

test("a preset starts in the middle of the view and moves right past artwork in its way", async ({
  page,
}) => {
  await empty(page);
  await page.keyboard.press("f");
  await pick(page, "Smartwatch", "Apple Watch 40mm");
  const canvas = await page.getByTestId("canvas").boundingBox();
  const first = page.locator(".camera > [data-id]").first();
  const before = await first.boundingBox();

  if (!canvas || !before) throw new Error("Missing canvas or artboard");
  expect(Math.abs(before.x - (canvas.x + canvas.width / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(before.y - (canvas.y + canvas.height / 2))).toBeLessThanOrEqual(1);

  // A second one fits beside the first, so the view stays.
  await page.keyboard.press("f");
  await pick(page, "Smartwatch", "Apple Watch 40mm");
  expect(await left(page, 1)).toBe((await left(page, 0)) + 182);
  expect(await first.boundingBox()).toEqual(before);

  // A taller one moves the view only until its edge shows.
  await page.keyboard.press("f");
  await pick(page, "Phone", "iPhone SE");
  await expect(page.locator(".camera > [data-id]")).toHaveCount(3);
  const phone = await page.locator(".camera > [data-id]").last().boundingBox();

  if (!phone) throw new Error("Missing phone");
  expect(phone.width).toBeCloseTo(375, 0);
  expect(phone.x + phone.width).toBeCloseTo(canvas.x + canvas.width - 30, 0);
});

test("the Layout menu gives a frame a device size in one undo step", async ({ page }, info) => {
  await empty(page);
  await page.keyboard.press("f");
  await pick(page, "Phone", "iPhone SE");
  const frame = page.locator(".camera > [data-id]");
  const at = await left(page, 0);
  const title = page.getByRole("heading", { name: "Layout", exact: true });
  const heading = title.getByRole("button");
  await heading.click();
  await page.getByRole("menuitem", { name: "Tablet" }).click();
  await page.screenshot({ path: info.outputPath("ap-resize-menu.png") });
  await page.getByRole("menuitem", { name: /iPad mini/ }).click();
  await expect(frame).toHaveCSS("width", "744px");
  await expect(frame).toHaveCSS("height", "1133px");
  expect(await left(page, 0)).toBe(at);
  await expect(heading).toBeFocused();
  await button(page, "Undo").click();
  await expect(frame).toHaveCSS("width", "375px");
  await expect(frame).toHaveCSS("height", "667px");

  // Only frames have device sizes.
  await page.keyboard.press("r");
  await page.getByTestId("canvas").click({ position: { x: 60, y: 200 } });
  await expect(title).toBeVisible();
  await expect(heading).toHaveCount(0);
});
