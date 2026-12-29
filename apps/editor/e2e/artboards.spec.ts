import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";
import { pick } from "./menu.ts";

const north: Layer = {
  ...newLayer(LayerId.make("north"), "Frame", { x: 0, y: 0, width: 380, height: 280 }),
  name: "North",
  radius: 18,
  fill: "#f7f2e8",
};

const mint: Layer = {
  ...newLayer(
    LayerId.make("mint"),
    "Rectangle",
    { x: 26, y: 26, width: 160, height: 228 },
    north.id,
  ),
  name: "Mint",
  fill: "#329b83",
  radius: 14,
};

const ink: Layer = {
  ...newLayer(LayerId.make("ink"), "Ellipse", { x: 198, y: 26, width: 156, height: 156 }, north.id),
  name: "Ink",
  fill: "#263851",
};

const south: Layer = {
  ...north,
  id: LayerId.make("south"),
  name: "South",
  x: 512,
  y: 72,
  width: 230,
  height: 325,
  fill: "#f3a367",
};

const inset: Layer = {
  ...north,
  id: LayerId.make("inset"),
  parent: south.id,
  name: "Inset",
  x: 20,
  y: 20,
  width: 190,
  height: 104,
};

const notebook: Sheet = { version: 1, name: "Notebook", layers: [north, mint, ink, south, inset] };

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function layer(page: Page, id: string) {
  return page.locator('[data-id="' + id + '"]');
}

function title(page: Page, name: string) {
  return page.getByTestId("canvas").getByText(name, { exact: true });
}

function saved(page: Page) {
  return page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
}

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();

  if (!box) throw new Error("Missing artwork");

  return box;
}

async function loadNotebook(page: Page, sheet: Sheet) {
  await page.getByLabel("Open file").setInputFiles({
    name: "notebook.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(layer(page, "north")).toBeVisible();
}

async function open(page: Page, sheet: Sheet = notebook) {
  await page.goto("/");
  await loadNotebook(page, sheet);
}

test("a title drag over a second artboard moves the whole branch without nesting", async ({
  page,
}, info) => {
  await open(page);
  const before = await saved(page);
  const mintLayer = layer(page, "mint");
  const child = await bounds(mintLayer);
  const start = await bounds(title(page, "North"));
  const over = await bounds(layer(page, "south"));
  const dx = Math.round(over.x - start.x + 24);
  const dy = Math.round(over.y - start.y + 40);
  await page.mouse.move(start.x + 10, start.y + 5);
  await page.mouse.down();
  await page.mouse.move(start.x + 10 + dx, start.y + 5 + dy, { steps: 5 });
  await page.mouse.up();
  await expect(button(page, "North")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".camera > [data-id]")).toHaveCount(2);
  expect(await bounds(mintLayer)).toMatchObject({ x: child.x + dx, y: child.y + dy });
  expect(await bounds(layer(page, "south"))).toEqual(over);
  await expect(mintLayer).toHaveCSS("left", "26px");
  await page.screenshot({ path: info.outputPath("ah-drag.png") });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Redo").click();
  await expect(page.locator(".camera > [data-id]")).toHaveCount(2);
});

test("title editing selects the name, keeps it on Escape and leaves clipboard and empty edits out of history", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const before = await saved(page);
  const field = page.getByRole("textbox", { name: "Artboard name" });
  const heading = title(page, "North");
  await heading.dblclick();
  await expect(field).toBeFocused();
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("North");
  await page.evaluate(() => navigator.clipboard.writeText("Temporary"));
  await field.press("ControlOrMeta+v");
  await expect(field).toHaveValue("Temporary");
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(title(page, "Temporary")).toBeVisible();
  await button(page, "Undo").click();
  await expect(heading).toBeVisible();
  await heading.dblclick();
  await field.fill("  ");
  await field.press("Enter");
  await expect(heading).toBeVisible();
  expect(await saved(page)).toBe(before);
  await heading.dblclick();
  await field.fill("  North Coast  ");
  await page.screenshot({ path: info.outputPath("ah-rename.png") });
  await field.press("Enter");
  await expect(title(page, "North Coast")).toBeVisible();
  await expect(page.getByLabel("Layer name", { exact: true })).toHaveValue("North Coast");
  await expect(button(page, "North Coast")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Redo").click();
  await page.reload();
  await expect(title(page, "North Coast")).toBeVisible();
  await title(page, "North Coast").dblclick();
  await field.fill("Harbor");
  await title(page, "South").click();
  await expect(title(page, "Harbor")).toBeVisible();
  await expect(button(page, "South")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Undo").click();
  await expect(title(page, "North Coast")).toBeVisible();
});

test("jump to an artboard from the keyboard without editing the document", async ({
  page,
}, info) => {
  await open(page);
  const trigger = button(page, "Artboards");
  const menu = page.getByRole("dialog", { name: "Artboards" });
  const before = await saved(page);
  await title(page, "North").click();
  await trigger.click();
  await expect(menu).toBeVisible();
  await expect(button(page, "Go to North")).toBeFocused();
  await expect(menu.getByRole("button")).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  await expect(button(page, "Go to South")).toBeFocused();
  await page.screenshot({ path: info.outputPath("ah-jump.png") });
  await page.keyboard.press("Delete");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(button(page, "North")).toHaveAttribute("aria-pressed", "true");
  await trigger.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(button(page, "South")).toHaveAttribute("aria-pressed", "true");
  const stage = await bounds(page.getByTestId("canvas"));
  const focused = await bounds(layer(page, "south"));
  expect(focused.x + focused.width / 2).toBeCloseTo(stage.x + stage.width / 2, 1);
  expect(focused.y).toBeGreaterThan(stage.y);
  expect(focused.y + focused.height).toBeLessThan(stage.y + stage.height);
  expect(focused.height).toBeGreaterThan(south.height);
  await page.screenshot({ path: info.outputPath("ah-south.png") });
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("only visible top-level frames are listed, with locked destinations kept read-only", async ({
  page,
}) => {
  await open(page, {
    ...notebook,
    layers: [
      north,
      mint,
      { ...south, locked: true },
      inset,
      { ...north, id: LayerId.make("closed"), hidden: true, name: "Closed" },
      {
        ...north,
        id: LayerId.make("stack"),
        group: true,
        name: "Stack",
        width: 24,
        height: 24,
        x: 415,
      },
    ],
  });
  await expect(title(page, "Closed")).toHaveCount(0);
  await expect(title(page, "Stack")).toHaveCount(0);
  await expect(title(page, "Inset")).toHaveCount(0);
  await button(page, "Artboards").click();
  await expect(page.getByRole("dialog", { name: "Artboards" }).getByRole("button")).toHaveCount(2);
  await button(page, "Go to South").click();
  await expect(button(page, "South")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Protected layer", { exact: true })).toBeVisible();
  const label = await bounds(title(page, "South"));
  await page.mouse.dblclick(label.x + 5, label.y + 7);
  await expect(page.getByRole("textbox", { name: "Artboard name" })).toHaveCount(0);
  await expect(page.locator(".grip, .rotation-grip")).toHaveCount(0);
});

test("caption size survives zoom, transparent artwork and cancellation of a drag", async ({
  page,
}, info) => {
  await open(page, {
    ...notebook,
    layers: [{ ...north, opacity: 0, border: { width: 8, color: "#112233" } }, mint, south],
  });
  const caption = title(page, "North");
  await page.evaluate(() => document.fonts.ready);
  const initial = await bounds(caption);
  const before = await saved(page);
  await zoomBy(page, 0.8);
  const smaller = await bounds(caption);
  expect(smaller.height).toBeCloseTo(initial.height, 1);
  expect(smaller.width).toBeCloseTo(initial.width, 1);
  expect(smaller.x).toBeCloseTo((await bounds(layer(page, "north"))).x, 1);
  await page.mouse.move(smaller.x + 5, smaller.y + 8);
  await page.mouse.down();
  await page.mouse.move(smaller.x + 75, smaller.y + 98, { steps: 4 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await bounds(caption)).toEqual(smaller);
  expect(await saved(page)).toBe(before);
  await caption.dblclick();
  const input = page.getByRole("textbox", { name: "Artboard name" });
  await input.fill("Invisible frame");
  await page.screenshot({ path: info.outputPath("ah-transparent.png") });
  await input.press("Enter");
  await expect(title(page, "Invisible frame")).toBeVisible();
  await page.keyboard.press("Shift+2");
  const enlarged = await bounds(title(page, "Invisible frame"));
  expect(enlarged.height).toBeCloseTo(initial.height, 1);
  expect(enlarged.x).toBeCloseTo((await bounds(layer(page, "north"))).x, 1);
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("the title is a selection and context target but stays out of copied markup", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await button(page, "Rectangle").click();
  await title(page, "North").click();
  await expect(button(page, "Select")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "North")).toHaveAttribute("aria-pressed", "true");
  await title(page, "North").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Layer menu" });
  await expect(menu).toBeVisible();
  await pick(page, "Copy as", "Copy as React CSS");
  await expect(page.locator("output.status")).toHaveText("Copied React");
  const jsx = await page.evaluate(() => navigator.clipboard.readText());
  expect(jsx).toContain("#329B83");
  expect(jsx).not.toContain("caption");
  expect(jsx).not.toContain(">North<");
  await expect(page.locator(".camera [data-id]")).toHaveCount(5);
});

test("duplicate artboard names keep independent jump targets", async ({ page }) => {
  await open(page, {
    ...notebook,
    layers: [north, mint, { ...south, name: "North", rotation: 22 }],
  });
  await button(page, "Artboards").click();
  const matches = button(page, "Go to North");
  await expect(matches).toHaveCount(2);
  await matches.last().click();
  await expect(page.locator('[data-bounds="south"]')).toHaveCount(1);
  const focused = await bounds(layer(page, "south"));
  const stage = await bounds(page.getByTestId("canvas"));
  expect(focused.x + focused.width / 2).toBeCloseTo(stage.x + stage.width / 2, 1);
  expect(focused.height).toBeLessThan(stage.height);
  await button(page, "Artboards").click();
  await expect(matches.last()).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  await expect(page.locator('[data-bounds="north"]')).toHaveCount(1);
  await expect(page.locator('[data-bounds="south"]')).toHaveCount(0);
});

test("the jump list uses the rendered size of a responsive artboard", async ({ page }) => {
  const responsive: Layer = {
    ...north,
    widthSizing: { mode: "hug", min: null, max: null },
    heightSizing: { mode: "hug", min: null, max: null },
    layout: { direction: "row", gap: 10, padding: 20, align: "start", justify: "start" },
    rotation: -7,
  };

  await open(page, { ...notebook, layers: [responsive, mint, ink, south] });
  await button(page, "Artboards").click();
  await expect(button(page, "Go to North")).toContainText("366 × 268");
  await button(page, "Go to North").click();
  const artboard = await bounds(layer(page, "north"));
  const stage = await bounds(page.getByTestId("canvas"));
  expect(artboard.x + artboard.width / 2).toBeCloseTo(stage.x + stage.width / 2, 1);
  expect(artboard.height).toBeLessThan(stage.height);
  await title(page, "North").dblclick();
  const input = page.getByRole("textbox", { name: "Artboard name" });
  await expect(input).toBeFocused();
  await input.press("Escape");
});

test("Enter on the Artboards trigger takes precedence over editing the selected text", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  const trigger = button(page, "Artboards");
  await trigger.focus();
  await trigger.press("Enter");
  await expect(page.getByRole("dialog", { name: "Artboards" })).toBeVisible();
  await expect(page.getByLabel("Edit on canvas")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "true");
});

test("a long artboard list scrolls the keyboard target into view", async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 540 });

  const layers = Array.from({ length: 30 }, (_, index) => ({
    ...north,
    id: LayerId.make("board-" + String(index)),
    x: 500 * (index + 1),
    name: "Chapter " + String(index + 1),
  }));

  await open(page, { ...notebook, layers: [north, ...layers] });
  const first = await bounds(title(page, "Chapter 1"));
  expect(first.x + first.width).toBeLessThanOrEqual((await bounds(title(page, "Chapter 2"))).x);
  await button(page, "Artboards").click();
  await page.keyboard.press("End");
  const last = button(page, "Go to Chapter 30");
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("ah-list.png") });
  await page.keyboard.press("Enter");
  await expect(layer(page, "board-29")).toBeInViewport({ ratio: 0.999 });
  await expect(button(page, "Chapter 30")).toHaveAttribute("aria-pressed", "true");
  await button(page, "New document").click();
  await expect(button(page, "Artboards")).toBeDisabled();
});

test("the last focused artboard stays fully visible when the interface font arrives", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 540 });
  const fonts = Promise.withResolvers<void>();
  await page.route(/\.woff2/, async (route) => {
    if (route.request().resourceType() === "font") await fonts.promise;
    await route.continue();
  });

  const chapters = Array.from({ length: 15 }, (_, i) => ({
    ...north,
    id: LayerId.make("deck-" + String(i)),
    name: "Deck " + String(i),
    x: 500 * (i + 1),
  }));

  const last = button(page, "Go to Deck 14");

  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await loadNotebook(page, { ...notebook, layers: [north, ...chapters] });
    await button(page, "Artboards").click();
    await page.keyboard.press("End");
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });
  } finally {
    fonts.resolve();
  }

  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
});
