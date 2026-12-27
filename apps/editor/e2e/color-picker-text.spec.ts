import { expect, test, type Page } from "@playwright/test";
import { fromSheet, LayerId, newLayer } from "@draftroom/core";
import {
  canvasLayer,
  dragSlider,
  openDesign,
  openPicker,
  picker,
  savedLayer,
  slider,
} from "./color-picker-page.ts";

const area = "Saturation and brightness";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const editor = (page: Page) => page.getByLabel("Edit on canvas", { exact: true });

const design = fromSheet({
  version: 1,
  name: "Words",
  layers: [
    {
      ...newLayer(LayerId.make("words"), "Text", { x: 0, y: 0, width: 320, height: 40 }),
      name: "Words",
      text: "Sample text here",
      fill: "#22222a",
    },
    {
      ...newLayer(LayerId.make("box"), "Rectangle", { x: 0, y: 500, width: 80, height: 80 }),
      name: "Box",
    },
  ],
});

/** Change the first word, then color it with the picker that the text toolbar opens. */
async function colorFirstWord(page: Page) {
  await openDesign(page, design);
  await canvasLayer(page, "Words").dblclick();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.type("New ");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await openPicker(page, "Range color");
  await dragSlider(page, area, [0.3, 0.5], [0.9, 0.1]);
}

async function expectSaved(page: Page) {
  await expect(editor(page)).toHaveCount(0);
  await expect(picker(page)).toHaveCount(0);
  const { text, runs = [] } = await savedLayer(page, "Words");
  expect(text).toBe("New Sample text here");
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({ start: 0, end: 3 });
  expect(runs[0]?.color).toMatch(/^#/);
}

test("keeps typed text and its color after a click on the canvas with the picker open", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });

  await colorFirstWord(page);
  const stage = await page.getByTestId("canvas").boundingBox();

  if (stage === null) throw new Error("Missing canvas");
  await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height - 30);
  await expectSaved(page);
  expect(problems).toEqual([]);

  // The whole edit is one step in the document.
  await button(page, "Undo").click();
  const { text, runs } = await savedLayer(page, "Words");
  expect([text, runs]).toEqual(["Sample text here", undefined]);
});

test("keeps typed text and its color after going to another field or layer", async ({ page }) => {
  await colorFirstWord(page);
  await page.getByLabel("Layer name", { exact: true }).focus();
  await expectSaved(page);

  await canvasLayer(page, "Words").dblclick();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.keyboard.press("ControlOrMeta+a");
  await openPicker(page, "Range color");
  await button(page, "Box").click();
  await expect(editor(page)).toHaveCount(0);
  expect((await savedLayer(page, "Words")).text).toBe("New Sample text here!");
});

test("undoes and redoes the text color from the picker", async ({ page }) => {
  await colorFirstWord(page);
  const word = canvasLayer(page, "Words").locator(".inline-paint span").first();
  const recolored = await word.evaluate((element) => getComputedStyle(element).color);
  expect(recolored).not.toBe("rgb(34, 34, 42)");
  await expect(slider(page, area)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(canvasLayer(page, "Words").locator(".inline-paint")).toHaveCount(0);
  await expect(picker(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(word).toHaveCSS("color", recolored);

  // One Escape closes the picker, and the text stays open with its selection.
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(button(page, "Range color")).toBeFocused();
  await expect(editor(page)).toBeVisible();
});

test("leaves the edited text, its toolbar and the side panels in view", async ({ page }, info) => {
  await openDesign(page, design);
  await canvasLayer(page, "Words").dblclick();
  await openPicker(page, "Range color");

  await page.screenshot({ path: info.outputPath("range-color.png") });

  const [panel, ...visible] = await Promise.all([
    picker(page).boundingBox(),
    editor(page).boundingBox(),
    page.getByRole("toolbar", { name: "Format selected text" }).boundingBox(),
    page.locator("aside.left").boundingBox(),
    page.locator("aside.right").boundingBox(),
  ]);

  for (const box of visible) {
    if (panel === null || box === null) throw new Error("Missing bounds");

    const apart =
      panel.x >= box.x + box.width ||
      panel.x + panel.width <= box.x ||
      panel.y >= box.y + box.height ||
      panel.y + panel.height <= box.y;

    expect(apart).toBe(true);
  }
});
