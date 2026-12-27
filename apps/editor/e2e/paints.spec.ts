import { pathToFileURL } from "node:url";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";

const board = {
  ...newLayer(LayerId.make("poster"), "Frame", { x: 0, y: 0, width: 540, height: 356 }),
  name: "Poolside",
  fill: "#f6efda",
};

const tile = {
  ...newLayer(
    LayerId.make("tile"),
    "Rectangle",
    { x: 36, y: 36, width: 284, height: 158 },
    board.id,
  ),
  name: "Ocean",
  fill: "#2261a8",
  border: { width: 12, color: "#ee572d" },
  radius: 18,
  opacity: 0.8,
};

const sun = {
  ...newLayer(LayerId.make("sun"), "Ellipse", { x: 346, y: 36, width: 158, height: 158 }, board.id),
  name: "Sun",
  fill: "#ea8d27",
};

const title = {
  ...newLayer(LayerId.make("title"), "Text", { x: 36, y: 218, width: 468, height: 104 }, board.id),
  name: "Title",
  fill: "#152b46",
  text: "SWIM",
  fontSize: 88,
  bold: true,
};

const locked = {
  ...tile,
  id: LayerId.make("edge"),
  name: "Edge",
  x: 356,
  y: 253,
  width: 145,
  height: 40,
  locked: true,
};

const fixture: Sheet = {
  version: 1,
  name: "Poolside study",
  layers: [board, tile, sun, title, locked],
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const swap = (page: Page) => button(page, "Swap fill and stroke");

const layer = (page: Page, id: string) => page.locator('[data-id="' + id + '"]');

async function open(page: Page, sheet: Sheet = fixture) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "poolside.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, "Poolside")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test("exchange solid paints in one action, preserving width, opacity, ordering and history", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Ocean").click();
  const ocean = layer(page, "tile");
  const bounds = await ocean.boundingBox();
  await page.keyboard.press("Shift+x");
  await expect(ocean).toHaveCSS("background-color", "rgb(238, 87, 45)");
  await expect(ocean).toHaveCSS("border", "12px solid rgb(34, 97, 168)");
  await expect(ocean).toHaveCSS("opacity", "0.8");
  expect(await ocean.boundingBox()).toEqual(bounds);
  await expect(page.getByLabel("Fill hex", { exact: true })).toHaveValue("#ee572d");
  await expect(page.getByLabel("Border hex", { exact: true })).toHaveValue("#2261a8");
  await expect(button(page, "Ocean")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("paint-swapped.png") });
  await swap(page).click();
  await expect(ocean).toHaveCSS("background-color", "rgb(34, 97, 168)");
  await button(page, "Undo").click();
  await expect(ocean).toHaveCSS("background-color", "rgb(238, 87, 45)");
  await button(page, "Redo").click();
  await page.reload();
  await expect(ocean).toHaveCSS("border", "12px solid rgb(238, 87, 45)");
});

test("a fill becomes a visible stroke and a disabled stroke retains its width across reload", async ({
  page,
}) => {
  await open(page);
  await button(page, "Sun").click();
  const sunLayer = layer(page, "sun");
  await page.keyboard.press("Shift+x");
  await expect(sunLayer).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(sunLayer).toHaveCSS("outline", "rgb(234, 141, 39) solid 1px");
  const width = page.getByLabel("Outline width");
  await width.fill("8");
  await width.press("Enter");
  await swap(page).click();
  await expect(sunLayer).toHaveCSS("background-color", "rgb(234, 141, 39)");
  await expect(sunLayer).toHaveCSS("outline-style", "none");
  await page.reload();
  await button(page, "Sun").click();
  await expect(button(page, "Show outline")).toHaveAttribute("aria-pressed", "false");
  await swap(page).click();
  await expect(sunLayer).toHaveCSS("outline", "rgb(234, 141, 39) solid 8px");
  await expect(sunLayer).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("mixed selections skip locked layers and undo together while focused fields keep typing", async ({
  page,
}) => {
  await open(page);
  await button(page, "Ocean").click();
  const input = page.getByLabel("Layer name");
  await input.focus();
  await input.press("ControlOrMeta+a");
  await input.press("Shift+X");
  await expect(input).toHaveValue("X");
  await input.press("Escape");
  await button(page, "Sun").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Edge").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.down("Shift");
  await page.keyboard.down("x");
  await page.keyboard.down("x");
  await page.keyboard.up("x");
  await page.keyboard.up("Shift");
  await expect(layer(page, "tile")).toHaveCSS("background-color", "rgb(238, 87, 45)");
  await expect(layer(page, "sun")).toHaveCSS("outline-style", "solid");
  await expect(layer(page, "edge")).toHaveCSS("background-color", "rgb(34, 97, 168)");
  await button(page, "Undo").click();
  await expect(layer(page, "tile")).toHaveCSS("background-color", "rgb(34, 97, 168)");
  await expect(layer(page, "sun")).toHaveCSS("outline-style", "none");
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("stroke the glyphs independently from the text box and preserve swapped paint in offline HTML", async ({
  page,
}, info) => {
  await open(page, {
    ...fixture,
    layers: [board, tile, sun, { ...title, border: { width: 2, color: "#aa66bb" } }],
  });
  const text = layer(page, "title");
  const bounds = await text.boundingBox();
  await button(page, "Title").click();
  await page.keyboard.press("Shift+x");
  await expect(text).toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await expect(text).toHaveCSS("-webkit-text-stroke-color", "rgb(21, 43, 70)");
  await expect(text).toHaveCSS("border", "2px solid rgb(170, 102, 187)");
  const width = page.getByLabel("Text stroke width");
  await width.fill("3");
  await width.press("Enter");
  await expect(text).toHaveCSS("-webkit-text-stroke-width", "3px");
  expect(await text.boundingBox()).toEqual(bounds);
  await page.screenshot({ path: info.outputPath("paint-stroke.png") });
  await text.dblclick();
  const editor = page.getByLabel("Edit on canvas");
  await editor.fill("DIVE");
  await editor.press("Escape");
  await page.reload();
  await expect(text).toHaveText("DIVE");
  await expect(text).toHaveCSS("-webkit-text-stroke-width", "3px");
  await button(page, "Poolside").click();
  const pending = page.waitForEvent("download");
  await button(page, "Export HTML").click();
  const path = info.outputPath("poolside.html");
  await (await pending).saveAs(path);
  await page.goto(pathToFileURL(path).href);
  const output = page.locator('[layer-name="Title"]');
  await expect(output).toHaveText("DIVE");
  await expect(output).toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await expect(output).toHaveCSS("paint-order", "stroke");
  await expect(output).toHaveCSS("-webkit-text-stroke-width", "3px");
  await expect(output).toHaveCSS("-webkit-text-stroke-color", "rgb(21, 43, 70)");
});

test("disabled frame paints swap without phantom insets and invisible paints leave history alone", async ({
  page,
}) => {
  const frame = { ...board, fillEnabled: false, border: { color: "#167964", width: 10 } };
  await open(page, { ...fixture, layers: [frame, tile] });
  await button(page, "Poolside").click();
  const parent = layer(page, "poster");
  const child = layer(page, "tile");

  const left = async () =>
    child.evaluate(
      (node) =>
        node.getBoundingClientRect().x -
        (node.parentElement?.parentElement?.getBoundingClientRect().x ?? 0),
    );

  expect(await left()).toBe(46);
  await swap(page).click();
  await expect(parent).toHaveCSS("background-color", "rgb(22, 121, 100)");
  await expect(parent).toHaveCSS("border-left-width", "0px");
  expect(await left()).toBe(36);
  await button(page, "Show fill").click();
  await expect(parent).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.keyboard.press("Shift+x");
  await button(page, "Undo").click();
  await expect(parent).toHaveCSS("background-color", "rgb(22, 121, 100)");
  await button(page, "Poolside").click();
  await page.keyboard.press("Shift+x");
  await expect(parent).toHaveCSS("border", "10px solid rgb(22, 121, 100)");
  expect(await left()).toBe(46);
});

test("text fill and outline can be edited, toggled and exchanged without reflow", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Title").click();
  const text = layer(page, "title");
  const before = await text.boundingBox();
  const stroke = page.getByLabel("Text stroke hex", { exact: true });
  await stroke.fill("#cf5328");
  await stroke.press("Enter");
  await expect(text).toHaveCSS("-webkit-text-stroke-color", "rgb(207, 83, 40)");
  const width = page.getByLabel("Text stroke width");
  await width.fill("2");
  await width.press("Enter");
  await swap(page).click();
  await expect(text).toHaveCSS("color", "rgb(207, 83, 40)");
  await expect(text).toHaveCSS("-webkit-text-stroke-color", "rgb(21, 43, 70)");
  await expect(text).toHaveCSS("-webkit-text-stroke-width", "2px");
  await button(page, "Show text stroke").click();
  await expect(text).toHaveCSS("-webkit-text-stroke-width", "0px");
  await button(page, "Show text stroke").click();
  await expect(text).toHaveCSS("-webkit-text-stroke-width", "2px");
  await width.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("paint-type.png") });
  expect(await text.boundingBox()).toEqual(before);
});
