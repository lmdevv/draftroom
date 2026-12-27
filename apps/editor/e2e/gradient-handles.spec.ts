import { buffer } from "node:stream/consumers";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const beacon = "linear-gradient(90deg,#193548 10%,#f5c65f 50%,#c23b3f 90%)";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const stop = (page: Page, index: number) =>
  page.locator('[data-gradient-stop="' + String(index) + '"]');

const layer = (page: Page) => page.locator('[data-name="Beacon"]');

const mode = (page: Page) => button(page, "Edit gradient on canvas");

const snapped = (page: Page) => page.locator(".stage[data-gradient-snap]");

async function open(page: Page, paint = beacon, nested = false) {
  const item =
    '<div layer-name="Beacon" style="width:360px;height:190px;border-radius:20px;background:' +
    paint +
    '"></div>';

  const html = nested
    ? '<article layer-name="Board" style="display:flex;align-items:center;justify-content:center;transform:rotate(90deg);width:440px;height:280px;opacity:.8;overflow:hidden;background:#82ae77">' +
      item +
      "</article>"
    : item;

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "beacon.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(layer(page)).toBeVisible();

  if (nested) await button(page, "Beacon").click();
}

async function center(item: Locator) {
  const box = await item.boundingBox();

  if (!box) throw new Error("Missing bounds");

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function begin(page: Page, item: Locator) {
  const origin = await center(item);
  await page.mouse.move(origin.x, origin.y);
  await page.mouse.down();

  return origin;
}

async function png(page: Page) {
  const pending = page.waitForEvent("download");
  await button(page, "Download PNG").click();

  return buffer(await (await pending).createReadStream());
}

test("G edits the active gradient, previews one drag and leaves PNG output unchanged", async ({
  page,
}, info) => {
  await open(page);
  const before = await png(page);
  await page.keyboard.press("g");
  await expect(mode(page)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".stage [data-gradient-stop]")).toHaveCount(3);
  expect(await png(page)).toEqual(before);
  const original = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const from = await begin(page, stop(page, 1));
  await page.mouse.move(from.x + 72, from.y, { steps: 4 });
  await expect(layer(page)).toHaveCSS("background-image", /70%/);
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(original);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(layer(page)).toHaveCSS("background-image", /50%/);
  await expect(mode(page)).toHaveAttribute("aria-pressed", "true");
  await begin(page, stop(page, 1));
  await page.mouse.move(from.x + 72, from.y, { steps: 6 });
  await page.mouse.up();
  await expect(field(page, "Stop 2 position")).toHaveValue("70");
  await page.screenshot({ path: info.outputPath("beacon-linear.png") });
  await page.keyboard.press("Escape");
  await expect(stop(page, 1)).toHaveCount(0);
  await expect(mode(page)).toHaveAttribute("aria-pressed", "false");
  await button(page, "Undo").click();
  await expect(layer(page)).toHaveCSS("background-image", /50%/);
  await button(page, "Redo").click();
  await expect(layer(page)).toHaveCSS("background-image", /70%/);
});

test("a rotated nested stop snaps in screen pixels and releases on Control at 125%", async ({
  page,
}, info) => {
  await open(page, beacon, true);
  await zoomBy(page, 1.25);
  await mode(page).click();
  const from = await begin(page, stop(page, 1));
  await page.mouse.move(from.x, from.y + 90, { steps: 3 });
  await page.mouse.up();
  await expect(field(page, "Stop 2 position")).toHaveValue("70");
  await begin(page, stop(page, 1));
  await page.mouse.move(from.x, from.y + 4);
  await expect(snapped(page)).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("beacon-snap.png") });
  await page.keyboard.down("Control");
  await expect(snapped(page)).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up("Control");
  const position = Number(await field(page, "Stop 2 position").inputValue());
  expect(position).toBeGreaterThan(50.4);
  expect(position).toBeLessThan(51.2);
  await expect(layer(page)).toHaveCSS("width", "360px");
});

test("the direction knob rotates the fill without rotating the object", async ({ page }) => {
  await open(page);
  await mode(page).click();
  const origin = await center(layer(page));
  await begin(page, page.locator('[data-gradient-handle="angle"]'));
  await page.keyboard.down("Shift");
  await page.mouse.move(origin.x + 60, origin.y + 3, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(field(page, "Gradient angle")).toHaveValue("180");
  await expect(field(page, "rotation")).toHaveValue("0");
  await expect(layer(page)).toHaveCSS("background-image", /linear-gradient/);
});

test("center handles edit radial and conic fills without moving the layer", async ({
  page,
}, info) => {
  await open(page, "radial-gradient(circle at 25% 25%,#fde5af,#f18f6b,#423248)");
  await mode(page).click();
  const origin = await center(layer(page));
  const centerHandle = page.locator('[data-gradient-handle="center"]');
  await begin(page, centerHandle);
  await page.mouse.move(origin.x + 2, origin.y - 3);
  await page.mouse.up();
  await expect(field(page, "Gradient center X")).toHaveValue("50");
  await expect(field(page, "Gradient center Y")).toHaveValue("50");
  await page.screenshot({ path: info.outputPath("beacon-radial.png") });
  await field(page, "Fill type").selectOption("conic");
  await begin(page, centerHandle);
  await page.mouse.move(origin.x + 36, origin.y + 19);
  await page.mouse.up();
  await expect(field(page, "Gradient center X")).toHaveValue("60");
  await expect(field(page, "Gradient center Y")).toHaveValue("60");
  expect(await center(layer(page))).toEqual(origin);
  await page.screenshot({ path: info.outputPath("beacon-conic.png") });
});

test("Shift samples a new stop without capturing gradient controls", async ({ page }) => {
  await open(page);
  await page.keyboard.press("g");
  const origin = await center(layer(page));
  await page.keyboard.press("i");
  const dialog = page.getByRole("dialog", { name: "Eyedropper" });
  await expect(dialog).toHaveAttribute("aria-busy", "false");
  await page.keyboard.down("Shift");
  await page.mouse.click(origin.x - 160, origin.y);
  await page.keyboard.up("Shift");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(field(page, "Stop 4 hex")).toHaveValue("#193548");
  await expect(field(page, "Stop 1 position")).toHaveValue("0");
  await expect(field(page, "Stop 4 position")).toHaveValue("100");
  await button(page, "Undo").click();
  await button(page, "Beacon").click();
  await expect(field(page, "Stop 4 position")).toHaveCount(0);
});

test("switching selection dismisses handles and G remains available in name fields", async ({
  page,
}) => {
  await open(page, beacon, true);
  await mode(page).click();
  await expect(stop(page, 0)).toHaveCount(1);
  await button(page, "Board").click();
  await expect(stop(page, 0)).toHaveCount(0);
  await button(page, "Beacon").click();
  const name = field(page, "Document name");
  await name.focus();
  await name.press("g");
  await expect(stop(page, 0)).toHaveCount(0);
  await expect(name).toHaveValue(/g/);
  await name.press("Enter");
  await mode(page).click();
  const from = await begin(page, stop(page, 1));
  await page.mouse.move(from.x, from.y - 64);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.up();
  await expect(field(page, "Stop 2 position")).toHaveValue("50");
  await expect(layer(page)).toHaveCSS("background-image", /50%/);
});

test("coincident stops remain independently draggable on a hard color edge", async ({ page }) => {
  await open(page, "linear-gradient(90deg,red 0%,red 50%,navy 50%,navy 100%)");
  await mode(page).click();
  const second = await center(stop(page, 1));
  const third = await center(stop(page, 2));
  expect(Math.hypot(second.x - third.x, second.y - third.y)).toBeGreaterThan(15);
  await begin(page, stop(page, 1));
  await page.mouse.move(second.x - 36, second.y);
  await page.mouse.up();
  await expect(field(page, "Stop 2 position")).toHaveValue("40");
  await expect(field(page, "Stop 3 position")).toHaveValue("50");
});

test("a conic stop follows the ring and a radial stop follows the farthest corner", async ({
  page,
}) => {
  await open(page, "conic-gradient(from 90deg,red,green,blue)");
  await mode(page).click();
  const origin = await center(layer(page));
  await begin(page, stop(page, 1));
  await page.mouse.move(origin.x, origin.y - 60);
  await page.mouse.up();
  await expect(field(page, "Stop 2 position")).toHaveValue("75");
  await field(page, "Fill type").selectOption("radial");
  await begin(page, stop(page, 1));
  await page.mouse.move(origin.x + 90, origin.y + 47);
  await page.mouse.up();
  await expect(field(page, "Stop 2 position")).toHaveValue("50");
});

test("sized radial handles scale width, both radii, and vertical center while allowing free sideways center", async ({
  page,
}, info) => {
  const html = '<div layer-name="Beacon" style="width:120px;height:80px;background:#3366ff"></div>';

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "radial-sized.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(layer(page)).toBeVisible();
  await field(page, "Fill type").selectOption("radial");
  await mode(page).click();

  const radiusX = page.locator('[data-gradient-handle="radius-x"]');
  const radiusY = page.locator('[data-gradient-handle="radius-y"]');
  const centerHandle = page.locator('[data-gradient-handle="center"]');

  await expect(radiusX).toHaveCount(1);
  await expect(radiusY).toHaveCount(1);
  await expect(centerHandle).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("radial-handles-sized.png") });

  // Drag left end 20 px outward -> width becomes 50%, height stays 50%.
  const leftStart = await begin(page, radiusX);
  await page.mouse.move(leftStart.x - 20, leftStart.y, { steps: 4 });
  await page.mouse.up();
  expect(Number(await field(page, "Gradient radius W").inputValue())).toBeCloseTo(50, 0);
  expect(Number(await field(page, "Gradient radius H").inputValue())).toBeCloseTo(50, 0);

  // Undo restores initial nearest-side circle (33.33% x 50%).
  await button(page, "Undo").click();
  await button(page, "Beacon").click();
  expect(Number(await field(page, "Gradient radius W").inputValue())).toBeCloseTo(33.33, 1);
  expect(Number(await field(page, "Gradient radius H").inputValue())).toBeCloseTo(50, 1);

  // Drag bottom end 20 px down -> both radii scale 1.5x (50% x 75%).
  await mode(page).click();
  const bottomStart = await begin(page, radiusY);
  await page.mouse.move(bottomStart.x, bottomStart.y + 20, { steps: 4 });
  await page.mouse.up();
  expect(Number(await field(page, "Gradient radius W").inputValue())).toBeCloseTo(50, 0);
  expect(Number(await field(page, "Gradient radius H").inputValue())).toBeCloseTo(75, 0);

  // Undo back to 33.33% x 50%, then drag center 25 px up -> bottom stays, both radii scale.
  await button(page, "Undo").click();
  await button(page, "Beacon").click();
  await mode(page).click();
  const centerStart = await begin(page, centerHandle);
  await page.keyboard.down("Control");
  await page.mouse.move(centerStart.x, centerStart.y - 25, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  expect(Number(await field(page, "Gradient center Y").inputValue())).toBeCloseTo(18.75, 0);
  expect(Number(await field(page, "Gradient radius W").inputValue())).toBeCloseTo(54.17, 0);
  expect(Number(await field(page, "Gradient radius H").inputValue())).toBeCloseTo(81.25, 0);

  // Moving center sideways keeps radii unchanged.
  const rwBefore = await field(page, "Gradient radius W").inputValue();
  const rhBefore = await field(page, "Gradient radius H").inputValue();
  const shiftedStart = await begin(page, centerHandle);
  await page.keyboard.down("Control");
  await page.mouse.move(shiftedStart.x + 18, shiftedStart.y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  expect(Number(await field(page, "Gradient center X").inputValue())).toBeCloseTo(65, 0);
  await expect(field(page, "Gradient radius W")).toHaveValue(rwBefore);
  await expect(field(page, "Gradient radius H")).toHaveValue(rhBefore);
});
