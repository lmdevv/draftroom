import { expect, test, type Page } from "@playwright/test";

const poster = `<article layer-name="Studio" style="display:flex;width:460px;height:200px;background:#1e1e24">
  <div layer-name="Iris" style="width:120px;height:200px;background:#9543e7"></div>
  <div layer-name="Signal" style="width:120px;height:200px;background:color(display-p3 1 0 0 / 0.75)"></div>
  <div layer-name="Dawn" style="width:120px;height:200px;background:linear-gradient(90deg, #ff6b4a 0%, #3b82f6 100%)"></div>
  <p layer-name="Label" style="color:#22222a;text-decoration:underline">Sample</p>
</article>`;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const layer = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

const dialog = (page: Page) => page.locator("dialog.color-popover");

function pickerTab(page: Page, name: "sRGB" | "Display P3") {
  return dialog(page)
    .getByRole("tablist", { name: "Color picker gamut" })
    .getByRole("tab", { name, exact: true });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "studio.html",
    mimeType: "text/html",
    buffer: Buffer.from(poster),
  });
  await expect(layer(page, "Iris")).toBeVisible();
});

test("live-previews a drag as one undo step, cancels on Escape, restores Previous, and isolates layers behind it", async ({
  page,
}) => {
  await button(page, "Iris").click();
  const iris = layer(page, "Iris");
  const startBg = await iris.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(startBg).toBe("rgb(149, 67, 231)");

  // Opening the panel and switching tabs adds no undo step and never changes the paint.
  const swatch = page.getByRole("button", { name: "Color", exact: true });
  await swatch.click();
  await expect(dialog(page)).toBeVisible();
  await expect(pickerTab(page, "sRGB")).toHaveAttribute("aria-selected", "true");
  await pickerTab(page, "Display P3").click();
  await expect(pickerTab(page, "Display P3")).toHaveAttribute("aria-selected", "true");
  await pickerTab(page, "sRGB").click();
  await expect(iris).toHaveCSS("background-color", startBg);

  // Dragging in the 2D area previews live on the canvas, and Escape cancels with zero undo steps.
  const area = dialog(page).getByRole("slider", { name: "Saturation and brightness" });
  const areaBox = await area.boundingBox();
  expect(areaBox).not.toBeNull();

  if (areaBox === null) throw new Error("Missing area bounds");

  await page.mouse.move(areaBox.x + areaBox.width * 0.25, areaBox.y + areaBox.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(areaBox.x + areaBox.width * 0.85, areaBox.y + areaBox.height * 0.65, {
    steps: 6,
  });
  const previewBg = await iris.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(previewBg).not.toBe(startBg);

  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(iris).toHaveCSS("background-color", startBg);

  // Dragging and releasing commits in exactly one undo step.
  await page.mouse.move(areaBox.x + areaBox.width * 0.3, areaBox.y + areaBox.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(areaBox.x + areaBox.width * 0.75, areaBox.y + areaBox.height * 0.5, {
    steps: 8,
  });
  await page.mouse.up();
  const afterDrag = await iris.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(afterDrag).not.toBe(startBg);

  await button(page, "Undo").click();
  await expect(iris).toHaveCSS("background-color", startBg);
  await button(page, "Redo").click();
  await expect(iris).toHaveCSS("background-color", afterDrag);

  // Clicking Previous restores the opening color.
  await dialog(page).getByRole("button", { name: "Previous", exact: true }).click();
  await expect(iris).toHaveCSS("background-color", startBg);

  // Clicking inside the panel never selects layers behind it.
  await dialog(page).click({ position: { x: 20, y: 16 } });
  await expect(button(page, "Iris")).toHaveAttribute("aria-pressed", "true");

  // Escape closes an open menu first, then closes the panel and returns focus to the swatch.
  await dialog(page).getByRole("button", { name: "When changing hue", exact: true }).click();
  await expect(dialog(page).getByRole("menu", { name: "When changing hue…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page).getByRole("menu", { name: "When changing hue…" })).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(swatch).toBeFocused();
});

test("edits all rows in sRGB and Display P3 tabs, keeps out-of-gamut L/C, and persists notation", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await button(page, "Iris").click();
  const iris = layer(page, "Iris");
  await page.getByRole("button", { name: "Color", exact: true }).click();
  const panel = dialog(page);

  // Typing L=60 on #9543e7 keeps C and H and gives #9d4df0.
  const lField = panel.getByRole("spinbutton", { name: "OKLCH lightness" });
  await lField.fill("60");
  await lField.press("Enter");
  await expect(field(page, "Fill hex")).toHaveValue("#9d4df0");

  // Typing an out-of-gamut L/C pair (71, 0.234) keeps typed numbers in fields while painting nearest sRGB.
  await lField.fill("71");
  await lField.press("Enter");
  await expect(lField).toHaveValue("71.0");
  await expect(panel).toContainText("Outside Display P3");

  // Typing HSL row updates the fill.
  const hslH = panel.getByRole("spinbutton", { name: "HSL hue" });
  await hslH.fill("120");
  await hslH.press("Enter");
  await expect(hslH).toHaveValue("120.0");

  // Typing RGB row updates the fill to exact RGB.
  const rgbR = panel.getByRole("spinbutton", { name: "sRGB red" });
  const rgbG = panel.getByRole("spinbutton", { name: "sRGB green" });
  const rgbB = panel.getByRole("spinbutton", { name: "sRGB blue" });
  await rgbR.fill("149");
  await rgbR.press("Enter");
  await rgbG.fill("67");
  await rgbG.press("Enter");
  await rgbB.fill("231");
  await rgbB.press("Enter");
  await expect(iris).toHaveCSS("background-color", "rgb(149, 67, 231)");

  // Copy button copies CSS text for the row.
  await panel.getByRole("button", { name: "Copy RGB", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("rgb(149 67 231)");

  // Bottom field accepts color + opacity and notation menu switches formats + persists across reload.
  const valueField = panel.getByLabel("Color value", { exact: true });
  await valueField.fill("9543E7 / 50%");
  await valueField.press("Enter");
  await expect(iris).toHaveCSS("background-color", "rgba(149, 67, 231, 0.5)");

  await panel.getByRole("button", { name: "Color notation", exact: true }).click();
  await panel.getByRole("menuitemradio", { name: "OKLCH", exact: true }).click();
  await expect(valueField).toHaveValue("57% 0.234 302° / 50%");

  await page.reload();
  await button(page, "Iris").click();
  await page.getByRole("button", { name: "Color", exact: true }).click();
  await expect(
    dialog(page).getByRole("button", { name: "Color notation", exact: true }),
  ).toHaveText("oklch");

  // Switch to Signal (Display P3): panel opens on Display P3 tab automatically without altering paint.
  await button(page, "Signal").click();
  await expect(dialog(page)).toHaveCount(0);
  const signal = layer(page, "Signal");
  await page.getByRole("button", { name: "Color", exact: true }).click();
  await expect(pickerTab(page, "Display P3")).toHaveAttribute("aria-selected", "true");
  await expect(signal).toHaveCSS("background-color", "color(display-p3 1 0 0 / 0.75)");

  // Edit OKLab and Display P3 rows on the Display P3 tab.
  const p3G = dialog(page).getByRole("spinbutton", { name: "Display P3 green" });
  await dialog(page).getByRole("button", { name: "Color notation", exact: true }).click();
  await dialog(page).getByRole("menuitemradio", { name: "Display P3", exact: true }).click();
  await p3G.fill("0.25");
  await p3G.press("Enter");
  await expect(signal).toHaveCSS("background-color", "color(display-p3 1 0.25 0 / 0.75)");

  const labA = dialog(page).getByRole("spinbutton", { name: "OKLab a" });
  await labA.fill("0.1");
  await labA.press("Enter");
  await expect(signal).toHaveCSS("background-color", /^color\(display-p3 /);
});

test("applies the three hue rules, restores original L and C when hue fits, and hides opacity when unowned", async ({
  page,
}) => {
  await button(page, "Iris").click();
  await page.getByRole("button", { name: "Color", exact: true }).click();
  const panel = dialog(page);

  const lField = panel.getByRole("spinbutton", { name: "OKLCH lightness" });
  const cField = panel.getByRole("spinbutton", { name: "OKLCH chroma" });
  const hField = panel.getByRole("spinbutton", { name: "OKLCH hue" });

  // Start at (57.3, 0.234, 302.1). Change hue to 211 under each of the 3 rules.
  await hField.fill("211");
  await hField.press("Enter");
  const closestL = Number(await lField.inputValue());
  expect(closestL).toBeGreaterThan(58.5);
  expect(closestL).toBeLessThan(60.5);

  // Returning hue to 302 brings back original L (~57.3) and C (~0.234).
  await hField.fill("302.1");
  await hField.press("Enter");
  expect(Number(await lField.inputValue())).toBeCloseTo(57.3, 0);
  expect(Number(await cField.inputValue())).toBeCloseTo(0.234, 2);

  // Switch rule to Maintain chroma -> hue 211 moves L up to cusp (~83.7).
  await panel.getByRole("button", { name: "When changing hue", exact: true }).click();
  await panel.getByRole("menuitemradio", { name: "Maintain chroma", exact: true }).click();
  await hField.fill("211");
  await hField.press("Enter");
  expect(Number(await lField.inputValue())).toBeGreaterThan(82);

  // Switch rule to Maintain lightness -> changing hue to 209 keeps L at ~57.3.
  await panel.getByRole("button", { name: "When changing hue", exact: true }).click();
  await panel.getByRole("menuitemradio", { name: "Maintain lightness", exact: true }).click();
  await hField.fill("209");
  await hField.press("Enter");
  expect(Number(await lField.inputValue())).toBeCloseTo(57.3, 0);

  // Hue rule persists across reload.
  await page.reload();
  await button(page, "Iris").click();
  await page.getByRole("button", { name: "Color", exact: true }).click();
  await dialog(page).getByRole("button", { name: "When changing hue", exact: true }).click();
  await expect(
    dialog(page).getByRole("menuitemradio", { name: "Maintain lightness", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  // Opacity slider edits Fill opacity in one undo step.
  const opacitySlider = dialog(page).getByRole("slider", { name: "Opacity" });
  await expect(opacitySlider).toBeVisible();
  const opBox = await opacitySlider.boundingBox();

  if (opBox === null) throw new Error("Missing opacity slider");
  await page.mouse.move(opBox.x + opBox.width / 2, opBox.y + opBox.height * 0.5);
  await page.mouse.down();
  await page.mouse.up();
  await expect(field(page, "Fill opacity")).toHaveValue("50");

  // Underline color does NOT own opacity: opening its swatch hides the opacity slider and percentage.
  await button(page, "Label").click();
  await page.getByRole("button", { name: "Underline color", exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("slider", { name: "Opacity" })).toHaveCount(0);
  await expect(dialog(page).getByLabel("Color value", { exact: true })).not.toHaveValue(/\//);
});

test("supports keyboard sliders with merged arrow undo, closes on selection change, edits gradient stops, and stays inside 850x560", async ({
  page,
}) => {
  await page.setViewportSize({ width: 850, height: 560 });
  await button(page, "Iris").click();
  const iris = layer(page, "Iris");
  const startBg = await iris.evaluate((el) => getComputedStyle(el).backgroundColor);

  await page.getByRole("button", { name: "Color", exact: true }).click();
  const panel = dialog(page);
  await expect(panel).toBeVisible();

  // Panel must stay strictly inside the 850x560 viewport.
  const box = await panel.boundingBox();
  expect(box).not.toBeNull();

  if (box === null) throw new Error("Missing panel bounds");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(850);
  expect(box.y + box.height).toBeLessThanOrEqual(560);

  // Keyboard arrow keys on the 2D area expose both saturation & brightness and merge rapid steps.
  const area = panel.getByRole("slider", { name: "Saturation and brightness" });
  await area.focus();
  await expect(area).toHaveAttribute("aria-valuetext", /Saturation \d+%, brightness \d+%/);
  await area.press("Shift+ArrowLeft");
  await area.press("Shift+ArrowLeft");
  await area.press("Shift+ArrowDown");
  const afterKeys = await iris.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(afterKeys).not.toBe(startBg);
  await button(page, "Undo").click();
  await expect(iris).toHaveCSS("background-color", startBg);

  // Hue and opacity sliders also work via keyboard arrows.
  const hueSlider = panel.getByRole("slider", { name: "Hue" });
  await hueSlider.focus();
  const hueBefore = await hueSlider.inputValue();
  await hueSlider.press("Shift+ArrowUp");
  expect(await hueSlider.inputValue()).not.toBe(hueBefore);

  const opacitySlider = panel.getByRole("slider", { name: "Opacity" });
  await opacitySlider.focus();
  await opacitySlider.press("Shift+ArrowDown");
  await expect(opacitySlider).toHaveValue("90");

  // Selection change while open closes the panel and never writes the old color to the new layer.
  await page.setViewportSize({ width: 1280, height: 720 });
  const signal = layer(page, "Signal");
  const signalBefore = await signal.evaluate((el) => getComputedStyle(el).backgroundColor);
  await button(page, "Signal").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(signal).toHaveCSS("background-color", signalBefore);

  // Gradient stops open the floating panel one at a time and edit stop color + opacity live.
  await button(page, "Dawn").click();
  const dawn = layer(page, "Dawn");
  const beforeGrad = await dawn.evaluate((el) => getComputedStyle(el).backgroundImage);
  await page.getByRole("button", { name: "Stop 1 color", exact: true }).click();
  await expect(dialog(page)).toHaveCount(1);
  await dialog(page).getByLabel("Color value", { exact: true }).fill("10B981 / 60%");
  await dialog(page).getByLabel("Color value", { exact: true }).press("Enter");
  const afterGrad = await dawn.evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(afterGrad).not.toBe(beforeGrad);
  await expect(field(page, "Stop 1 opacity")).toHaveValue("60");

  // Opening Stop 2 replaces the open panel so only one panel is open at a time.
  await page.getByRole("button", { name: "Stop 2 color", exact: true }).click();
  await expect(dialog(page)).toHaveCount(1);
  await expect(dialog(page)).toHaveAttribute("aria-label", "Stop 2 color picker");
});

test("captures visual screenshots of both tabs in light and dark modes", async ({ page }, info) => {
  await page.setViewportSize({ width: 1120, height: 680 });
  await button(page, "Iris").click();
  await page.getByRole("button", { name: "Color", exact: true }).click();
  await expect(dialog(page)).toBeVisible();

  await pickerTab(page, "sRGB").click();
  await page.screenshot({ path: info.outputPath("color-picker-srgb-light.png") });
  await pickerTab(page, "Display P3").click();
  await page.screenshot({ path: info.outputPath("color-picker-p3-light.png") });

  await page.emulateMedia({ colorScheme: "dark" });
  await pickerTab(page, "sRGB").click();
  await page.screenshot({ path: info.outputPath("color-picker-srgb-dark.png") });
  await pickerTab(page, "Display P3").click();
  await page.screenshot({ path: info.outputPath("color-picker-p3-dark.png") });
});
