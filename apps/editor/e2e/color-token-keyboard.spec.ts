import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect } from "effect";
import {
  activePage,
  ColorTokenId,
  defaultShaderFill,
  fromSheet,
  LayerId,
  newLayer,
  readDesign,
  ThemeModeId,
  typographyOf,
  withShaderColorToken,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { inTurn } from "./in-turn.ts";
import { savedText, showTab } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const sea = ColorTokenId.make("sea");

const rose = ColorTokenId.make("rose");

const night = ThemeModeId.make("night");

const link = { color: "#22646f", colorToken: sea };

const box = { x: 40, y: 40, width: 200, height: 120 };

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Frame", box),
  name: "Card",
  fill: link.color,
  fillToken: sea,
  border: { width: 4, ...link },
  outline: { width: 2, offset: 4, ...link },
  shadows: [{ ...link, inset: false, visible: true, x: 0, y: 6, blur: 8, spread: 0, opacity: 0.5 }],
};

const words: Layer = {
  ...newLayer(LayerId.make("words"), "Text", { ...box, x: 300 }),
  name: "Words",
  text: "Mooring",
  fill: link.color,
  fillToken: sea,
  textStroke: { width: 1, ...link },
  typography: {
    ...typographyOf({ bold: false }),
    decoration: "underline",
    underline: { thickness: 2, ...link },
  },
};

const fade: Layer = {
  ...newLayer(LayerId.make("fade"), "Rectangle", { ...box, y: 220 }),
  name: "Fade",
  fill: {
    kind: "linear",
    angle: 90,
    stops: [
      { position: 0, opacity: 1, ...link },
      { position: 100, color: "#ffffff", opacity: 1 },
    ],
  },
};

const mesh: Layer = {
  ...newLayer(LayerId.make("mesh"), "Rectangle", { ...box, x: 300, y: 220 }),
  name: "Mesh",
  fill: withShaderColorToken(
    { ...defaultShaderFill("mesh-gradient"), colors: ["#ffffff", "#22646f"], paused: true },
    "colors.1",
    sea,
  ),
};

const spare: Layer = {
  ...newLayer(LayerId.make("spare"), "Frame", { ...box, y: 400 }),
  name: "Spare",
  fill: "#f2c14e",
};

const start = fromSheet({ version: 1, name: "Keys", layers: [] });

const design: DesignFile = {
  ...start,
  pages: [
    { ...start.pages[0], fill: { opacity: 1, ...link }, layers: [card, words, fade, mesh, spare] },
  ],
  themeModes: [{ id: night, name: "Night" }],
  colorTokens: [
    { id: rose, name: "Rose", value: "#c0395b" },
    {
      id: sea,
      name: "Sea",
      value: "#22646f",
      overrides: [{ modeId: night, value: "#9fe0ea" }],
    },
  ],
};

async function open(page: Page) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "keys.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await expect(button(page, "Card")).toBeVisible();
}

async function saved(page: Page): Promise<DesignFile> {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

const savedLayer = async (page: Page, name: string) =>
  activePage(await saved(page)).layers.find((layer) => layer.name === name);

const isLinked = (trigger: Locator, token: string | RegExp = sea) =>
  expect(trigger).toHaveAttribute("data-token-id", token);

const isUnlinked = (trigger: Locator) => expect(trigger).not.toHaveAttribute("data-token-id");

/** More of the same keys must reach neither the layers nor the text of the selected layer. */
async function pressDeleteKeysOnNothing(page: Page, trigger: Locator) {
  const before = await saved(page);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  await expect(trigger).toBeFocused();
  expect(await saved(page)).toEqual(before);
}

test("links, creates, edits and detaches with the keyboard alone", async ({ page }) => {
  await open(page);
  await button(page, "Words").click();
  const trigger = button(page, "Fill token");
  const search = field(page, "Search color tokens");
  const editing = field(page, "Edit on canvas");
  const { keyboard } = page;
  await trigger.focus();
  await keyboard.press("Tab");
  await keyboard.press("Shift+Tab");
  await expect(trigger).toBeFocused();
  await page.screenshot({ path: "test-results/token-focus-linked.png" });

  // Escape gives the focus back. Both keys open the menu, and the arrow keys walk through it.
  await keyboard.press("Enter");
  await expect(search).toBeFocused();
  await keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await keyboard.press("Space");
  await expect(search).toBeFocused();
  await keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Rose" })).toBeFocused();
  await keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Sea" })).toBeFocused();
  // The linked row has a color of its own, so the ring alone shows the focus there.
  await expect(page.getByRole("menuitem", { name: "Sea" })).toHaveCSS("outline-style", "solid");
  await page.screenshot({ path: "test-results/token-focus-menu-linked.png" });
  await keyboard.press("ArrowUp");
  await page.screenshot({ path: "test-results/token-focus-menu.png" });
  await keyboard.press("Enter");
  await isLinked(trigger, rose);
  await expect(trigger).toBeFocused();
  await expect(search).toHaveCount(0);
  await keyboard.press("Enter");
  await keyboard.press("ArrowDown");
  await keyboard.press("ArrowDown");
  await keyboard.press("Space");
  await isLinked(trigger, sea);
  await expect(trigger).toBeFocused();

  // The button for a new token comes after the list.
  await keyboard.press("Enter");
  await search.press("Tab");
  await keyboard.press("Tab");
  await keyboard.press("Tab");
  await expect(button(page, "Create color token")).toBeFocused();
  await keyboard.press("Enter");
  await expect(field(page, "Color token name")).toBeFocused();
  await keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await keyboard.press("Enter");
  await keyboard.type("Harbor");
  await keyboard.press("Enter");
  await expect(field(page, "Color token name")).toHaveValue("Harbor");
  await keyboard.press("Enter");
  await isLinked(trigger, /^harbor-/);
  await expect(trigger).toBeFocused();

  // Every way out of the form leads back to the trigger.
  const name = field(page, "Color token name");
  const edit = button(page, "Edit fill token");
  await keyboard.press("Tab");
  await expect(edit).toBeFocused();
  await keyboard.press("Enter");
  await expect(name).toBeFocused();
  await keyboard.press("ControlOrMeta+a");
  await keyboard.type("Pier");
  await page.screenshot({ path: "test-results/token-focus-edit.png" });
  await keyboard.press("Enter");
  await expect(name).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("Pier");
  await keyboard.press("Tab");
  await keyboard.press("Space");
  await button(page, "Cancel").focus();
  await keyboard.press("Space");
  await expect(name).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await keyboard.press("Tab");
  await keyboard.press("Enter");
  await button(page, "Delete color token").focus();
  await keyboard.press("Escape");
  await expect(name).toHaveCount(0);
  await expect(trigger).toBeFocused();

  const before = await saved(page);
  await keyboard.press("Tab");
  await keyboard.press("Tab");
  await expect(button(page, "Detach fill token")).toBeFocused();
  await page.screenshot({ path: "test-results/token-focus-detach.png" });
  await keyboard.press("Enter");
  await isUnlinked(trigger);
  await expect(trigger).toBeFocused();
  await expect(editing).toHaveCount(0);
  await page.screenshot({ path: "test-results/token-focus-unlinked.png" });
  await pressDeleteKeysOnNothing(page, trigger);

  // The whole detaching is one step.
  await keyboard.press("ControlOrMeta+z");
  await isLinked(trigger, /^harbor-/);
  expect(await saved(page)).toEqual(before);
  await expect(editing).toHaveCount(0);
});

test("deleting or resetting a token in its form keeps the focus on the control", async ({
  page,
}) => {
  await open(page);
  await button(page, "Card").click();
  await showTab(page, "Theme");
  await field(page, "Frame mode").selectOption({ label: "Night" });
  await showTab(page, "Design");
  const trigger = button(page, "Fill token");
  await button(page, "Edit fill token").click();
  await button(page, "Reset to Base").focus();
  await page.keyboard.press("Enter");
  await expect(trigger).toBeFocused();
  await isLinked(trigger);
  await button(page, "Edit fill token").click();
  await button(page, "Delete color token").focus();
  await page.keyboard.press("Enter");
  await isUnlinked(trigger);
  await expect(trigger).toBeFocused();
  await pressDeleteKeysOnNothing(page, trigger);
});

const places: readonly (readonly [string, readonly string[]])[] = [
  ["Card", ["Fill token", "Border token", "Outline token", "Shadow 1 token"]],
  ["Words", ["Fill token", "Text stroke token", "Underline token"]],
  ["Fade", ["Stop 1 token"]],
  ["Mesh", ["Shader color 1 token"]],
];

for (const [name, labels] of places) {
  test("Backspace never leaves the token controls of " + name, async ({ page }) => {
    await open(page);

    await inTurn(labels, async (label) => {
      await button(page, name).click();
      const trigger = button(page, label);
      await isLinked(trigger);
      await trigger.focus();
      await page.keyboard.press("Backspace");
      await isUnlinked(trigger);
      await expect(trigger).toBeFocused();
      await pressDeleteKeysOnNothing(page, trigger);
      await page.keyboard.press("ControlOrMeta+z");
      await button(page, name).click();
      await isLinked(trigger);

      // The button does the same, also with the mouse.
      await button(page, "Detach " + label.toLowerCase()).click();
      await isUnlinked(trigger);
      await expect(trigger).toBeFocused();
      await pressDeleteKeysOnNothing(page, trigger);
      expect(await savedLayer(page, name)).toBeDefined();
    });
  });
}

test("Backspace stays in the page, selection, range and picker token controls", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Escape");
  const pageToken = button(page, "Page token");
  await pageToken.focus();
  await page.keyboard.press("Backspace");
  await isUnlinked(pageToken);
  await pressDeleteKeysOnNothing(page, pageToken);

  // Choosing a token moves the color to another row.
  await button(page, "Card").click();
  await button(page, "Words").click({ modifiers: ["ControlOrMeta"] });
  const row = button(page, "Selection color #22646F token");
  await row.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const next = button(page, "Selection color #C0395B token");
  await isLinked(next, rose);
  await expect(next).toBeFocused();
  await page.keyboard.press("Backspace");
  await isUnlinked(next);
  await pressDeleteKeysOnNothing(page, next);
  await next.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/token-focus-selection.png" });

  // The menu of the picker closes before the picker does.
  await button(page, "Card").click();
  await button(page, "Color").click();
  const picker = page.getByRole("dialog", { name: "Fill color" });
  const inPicker = picker.getByRole("button", { name: "Fill token", exact: true });
  await inPicker.focus();
  await page.keyboard.press("Enter");
  await button(page, "Create color token").focus();
  await page.keyboard.press("Escape");
  await expect(button(page, "Create color token")).toHaveCount(0);
  await expect(inPicker).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await isLinked(inPicker, rose);
  await expect(inPicker).toBeFocused();
  await page.keyboard.press("Backspace");
  await isUnlinked(inPicker);
  await pressDeleteKeysOnNothing(page, inPicker);
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);

  await page.locator('[data-name="Words"]').dblclick();
  await field(page, "Edit on canvas").evaluate((element) => {
    if (element instanceof HTMLTextAreaElement) element.setSelectionRange(0, 4);
  });
  await field(page, "Edit on canvas").dispatchEvent("select");
  const range = button(page, "Range color token");
  await range.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await isLinked(range, rose);
  await expect(range).toBeFocused();
  await page.keyboard.press("Backspace");
  await expect(range).toBeFocused();
  await page.keyboard.press("Backspace");
  await expect(field(page, "Edit on canvas")).toHaveValue("Mooring");
});

test("detaching mixed tokens keeps the focus on the control", async ({ page }) => {
  await open(page);
  await button(page, "Spare").click();
  await button(page, "Card").click({ modifiers: ["ControlOrMeta"] });
  const trigger = button(page, "Outline token");
  await expect(trigger).toHaveAttribute("aria-pressed", "mixed");
  await trigger.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Detach mixed tokens" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-pressed", "false");
  await expect(trigger).toBeFocused();
  await pressDeleteKeysOnNothing(page, trigger);
  expect((await savedLayer(page, "Card"))?.outline?.colorToken).toBeUndefined();
});

test("holding Enter presses only one button", async ({ page }) => {
  await open(page);
  await button(page, "Card").click();
  const trigger = button(page, "Fill token");
  const search = field(page, "Search color tokens");

  async function holdEnter() {
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
  }

  await trigger.focus();
  await holdEnter();
  await expect(search).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await holdEnter();
  await isLinked(trigger, rose);
  await expect(trigger).toBeFocused();
  await expect(search).toHaveCount(0);
  await button(page, "Detach fill token").focus();
  await holdEnter();
  await isUnlinked(trigger);
  await expect(trigger).toBeFocused();
  await expect(search).toHaveCount(0);
});

test("Space and drag moves the canvas right after a choice with the mouse", async ({ page }) => {
  await open(page);
  await button(page, "Card").click();
  const trigger = button(page, "Fill token");
  const search = field(page, "Search color tokens");
  const dragged = page.locator('main [data-name="Card"]').first();
  // A drag without the pan would move the card alone.
  const other = page.locator('main [data-name="Spare"]').first();

  async function spaceDragMovesTheCanvas() {
    const from = await dragged.boundingBox();
    const before = await other.boundingBox();

    if (from === null || before === null) throw new Error("Expected both layers on the canvas");
    const x = from.x + 60;
    const y = from.y + 40;
    await page.keyboard.down("Space");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 50, y + 40, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    const after = await other.boundingBox();
    expect(after?.x).toBeCloseTo(before.x + 50, 0);
    expect(after?.y).toBeCloseTo(before.y + 40, 0);
    await expect(search).toHaveCount(0);
  }

  await trigger.click();
  await page.getByRole("menuitem", { name: "Rose" }).click();
  await isLinked(trigger, rose);
  await spaceDragMovesTheCanvas();
  await isLinked(trigger, rose);

  await button(page, "Detach fill token").click();
  await isUnlinked(trigger);
  await spaceDragMovesTheCanvas();

  // With the keyboard, Space still opens the menu.
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await isLinked(trigger, rose);
  await page.keyboard.press("Space");
  await expect(search).toBeFocused();
});
