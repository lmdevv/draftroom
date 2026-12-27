import {
  LayerId,
  newLayer,
  readDesign,
  typographyOf,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { turnedCorner } from "../src/turned-corner.ts";
import { button } from "./mcp-client.ts";
import { showTab } from "./menu.ts";

const block: Layer = {
  ...newLayer(LayerId.make("dune"), "Rectangle", { x: 10, y: 10, width: 200, height: 120 }),
  name: "Dune",
  fill: "#ed9a45",
  radius: 18,
  border: { color: "#003388", style: "dashed", width: 4 },
  outline: { width: 2, color: "#144488", offset: 6 },
  shadows: [
    {
      x: 0,
      y: 8,
      blur: 20,
      spread: 0,
      visible: true,
      inset: false,
      color: "#000000",
      opacity: 0.4,
    },
  ],
  filters: [{ kind: "blur", unit: "px", value: 1, target: "layer", visible: true }],
};

const wave: Layer = {
  ...newLayer(LayerId.make("wave"), "Rectangle", { x: 240, y: 10, width: 110, height: 120 }),
  name: "Wave",
  fill: "#4998aa",
  radius: 12,
  opacity: 0.6,
  rotation: 15,
  flipX: true,
  blendMode: "multiply",
  border: { color: "#121212", width: 2 },
  outline: { width: 4, color: "#333333", offset: 1 },
};

const label: Layer = {
  ...newLayer(LayerId.make("heading"), "Text", { x: 10, y: 170, width: 150, height: 50 }),
  name: "Heading",
  text: "Low tide",
  fontSize: 32,
};

const body: Layer = {
  ...label,
  id: LayerId.make("body"),
  name: "Body",
  x: 200,
  fontSize: 18,
  text: "High tide",
  typography: {
    ...typographyOf(label),
    weight: 700,
    align: "right",
    letterSpacing: "1px",
    lineHeight: "2",
  },
};

const fixed: Layer = { ...block, id: LayerId.make("fixed"), name: "Anchor", locked: true, y: 250 };

const frame: Layer = {
  ...newLayer(LayerId.make("frame"), "Frame", { x: 380, y: 10, width: 220, height: 150 }),
  name: "Harbor",
  locked: true,
};

const child: Layer = {
  ...wave,
  id: LayerId.make("child"),
  name: "Protected",
  x: 0,
  parent: frame.id,
};

const stack: Layer = {
  ...frame,
  id: LayerId.make("stack"),
  name: "Stack",
  y: 230,
  locked: false,
  layout: { direction: "row", gap: 8, padding: 8, align: "start", justify: "start" },
};

const entry: Layer = { ...child, id: LayerId.make("entry"), name: "Entry", parent: stack.id };

const nested: Layer = {
  ...block,
  id: LayerId.make("nested"),
  name: "Nested",
  parent: stack.id,
  width: 50,
  x: 65,
  pins: { horizontal: "start", vertical: "start" },
};

const original: Sheet = {
  version: 1,
  name: "Dunes",
  layers: [block, wave, label, body, fixed, frame, child, stack, entry, nested],
};

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved design");

  return (await Effect.runPromise(readDesign(raw))).pages[0].layers;
}

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const extend = (page: Page, name: string) =>
  button(page, name).click({ modifiers: ["ControlOrMeta"] });

async function enter(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

const withPaint = (item: Layer) => ({
  ...item,
  radius: 14,
  opacity: 0.7,
  blendMode: "screen",
  border: { ...item.border, width: 8, enabled: true },
  outline: { ...item.outline, width: 7, enabled: true },
});

const withTypography = (item: Layer) => ({
  ...item,
  fontSize: 30,
  bold: typographyOf(item).weight >= 700,
  typography: { ...typographyOf(item), align: "center", letterSpacing: "2px" },
});

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "shore.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(original)),
  });
  await button(page, "Dune").click();
  await extend(page, "Wave");
});

test("mixed geometry is absolute, skips locked branches and invalid entries leave no history", async ({
  page,
}, info) => {
  await extend(page, "Anchor");
  await extend(page, "Protected");
  await expect(field(page, "height")).toHaveValue("120");
  // Wave is rotated, so its turned corner is not at 10.
  await expect(field(page, "y")).toHaveAccessibleDescription("Mixed");
  const x = field(page, "x");
  await expect(x).toHaveAttribute("placeholder", "–");
  await expect(x).toHaveAccessibleDescription("Mixed");
  await expect(field(page, "width")).toHaveAccessibleDescription("Mixed");
  await expect(field(page, "rotation")).toHaveAccessibleDescription("Mixed");
  await expect(button(page, "Flip horizontal")).toHaveAttribute("aria-pressed", "mixed");
  await page.screenshot({ path: info.outputPath("layout-light.png") });
  await enter(page, "width", "-5");
  await expect(field(page, "width")).toHaveValue("1");
  await button(page, "Undo").click();
  await enter(page, "width", "60");
  await expect(field(page, "width")).toHaveValue("60");
  await x.focus();
  await x.blur();
  await x.pressSequentially("+10");
  await x.press("Enter");
  await expect(x).toHaveValue("");
  await x.fill("abc");
  await x.press("Escape");
  await expect(x).toHaveValue("");
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(original.layers);
  await enter(page, "x", "50");
  const placed = await saved(page);
  expect(placed.slice(0, 2).map((item) => turnedCorner(item).x)).toEqual([
    50,
    expect.closeTo(50, 6),
  ]);
  expect(placed.slice(2)).toEqual(original.layers.slice(2));
  await enter(page, "rotation", "30");
  const layers = await saved(page);
  expect(layers.slice(0, 2)).toEqual(
    placed.slice(0, 2).map((item) => Object.assign(structuredClone(item), { rotation: 30 })),
  );
  expect(layers.slice(2)).toEqual(original.layers.slice(2));
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(placed);
});

test("layout follows selected roots and leaves flow positions alone", async ({ page }) => {
  await button(page, "Stack").click();
  await extend(page, "Nested");
  await extend(page, "Dune");
  await enter(page, "x", "100");
  const moved = await saved(page);
  expect(moved.at(-1)).toEqual(nested);
  expect(moved.at(-3)?.x).toBe(100);
  await button(page, "Undo").click();
  await button(page, "Entry").click();
  await extend(page, "Dune");
  await expect(field(page, "x")).toHaveValue("10");
  await enter(page, "x", "60");
  expect((await saved(page)).at(-2)).toEqual(entry);
  await field(page, "Width sizing").selectOption("fill");
  const resized = await saved(page);
  expect(resized[0]?.widthSizing).toBeUndefined();
  expect(resized.at(-2)?.widthSizing?.mode).toBe("fill");
});

test("mixed paint, border, outline and effect edits keep unrelated fields intact", async ({
  page,
}, info) => {
  await expect(field(page, "Blend mode")).toHaveAccessibleDescription("Mixed");
  await expect(field(page, "Border width")).toHaveAccessibleDescription("Mixed");
  await expect(field(page, "Border hex")).toHaveAccessibleDescription("Mixed");
  await expect(field(page, "Outline width")).toHaveAccessibleDescription("Mixed");
  await expect(field(page, "radius")).toHaveAccessibleDescription("Mixed");
  await page.emulateMedia({ colorScheme: "dark" });
  await button(page, "Replace mixed fills").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("paint-dark.png") });
  await enter(page, "Border width", "8");
  await enter(page, "Outline width", "7");
  await enter(page, "radius", "14");
  await field(page, "Blend mode").selectOption("screen");
  await enter(page, "opacity", "70");
  expect((await saved(page)).slice(0, 2)).toEqual([block, wave].map(withPaint));
  await button(page, "Replace mixed fills").click();
  await enter(page, "Fill hex", "#ef1234");
  await button(page, "Replace mixed shadows").click();
  await enter(page, "Shadow 1 Blur", "10");
  await button(page, "Replace mixed filters").click();
  await enter(page, "Filter 1 value", "4");
  const layers = await saved(page);

  for (const item of layers.slice(0, 2)) {
    expect(item.fill).toBe("#ef1234");
    expect(item.shadows?.[0]?.blur).toBe(10);
    expect(item.filters?.[0]?.value).toBe(4);
  }

  await button(page, "Undo").click();
  expect((await saved(page)).slice(0, 2).map((item) => item.filters)).toEqual([
    block.filters,
    block.filters,
  ]);
  await button(page, "Undo").click();
  expect((await saved(page))[1]?.filters).toBeUndefined();
});

test("heterogeneous selections show applicable controls and isolate text edits", async ({
  page,
}, info) => {
  await extend(page, "Heading");
  await extend(page, "Body");
  await expect(field(page, "fontSize")).toHaveAccessibleDescription("Mixed");
  await expect(field(page, "Letter spacing")).toHaveAccessibleDescription("Mixed");
  await expect(field(page, "Text align")).toHaveAccessibleDescription("Mixed");
  await expect(field(page, "Font weight")).toHaveAccessibleDescription("Mixed");
  await expect(button(page, "Bold")).toHaveAttribute("aria-pressed", "mixed");
  await expect(field(page, "Shape")).toHaveValue("Rectangle");
  await expect(field(page, "Border width")).toBeVisible();
  await expect(field(page, "Text stroke width")).toBeVisible();
  await enter(page, "fontSize", "30");
  await field(page, "Text align").selectOption("center");
  await enter(page, "Letter spacing", "2px");
  await page.screenshot({ path: info.outputPath("text-light.png") });
  const layers = await saved(page);
  expect(layers.slice(0, 2)).toEqual([block, wave]);
  expect(layers.slice(2, 4)).toEqual([label, body].map(withTypography));
  await enter(page, "radius", "15");
  expect((await saved(page)).slice(2, 4)).toEqual(layers.slice(2, 4));
});

test("visibility can be unified, hidden and restored while locked layers stay untouched", async ({
  page,
}) => {
  await extend(page, "Anchor");
  await field(page, "Visibility").selectOption("hidden");
  await expect(field(page, "Visibility")).toHaveValue("hidden");
  await expect(page.locator('[data-id="fixed"]')).toBeVisible();
  await extend(page, "Body");
  await expect(field(page, "Visibility")).toHaveAccessibleDescription("Mixed");
  await field(page, "Visibility").selectOption("visible");
  expect(await saved(page)).toEqual(original.layers);
  await button(page, "Undo").click();
  expect((await saved(page)).slice(0, 2).every((item) => item.hidden)).toBe(true);
});

test("mixed export preferences resolve to one setting and download each editable element", async ({
  page,
}) => {
  await button(page, "Dune").click();
  await field(page, "Export format").selectOption("html");
  await extend(page, "Wave");
  await extend(page, "Anchor");
  await button(page, "Replace mixed export settings").click();
  await expect(field(page, "Export format")).toHaveValue("html");
  const files: string[] = [];
  page.on("download", (file) => files.push(file.suggestedFilename()));
  await button(page, "Export 2 elements").click();
  await expect.poll(() => files.toSorted()).toEqual(["Dune.html", "Wave.html"]);
  await page.keyboard.press("Control+Shift+e");
  await expect
    .poll(() => files.toSorted())
    .toEqual(["Dune.html", "Dune.html", "Wave.html", "Wave.html"]);
  expect(await saved(page)).toEqual(original.layers);
});

test("a local multi-edit detaches only edited token properties and one undo restores both", async ({
  page,
}) => {
  await button(page, "Dune").click();
  await field(page, "Property").selectOption("width");
  await button(page, "Create number variable").click();
  await field(page, "Number variable name").fill("Tile width");
  await button(page, "Save variable").click();
  const token = await field(page, "Number variable").inputValue();
  await button(page, "Wave").click();
  await field(page, "Property").selectOption("width");
  await field(page, "Number variable").selectOption(token);
  await extend(page, "Dune");
  await enter(page, "height", "115");
  const before = await saved(page);
  expect(before.slice(0, 2).map((item) => item.numberBindings?.width)).toEqual([token, token]);
  await enter(page, "width", "85");
  const after = await saved(page);
  expect(after.slice(0, 2).map((item) => item.width)).toEqual([85, 85]);
  expect(after.slice(0, 2).map((item) => item.numberBindings?.width)).toEqual([
    undefined,
    undefined,
  ]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(before);
});

test("sampling applies to the active common fill row and only the requested stroke type", async ({
  page,
}) => {
  const sample = async (action: string) => {
    await button(page, action).click();
    await expect(page.getByRole("dialog", { name: "Eyedropper" })).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const box = await page.locator('[data-id="frame"]').boundingBox();

    if (!box) throw new Error("Missing sample frame");
    await page.mouse.click(box.x + box.width - 15, box.y + box.height - 15);
  };

  await button(page, "Replace mixed fills").click();
  await button(page, "Add fill").click();
  await sample("Sample fill");
  const painted = (await saved(page)).slice(0, 2);

  for (const item of painted) {
    expect(item.fill).toBe(block.fill);
    expect(item.fillStack?.above[0]?.fill).toBe("#ffffff");
  }

  await button(page, "Undo").click();
  expect((await saved(page)).slice(0, 2).map((item) => item.fillStack?.above[0]?.fill)).toEqual([
    block.fill,
    block.fill,
  ]);
  await button(page, "Dune").click();
  await extend(page, "Heading");
  await sample("Sample border");
  const bordered = await saved(page);
  expect(bordered[0]?.border?.color).toBe("#ffffff");
  expect(bordered[2]).toEqual(label);
});

test("mixed overrides leave the main component unchanged and undo with the other layer", async ({
  page,
}) => {
  await button(page, "Stack").click();
  await showTab(page, "Components");
  await button(page, "Create component").click();
  await button(page, "Create instance").click();
  await expect(button(page, "Detach instance")).toBeVisible();
  await showTab(page, "Design");
  const before = await saved(page);
  const instance = before.find((item) => item.instanceOf !== undefined);

  if (!instance) throw new Error("Missing linked instance");
  await extend(page, "Wave");
  await expect(field(page, "opacity")).toHaveAccessibleDescription("Mixed");
  await enter(page, "opacity", "25");
  const after = await saved(page);
  expect(after.find((item) => item.id === stack.id)).toEqual(
    before.find((item) => item.id === stack.id),
  );
  expect(after.find((item) => item.id === instance.id)?.opacity).toBe(0.25);
  expect(after.find((item) => item.id === wave.id)?.opacity).toBe(0.25);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(before);
});

test("text layout settings edit every selected text layer and show mixed values", async ({
  page,
}, info) => {
  await button(page, "Heading").click();
  await extend(page, "Body");

  const group = (name: string) => page.getByRole("group", { name, exact: true });

  const align = group("Vertical alignment");

  const settings = async <T>(read: (layer: Layer) => T) =>
    (await saved(page)).filter((layer) => layer.id === label.id || layer.id === body.id).map(read);

  await align.getByRole("button", { name: "Bottom" }).click();
  expect(await settings((layer) => layer.verticalAlign)).toEqual(["bottom", "bottom"]);

  const height = field(page, "Line height");
  await expect(height).toHaveAttribute("title", "Mixed");
  await height.focus();
  await height.blur();
  expect(await settings((layer) => typographyOf(layer).lineHeight)).toEqual([
    typographyOf(label).lineHeight,
    "2",
  ]);
  await height.fill("auto");
  await height.press("Enter");
  expect(await settings((layer) => typographyOf(layer).lineHeight)).toEqual(["auto", "auto"]);
  await expect(height).toHaveAttribute("placeholder", "Auto");

  const spacing = field(page, "Letter spacing");
  await spacing.fill("auto");
  await spacing.press("Enter");
  await expect(spacing).toHaveValue("");
  expect(await settings((layer) => typographyOf(layer).letterSpacing)).toEqual([
    typographyOf(label).letterSpacing,
    "1px",
  ]);

  await button(page, "Text settings").click();
  const panel = page.getByRole("region", { name: "Formatting" });
  await expect(panel.getByRole("group", { name: "Alignment", exact: true })).toHaveAttribute(
    "title",
    "Mixed",
  );
  await panel.getByRole("button", { name: "Uppercase" }).click();
  await panel.getByLabel("Wrap", { exact: true }).selectOption("balance");
  await page.screenshot({ path: info.outputPath("mixed-formatting.png") });
  expect(
    await settings((layer) => [layer.textWrap, typographyOf(layer).transform, layer.fontSize]),
  ).toEqual([
    ["balance", "uppercase", label.fontSize],
    ["balance", "uppercase", body.fontSize],
  ]);

  await button(page, "Undo").click();
  expect(await settings((layer) => layer.textWrap)).toEqual([undefined, undefined]);
});

test("the shadow type switches for every selected layer in one undo step", async ({ page }) => {
  await button(page, "Replace mixed shadows").click();
  await button(page, "Shadow settings").click();
  await page.getByRole("menuitemradio", { name: "Drop shadow" }).click();

  const types = async () =>
    (await saved(page))
      .filter((layer) => layer.id === block.id || layer.id === wave.id)
      .map((layer) => layer.shadowType);

  expect(await types()).toEqual(["drop", "drop"]);
  await button(page, "Undo").click();
  expect(await types()).toEqual(["box", "box"]);
});

test("baseline alignment edits several selected rows in one undo step and leaves columns alone", async ({
  page,
}) => {
  const rowA: Layer = {
    ...newLayer(LayerId.make("row-a"), "Frame", { x: 20, y: 20, width: 220, height: 80 }),
    name: "Row A",
    layout: { direction: "row", gap: 8, padding: 8, align: "start", justify: "start" },
  };

  const rowB: Layer = {
    ...newLayer(LayerId.make("row-b"), "Frame", { x: 20, y: 120, width: 220, height: 80 }),
    name: "Row B",
    layout: { direction: "row", gap: 8, padding: 8, align: "center", justify: "start" },
  };

  const colC: Layer = {
    ...newLayer(LayerId.make("col-c"), "Frame", { x: 260, y: 20, width: 160, height: 180 }),
    name: "Col C",
    layout: { direction: "column", gap: 8, padding: 8, align: "end", justify: "start" },
  };

  await field(page, "Open file").setInputFiles({
    name: "stacks.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Stacks", layers: [rowA, rowB, colC] })),
  });

  await button(page, "Row A").click();
  await extend(page, "Row B");

  const align = field(page, "Align");
  await expect(align).toHaveAccessibleDescription("Mixed");
  await align.selectOption("baseline");
  await expect(page.locator('[data-id="row-a"] > .contents')).toHaveCSS("align-items", "baseline");
  await expect(page.locator('[data-id="row-b"] > .contents')).toHaveCSS("align-items", "baseline");

  await align.focus();
  await page.keyboard.press("ArrowDown");
  await expect(align).toHaveValue("last baseline");
  await expect(page.locator('[data-id="row-a"] > .contents')).toHaveCSS(
    "align-items",
    "last baseline",
  );
  await expect(page.locator('[data-id="row-b"] > .contents')).toHaveCSS(
    "align-items",
    "last baseline",
  );

  // One undo step reverts both rows together.
  await button(page, "Undo").click();
  await expect(align).toHaveValue("baseline");
  await expect(page.locator('[data-id="row-a"] > .contents')).toHaveCSS("align-items", "baseline");
  await expect(page.locator('[data-id="row-b"] > .contents')).toHaveCSS("align-items", "baseline");

  // Including a column applies baseline only to the selected rows in one undo step.
  await extend(page, "Col C");
  await expect(align).toHaveAccessibleDescription("Mixed");
  await align.selectOption("last baseline");

  const layouts = async () => (await saved(page)).map((layer) => [layer.name, layer.layout?.align]);

  expect(await layouts()).toEqual([
    ["Row A", "last baseline"],
    ["Row B", "last baseline"],
    ["Col C", "end"],
  ]);

  await button(page, "Undo").click();
  expect(await layouts()).toEqual([
    ["Row A", "baseline"],
    ["Row B", "baseline"],
    ["Col C", "end"],
  ]);
});
