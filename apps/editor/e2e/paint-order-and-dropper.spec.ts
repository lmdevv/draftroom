import { readFile } from "node:fs/promises";
import { text as readStreamText } from "node:stream/consumers";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  ColorTokenId,
  fromSheet,
  LayerId,
  newLayer,
  orderedFills,
  withSheet,
  type DesignFile,
  type Layer,
  type Shadow,
} from "@draftroom/core";
import {
  canvasLayer,
  dragSlider,
  holdSlider,
  openDesign,
  openPicker,
  picker,
  savedDesign,
  savedLayer,
  selectLayer,
  slider,
  valueField,
} from "./color-picker-page.ts";
import { showTab } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const dropper = (page: Page) => page.getByRole("dialog", { name: "Eyedropper" });

const editor = (page: Page) => page.getByLabel("Edit on canvas", { exact: true });

const oceanToken = ColorTokenId.make("ocean");

const brandToken = ColorTokenId.make("brand");

const shadow = (color: string, y: number): Shadow => ({
  x: 0,
  y,
  blur: 0,
  spread: 0,
  color,
  opacity: 1,
  inset: false,
  visible: true,
});

const backgroundOf = (target: Locator) =>
  target.evaluate((element) => getComputedStyle(element).backgroundColor);

async function centerOf(target: Locator) {
  const box = await target.boundingBox();

  if (box === null) throw new Error("Missing element bounds");

  return { x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height / 2) };
}

async function selectRange(fieldLocator: Locator, start: number, end: number) {
  await fieldLocator.evaluate(
    (element, offsets) => {
      if (!(element instanceof HTMLTextAreaElement)) throw new Error("Missing text editor");
      element.focus();
      element.setSelectionRange(offsets.start, offsets.end);
    },
    { start, end },
  );
  await expect(
    fieldLocator.page().getByRole("toolbar", { name: "Format selected text" }),
  ).toBeVisible();
}

function makeReorderDesign(): DesignFile {
  const card: Layer = {
    ...newLayer(LayerId.make("card"), "Frame", { x: 40, y: 40, width: 160, height: 120 }),
    name: "Card",
    fill: "#457b9d",
    fillToken: oceanToken,
    fillOpacity: 1,
    fillEnabled: true,
    fillStack: {
      above: [
        {
          fill: "#e63946",
          fillOpacity: 0.5,
          fillEnabled: true,
          fillBlendMode: "multiply",
        },
      ],
      below: [{ fill: "#2a9d8f", fillOpacity: 0.8, fillEnabled: false }],
    },
    shadows: [shadow("#ff0000", 4), shadow("#00aa00", 8), shadow("#0000ff", 12)],
  };

  const twin: Layer = {
    ...card,
    id: LayerId.make("twin"),
    name: "Twin",
    x: 240,
  };

  const odd: Layer = {
    ...newLayer(LayerId.make("odd"), "Rectangle", { x: 440, y: 40, width: 120, height: 120 }),
    name: "Odd",
    fill: "#f4a261",
  };

  return withSheet(
    {
      ...fromSheet({ version: 1, name: "Reorder", layers: [] }),
      colorTokens: [{ id: oceanToken, name: "Ocean", value: "#457b9d" }],
    },
    { version: 1, name: "Reorder", layers: [card, twin, odd] },
  );
}

/** Start an HTML5 drag and hover a target row edge so the landing line and Escape cancel can be verified. */
async function hoverDragOver(handle: Locator, target: Locator, edge: "above" | "below") {
  await handle.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const targetBox = await target.boundingBox();

  if (targetBox === null) throw new Error("Missing target bounds");

  const clientX = Math.floor(targetBox.x + targetBox.width / 2);

  const clientY = Math.floor(
    edge === "above" ? targetBox.y + 4 : targetBox.y + targetBox.height - 4,
  );

  await handle.evaluate((el) => {
    const dt = new DataTransfer();
    el.dispatchEvent(
      new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }),
    );
  });
  await target.evaluate(
    (el, pos) => {
      const dt = new DataTransfer();

      el.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          clientX: pos.clientX,
          clientY: pos.clientY,
          dataTransfer: dt,
        }),
      );
    },
    { clientX, clientY },
  );
}

test("drags fill rows with landing line, Escape, no-op, keyboard, picker ID tracking, multi-select and instances", async ({
  page,
}, info) => {
  await openDesign(page, makeReorderDesign());
  await selectLayer(page, "Card");

  const rowIds = () =>
    page
      .locator(".fill-rows .fill-row")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-fill-id")));

  const initialIds = await rowIds();
  expect(initialIds).toHaveLength(3);
  expect(initialIds[1]).toBe("base");

  // Hover drag Fill 3 (#2a9d8f, hidden, 80%) above Fill 1 to verify landing line & Escape cancel.
  const handle3 = button(page, "Reorder fill 3");
  const row0 = page.locator('[data-fill-index="0"]');
  await hoverDragOver(handle3, row0, "above");
  await expect(row0).toHaveAttribute("data-drop-edge", "above");
  await page.screenshot({ path: info.outputPath("fill-drag-indicator.png") });
  await page.keyboard.press("Escape");
  await expect(row0).not.toHaveAttribute("data-drop-edge", "above");
  expect(orderedFills(await savedLayer(page, "Card")).map((r) => r.fill)).toEqual([
    "#e63946",
    "#457b9d",
    "#2a9d8f",
  ]);

  // Real drag Fill 3 above Fill 1 (#e63946, 50%, multiply).
  await handle3.dragTo(row0, { targetPosition: { x: 40, y: 4 } });

  // Order changed in one undo step, preserving ID, opacity, blend mode, hidden state and token link.
  expect(await rowIds()).toEqual([initialIds[2], initialIds[0], initialIds[1]]);
  const afterDrag = await savedLayer(page, "Card");
  expect(orderedFills(afterDrag)).toEqual([
    { fill: "#2a9d8f", fillOpacity: 0.8, fillEnabled: false },
    { fill: "#e63946", fillOpacity: 0.5, fillEnabled: true, fillBlendMode: "multiply" },
    { fill: "#457b9d", fillToken: oceanToken, fillOpacity: 1, fillEnabled: true },
  ]);
  expect(afterDrag.fillToken).toBe(oceanToken);
  expect(afterDrag.fill).toBe("#457b9d");

  // Single Undo restores original order; Redo reapplies.
  await button(page, "Undo").click();
  expect(orderedFills(await savedLayer(page, "Card")).map((r) => r.fill)).toEqual([
    "#e63946",
    "#457b9d",
    "#2a9d8f",
  ]);
  await button(page, "Redo").click();
  expect(orderedFills(await savedLayer(page, "Card")).map((r) => r.fill)).toEqual([
    "#2a9d8f",
    "#e63946",
    "#457b9d",
  ]);

  // Dropping where a row started changes nothing and adds no history step.
  const beforeNoop = await savedLayer(page, "Card");
  const h1 = button(page, "Reorder fill 1");
  await h1.dragTo(page.locator('[data-fill-index="0"]'));
  expect(await savedLayer(page, "Card")).toEqual(beforeNoop);
  // Also dropping at the adjacent boundary that leaves row 1 in place is a no-op.
  await h1.dragTo(page.locator('[data-fill-index="1"]'), { targetPosition: { x: 40, y: 2 } });
  expect(await savedLayer(page, "Card")).toEqual(beforeNoop);

  // Keyboard reorder with ArrowDown / ArrowUp keeps focus on the moved handle.
  await h1.focus();
  await page.keyboard.press("ArrowDown");
  await expect(button(page, "Reorder fill 2")).toBeFocused();
  expect(orderedFills(await savedLayer(page, "Card")).map((r) => r.fill)).toEqual([
    "#e63946",
    "#2a9d8f",
    "#457b9d",
  ]);
  await page.keyboard.press("ArrowUp");
  await expect(button(page, "Reorder fill 1")).toBeFocused();
  expect(orderedFills(await savedLayer(page, "Card")).map((r) => r.fill)).toEqual([
    "#2a9d8f",
    "#e63946",
    "#457b9d",
  ]);

  // Open color picker follows its fill by ID across drag reorder (both moving itself and moving another row).
  await button(page, "Edit fill 2").click();
  await expect(field(page, "Fill hex")).toHaveValue("#e63946");
  await openPicker(page, "Color");

  // Drag fill 2 (#e63946) down below fill 3 (#457b9d).
  await button(page, "Reorder fill 2").dragTo(page.locator('[data-fill-index="2"]'), {
    targetPosition: { x: 40, y: 26 },
  });
  await expect(picker(page)).toBeVisible();
  await expect(button(page, "Edit fill 3")).toHaveAttribute("aria-pressed", "true");
  await expect(field(page, "Fill hex")).toHaveValue("#e63946");
  await page.screenshot({ path: info.outputPath("fill-picker-follows-id.png") });

  // Edit in the open picker -> recolors fill 3 (the moved fill), leaving fill 1 & 2 intact.
  await dragSlider(page, "Saturation and brightness", [0.3, 0.3], [0.85, 0.2]);
  const recolored = orderedFills(await savedLayer(page, "Card"));
  expect(recolored[0]?.fill).toBe("#2a9d8f");
  expect(recolored[1]?.fill).toBe("#457b9d");
  expect(recolored[2]?.fill).not.toBe("#e63946");
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);

  // Multi-selection: matching stacks reorder together in one undo step; mixed stacks show ReplaceMixed.
  await openDesign(page, makeReorderDesign());
  await selectLayer(page, "Card");
  await selectLayer(page, "Twin", true);
  await button(page, "Reorder fill 1").dragTo(page.locator('[data-fill-index="2"]'), {
    targetPosition: { x: 40, y: 26 },
  });
  expect(orderedFills(await savedLayer(page, "Card")).map((r) => r.fill)).toEqual([
    "#457b9d",
    "#2a9d8f",
    "#e63946",
  ]);
  expect(orderedFills(await savedLayer(page, "Twin")).map((r) => r.fill)).toEqual([
    "#457b9d",
    "#2a9d8f",
    "#e63946",
  ]);
  await button(page, "Undo").click();
  expect(orderedFills(await savedLayer(page, "Twin")).map((r) => r.fill)).toEqual([
    "#e63946",
    "#457b9d",
    "#2a9d8f",
  ]);

  await selectLayer(page, "Card");
  await selectLayer(page, "Odd", true);
  await expect(page.locator(".fill-rows")).toHaveCount(0);
  await expect(button(page, "Replace mixed fills")).toBeVisible();

  // Component instance: dragging a fill records a fill override without changing the main component.
  await openDesign(page, makeReorderDesign());
  await selectLayer(page, "Card");
  await showTab(page, "Components");
  await button(page, "Create component").click();
  await button(page, "Create instance").click();
  await expect(button(page, "Detach instance")).toBeVisible();
  const instanceBefore = orderedFills(await savedLayer(page, "Card"));
  await button(page, "Reorder fill 1").dragTo(page.locator('[data-fill-index="2"]'), {
    targetPosition: { x: 40, y: 26 },
  });
  const docAfterInstance = await savedDesign(page);
  const pageLayers = docAfterInstance.pages[0].layers;
  const mainLayer = pageLayers.find((layer) => layer.componentId !== undefined);
  const instanceLayer = pageLayers.find((layer) => layer.instanceOf !== undefined);

  if (mainLayer === undefined || instanceLayer === undefined)
    throw new Error("Expected component main and instance");
  expect(orderedFills(mainLayer)).toEqual(instanceBefore);
  expect(orderedFills(instanceLayer).map((r) => r.fill)).toEqual(["#457b9d", "#2a9d8f", "#e63946"]);
});

test("drags shadow rows with landing line, Escape, no-op, keyboard, undo and multi-selection", async ({
  page,
}, info) => {
  await openDesign(page, makeReorderDesign());
  await selectLayer(page, "Card");
  await page.locator(".shadow-controls").scrollIntoViewIfNeeded();

  const card = canvasLayer(page, "Card");
  const shadowCss = () => card.evaluate((el) => getComputedStyle(el).boxShadow);

  expect(await shadowCss()).toBe(
    "rgb(255, 0, 0) 0px 4px 0px 0px, rgb(0, 170, 0) 0px 8px 0px 0px, rgb(0, 0, 255) 0px 12px 0px 0px",
  );

  // Hover drag Shadow 3 above Shadow 1 to verify landing line & Escape cancel.
  const handle3 = button(page, "Reorder shadow 3");
  const shadow0 = page.locator('[data-shadow-index="0"]');
  await hoverDragOver(handle3, shadow0, "above");
  await expect(shadow0).toHaveAttribute("data-drop-edge", "above");
  await page.screenshot({ path: info.outputPath("shadow-drag-indicator.png") });
  await page.keyboard.press("Escape");
  await expect(shadow0).not.toHaveAttribute("data-drop-edge", "above");
  expect(await shadowCss()).toBe(
    "rgb(255, 0, 0) 0px 4px 0px 0px, rgb(0, 170, 0) 0px 8px 0px 0px, rgb(0, 0, 255) 0px 12px 0px 0px",
  );

  // Real drag Shadow 3 above Shadow 1.
  await handle3.dragTo(shadow0, { targetPosition: { x: 40, y: 6 } });

  expect(await shadowCss()).toBe(
    "rgb(0, 0, 255) 0px 12px 0px 0px, rgb(255, 0, 0) 0px 4px 0px 0px, rgb(0, 170, 0) 0px 8px 0px 0px",
  );

  // One undo restores original shadow stack.
  await button(page, "Undo").click();
  expect(await shadowCss()).toBe(
    "rgb(255, 0, 0) 0px 4px 0px 0px, rgb(0, 170, 0) 0px 8px 0px 0px, rgb(0, 0, 255) 0px 12px 0px 0px",
  );

  // Drop on original spot is a no-op.
  const before = (await savedLayer(page, "Card")).shadows;
  const h1 = button(page, "Reorder shadow 1");
  await h1.dragTo(shadow0);
  expect((await savedLayer(page, "Card")).shadows).toEqual(before);

  // Keyboard ArrowDown / ArrowUp reorders and keeps focus on the moved handle.
  await h1.focus();
  await page.keyboard.press("ArrowDown");
  await expect(button(page, "Reorder shadow 2")).toBeFocused();
  expect((await savedLayer(page, "Card")).shadows?.map((s) => s.color)).toEqual([
    "#00aa00",
    "#ff0000",
    "#0000ff",
  ]);
  await page.keyboard.press("ArrowUp");
  await expect(button(page, "Reorder shadow 1")).toBeFocused();
  expect((await savedLayer(page, "Card")).shadows?.map((s) => s.color)).toEqual([
    "#ff0000",
    "#00aa00",
    "#0000ff",
  ]);

  // Multi-selection with matching shadows reorders both in one undo step.
  await selectLayer(page, "Twin", true);
  await page.locator(".shadow-controls").scrollIntoViewIfNeeded();
  await button(page, "Reorder shadow 1").dragTo(page.locator('[data-shadow-index="2"]'), {
    targetPosition: { x: 40, y: 120 },
  });
  expect((await savedLayer(page, "Card")).shadows?.map((s) => s.color)).toEqual([
    "#00aa00",
    "#0000ff",
    "#ff0000",
  ]);
  expect((await savedLayer(page, "Twin")).shadows?.map((s) => s.color)).toEqual([
    "#00aa00",
    "#0000ff",
    "#ff0000",
  ]);
});

test("Shift-eyedropper converts solid to linear gradient, adds continuous evenly spaced stops by mouse and keyboard in one undo step", async ({
  page,
}, info) => {
  const palette = fromSheet({
    version: 1,
    name: "Swatches",
    layers: [
      {
        ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 520, height: 320 }),
        name: "Board",
        fill: "#f8f9fa",
      },
      {
        ...newLayer(
          LayerId.make("target"),
          "Rectangle",
          { x: 30, y: 30, width: 180, height: 120 },
          LayerId.make("board"),
        ),
        name: "Target",
        fill: "#1d3557",
      },
      {
        ...newLayer(
          LayerId.make("s1"),
          "Rectangle",
          { x: 250, y: 30, width: 70, height: 70 },
          LayerId.make("board"),
        ),
        name: "RedChip",
        fill: "#d62828",
      },
      {
        ...newLayer(
          LayerId.make("s2"),
          "Rectangle",
          { x: 340, y: 30, width: 70, height: 70 },
          LayerId.make("board"),
        ),
        name: "AmberChip",
        fill: "#f77f00",
      },
      {
        ...newLayer(
          LayerId.make("s3"),
          "Rectangle",
          { x: 250, y: 120, width: 70, height: 70 },
          LayerId.make("board"),
        ),
        name: "TealChip",
        fill: "#2a9d8f",
      },
      {
        ...newLayer(
          LayerId.make("s4"),
          "Rectangle",
          { x: 340, y: 120, width: 70, height: 70 },
          LayerId.make("board"),
        ),
        name: "BlueChip",
        fill: "#457b9d",
      },
    ],
  });

  await openDesign(page, palette);
  await selectLayer(page, "Target");

  const red = await centerOf(canvasLayer(page, "RedChip"));
  const amber = await centerOf(canvasLayer(page, "AmberChip"));
  const teal = await centerOf(canvasLayer(page, "TealChip"));
  const blue = await centerOf(canvasLayer(page, "BlueChip"));

  await button(page, "Sample fill").click();
  await expect(dropper(page)).toHaveAttribute("aria-busy", "false");
  await page.mouse.move(red.x, red.y);
  await expect(page.locator(".loupe .sample-shift-hint")).toHaveText("Shift: gradient");
  await expect(page.locator(".sample-hint")).toContainText("Shift + click builds a gradient");
  await page.screenshot({ path: info.outputPath("eyedropper-shift-hint.png") });

  // Shift-click 3 swatches in one continuous sampling session.
  await page.keyboard.down("Shift");
  await page.mouse.click(red.x, red.y);
  await expect(dropper(page)).toBeVisible();
  await expect(page.locator(".loupe .sample-shift-hint")).toHaveText("Shift: add stop");
  await expect(page.locator(".sample-hint")).toContainText("Shift + click adds stops");

  await page.mouse.click(amber.x, amber.y);
  await expect(dropper(page)).toBeVisible();
  await page.mouse.click(teal.x, teal.y);
  await expect(dropper(page)).toBeVisible();
  await page.keyboard.up("Shift");
  await page.keyboard.press("Escape");
  await expect(dropper(page)).toHaveCount(0);

  const built = (await savedLayer(page, "Target")).fill;
  expect(built).toEqual({
    kind: "linear",
    angle: 180,
    mix: "oklab",
    stops: [
      { position: 0, color: "#1d3557", opacity: 1 },
      { position: 33.33, color: "#d62828", opacity: 1 },
      { position: 66.67, color: "#f77f00", opacity: 1 },
      { position: 100, color: "#2a9d8f", opacity: 1 },
    ],
  });

  // All 3 colors added in one go undo in a single step.
  await button(page, "Undo").click();
  expect((await savedLayer(page, "Target")).fill).toBe("#1d3557");
  await button(page, "Redo").click();
  expect((await savedLayer(page, "Target")).fill).toEqual(built);

  // Keyboard Shift+Enter adds stops continuously and Escape closes; one Undo reverts all of them.
  await page.keyboard.press("i");
  await expect(dropper(page)).toHaveAttribute("aria-busy", "false");
  await page.mouse.move(blue.x, blue.y);
  await page.keyboard.press("Shift+Enter");
  await expect(dropper(page)).toBeVisible();
  await page.mouse.move(red.x, red.y);
  await page.keyboard.press("Shift+Enter");
  await expect(dropper(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dropper(page)).toHaveCount(0);

  const extended = (await savedLayer(page, "Target")).fill;
  expect(extended).toMatchObject({
    kind: "linear",
    stops: [
      { position: 0, color: "#1d3557" },
      { position: 20, color: "#d62828" },
      { position: 40, color: "#f77f00" },
      { position: 60, color: "#2a9d8f" },
      { position: 80, color: "#457b9d" },
      { position: 100, color: "#d62828" },
    ],
  });

  await button(page, "Undo").click();
  expect((await savedLayer(page, "Target")).fill).toEqual(built);

  // Releasing Shift and clicking ends sampling and sets the solid fill as today.
  await page.keyboard.press("i");
  await expect(dropper(page)).toHaveAttribute("aria-busy", "false");
  await page.mouse.click(teal.x, teal.y);
  await expect(dropper(page)).toHaveCount(0);
  expect((await savedLayer(page, "Target")).fill).toBe("#2a9d8f");
});

test("first Shift sample on a token-linked solid fill detaches the link, starts from the token color, and one undo restores the link", async ({
  page,
}) => {
  const tokenSwatches: DesignFile = withSheet(
    {
      ...fromSheet({ version: 1, name: "TokenDropper", layers: [] }),
      colorTokens: [{ id: brandToken, name: "brand", value: "#1d3557" }],
    },
    {
      version: 1,
      name: "TokenDropper",
      layers: [
        {
          ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 420, height: 220 }),
          name: "Board",
          fill: "#ffffff",
        },
        {
          ...newLayer(LayerId.make("token-box"), "Rectangle", {
            x: 24,
            y: 24,
            width: 140,
            height: 110,
          }),
          parent: LayerId.make("board"),
          name: "TokenBox",
          fill: "#1d3557",
          fillToken: brandToken,
        },
        {
          ...newLayer(LayerId.make("red-chip"), "Rectangle", {
            x: 196,
            y: 24,
            width: 80,
            height: 80,
          }),
          parent: LayerId.make("board"),
          name: "RedChip",
          fill: "#d62828",
        },
        {
          ...newLayer(LayerId.make("teal-chip"), "Rectangle", {
            x: 300,
            y: 24,
            width: 80,
            height: 80,
          }),
          parent: LayerId.make("board"),
          name: "TealChip",
          fill: "#2a9d8f",
        },
      ],
    },
  );

  await openDesign(page, tokenSwatches);
  await selectLayer(page, "TokenBox");
  expect((await savedLayer(page, "TokenBox")).fillToken).toBe(brandToken);

  const red = await centerOf(canvasLayer(page, "RedChip"));
  const teal = await centerOf(canvasLayer(page, "TealChip"));

  await page.keyboard.press("i");
  await expect(dropper(page)).toHaveAttribute("aria-busy", "false");
  await page.keyboard.down("Shift");
  await page.mouse.click(red.x, red.y);
  await expect(dropper(page)).toBeVisible();

  const afterFirst = await savedLayer(page, "TokenBox");
  expect(afterFirst.fillToken).toBeUndefined();
  expect(afterFirst.fill).toMatchObject({
    kind: "linear",
    stops: [
      { position: 0, color: "#1d3557" },
      { position: 100, color: "#d62828" },
    ],
  });

  await page.mouse.click(teal.x, teal.y);
  await page.keyboard.up("Shift");
  await page.keyboard.press("Escape");
  await expect(dropper(page)).toHaveCount(0);

  const afterSecond = await savedLayer(page, "TokenBox");
  expect(afterSecond.fillToken).toBeUndefined();
  expect(afterSecond.fill).toMatchObject({
    kind: "linear",
    stops: [
      { position: 0, color: "#1d3557" },
      { position: 50, color: "#d62828" },
      { position: 100, color: "#2a9d8f" },
    ],
  });

  // One undo restores the original solid fill and brings back the color token link.
  await button(page, "Undo").click();
  const undone = await savedLayer(page, "TokenBox");
  expect(undone.fill).toBe("#1d3557");
  expect(undone.fillToken).toBe(brandToken);
});

test("Theme tab token window keeps live canvas preview after releasing drag and discards cleanly without saving", async ({
  page,
}, info) => {
  const tokenDesign: DesignFile = withSheet(
    {
      ...fromSheet({ version: 1, name: "ThemePreview", layers: [] }),
      colorTokens: [
        { id: brandToken, name: "brand", value: "#10b981" },
        { id: oceanToken, name: "ocean", value: "#457b9d" },
      ],
    },
    {
      version: 1,
      name: "ThemePreview",
      layers: [
        {
          ...newLayer(LayerId.make("linked"), "Rectangle", {
            x: 80,
            y: 80,
            width: 180,
            height: 120,
          }),
          name: "Linked",
          fill: "#10b981",
          fillToken: brandToken,
        },
      ],
    },
  );

  await openDesign(page, tokenDesign);
  const linked = canvasLayer(page, "Linked");
  const original = await backgroundOf(linked);

  await showTab(page, "Theme");
  await page.locator('[data-token-kind="color"].theme-token-row').first().click();
  await openPicker(page, "Token value color");

  // Drag and release: canvas must KEEP the new color while the token remains unsaved.
  await holdSlider(page, "Saturation and brightness", [0.2, 0.2], [0.85, 0.15]);
  const picked = await backgroundOf(linked);
  expect(picked).not.toBe(original);
  await page.mouse.up();
  await expect.poll(() => backgroundOf(linked)).toBe(picked);
  expect((await savedDesign(page)).colorTokens?.[0]?.value).toBe("#10b981");
  await page.screenshot({ path: info.outputPath("theme-token-released-preview.png") });

  // Closing the color picker while the token window stays open keeps showing the new color.
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(page.locator("dialog.theme-popover")).toBeVisible();
  await expect.poll(() => backgroundOf(linked)).toBe(picked);

  // Re-open picker, start a second drag, and press Escape mid-drag -> returns to the released draft color.
  await openPicker(page, "Token value color");
  await holdSlider(page, "Saturation and brightness", [0.85, 0.15], [0.1, 0.9]);
  const midDrag = await backgroundOf(linked);
  expect(midDrag).not.toBe(picked);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => backgroundOf(linked)).toBe(picked);

  // Discard changes (triggered via duplicate name error) reverts canvas and never saves the discarded color.
  await page.keyboard.press("Escape");
  await field(page, "Token name").fill("ocean");
  await button(page, "Close token editor").click();
  await expect(page.locator("dialog.theme-popover").getByRole("alert")).toBeVisible();
  await button(page, "Discard changes").click();
  await expect(page.locator("dialog.theme-popover")).toHaveCount(0);
  await expect.poll(() => backgroundOf(linked)).toBe(original);
  expect((await savedDesign(page)).colorTokens?.[0]?.value).toBe("#10b981");

  // Saving keeps the new color and records one undo step.
  await page.locator('[data-token-kind="color"].theme-token-row').first().click();
  await openPicker(page, "Token value color");
  await dragSlider(page, "Saturation and brightness", [0.2, 0.2], [0.85, 0.15]);
  const savedColor = await backgroundOf(linked);
  await expect.poll(() => backgroundOf(linked)).toBe(savedColor);
  await button(page, "Close token editor").click();
  await expect(page.locator("dialog.theme-popover")).toHaveCount(0);
  await expect.poll(() => backgroundOf(linked)).toBe(savedColor);
  expect((await savedDesign(page)).colorTokens?.[0]?.value).not.toBe("#10b981");
  await button(page, "Undo").click();
  await expect.poll(() => backgroundOf(linked)).toBe(original);
});

test("text range color picker edits opacity, handles mixed values, undo and exports", async ({
  page,
}, info) => {
  const wordsDesign = fromSheet({
    version: 1,
    name: "RangeOpacity",
    layers: [
      {
        ...newLayer(LayerId.make("words"), "Text", { x: 40, y: 40, width: 360, height: 64 }),
        name: "Words",
        text: "Hello World",
        fontSize: 36,
        fill: "#22222a",
      },
    ],
  });

  await openDesign(page, wordsDesign);
  await canvasLayer(page, "Words").dblclick();
  await expect(editor(page)).toBeFocused();

  // Select "Hello" and drag Opacity slider to ~50%.
  await selectRange(editor(page), 0, 5);
  await openPicker(page, "Range color");
  await expect(slider(page, "Opacity")).toBeVisible();
  await expect(valueField(page)).toHaveValue("22222A / 100%");

  await holdSlider(page, "Opacity", [0.5, 0.05], [0.5, 0.55]);
  const previewSpan = canvasLayer(page, "Words").locator(".inline-paint span").first();
  await expect(previewSpan).toHaveCSS("color", /rgba\(34, 34, 42, 0\.\d+\)/);
  await page.screenshot({ path: info.outputPath("text-range-opacity-picker.png") });
  await page.mouse.up();

  const fadedValue = await valueField(page).inputValue();
  expect(fadedValue).toMatch(/^22222A \/ \d{1,2}%$/);
  await page.keyboard.press("Escape");

  // Select "World" and give it a red opaque color.
  await selectRange(editor(page), 6, 11);
  await openPicker(page, "Range color");
  await valueField(page).fill("FF0000");
  await valueField(page).press("Enter");
  await page.keyboard.press("Escape");

  // Select the entire text -> both color and opacity are mixed.
  await selectRange(editor(page), 0, 11);
  await openPicker(page, "Range color");
  await expect(valueField(page)).toHaveValue("– / –");
  await expect(slider(page, "Opacity")).toHaveAttribute("aria-valuetext", "Mixed");

  // Dragging ONLY Opacity keeps each word's own color while setting a shared opacity.
  await dragSlider(page, "Opacity", [0.5, 0.1], [0.5, 0.6]);
  await expect(valueField(page)).toHaveValue(/^– \/ \d{1,2}%$/);

  // Undo inside picker restores mixed opacity; Redo reapplies.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(valueField(page)).toHaveValue("– / –");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(valueField(page)).toHaveValue(/^– \/ \d{1,2}%$/);

  // Commit the inline text session by clicking the canvas.
  const stage = await page.getByTestId("canvas").boundingBox();

  if (stage === null) throw new Error("Missing canvas bounds");
  await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height - 30);
  await expect(editor(page)).toHaveCount(0);

  const committed = await savedLayer(page, "Words");
  expect(committed.runs).toHaveLength(2);
  expect(committed.runs?.[0]?.color).toBe("#22222a");
  expect(committed.runs?.[1]?.color).toBe("#ff0000");
  expect(committed.runs?.[0]?.colorOpacity).toBeGreaterThan(0);
  expect(committed.runs?.[0]?.colorOpacity).toBeLessThan(1);
  expect(committed.runs?.[1]?.colorOpacity).toBe(committed.runs?.[0]?.colorOpacity);

  // HTML, React TSX, and Tailwind exports all carry the run opacity, and HTML re-imports it.
  await selectLayer(page, "Words");

  const downloadFormat = async (format: string, buttonLabel: string, ext: string) => {
    await field(page, "Export format").selectOption(format);
    const pending = page.waitForEvent("download");
    await button(page, buttonLabel).click();
    const dl = await pending;
    const path = info.outputPath("words." + ext);
    await dl.saveAs(path);

    return { path, text: await readStreamText(await dl.createReadStream()) };
  };

  const tsx = await downloadFormat("tsx", "Download TSX", "tsx");
  expect(tsx.text).toMatch(/#FF0000[0-9A-F]{2}/);

  const tailwind = await downloadFormat("tailwind", "Download TSX", "tailwind.tsx");
  expect(tailwind.text).toMatch(/text-\[#FF0000[0-9A-F]{2}\]/);

  const htmlPending = page.waitForEvent("download");
  await button(page, "Export HTML").click();
  const htmlPath = info.outputPath("words.html");
  await (await htmlPending).saveAs(htmlPath);
  const html = await readFile(htmlPath, "utf8");
  expect(html).toMatch(/rgba\(255,\s*0,\s*0,\s*0\.\d+\)/);

  // Re-import exported HTML and verify colorOpacity survives round trip.
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(htmlPath);
  await expect(canvasLayer(page, "Words")).toBeVisible();
  const imported = await savedLayer(page, "Words");
  expect(
    imported.runs?.some(
      (run) => run.color === "#ff0000" && run.colorOpacity !== undefined && run.colorOpacity < 1,
    ),
  ).toBe(true);
});

test("gradient text hides range opacity until every selected character has its own color, including partly colored selections", async ({
  page,
}, info) => {
  const gradientText = fromSheet({
    version: 1,
    name: "GradientTextOpacity",
    layers: [
      {
        ...newLayer(LayerId.make("grad-words"), "Text", { x: 40, y: 40, width: 420, height: 72 }),
        name: "GradWords",
        text: "Gradient text",
        fontSize: 40,
        fill: {
          kind: "linear",
          angle: 90,
          mix: "oklab",
          stops: [
            { position: 0, color: "#ff006e", opacity: 1 },
            { position: 100, color: "#3a86ff", opacity: 1 },
          ],
        },
      },
    ],
  });

  await openDesign(page, gradientText);
  await canvasLayer(page, "GradWords").dblclick();
  await expect(editor(page)).toBeFocused();

  // Uncolored selection on gradient text: opacity slider must NOT be offered.
  await selectRange(editor(page), 0, 8);
  await openPicker(page, "Range color");
  await expect(slider(page, "Opacity")).toHaveCount(0);

  // Picking a color for the selected characters reveals the opacity slider immediately.
  await valueField(page).fill("FF3366");
  await valueField(page).press("Enter");
  await expect(slider(page, "Opacity")).toBeVisible();
  await dragSlider(page, "Opacity", [0.5, 0.05], [0.5, 0.6]);
  await expect(valueField(page)).toHaveValue(/^FF3366 \/ \d{1,2}%$/);
  await page.screenshot({ path: info.outputPath("gradient-text-range-opacity.png") });
  await page.keyboard.press("Escape");

  // Partly colored selection ("ent te" spans colored "ent" and uncolored gradient " te"):
  // opacity slider must stay hidden so uncolored gradient characters are never turned black.
  await selectRange(editor(page), 5, 11);
  await openPicker(page, "Range color");
  await expect(slider(page, "Opacity")).toHaveCount(0);

  // Picking a color across the partly colored range makes opacity appear again.
  await valueField(page).fill("1188FF");
  await valueField(page).press("Enter");
  await expect(slider(page, "Opacity")).toBeVisible();
  await dragSlider(page, "Opacity", [0.5, 0.05], [0.5, 0.45]);
  await page.keyboard.press("Escape");

  // Commit the inline text edit and verify the final uncolored "xt" kept its gradient (no run).
  const stage = await page.getByTestId("canvas").boundingBox();

  if (stage === null) throw new Error("Missing canvas bounds");
  await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height - 30);
  await expect(editor(page)).toHaveCount(0);

  const saved = await savedLayer(page, "GradWords");
  expect(saved.runs).toHaveLength(2);
  expect(saved.runs?.[0]).toMatchObject({ start: 0, end: 5, color: "#ff3366" });
  expect(saved.runs?.[0]?.colorOpacity).toBeLessThan(1);
  expect(saved.runs?.[1]).toMatchObject({ start: 5, end: 11, color: "#1188ff" });
  expect(saved.runs?.[1]?.colorOpacity).toBeLessThan(1);
});
