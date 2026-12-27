import { text } from "node:stream/consumers";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { LayerId, activePage, newLayer, readDesign, type Sheet } from "@draftroom/core";
import { addPage, chooseLayer, menuItem, pick, showTab } from "./menu.ts";

const card = {
  ...newLayer(LayerId.make("pass"), "Frame", { x: 0, y: 0, width: 210, height: 96 }),
  name: "Pass",
  fill: "#ffedcd",
};

const title = {
  ...newLayer(LayerId.make("label"), "Text", { x: 12, y: 18, width: 172, height: 34 }, card.id),
  name: "Title",
  text: "Transit",
  fill: "#173347",
};

const badge = {
  ...newLayer(LayerId.make("mark"), "Ellipse", { x: 280, y: 52, width: 20, height: 20 }),
  name: "Badge",
};

const board = {
  ...newLayer(LayerId.make("tray"), "Frame", { x: 330, y: 0, width: 260, height: 135 }),
  name: "Tray",
  fill: "#333344",
};

const sheet: Sheet = { version: 1, name: "Transit", layers: [card, title, badge, board] };

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function field(page: Page, name: string) {
  return page.getByLabel(name, { exact: true });
}

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Expected a saved design");

  return Effect.runPromise(readDesign(raw));
}

async function open(page: Page) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "transit.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await chooseLayer(page, button(page, "Pass"), "Components");
  await button(page, "Create component").click();
  await expect(page.getByRole("heading", { name: "Main component" })).toBeVisible();
}

async function create(page: Page) {
  await button(page, "Create instance").click();
  await expect(button(page, "Detach instance")).toBeVisible();

  const node = activePage(await saved(page)).layers.findLast(
    (layer) => layer.instanceOf !== undefined,
  );

  if (!node) throw new Error("Expected an instance");

  return page.locator('[data-id="' + node.id + '"]');
}

async function change(page: Page, name: string, value: string) {
  await field(page, name).fill(value);
  await field(page, name).blur();
}

test("linked branches follow structural edits through nested components and across pages", async ({
  page,
}) => {
  await open(page);
  const first = await create(page);
  await button(page, "Go to main component").click();
  const second = await create(page);
  await chooseLayer(page, button(page, "Tray"), "Components");
  await button(page, "Create component").click();
  await button(page, "Insert in frame").click();
  await chooseLayer(page, button(page, "Tray"), "Components");
  const nested = await create(page);
  await showTab(page, "Design");
  await button(page, "Badge").dragTo(button(page, "Pass"));
  await chooseLayer(page, button(page, "Badge").first(), "Components");
  await change(page, "x", "56");
  await field(page, "Color").fill("#884422");

  await Promise.all(
    [first, second, nested].map(async (frame) => {
      const mark = frame.locator('[data-kind="Ellipse"]');
      await expect(mark).toHaveCSS("left", "56px");
      await expect(mark).toHaveCSS("background-color", "rgb(136, 68, 34)");
    }),
  );

  await button(page, "Delete").click();
  await expect(nested.locator('[data-kind="Ellipse"]')).toHaveCount(0);
  await showTab(page, "Design");
  await addPage(page);
  await showTab(page, "Components");
  await button(page, "Insert instance").click();
  await button(page, "Go to main component").click();
  await expect(field(page, "Layer name")).toHaveValue("Pass");
  await chooseLayer(page, button(page, "Title").first(), "Components");
  await change(page, "Text content", "Bus");
  await showTab(page, "Design");
  await button(page, "Switch to Page 2").click();
  await expect(page.locator(".camera .copy")).toHaveText("Bus");
});

test("the saved exports of an instance reset without its other overrides", async ({ page }) => {
  await open(page);
  await create(page);
  await showTab(page, "Design");
  await button(page, "Add export").click();
  await field(page, "opacity").fill("60");
  await field(page, "opacity").press("Enter");
  await showTab(page, "Components");
  await page.getByRole("button", { name: /^Reset exports/ }).click();
  await expect(page.getByRole("button", { name: /^Reset exports/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Reset opacity/ })).toBeVisible();
  await showTab(page, "Design");
  await expect(field(page, "Export 1 format")).toHaveCount(0);
});

test("overrides survive unrelated edits, reload and individual or complete reset", async ({
  page,
}) => {
  await open(page);
  const first = await create(page);
  await button(page, "Go to main component").click();
  const second = await create(page);
  await chooseLayer(page, button(page, "Title").nth(1), "Components");
  await change(page, "Text content", "Local");
  await field(page, "Color").fill("#002299");
  await expect(first.locator(".copy")).toHaveText("Local");
  await expect(second.locator(".copy")).toHaveText("Transit");
  await showTab(page, "Design");
  await page.locator(".row.chosen").getByLabel("Hide", { exact: true }).click();
  await expect(first.locator(".copy")).toHaveCount(0);
  await chooseLayer(page, button(page, "Pass"), "Components");
  await field(page, "Color").fill("#ddbb77");
  await chooseLayer(page, button(page, "Title").first(), "Components");
  await change(page, "Text content", "Metro");
  await field(page, "Color").fill("#225522");
  await page.reload();
  await expect(first).toHaveCSS("background-color", "rgb(221, 187, 119)");
  await expect(second.locator(".copy")).toHaveText("Metro");
  await chooseLayer(page, button(page, "Pass instance").first(), "Components");
  await page.getByRole("button", { name: /Reset visibility/ }).click();
  await expect(first.locator(".copy")).toHaveText("Local");
  await page.getByRole("button", { name: /Reset text/ }).click();
  await expect(first.locator(".copy")).toHaveText("Metro");
  await expect(first.locator(".copy")).toHaveCSS("color", "rgb(0, 34, 153)");
  await button(page, "Reset all overrides").click();
  await expect(first.locator(".copy")).toHaveCSS("color", "rgb(34, 85, 34)");
});

test("variant and property controls drive the chosen layout, saved values and typed TSX", async ({
  page,
}, info) => {
  await open(page);
  await page.getByText("Add property", { exact: true }).click();
  await field(page, "New property name").fill("Label");
  await button(page, "Create property").click();
  await field(page, "Property type").selectOption("boolean");
  await field(page, "New property name").fill("Show title");
  await button(page, "Create property").click();
  await page.getByText("Add variant", { exact: true }).click();
  await field(page, "Variant axis").fill("Size");
  await field(page, "Default option").fill("Large");
  await field(page, "New option").fill("Compact");
  await button(page, "Create variant").click();
  await change(page, "width", "154");
  await field(page, "Color").fill("#ffeeee");
  await button(page, "Go to main component").click();
  const instance = await create(page);
  await change(page, "Label", "Metro");
  await field(page, "Size").selectOption("Compact");
  await expect(instance).toHaveCSS("width", "154px");
  await expect(instance.locator(".copy")).toHaveText("Metro");
  await field(page, "Show title").uncheck();
  await expect(instance.locator(".copy")).toHaveCount(0);
  await page.reload();
  await chooseLayer(page, button(page, "Pass instance"), "Components");
  await expect(field(page, "Size")).toHaveValue("Compact");
  await expect(field(page, "Show title")).not.toBeChecked();
  await field(page, "Show title").check();
  await expect(instance.locator(".copy")).toHaveText("Metro");
  await page.screenshot({ path: info.outputPath("properties.png") });
  await button(page, "Go to main component").click();
  await field(page, "Export format").selectOption("tsx");
  const download = page.waitForEvent("download");
  await button(page, "Download TSX").click();
  const file = await download;
  await file.saveAs(info.outputPath("Pass.tsx"));
  const code = await text(await file.createReadStream());
  expect(code).toContain('"Size"?: "Large" | "Compact"');
  expect(code).toContain('"Label"?: string');
  expect(code).toContain('"Show title"?: boolean');
  expect(code).toContain('props["Size"] ?? "Large"');
  expect(code).toContain('props["Label"] ?? "Transit"');
  expect(code).toContain('props["Show title"] ?? true');
});

test("detach and main deletion freeze resolved layers with independent undo and redo", async ({
  page,
}) => {
  await open(page);
  const first = await create(page);
  await chooseLayer(page, button(page, "Title").last(), "Components");
  await change(page, "Text content", "Day pass");
  await button(page, "Detach instance").click();
  await expect(first.locator(".copy")).toHaveText("Day pass");
  await page.keyboard.press("Control+z");
  await chooseLayer(page, button(page, "Pass instance"), "Components");
  await expect(button(page, "Detach instance")).toBeVisible();
  await page.keyboard.press("Control+Shift+z");
  await chooseLayer(page, button(page, "Pass"), "Components");
  const second = await create(page);
  await chooseLayer(page, button(page, "Title").first(), "Components");
  await change(page, "Text content", "Main");
  await expect(second.locator(".copy")).toHaveText("Main");
  await expect(first.locator(".copy")).toHaveText("Day pass");
  await chooseLayer(page, button(page, "Pass"), "Components");
  await button(page, "Delete").click();
  await expect(second.locator(".copy")).toHaveText("Main");
  expect(activePage(await saved(page)).layers.some((layer) => layer.instanceOf !== undefined)).toBe(
    false,
  );
  await page.keyboard.press("Control+z");
  await chooseLayer(page, button(page, "Title").first(), "Components");
  await change(page, "Text content", "Restored");
  await expect(second.locator(".copy")).toHaveText("Restored");
  const download = page.waitForEvent("download");
  await button(page, "Download document").click();
  const before = await saved(page);
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(await (await download).path());
  await expect(second.locator(".copy")).toHaveText("Restored");
  expect(await saved(page)).toEqual(before);
});

test("the layer menu of an instance resets and detaches it", async ({ page }) => {
  await open(page);
  const first = await create(page);
  await chooseLayer(page, button(page, "Title").nth(1), "Components");
  await change(page, "Text content", "Local");
  await expect(first.locator(".copy")).toHaveText("Local");
  await showTab(page, "Design");
  await first.locator(".copy").click({ button: "right" });
  await pick(page, "Reset instance");
  await expect(first.locator(".copy")).toHaveText("Transit");
  await first.locator(".copy").click({ button: "right" });
  await expect(menuItem(page, "Reset instance")).toHaveAttribute("aria-disabled", "true");
  await pick(page, "Detach instance");
  await first.locator(".copy").click({ button: "right" });
  await expect(menuItem(page, "Copy as")).toBeVisible();
  await expect(menuItem(page, "Detach instance")).toHaveCount(0);
});
