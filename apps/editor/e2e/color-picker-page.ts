import { expect, type Page } from "@playwright/test";
import { Effect } from "effect";
import { activePage, readDesign, type DesignFile, type Layer } from "@draftroom/core";

/** The three sliders of the color picker by their accessible names. */
export type PickerSlider = "Saturation and brightness" | "Hue" | "Opacity";

/** A point on a slider as fractions of its size, from the top left. */
export type SliderPoint = readonly [x: number, y: number];

/** The floating color picker. */
export const picker = (page: Page) => page.locator("dialog.color-popover");

/** One slider of the open picker. */
export const slider = (page: Page, name: PickerSlider) =>
  picker(page).getByRole("slider", { name, exact: true });

/** One number field of the open picker. */
export const channel = (page: Page, name: string) =>
  picker(page).getByRole("spinbutton", { name, exact: true });

/** The field that holds the color and its opacity together. */
export const valueField = (page: Page) => picker(page).getByLabel("Color value", { exact: true });

/** The canvas element of a layer. */
export const canvasLayer = (page: Page, name: string) =>
  page.locator('main [data-name="' + name + '"]').first();

/** Open a document file in a fresh editor. */
export async function openDesign(page: Page, design: DesignFile) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "colors.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  const name = activePage(design).layers.find((layer) => !layer.hidden)?.name;

  if (name === undefined) throw new Error("Expected a visible layer");
  await expect(canvasLayer(page, name)).toBeVisible();
}

/** The document as the browser saved it. */
export async function savedDesign(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

/** One layer of the saved document. */
export async function savedLayer(page: Page, name: string): Promise<Layer> {
  const layer = activePage(await savedDesign(page)).layers.find((item) => item.name === name);

  if (layer === undefined) throw new Error("Missing layer " + name);

  return layer;
}

/** Select a row in the layer list, or add it to the selection. */
export function selectLayer(page: Page, name: string, add = false) {
  return page
    .getByRole("button", { name, exact: true })
    .first()
    .click(add ? { modifiers: ["ControlOrMeta"] } : {});
}

/** Open the picker from a swatch. */
export async function openPicker(page: Page, swatch: string) {
  await page.getByRole("button", { name: swatch, exact: true }).click();
  await expect(picker(page)).toBeVisible();
}

async function at(page: Page, name: PickerSlider, [x, y]: SliderPoint) {
  const box = await slider(page, name).boundingBox();

  if (box === null) throw new Error("Missing slider " + name);

  return { x: box.x + box.width * x, y: box.y + box.height * y };
}

/** Press on a slider and move, without releasing. */
export async function holdSlider(
  page: Page,
  name: PickerSlider,
  from: SliderPoint,
  to: SliderPoint,
) {
  const start = await at(page, name, from);
  const end = await at(page, name, to);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
}

/** Drag a slider from one point to another. */
export async function dragSlider(
  page: Page,
  name: PickerSlider,
  from: SliderPoint,
  to: SliderPoint,
) {
  await holdSlider(page, name, from, to);
  await page.mouse.up();
}

/** Type into a field of the picker and press Enter. */
export async function enter(field: ReturnType<typeof channel>, value: string) {
  await field.fill(value);
  await field.press("Enter");
}
