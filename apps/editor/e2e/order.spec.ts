import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";

const panel = {
  ...newLayer(LayerId.make("panel"), "Frame", { x: 0, y: 0, width: 420, height: 300 }),
  name: "Panel",
  fill: "#ffefd3",
};

function swatch(name: string, x: number, fill: string) {
  return {
    ...newLayer(LayerId.make(name), "Rectangle", { x, y: 50, width: 180, height: 200 }, panel.id),
    name,
    fill,
    radius: 14,
  };
}

const blue = swatch("Blue", 24, "#2a4ac9");

const red = swatch("Red", 66, "#ee5b48");

const green = swatch("Green", 108, "#20aa80");

const ink = swatch("Ink", 150, "#252234");

const purple = swatch("Purple", 184, "#996aff");

const initial = [panel, blue, red, green, ink, purple];

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function open(page: Page, layers: readonly Layer[] = initial) {
  const sheet: Sheet = { name: "Overprint", version: 1, layers };
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "overprint.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, "Panel")).toBeVisible();
}

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved sheet");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function add(page: Page, name: string) {
  await button(page, name).click({ modifiers: ["ControlOrMeta"] });
}

async function painted(page: Page) {
  return page.locator('[data-id="panel"]').evaluate((element) => {
    const bounds = element.getBoundingClientRect();

    const at = document.elementFromPoint(
      bounds.x + bounds.width * 0.46,
      bounds.y + bounds.height / 2,
    );

    return at?.closest<HTMLElement>("[data-id]")?.dataset.id;
  });
}

test("brackets move overlapping layers to the front and back without a redundant undo step", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Blue").click();
  expect(await painted(page)).toBe("Purple");
  await page.keyboard.press("]");
  const front = [panel, red, green, ink, purple, blue];
  expect(await saved(page)).toEqual(front);
  expect(await painted(page)).toBe("Blue");
  await expect(page.locator(".row .item")).toHaveText([
    "Panel",
    "Red",
    "Green",
    "Ink",
    "Purple",
    "Blue",
  ]);
  await page.keyboard.press("]");
  await page.keyboard.press("Control+]");
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(initial);
  await button(page, "Redo").click();
  await button(page, "Blue").click();
  await page.keyboard.press("[");
  expect(await saved(page)).toEqual(initial);
  expect(await painted(page)).toBe("Purple");
  await button(page, "Undo").click();
  await page.reload();
  await expect(button(page, "Panel")).toBeVisible();
  expect(await saved(page)).toEqual(front);
  await button(page, "Blue").click();
  await page.screenshot({ path: info.outputPath("order-front.png") });
});

test("step adjacent and separated selections once in paint order and retain their order at both ends", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Ink").click();
  await add(page, "Red");
  await add(page, "Blue");
  await page.keyboard.press("Control+]");
  const forward = [panel, green, blue, red, purple, ink];
  expect(await saved(page)).toEqual(forward);
  await expect(page.locator('.item[aria-pressed="true"]')).toHaveText(["Blue", "Red", "Ink"]);
  await page.keyboard.press("Meta+[");
  expect(await saved(page)).toEqual(initial);
  await page.keyboard.press("Meta+Alt+ArrowUp");
  expect(await saved(page)).toEqual(forward);
  await page.keyboard.press("Control+Alt+ArrowDown");
  expect(await saved(page)).toEqual(initial);
  await button(page, "Bring forward").click();
  expect(await saved(page)).toEqual(forward);
  await button(page, "Send backward").click();
  expect(await saved(page)).toEqual(initial);
  await button(page, "Bring to front").click();
  const top = [panel, green, purple, blue, red, ink];
  expect(await saved(page)).toEqual(top);
  await page.screenshot({ path: info.outputPath("order-selection.png") });
  await button(page, "Send to back").click();
  expect(await saved(page)).toEqual([panel, blue, red, ink, green, purple]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(top);
});

test("one undo restores separate sibling stacks and their intact nested branches", async ({
  page,
}) => {
  const card = {
    ...panel,
    id: LayerId.make("Card"),
    parent: panel.id,
    name: "Card",
    x: 40,
    y: 30,
    width: 160,
    height: 180,
  };

  const child = { ...red, parent: card.id, x: 4, y: 6 };
  const right = { ...panel, id: LayerId.make("right"), x: 470, name: "Right" };
  const other = { ...green, parent: right.id };
  const cap = { ...purple, parent: right.id };
  const initialLayers = [panel, card, child, blue, right, other, cap];
  await open(page, initialLayers);
  await button(page, "Card").click();
  await add(page, "Red");
  await add(page, "Green");
  await expect(button(page, "Send backward")).toBeDisabled();
  await page.keyboard.press("]");
  const moved = [panel, blue, card, child, right, cap, other];
  expect(await saved(page)).toEqual(moved);
  await expect(button(page, "Bring forward")).toBeDisabled();
  await expect(page.locator(".row .item")).toHaveText([
    "Panel",
    "Blue",
    "Card",
    "Red",
    "Right",
    "Purple",
    "Green",
  ]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(initialLayers);
  await button(page, "Redo").click();
  expect(await saved(page)).toEqual(moved);
});

test("protected selections, text input and active gestures never restack the document", async ({
  page,
}) => {
  const locked = { ...red, locked: true };
  const hidden = { ...ink, hidden: true };

  const protectedFrame = {
    ...panel,
    id: LayerId.make("locked"),
    name: "Guard",
    locked: true,
    x: 440,
  };

  const a = { ...green, parent: protectedFrame.id };
  const b = { ...purple, parent: protectedFrame.id };
  const original = [panel, blue, locked, hidden, protectedFrame, a, b];
  await open(page, original);
  await button(page, "Green").click();
  await page.keyboard.press("]");
  await button(page, "Blue").click();
  const name = page.getByLabel("Layer name");
  await name.focus();
  await name.press("End");
  await name.press("]");
  await expect(name).toHaveValue("Blue]");
  await name.press("Backspace");
  await name.blur();
  const rect = await page.locator('[data-id="Blue"]').boundingBox();

  if (rect === null) throw new Error("Missing blue layer");
  await page.mouse.move(rect.x + 20, rect.y + 20);
  await page.mouse.down();
  await page.keyboard.press("]");
  await page.mouse.up();
  expect(await saved(page)).toEqual(original);
  await add(page, "Red");
  await add(page, "Ink");
  await page.keyboard.press("]");
  expect(await saved(page)).toEqual([panel, locked, hidden, blue, protectedFrame, a, b]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(original);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});
