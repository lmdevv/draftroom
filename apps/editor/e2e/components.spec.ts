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

function sizeOf(locator: ReturnType<Page["locator"]>) {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);

    return {
      width: Math.round(Number.parseFloat(style.width)),
      height: Math.round(Number.parseFloat(style.height)),
    };
  });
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
  await button(page, "Zoom to selection").click();
  await button(page, "Pass").dragTo(page.locator('[data-id="tray"]'));
  await chooseLayer(page, button(page, "Tray"), "Components");
  const nested = await create(page);
  await showTab(page, "Design");
  await button(page, "Badge").dragTo(button(page, "Pass"));
  await chooseLayer(page, button(page, "Badge").first(), "Components");
  await change(page, "x", "56");
  await field(page, "Fill hex").fill("#884422");
  await field(page, "Fill hex").press("Enter");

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
  await button(page, "Pass").click();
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
  await field(page, "Fill hex").fill("#002299");
  await field(page, "Fill hex").press("Enter");
  await expect(first.locator(".copy")).toHaveText("Local");
  await expect(second.locator(".copy")).toHaveText("Transit");
  await showTab(page, "Design");
  await page.locator(".row.chosen").getByLabel("Hide", { exact: true }).click();
  await expect(first.locator(".copy")).toHaveCount(0);
  await chooseLayer(page, button(page, "Pass"), "Components");
  await field(page, "Fill hex").fill("#ddbb77");
  await field(page, "Fill hex").press("Enter");
  await chooseLayer(page, button(page, "Title").first(), "Components");
  await change(page, "Text content", "Metro");
  await field(page, "Fill hex").fill("#225522");
  await field(page, "Fill hex").press("Enter");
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
  await field(page, "Fill hex").fill("#ffeeee");
  await field(page, "Fill hex").press("Enter");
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

test("border, radius, outline, shadows, filters and layout overrides survive main edits, reset, reload and undo", async ({
  page,
}, info) => {
  const pill = {
    ...newLayer(LayerId.make("pill"), "Frame", { x: 0, y: 0, width: 200, height: 64 }),
    name: "Pill",
    fill: "#d9f5e8",
    border: { width: 2, color: "#1f2937", enabled: true },
    radius: 12,
    outline: { width: 1, color: "#334155", style: "solid" as const, enabled: true },
    shadows: [
      {
        inset: false,
        visible: true,
        x: 0,
        y: 2,
        blur: 6,
        spread: 0,
        color: "#000000",
        opacity: 0.2,
      },
    ],
    filters: [
      {
        kind: "blur" as const,
        target: "layer" as const,
        visible: true,
        value: 1,
        unit: "px" as const,
      },
    ],
    layout: {
      direction: "row" as const,
      gap: 6,
      padding: 8,
      align: "center" as const,
      justify: "start" as const,
    },
  };

  const dot = {
    ...newLayer(LayerId.make("dot"), "Rectangle", { x: 0, y: 0, width: 16, height: 16 }, pill.id),
    name: "Dot",
    fill: "#0f766e",
  };

  const caption = {
    ...newLayer(LayerId.make("caption"), "Text", { x: 0, y: 0, width: 80, height: 24 }, pill.id),
    name: "Caption",
    text: "Badge",
    fill: "#111827",
  };

  const richSheet: Sheet = { version: 1, name: "Overrides", layers: [pill, dot, caption] };

  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "overrides.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(richSheet)),
  });
  await chooseLayer(page, button(page, "Pill"), "Components");
  await button(page, "Create component").click();
  const first = await create(page);
  await button(page, "Go to main component").click();
  const second = await create(page);

  // Override border, radius, outline, shadows, filters, and padding (leaving gap untouched) on first.
  await chooseLayer(page, button(page, "Pill instance").first(), "Components");
  await change(page, "Border width", "4");
  await change(page, "radius", "24");
  await change(page, "Outline width", "3");
  await button(page, "Add shadow").click();
  await button(page, "Add filter").click();
  await change(page, "Padding", "20");

  // Inspector marks every new override with a Reset button.
  await expect(page.getByRole("button", { name: /Reset border/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Reset radius/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Reset outline/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Reset shadows/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Reset filters/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Reset layout/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("instance-overrides-inspector.png") });

  // Edit the main component: first keeps its overrides and follows unedited gap; second follows all.
  await button(page, "Go to main component").click();
  await change(page, "Border width", "6");
  await change(page, "radius", "2");
  await change(page, "Outline width", "5");
  await change(page, "Padding", "4");
  await change(page, "Gap", "18");

  await expect(first).toHaveCSS("border-top-width", "4px");
  await expect(first).toHaveCSS("border-radius", "24px");
  await expect(first).toHaveCSS("outline-width", "3px");
  await expect(first.locator("> .contents")).toHaveCSS("padding", "20px");
  await expect(first.locator("> .contents")).toHaveCSS("gap", "18px");

  await expect(second).toHaveCSS("border-top-width", "6px");
  await expect(second).toHaveCSS("border-radius", "2px");
  await expect(second).toHaveCSS("outline-width", "5px");
  await expect(second.locator("> .contents")).toHaveCSS("padding", "4px");
  await expect(second.locator("> .contents")).toHaveCSS("gap", "18px");

  // Verify saved overrides count shadows & filters on first vs main.
  const midDoc = await saved(page);
  const firstId = await first.getAttribute("data-id");
  const firstLayer = activePage(midDoc).layers.find((layer) => layer.id === firstId);
  expect(firstLayer?.shadows?.length).toBe(2);
  expect(firstLayer?.filters?.length).toBe(2);

  // Per-property reset + undo.
  await chooseLayer(page, button(page, "Pill instance").first(), "Components");
  await page.getByRole("button", { name: /Reset radius/ }).click();
  await expect(first).toHaveCSS("border-radius", "2px");
  await expect(first).toHaveCSS("border-top-width", "4px");
  await page.keyboard.press("Control+z");
  await expect(first).toHaveCSS("border-radius", "24px");

  // Full reset + undo.
  await button(page, "Reset all overrides").click();
  await expect(first).toHaveCSS("border-top-width", "6px");
  await expect(first).toHaveCSS("border-radius", "2px");
  await expect(first).toHaveCSS("outline-width", "5px");
  await expect(first.locator("> .contents")).toHaveCSS("padding", "4px");
  await page.keyboard.press("Control+z");
  await expect(first).toHaveCSS("border-top-width", "4px");
  await expect(first).toHaveCSS("border-radius", "24px");

  // Removed border survives reload and subsequent main component border edits.
  await chooseLayer(page, button(page, "Pill instance").first(), "Components");
  await page.getByRole("button", { name: "Show border", exact: true }).click();
  await expect(first).toHaveCSS("border-top-style", "none");
  await page.reload();
  await expect(first).toHaveCSS("border-top-style", "none");
  await expect(second).toHaveCSS("border-top-width", "6px");

  await chooseLayer(page, button(page, "Pill"), "Components");
  await change(page, "Border width", "8");
  await expect(first).toHaveCSS("border-top-style", "none");
  await expect(second).toHaveCSS("border-top-width", "8px");

  await chooseLayer(page, button(page, "Pill instance").first(), "Components");
  await page.getByRole("button", { name: /Reset border/ }).click();
  await expect(first).toHaveCSS("border-top-width", "8px");
});

test("overriding instance padding or gap relayouts the instance and hug-sized parents", async ({
  page,
}) => {
  const hug = { mode: "hug" as const, min: null, max: null };

  const chip = {
    ...newLayer(LayerId.make("chip"), "Frame", { x: 0, y: 0, width: 120, height: 40 }),
    name: "Chip",
    fill: "#e0f2fe",
    widthSizing: hug,
    heightSizing: hug,
    layout: {
      direction: "row" as const,
      gap: 6,
      padding: 8,
      align: "center" as const,
      justify: "start" as const,
    },
  };

  const icon = {
    ...newLayer(LayerId.make("icon"), "Rectangle", { x: 0, y: 0, width: 16, height: 16 }, chip.id),
    name: "Icon",
    fill: "#0284c7",
  };

  const tag = {
    ...newLayer(LayerId.make("tag"), "Rectangle", { x: 0, y: 0, width: 44, height: 20 }, chip.id),
    name: "Tag",
    fill: "#0369a1",
  };

  const bar = {
    ...newLayer(LayerId.make("bar"), "Frame", { x: 240, y: 0, width: 160, height: 60 }),
    name: "Bar",
    fill: "#f1f5f9",
    widthSizing: hug,
    heightSizing: hug,
    layout: {
      direction: "row" as const,
      gap: 10,
      padding: 10,
      align: "center" as const,
      justify: "start" as const,
    },
  };

  const spacer = {
    ...newLayer(LayerId.make("spacer"), "Rectangle", { x: 0, y: 0, width: 40, height: 20 }, bar.id),
    name: "Spacer",
    fill: "#94a3b8",
  };

  const layoutSheet: Sheet = {
    version: 1,
    name: "Hug Relayout",
    layers: [chip, icon, tag, bar, spacer],
  };

  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "hug.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(layoutSheet)),
  });

  await chooseLayer(page, button(page, "Chip"), "Components");
  await button(page, "Create component").click();
  await button(page, "Chip").dragTo(page.locator('[data-id="bar"]'));

  const barEl = page.locator('[data-id="bar"]');
  const docAfterInsert = await saved(page);

  const instNode = activePage(docAfterInsert).layers.find(
    (layer) => layer.instanceOf !== undefined,
  );

  if (instNode === undefined) throw new Error("Expected an inserted Chip instance");
  const instEl = page.locator('[data-id="' + instNode.id + '"]');

  const beforeInst = await sizeOf(instEl);
  const beforeBar = await sizeOf(barEl);

  // Increase instance padding from 8 -> 24 (+32px both axes).
  await chooseLayer(page, button(page, "Chip instance"), "Components");
  await change(page, "Padding", "24");

  await expect
    .poll(() => sizeOf(instEl))
    .toEqual({ width: beforeInst.width + 32, height: beforeInst.height + 32 });
  await expect
    .poll(() => sizeOf(barEl))
    .toEqual({ width: beforeBar.width + 32, height: beforeBar.height + 32 });

  // Increase instance gap from 6 -> 30 (+24px width).
  await change(page, "Gap", "30");

  await expect
    .poll(() => sizeOf(instEl))
    .toEqual({ width: beforeInst.width + 56, height: beforeInst.height + 32 });
  await expect
    .poll(() => sizeOf(barEl))
    .toEqual({ width: beforeBar.width + 56, height: beforeBar.height + 32 });

  // Undo reverts gap in one step and shrinks both instance and hug-sized parent.
  await page.keyboard.press("Control+z");
  await expect
    .poll(() => sizeOf(instEl))
    .toEqual({ width: beforeInst.width + 32, height: beforeInst.height + 32 });
  await expect
    .poll(() => sizeOf(barEl))
    .toEqual({ width: beforeBar.width + 32, height: beforeBar.height + 32 });

  // Reset layout restores original padding and shrinks both back to initial sizes.
  await page.getByRole("button", { name: /Reset layout/ }).click();
  await expect.poll(() => sizeOf(instEl)).toEqual(beforeInst);
  await expect.poll(() => sizeOf(barEl)).toEqual(beforeBar);
});
