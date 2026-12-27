import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  activePage,
  ColorTokenId,
  fromSheet,
  isOutOfSrgbGamut,
  LayerId,
  newLayer,
  ThemeTokenId,
  withSheet,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { Predicate } from "effect";
import {
  canvasLayer,
  channel,
  dragSlider,
  enter,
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

const area = "Saturation and brightness";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const backgroundOf = (layer: Locator) =>
  layer.evaluate((element) => getComputedStyle(element).backgroundColor);

const accent = ColorTokenId.make("accent");

const faded = ThemeTokenId.make("faded");

const box = (id: string, x: number, patch: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), "Rectangle", { x, y: 60, width: 90, height: 90 }),
  name: id,
  ...patch,
});

const shadow = (color: string, y: number, opacity = 1) => ({
  x: 0,
  y,
  blur: 8,
  spread: 0,
  color,
  opacity,
  inset: false,
  visible: true,
});

const paint = (fill: string, fillOpacity = 1) => ({ fill, fillOpacity, fillEnabled: true });

const layers: readonly Layer[] = [
  box("Iris", 0, { fill: "#9543e7" }),
  box("Red", 120, {
    fill: "#eeeeee",
    border: { color: "#ff0000", width: 4, opacity: 1 },
    outline: { color: "#ff0000", width: 2, opacity: 1, enabled: true },
  }),
  box("Green", 240, {
    fill: "#eeeeee",
    border: { color: "#00ff00", width: 4, opacity: 0.5 },
    outline: { color: "#00ff00", width: 2, opacity: 0.5, enabled: true },
  }),
  box("Stack", 360, {
    ...paint("#6346ed"),
    fillStack: { above: [paint("#ff0000", 0.3)], below: [paint("#00ff00")] },
  }),
  box("Ramp", 480, {
    fill: {
      kind: "linear",
      angle: 90,
      stops: [
        { color: "#ff0000", opacity: 1, position: 0 },
        { color: "#00ff00", opacity: 1, position: 50 },
        { color: "#0000ff", opacity: 1, position: 100 },
      ],
    },
  }),
  box("Shade", 600, { shadows: [shadow("#ff0000", 4), shadow("#0000ff", 9, 0.5)] }),
  box("Linked", 720, {
    fill: "#10b981",
    fillOpacity: 0.6,
    fillToken: accent,
    tokenBindings: { fillOpacity: faded },
  }),
  box("Sides", 840, {
    fill: "#eeeeee",
    border: {
      color: "#111111",
      width: 3,
      sides: {
        right: { color: "#222222", width: 3, visible: false },
        bottom: { color: "#333333", width: 3 },
        left: { color: "#444444", width: 0 },
      },
    },
  }),
  box("Night", 960, { fill: "#0007e5" }),
];

// A layer can only be linked to a token that the file already has.
const design: DesignFile = withSheet(
  {
    ...fromSheet({ version: 1, name: "Colors", layers: [] }),
    colorTokens: [{ id: accent, name: "Accent", value: "#10b981" }],
    themeTokens: [{ id: faded, name: "Faded", kind: "opacity", value: 60 }],
  },
  { version: 1, name: "Colors", layers },
);

test.beforeEach(async ({ page }) => {
  await openDesign(page, design);
});

const colorsOf = (layer: Layer) =>
  [...(layer.fillStack?.above ?? []), layer, ...(layer.fillStack?.below ?? [])].map(
    ({ fill }) => fill,
  );

const stopsOf = ({ fill }: Layer) =>
  Predicate.isString(fill) || !("stops" in fill) ? [] : fill.stops;

for (const [swatch, key] of [
  ["Border color", "border"],
  ["Outline color", "outline"],
] as const)
  test("writes only the edited property of a mixed " + key, async ({ page }) => {
    await selectLayer(page, "Red");
    await selectLayer(page, "Green", true);
    await openPicker(page, swatch);
    await dragSlider(page, "Opacity", [0.5, 0.1], [0.5, 0.75]);
    const [red, green] = [await savedLayer(page, "Red"), await savedLayer(page, "Green")];
    expect([red[key]?.color, green[key]?.color], key).toEqual(["#ff0000", "#00ff00"]);
    expect(red[key]?.opacity, key).toBeCloseTo(0.25, 1);
    expect(green[key]?.opacity, key).toBe(red[key]?.opacity);

    // Previous gives every layer its own values back, in one step.
    await button(page, "Previous").click();
    expect((await savedLayer(page, "Red"))[key]).toMatchObject({ color: "#ff0000", opacity: 1 });
    expect((await savedLayer(page, "Green"))[key]).toMatchObject({
      color: "#00ff00",
      opacity: 0.5,
    });

    await dragSlider(page, area, [0.3, 0.3], [0.8, 0.4]);
    const [first, second] = [await savedLayer(page, "Red"), await savedLayer(page, "Green")];
    expect(first[key]?.color, key).toBe(second[key]?.color);
    expect(first[key]?.color, key).not.toBe("#ff0000");
    expect([first[key]?.opacity, second[key]?.opacity], key).toEqual([1, 0.5]);
    await page.keyboard.press("Escape");
    await expect(picker(page)).toHaveCount(0);
  });

test("edits one border side and leaves the hidden side alone", async ({ page }) => {
  await selectLayer(page, "Sides");
  await button(page, "Edit bottom border").click();
  await openPicker(page, "Border color");
  await holdSlider(page, area, [0.3, 0.3], [0.8, 0.4]);
  await expect(canvasLayer(page, "Sides")).not.toHaveCSS("border-bottom-color", "rgb(51, 51, 51)");
  await page.mouse.up();
  const { border } = await savedLayer(page, "Sides");
  expect(border?.color).toBe("#111111");
  expect(border?.sides?.bottom.color).not.toBe("#333333");
  expect(border?.sides?.right).toEqual({ color: "#222222", width: 3, visible: false });
});

test("closes when its fill, gradient stop or shadow is removed or moved", async ({ page }) => {
  await selectLayer(page, "Shade");
  await openPicker(page, "Shadow 1 color");
  await button(page, "Remove shadow").first().click();
  await expect(picker(page)).toHaveCount(0);
  expect((await savedLayer(page, "Shade")).shadows).toEqual([shadow("#0000ff", 9, 0.5)]);
  await button(page, "Undo").click();
  await openPicker(page, "Shadow 1 color");
  await button(page, "Move down").first().click();
  await expect(picker(page)).toHaveCount(0);

  await selectLayer(page, "Ramp");
  await openPicker(page, "Stop 1 color");
  await button(page, "Remove gradient stop 1").click();
  await expect(picker(page)).toHaveCount(0);
  await openPicker(page, "Stop 1 color");
  await button(page, "Reverse gradient").click();
  await expect(picker(page)).toHaveCount(0);
  expect(stopsOf(await savedLayer(page, "Ramp")).map(({ color }) => color)).toEqual([
    "#0000ff",
    "#00ff00",
  ]);

  await selectLayer(page, "Stack");
  await button(page, "Edit fill 1").click();
  await openPicker(page, "Color");
  await button(page, "Remove fill 1").click();
  await expect(picker(page)).toHaveCount(0);
  expect(colorsOf(await savedLayer(page, "Stack"))).toEqual(["#6346ed", "#00ff00"]);
});

test("edits one stop and one shadow, and stays open for the next drag and for undo", async ({
  page,
}) => {
  await selectLayer(page, "Ramp");
  await openPicker(page, "Stop 2 color");
  await dragSlider(page, area, [0.3, 0.3], [0.8, 0.4]);
  const [first, second, third] = stopsOf(await savedLayer(page, "Ramp"));
  expect([first?.color, third?.color]).toEqual(["#ff0000", "#0000ff"]);
  expect(second?.color).not.toBe("#00ff00");
  await dragSlider(page, "Opacity", [0.5, 0.1], [0.5, 0.5]);
  expect(stopsOf(await savedLayer(page, "Ramp"))[1]).toMatchObject({ color: second?.color });
  await expect(picker(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  expect(stopsOf(await savedLayer(page, "Ramp"))[1]).toMatchObject({
    color: "#00ff00",
    opacity: 1,
  });
  await expect(picker(page)).toBeVisible();

  await selectLayer(page, "Shade");
  await openPicker(page, "Shadow 2 color");
  await dragSlider(page, "Hue", [0.5, 0.8], [0.5, 0.4]);
  const { shadows = [] } = await savedLayer(page, "Shade");
  expect(shadows[0]).toEqual(shadow("#ff0000", 4));
  expect(shadows[1]).toMatchObject({ y: 9, opacity: 0.5 });
  expect(shadows[1]?.color).not.toBe("#0000ff");

  // Another setting of the same shadow does not close the picker.
  await enter(field(page, "Shadow 2 Blur"), "20");
  await expect(picker(page)).toBeVisible();
});

test("undoes and redoes a non-primary fill with the picker open", async ({ page }) => {
  await selectLayer(page, "Stack");
  await button(page, "Edit fill 1").click();
  await openPicker(page, "Color");
  await dragSlider(page, "Hue", [0.5, 0.2], [0.5, 0.6]);
  const changed = colorsOf(await savedLayer(page, "Stack"));
  expect(changed[0]).not.toBe("#ff0000");
  expect(changed.slice(1)).toEqual(["#6346ed", "#00ff00"]);
  await page.keyboard.press("ControlOrMeta+z");
  expect(colorsOf(await savedLayer(page, "Stack"))).toEqual(["#ff0000", "#6346ed", "#00ff00"]);
  await expect(picker(page)).toBeVisible();
  await expect(slider(page, "Hue")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  expect(colorsOf(await savedLayer(page, "Stack"))).toEqual(changed);

  // A number field takes the shortcut too, unless something is being typed in it.
  const red = channel(page, "sRGB red");
  await red.focus();
  await page.keyboard.press("ControlOrMeta+z");
  expect(colorsOf(await savedLayer(page, "Stack"))[0]).toBe("#ff0000");
  await red.fill("12");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  expect(colorsOf(await savedLayer(page, "Stack"))[0]).toBe("#ff0000");
});

test("paints, shows, copies and saves one sRGB color while L, C and H keep what was typed", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await selectLayer(page, "Iris");
  await openPicker(page, "Color");
  const lightness = channel(page, "OKLCH lightness");
  await enter(lightness, "71");
  await expect(lightness).toHaveValue("71.0");
  await expect(canvasLayer(page, "Iris")).toHaveCSS("background-color", "rgb(179, 116, 255)");
  expect((await savedLayer(page, "Iris")).fill).toBe("#b374ff");
  await expect(valueField(page)).toHaveValue("B374FF / 100%");
  await expect(channel(page, "sRGB red")).toHaveValue("179");
  await expect(channel(page, "sRGB green")).toHaveValue("116");
  await expect(picker(page).getByLabel("New", { exact: true }).locator("span").first()).toHaveCSS(
    "background-color",
    "rgb(179, 116, 255)",
  );
  await button(page, "Copy RGB").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("rgb(179 116 255)");

  // The sRGB tab saves a color inside sRGB in the OKLCH notation as well.
  await button(page, "Color notation").click();
  await picker(page).getByRole("menuitemradio", { name: "OKLCH", exact: true }).click();
  await enter(lightness, "72");
  const { fill } = await savedLayer(page, "Iris");

  if (!Predicate.isString(fill)) throw new Error("Expected a solid fill");
  expect(fill).toMatch(/^oklch\(/);
  expect(isOutOfSrgbGamut(fill)).toBe(false);

  // Turning the hue there and back restores the typed numbers.
  const hue = channel(page, "OKLCH hue");
  const before = await hue.inputValue();
  await enter(hue, "120");
  await enter(hue, before);
  await expect(lightness).toHaveValue("72.0");
});

test("keeps the color, its token and its opacity token unless they are edited", async ({
  page,
}) => {
  await selectLayer(page, "Linked");
  await openPicker(page, "Color");
  await button(page, "Color notation").click();
  await picker(page).getByRole("menuitemradio", { name: "HSL", exact: true }).click();
  const shown = await valueField(page).inputValue();
  await enter(valueField(page), shown.replace(/\/.*/, "/ 35%"));
  expect(await savedLayer(page, "Linked")).toMatchObject({
    fill: "#10b981",
    fillToken: accent,
    fillOpacity: 0.35,
  });
  expect((await savedLayer(page, "Linked")).tokenBindings).toBeUndefined();

  // Previous links the opacity again.
  await button(page, "Previous").click();
  expect(await savedLayer(page, "Linked")).toMatchObject({
    fillToken: accent,
    fillOpacity: 0.6,
    tokenBindings: { fillOpacity: faded },
  });

  await dragSlider(page, "Hue", [0.5, 0.2], [0.5, 0.7]);
  const recolored = await savedLayer(page, "Linked");
  expect(recolored.fill).not.toBe("#10b981");
  expect(recolored.fillToken).toBeUndefined();
  expect(recolored.tokenBindings).toEqual({ fillOpacity: faded });

  await button(page, "Previous").click();
  expect(await savedLayer(page, "Linked")).toMatchObject({ fill: "#10b981", fillToken: accent });
});

test("keeps a color when the marker is only clicked, and reads short hex", async ({ page }) => {
  await selectLayer(page, "Night");
  await openPicker(page, "Color");
  await expect(valueField(page)).toHaveValue("0007E5 / 100%");
  const before = await savedDesign(page);
  const marker = await picker(page).locator(".cp-area-thumb").boundingBox();

  if (marker === null) throw new Error("Missing marker");
  await page.mouse.click(marker.x + marker.width / 2 + 3, marker.y + marker.height / 2 - 3);
  expect(await savedDesign(page)).toEqual(before);

  await enter(valueField(page), "fff");
  expect((await savedLayer(page, "Night")).fill).toBe("#ffffff");
  await enter(valueField(page), "9543E780");
  const night = await savedLayer(page, "Night");
  expect(night.fill).toBe("#9543e7");
  expect(night.fillOpacity).toBeCloseTo(0.5, 2);
});

for (const key of ["Enter", "Space"])
  test("opens with " + key + ", takes the focus and closes with one Escape", async ({ page }) => {
    await selectLayer(page, "Iris");
    const swatch = button(page, "Color");
    await swatch.focus();
    await page.keyboard.press(key);
    await expect(picker(page)).toBeVisible();
    await expect(slider(page, area)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(picker(page)).toHaveCount(0);
    await expect(button(page, "Iris")).toHaveAttribute("aria-pressed", "true");
    await expect(swatch).toBeFocused();
  });

test("closes with one Escape from outside, and adds a fill with the keys", async ({ page }) => {
  await selectLayer(page, "Iris");
  const swatch = button(page, "Color");
  await swatch.click();
  await swatch.focus();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(button(page, "Iris")).toHaveAttribute("aria-pressed", "true");

  await button(page, "Add fill").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Edit fill 2")).toBeVisible();
  await button(page, "Add fill").focus();
  await page.keyboard.press(" ");
  await expect(button(page, "Edit fill 3")).toBeVisible();
});

test("moves the hue marker with the keys and stops at both ends", async ({ page }) => {
  await selectLayer(page, "Iris");
  await openPicker(page, "Color");
  const hue = slider(page, "Hue");
  const marker = picker(page).locator(".cp-hue-slider .cp-slider-thumb");

  const top = async () => {
    const place = await marker.boundingBox();

    if (place === null) throw new Error("Missing marker");

    return place.y;
  };

  await hue.focus();
  const start = await top();
  await hue.press("Shift+ArrowUp");
  expect(await top()).toBeLessThan(start);
  await hue.press("End");
  const end = await top();
  expect(end).toBeGreaterThan(start);
  await hue.press("ArrowDown");
  expect(await top()).toBeGreaterThanOrEqual(end - 1);
  await hue.press("Home");
  expect(await top()).toBeLessThan(start);

  // Dragging past the bottom stays at the bottom.
  await dragSlider(page, "Hue", [0.5, 0.5], [0.5, 1.2]);
  expect(await top()).toBeGreaterThanOrEqual(end - 1);
});

test("gives two layers their own undo step for quick arrow keys", async ({ page }) => {
  const darken = async (name: string) => {
    await selectLayer(page, name);
    await openPicker(page, "Color");
    await slider(page, area).press("ArrowDown");
  };

  await darken("Red");
  await darken("Green");

  await button(page, "Undo").click();
  expect((await savedLayer(page, "Green")).fill).toBe("#eeeeee");
  expect((await savedLayer(page, "Red")).fill).not.toBe("#eeeeee");
});

test("drops the preview when the pointer capture is lost", async ({ page }) => {
  await selectLayer(page, "Iris");
  await openPicker(page, "Color");
  await holdSlider(page, area, [0.3, 0.3], [0.8, 0.5]);
  const iris = canvasLayer(page, "Iris");
  await expect(iris).not.toHaveCSS("background-color", "rgb(149, 67, 231)");
  await slider(page, area).evaluate((element) => {
    for (let id = 0; id < 20; id += 1)
      if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
  });
  // The browser reports the loss with the next movement.
  await page.mouse.move(700, 700);
  await expect(iris).toHaveCSS("background-color", "rgb(149, 67, 231)");
  await page.mouse.up();
  expect((await savedLayer(page, "Iris")).fill).toBe("#9543e7");
});

test("samples with the picker open, and Escape only ends the sampling", async ({ page }) => {
  await selectLayer(page, "Iris");
  await openPicker(page, "Color");
  const eyedropper = page.getByRole("dialog", { name: "Eyedropper" });
  await button(page, "Sample color").click();
  await expect(eyedropper).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(eyedropper).toHaveCount(0);
  await expect(picker(page)).toBeVisible();

  // The other eyedroppers work while the picker is open.
  await button(page, "Sample border").click();
  await expect(eyedropper).toBeVisible();
  await expect(eyedropper).toHaveAttribute("aria-busy", "false");
  const ramp = await canvasLayer(page, "Red").boundingBox();

  if (ramp === null) throw new Error("Missing layer");
  await page.mouse.click(ramp.x + ramp.width / 2, ramp.y + ramp.height / 2);
  await expect.poll(async () => (await savedLayer(page, "Iris")).border?.color).toBe("#eeeeee");
});

test("keeps a selection color open through changes, undo and a color that is already used", async ({
  page,
}) => {
  await selectLayer(page, "Iris");
  await selectLayer(page, "Red", true);
  await selectLayer(page, "Green", true);
  await openPicker(page, "Selection color swatch #EEEEEE");
  await dragSlider(page, "Hue", [0.5, 0.2], [0.5, 0.6]);
  await dragSlider(page, area, [0.1, 0.1], [0.6, 0.4]);
  await expect(picker(page)).toBeVisible();
  const { fill } = await savedLayer(page, "Red");
  expect(fill).not.toBe("#eeeeee");
  expect((await savedLayer(page, "Green")).fill).toBe(fill);
  await page.keyboard.press("ControlOrMeta+z");
  expect((await savedLayer(page, "Red")).fill).toBe("#eeeeee");
  await expect(picker(page)).toBeVisible();

  // Passing through the color of another layer does not pull that layer along.
  await enter(valueField(page), "9543E7");
  await enter(valueField(page), "10B981");
  expect((await savedLayer(page, "Iris")).fill).toBe("#9543e7");
  expect((await savedLayer(page, "Red")).fill).toBe("#10b981");
});

test("edits the page fill with live preview and one undo step", async ({ page }) => {
  await page.keyboard.press("Escape");
  await openPicker(page, "Page color");
  const stage = page.getByTestId("canvas");
  const before = await stage.evaluate((element) => getComputedStyle(element).backgroundColor);
  await holdSlider(page, area, [0.3, 0.3], [0.8, 0.5]);
  await expect(stage).not.toHaveCSS("background-color", before);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(stage).toHaveCSS("background-color", before);

  await dragSlider(page, area, [0.3, 0.3], [0.8, 0.5]);
  const { fill } = activePage(await savedDesign(page));
  expect(fill?.opacity).toBe(1);
  await expect(stage).not.toHaveCSS("background-color", before);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(stage).toHaveCSS("background-color", before);
});

test("previews a token while its color is dragged, and changes the layers when its window closes", async ({
  page,
}, info) => {
  const linked = canvasLayer(page, "Linked");
  const original = await backgroundOf(linked);
  await showTab(page, "Theme");
  const row = page.locator('[data-token-kind="color"].theme-token-row');
  await row.click();
  await openPicker(page, "Token value color");

  // The picker stands beside the token window, and hides neither it nor the panel.
  const [frame, form, side] = await Promise.all([
    picker(page).boundingBox(),
    page.locator("dialog.theme-popover").boundingBox(),
    page.locator("aside.left").boundingBox(),
  ]);

  expect(frame?.x).toBeGreaterThanOrEqual((form?.x ?? 0) + (form?.width ?? Infinity));
  expect(frame?.x).toBeGreaterThanOrEqual((side?.x ?? 0) + (side?.width ?? Infinity));
  await holdSlider(page, area, [0.3, 0.3], [0.8, 0.5]);
  await expect.poll(() => backgroundOf(linked)).not.toBe(original);
  await page.screenshot({ path: info.outputPath("token-picker.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => backgroundOf(linked)).toBe(original);

  // The released color stays previewed on the canvas while waiting to save on close.
  await holdSlider(page, area, [0.3, 0.3], [0.8, 0.5]);
  const recolored = await backgroundOf(linked);
  expect(recolored).not.toBe(original);
  await page.mouse.up();
  await expect.poll(() => backgroundOf(linked)).toBe(recolored);
  expect((await savedDesign(page)).colorTokens?.[0]?.value).toBe("#10b981");
  await expect(picker(page)).toBeVisible();
  await button(page, "Close token editor").click();
  await expect(picker(page)).toHaveCount(0);
  await expect.poll(() => backgroundOf(linked)).toBe(recolored);
  const layer = await savedLayer(page, "Linked");
  expect(layer.fill).toBe((await savedDesign(page)).colorTokens?.[0]?.value);
  expect(layer.fillToken).toBe(accent);
  await button(page, "Undo").click();
  await expect.poll(() => backgroundOf(linked)).toBe(original);
});

test("shows its numbers in a narrow window", async ({ page }, info) => {
  await selectLayer(page, "Iris");
  await openPicker(page, "Color");
  await page.setViewportSize({ width: 390, height: 700 });
  const lightness = channel(page, "OKLCH lightness");
  await expect(lightness).toBeInViewport();

  await expect
    .poll(() =>
      lightness.evaluate(
        (element) => element.clientWidth > 30 && element.scrollWidth <= element.clientWidth,
      ),
    )
    .toBe(true);
  await page.screenshot({ path: info.outputPath("color-picker-narrow.png") });
  const frame = await picker(page).boundingBox();
  expect(frame?.x).toBeGreaterThanOrEqual(0);
  expect((frame?.x ?? 0) + (frame?.width ?? 0)).toBeLessThanOrEqual(390);
  expect((frame?.y ?? 0) + (frame?.height ?? 0)).toBeLessThanOrEqual(700);
});
