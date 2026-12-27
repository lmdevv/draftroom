import { expect, test, type Page, type Locator } from "@playwright/test";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { zoomBy } from "./zoom.ts";

const leaf = {
  ...newLayer(LayerId.make("mint"), "Rectangle", { x: 0, y: 0, width: 90, height: 80 }),
  name: "Mint",
  fill: "#42b6a5",
};

const plum = { ...leaf, id: LayerId.make("plum"), name: "Plum", x: 130, fill: "#6b45cd" };

const sunset = { ...leaf, id: LayerId.make("sunset"), name: "Sunset", x: 260, fill: "#f96d4e" };

const safety = {
  ...leaf,
  id: LayerId.make("safe"),
  name: "Safe",
  y: 125,
  locked: true,
  fill: "#f8b34a",
};

const hidden = { ...plum, id: LayerId.make("hidden"), name: "Invisible", y: 125, hidden: true };

const fixture: Sheet = {
  version: 1,
  name: "Swatches",
  layers: [leaf, plum, sunset, safety, hidden],
};

const frame = {
  ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 380, height: 280 }),
  name: "Board",
};

const group = {
  ...frame,
  id: LayerId.make("g"),
  parent: frame.id,
  x: 35,
  y: 55,
  width: 225,
  height: 95,
  group: true as const,
  name: "Palette",
  overflow: "visible" as const,
};

const tree: Sheet = {
  ...fixture,
  layers: [
    frame,
    group,
    { ...leaf, parent: group.id },
    { ...plum, parent: group.id },
    { ...safety, parent: group.id },
    { ...hidden, parent: group.id },
    { ...sunset, parent: frame.id, y: 175 },
  ],
};

function item(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function open(page: Page, sheet: Sheet = fixture) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "swatches.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(item(page, "Mint")).toBeVisible();
}

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) throw new Error("Missing swatch");

  return box;
}

function chosen(page: Page) {
  return page.locator('.item[aria-pressed="true"]');
}

function layer(page: Page, id: string) {
  return page.locator('[data-id="' + id + '"]');
}

test("reverse marquee at 125% selects intersections, previews, adds and cancels without history", async ({
  page,
}, info) => {
  await open(page);
  await zoomBy(page, 1.25);
  const box = await bounds(layer(page, "mint"));
  await page.mouse.move(box.x + 295, box.y + 35);
  await page.mouse.down();
  await page.mouse.move(box.x - 12, box.y + 210, { steps: 6 });
  await expect(page.getByTestId("marquee")).toBeVisible();
  await expect(page.locator(".bounds")).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("marquee.png") });
  await page.mouse.up();
  await expect(chosen(page)).toHaveText(["Mint", "Plum"]);
  await layer(page, "mint").click({ modifiers: ["Shift"] });
  await expect(chosen(page)).toHaveText(["Plum"]);
  await page.keyboard.down("Shift");
  await page.mouse.move(box.x + 480, box.y - 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 65, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(chosen(page)).toHaveText(["Plum", "Sunset"]);
  await page.mouse.move(box.x - 35, box.y - 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 30, { steps: 4 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.getByTestId("marquee")).toHaveCount(0);
  await expect(chosen(page)).toHaveText(["Plum", "Sunset"]);
  await page.keyboard.press("Shift+ArrowRight");
  expect((await bounds(layer(page, "plum"))).x).toBeCloseTo(box.x + 172.5);
  await page.keyboard.press("Control+z");
  expect((await bounds(layer(page, "plum"))).x).toBeCloseTo(box.x + 162.5);
  await item(page, "Undo").click();
  await expect(item(page, "Mint")).toHaveCount(0);
});

test("deep selection navigates groups, siblings and parents while skipping protected layers", async ({
  page,
}) => {
  await open(page, tree);
  const mint = layer(page, "mint");
  await mint.click();
  await expect(chosen(page)).toHaveText(["Palette"]);
  await mint.click({ modifiers: ["Control"] });
  await expect(chosen(page)).toHaveText(["Mint"]);
  await page.keyboard.press("Tab");
  await expect(chosen(page)).toHaveText(["Plum"]);
  await page.keyboard.press("Tab");
  await expect(chosen(page)).toHaveText(["Mint"]);
  await page.keyboard.press("Shift+Tab");
  await expect(chosen(page)).toHaveText(["Plum"]);
  await page.keyboard.press("Control+Shift+a");
  await expect(chosen(page)).toHaveText(["Mint"]);
  await page.keyboard.press("Control+a");
  await expect(chosen(page)).toHaveText(["Mint", "Plum"]);
  await page.keyboard.press("Escape");
  await expect(chosen(page)).toHaveText(["Palette"]);
  await page.keyboard.press("Enter");
  await expect(chosen(page)).toHaveText(["Mint", "Plum"]);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.press("Escape");
  await expect(chosen(page)).toHaveText(["Board"]);
  await page.keyboard.press("Escape");
  await expect(chosen(page)).toHaveCount(0);
  await layer(page, "plum").dblclick();
  await expect(chosen(page)).toHaveText(["Plum"]);
  await page.keyboard.press("Control+Escape");
  await expect(chosen(page)).toHaveCount(0);
});

test("Shift+Escape clears nested siblings in one step without changing history", async ({
  page,
}, info) => {
  await open(page, tree);
  await layer(page, "mint").click({ modifiers: ["Control"] });
  await page.keyboard.press("Control+a");
  await expect(chosen(page)).toHaveText(["Mint", "Plum"]);
  await page.keyboard.press("Shift+Escape");
  await expect(chosen(page)).toHaveCount(0);
  await expect(page.getByLabel("Small nudge")).toBeVisible();
  await page.screenshot({ path: info.outputPath("deselected.png") });
  await page.keyboard.press("Control+z");
  await expect(layer(page, "board")).toHaveCount(0);
});

test("locked or hidden branches cannot be nudged, resized or deleted", async ({ page }) => {
  await open(page, tree);
  const palette = layer(page, "g");
  const mint = layer(page, "mint");
  const before = await bounds(mint);
  const paletteRow = page.locator(".row").filter({ has: item(page, "Palette") });
  await item(page, "Palette").click();
  await page.keyboard.press("Control+Shift+l");
  await expect(paletteRow.getByRole("button", { name: "Unlock", exact: true })).toBeVisible();
  await item(page, "Mint").click();
  await expect(page.locator("[data-resize]")).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  expect(await bounds(mint)).toEqual(before);
  await paletteRow.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(page.locator('[data-resize="mint"]')).toHaveCount(8);
  await item(page, "Palette").click();
  await page.keyboard.press("Control+Shift+h");
  await expect(palette).toHaveCount(0);
  await item(page, "Mint").click();
  await page.keyboard.press("Delete");
  await expect(item(page, "Mint")).toBeVisible();
  await paletteRow.getByRole("button", { name: "Show", exact: true }).click();
  expect(await bounds(mint)).toEqual(before);
  await page.keyboard.press("Control+Alt+Shift+l");
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toHaveCount(1);
  await page.reload();
  await expect(layer(page, "safe")).toHaveCSS("pointer-events", "none");
  await expect(layer(page, "hidden")).toHaveCount(0);
});

test("a locked top layer lets clicks through and never moves with a marquee", async ({ page }) => {
  const cover = { ...safety, x: 30, y: 20 };
  await open(page, { ...fixture, layers: [leaf, cover, { ...hidden, x: 30, y: 20 }] });
  const mint = layer(page, "mint");
  const before = await bounds(layer(page, "safe"));
  await page.mouse.click(before.x + 8, before.y + 8);
  await expect(chosen(page)).toHaveText(["Mint"]);
  await page.mouse.move(before.x + 120, before.y + 110);
  await page.mouse.down();
  await page.mouse.move(before.x + 20, before.y + 20, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press("ArrowRight");
  expect(await bounds(layer(page, "safe"))).toEqual(before);
  await page.keyboard.press("Delete");
  await expect(mint).toHaveCount(0);
  await expect(layer(page, "safe")).toHaveCount(1);
  await expect(item(page, "Invisible")).toBeVisible();
  await page.mouse.move(before.x + 40, before.y + 40);
  await page.mouse.down();
  await page.mouse.move(before.x + 90, before.y + 80, { steps: 4 });
  await page.mouse.up();
  await expect(chosen(page)).toHaveCount(0);
  expect(await bounds(layer(page, "safe"))).toEqual(before);
});

test("deep marquee starts in a frame and bypasses the group without moving the frame", async ({
  page,
}) => {
  await open(page, tree);
  const board = layer(page, "board");
  const before = await bounds(board);
  await page.keyboard.down("Control");
  await page.mouse.move(before.x + 10, before.y + 10);
  await page.mouse.down();
  await page.mouse.move(before.x + 230, before.y + 100, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect(chosen(page)).toHaveText(["Mint", "Plum"]);
  expect(await bounds(board)).toEqual(before);
});

test("canvas keys respect text fields, nudge in world units and keep undo boundaries", async ({
  page,
}) => {
  await open(page);
  const mint = layer(page, "mint");
  const before = await bounds(mint);
  await mint.click();
  const name = page.getByLabel("Layer name");
  await name.fill("Dusk");
  await name.press("ControlOrMeta+a");
  await name.press("Delete");
  await name.pressSequentially("vfort");
  await name.press("Enter");
  await expect(item(page, "vfort")).toHaveAttribute("aria-pressed", "true");
  await expect(item(page, "Select")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  expect(await bounds(mint)).toMatchObject({ x: before.x + 1, y: before.y + 8 });
  // Quick nudges share one undo step.
  await page.keyboard.press("Control+z");
  expect(await bounds(mint)).toMatchObject({ x: before.x, y: before.y });
  await page.keyboard.press("Control+Shift+z");
  expect(await bounds(mint)).toMatchObject({ x: before.x + 1, y: before.y + 8 });
  await page.keyboard.press("r");
  await expect(item(page, "Rectangle")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("v");
  await mint.click();
  await page.keyboard.press("Control+d");
  await expect(item(page, "vfort")).toHaveCount(2);
  await page.keyboard.press("Delete");
  await expect(item(page, "vfort")).toHaveCount(1);
});

test("the layer picker reaches covered layers and dismisses without changing selection", async ({
  page,
}, info) => {
  await open(page, {
    ...tree,
    layers: [
      ...tree.layers,
      { ...sunset, parent: frame.id, id: LayerId.make("cover"), x: 50, y: 70, name: "Cover" },
    ],
  });
  const cover = layer(page, "cover");
  await cover.click();
  await cover.click({ button: "right", modifiers: ["Control"] });
  const picker = page.getByRole("group", { name: "Layers at pointer" });
  await expect(picker.getByRole("button")).toHaveText(["Cover", "Mint", "Palette", "Board"]);
  await page.screenshot({ path: info.outputPath("picker.png") });
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(chosen(page)).toHaveText(["Cover"]);
  await cover.click({ button: "right", modifiers: ["Control"] });
  await picker.getByRole("button", { name: "Mint", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(chosen(page)).toHaveText(["Mint"]);
});

test("nudge preferences survive reload and camera movement stays out of document history", async ({
  page,
}, info) => {
  await open(page);
  const small = page.getByLabel("Small nudge");
  const large = page.getByLabel("Large nudge");
  await expect(small).toHaveValue("1");
  await expect(large).toHaveValue("8");
  await small.fill("0.5");
  await small.press("Enter");
  await large.fill("-4");
  await large.blur();
  await expect(large).toHaveValue("8");
  await large.fill("10");
  await large.press("Enter");
  await small.fill("3");
  await small.press("Escape");
  await expect(small).toHaveValue("0.5");
  await page.reload();
  await expect(large).toHaveValue("10");
  await expect(small).toHaveValue("0.5");
  await page.screenshot({ path: info.outputPath("nudge.png") });
  const mint = layer(page, "mint");
  const before = await bounds(mint);
  await page.keyboard.press("Shift+ArrowRight");
  const moved = await bounds(mint);
  expect(moved.x).toBeLessThan(before.x);
  await page.keyboard.press("Shift+ArrowLeft");
  expect(await bounds(mint)).toEqual(before);
  await expect(item(page, "Undo")).toBeDisabled();
  await mint.click();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowUp");
  expect(await bounds(mint)).toMatchObject({ x: before.x - 0.5, y: before.y - 10 });
  await page.keyboard.press("Control+z");
  expect(await bounds(mint)).toEqual(before);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(large).toHaveValue("10");
  await large.fill("12");
  await large.press("Enter");
  await expect(item(page, "Redo")).toBeEnabled();
  await item(page, "Redo").click();
  expect(await bounds(mint)).toMatchObject({ x: before.x - 0.5, y: before.y - 10 });
});

test("unreadable nudge settings are kept until explicitly updated", async ({ page }) => {
  await open(page);
  await page.evaluate(() => localStorage.setItem("draftroom.nudge.v1", '{"small":1,"large":0}'));
  await page.reload();
  await expect(page.getByLabel("Large nudge")).toHaveValue("8");
  await expect(page.locator(".right [role=alert], .right [role=status]")).toBeVisible();
  await layer(page, "mint").click();
  await page.keyboard.press("ArrowLeft");
  expect(await page.evaluate(() => localStorage.getItem("draftroom.nudge.v1"))).toBe(
    '{"small":1,"large":0}',
  );
  await page.keyboard.press("Escape");
  const large = page.getByLabel("Large nudge");
  await large.fill("12");
  await large.press("Enter");
  await page.reload();
  await expect(large).toHaveValue("12");
});

test("arrows follow canvas axes inside a rotated frame and resize from the local top left", async ({
  page,
}) => {
  await open(page, {
    ...fixture,
    layers: [
      { ...frame, rotation: 90 },
      { ...leaf, parent: frame.id, x: 80, y: 60 },
    ],
  });
  await zoomBy(page, 1.25);
  const mint = layer(page, "mint");
  const before = await bounds(mint);
  await mint.click();
  await page.keyboard.press("Shift+ArrowRight");
  expect(await bounds(mint)).toMatchObject({ x: before.x + 10, y: before.y });
  await page.keyboard.press("Control+Shift+ArrowRight");
  expect(await bounds(mint)).toMatchObject({
    x: before.x + 10,
    y: before.y,
    height: before.height + 10,
  });
  await page.keyboard.press("Meta+ArrowUp");
  expect(await bounds(mint)).toMatchObject({
    x: before.x + 11.25,
    y: before.y,
    width: before.width - 1.25,
  });
  await page.keyboard.press("Control+z");
  expect(await bounds(mint)).toMatchObject({ x: before.x + 10, y: before.y, width: before.width });
});

test("blocked preference writes keep the new step in this tab and document autosave working", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    const save = localStorage.setItem.bind(localStorage);
    Storage.prototype.setItem = function (key, value) {
      if (key === "draftroom.nudge.v1") throw new DOMException("Full", "QuotaExceededError");
      save(key, value);
    };
  });
  const large = page.getByLabel("Large nudge");
  await large.fill("16");
  await large.press("Enter");
  await expect(large).toHaveValue("16");
  await expect(page.locator(".right [role=alert], .right [role=status]")).toBeVisible();
  const mint = layer(page, "mint");
  const before = await bounds(mint);
  await mint.click();
  await page.keyboard.press("Shift+ArrowRight");
  expect((await bounds(mint)).x).toBe(before.x + 16);
  await page.reload();
  await expect(item(page, "Mint")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Shift+Escape");
  await expect(large).toHaveValue("8");
  await item(page, "Mint").click();
  await expect(page.getByLabel("x", { exact: true })).toHaveValue("16");
});

test("a multi-layer keyboard resize skips locked layers and undoes as one edit", async ({
  page,
}) => {
  await open(page);
  const mint = layer(page, "mint");
  const plumLayer = layer(page, "plum");
  const locked = layer(page, "safe");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+Shift+ArrowDown");
  expect((await bounds(mint)).height).toBe(88);
  expect((await bounds(plumLayer)).height).toBe(88);
  expect((await bounds(locked)).height).toBe(80);
  await page.keyboard.press("Control+z");
  expect((await bounds(mint)).height).toBe(80);
  expect((await bounds(plumLayer)).height).toBe(80);
});

const deepSelection = (page: Page) => page.getByRole("checkbox", { name: "Deep selection" });

test("hover predicts the click target and follows modifiers without pointer movement", async ({
  page,
}, info) => {
  await open(page, tree);
  const mint = layer(page, "mint");
  const palette = layer(page, "g");
  await mint.hover();
  await expect(palette).not.toHaveCSS("box-shadow", "none");
  await expect(mint).toHaveCSS("box-shadow", "none");
  await page.screenshot({ path: info.outputPath("dh-group.png") });
  await page.keyboard.down("Control");
  await expect(mint).not.toHaveCSS("box-shadow", "none");
  await expect(palette).toHaveCSS("box-shadow", "none");
  await page.keyboard.up("Control");
  await expect(palette).not.toHaveCSS("box-shadow", "none");
  await mint.click();
  await expect(chosen(page)).toHaveText(["Palette"]);
  await mint.click({ modifiers: ["Meta"] });
  await expect(chosen(page)).toHaveText(["Mint"]);
  const neighbor = layer(page, "plum");
  await neighbor.hover();
  await expect(neighbor).not.toHaveCSS("box-shadow", "none");
  await expect(palette).toHaveCSS("box-shadow", "none");
  await neighbor.click({ modifiers: ["Shift"] });
  await expect(chosen(page)).toHaveText(["Mint", "Plum"]);
  await item(page, "Undo").click();
  await expect(item(page, "FORMA")).toBeVisible();
});

test("Alt measures the same group or leaf the pointer indicates", async ({ page }, info) => {
  await open(page, tree);
  await item(page, "Sunset").click();
  const mint = layer(page, "mint");
  await mint.hover();
  await page.keyboard.down("Alt");
  const guides = page.getByRole("img", { name: "Layer measurements" });
  await expect(guides.locator("text")).toHaveText(["25"]);
  await page.keyboard.down("Meta");
  await expect(guides.locator("text")).toHaveText(["135", "40"]);
  await expect(mint).not.toHaveCSS("box-shadow", "none");
  await page.screenshot({ path: info.outputPath("dh-measure.png") });
  await page.keyboard.up("Meta");
  await expect(guides.locator("text")).toHaveText(["25"]);
  await page.keyboard.up("Alt");
  await expect(guides).toHaveCount(0);
  await expect(chosen(page)).toHaveText(["Sunset"]);
});

test("the nearest shared frame exposes its children and deep selection persists across reload", async ({
  page,
}, info) => {
  const card = {
    ...frame,
    id: LayerId.make("card"),
    parent: frame.id,
    name: "Card",
    x: 14,
    y: 18,
    width: 245,
    height: 148,
    rotation: 6,
    fill: "#eceafc",
  };

  const strip = { ...group, parent: card.id, x: 12, y: 28 };
  await open(page, {
    ...fixture,
    layers: [
      frame,
      card,
      strip,
      { ...leaf, parent: strip.id },
      { ...plum, parent: strip.id },
      { ...sunset, parent: card.id, x: 40, y: 120, height: 22 },
    ],
  });
  const mint = layer(page, "mint");
  const cardLayer = layer(page, "card");
  await mint.hover();
  await expect(cardLayer).not.toHaveCSS("box-shadow", "none");
  await mint.click();
  await expect(chosen(page)).toHaveText(["Card"]);
  await item(page, "Sunset").click();
  await mint.hover();
  await expect(layer(page, "g")).not.toHaveCSS("box-shadow", "none");
  await mint.click();
  await expect(chosen(page)).toHaveText(["Palette"]);
  await page.keyboard.press("Shift+Escape");
  const before = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const toggle = deepSelection(page);
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.reload();
  await expect(toggle).toBeChecked();
  await mint.hover();
  await expect(mint).not.toHaveCSS("box-shadow", "none");
  await expect(cardLayer).toHaveCSS("box-shadow", "none");
  await expect(layer(page, "g")).toHaveCSS("box-shadow", "none");
  await page.screenshot({ path: info.outputPath("dh-deep.png") });
  await mint.click();
  await expect(chosen(page)).toHaveText(["Mint"]);
  await page.keyboard.press("Shift+Escape");
  await toggle.uncheck();
  await mint.click();
  await expect(chosen(page)).toHaveText(["Card"]);
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(before);
  await expect(item(page, "Undo")).toBeDisabled();
});

test("an unreadable deep selection preference survives until an explicit change", async ({
  page,
}) => {
  await open(page, tree);
  await page.evaluate(() => localStorage.setItem("draftroom.deep-selection.v1", '"true"'));
  await page.reload();
  await expect(deepSelection(page)).not.toBeChecked();
  await expect(page.getByRole("alert")).toContainText("Could not read deep selection");
  expect(await page.evaluate(() => localStorage.getItem("draftroom.deep-selection.v1"))).toBe(
    '"true"',
  );
  await deepSelection(page).check();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.reload();
  await expect(deepSelection(page)).toBeChecked();
});

test("a denied preference write changes only the current tab and leaves the artwork alone", async ({
  page,
}) => {
  await open(page, tree);
  await page.evaluate(() => {
    const save = localStorage.setItem.bind(localStorage);
    Storage.prototype.setItem = function (key, value) {
      if (key === "draftroom.deep-selection.v1")
        throw new DOMException("Full", "QuotaExceededError");
      save(key, value);
    };
  });
  await deepSelection(page).check();
  await expect(page.getByRole("alert")).toContainText("this tab only");
  await layer(page, "mint").click();
  await expect(chosen(page)).toHaveText(["Mint"]);
  await page.reload();
  await expect(chosen(page)).toHaveText(["Mint"]);
  await page.keyboard.press("Shift+Escape");
  await expect(deepSelection(page)).not.toBeChecked();
  await layer(page, "mint").click();
  await expect(chosen(page)).toHaveText(["Palette"]);
  await expect(item(page, "Undo")).toBeDisabled();
});

test("Shift-double-click adds a nested layer and leaves its ancestors out of the selection", async ({
  page,
}) => {
  await open(page, tree);
  await item(page, "Sunset").click();
  await layer(page, "mint").dblclick({ modifiers: ["Shift"] });
  await expect(chosen(page)).toHaveText(["Mint", "Sunset"]);
  await item(page, "Palette").click();
  await layer(page, "plum").dblclick({ modifiers: ["Shift"] });
  await expect(chosen(page)).toHaveText(["Plum"]);
});

test("deep preference changes point selection without turning a frame drag into a marquee", async ({
  page,
}) => {
  await open(page, tree);
  await deepSelection(page).check();
  const board = layer(page, "board");
  const before = await bounds(board);
  // An unselected frame with content leaves its empty area to the marquee.
  await page.getByTestId("canvas").getByText("Board", { exact: true }).click();
  await page.mouse.move(before.x + 15, before.y + 20);
  await page.mouse.down();
  await page.mouse.move(before.x + 45, before.y + 60, { steps: 4 });
  await expect(page.getByTestId("marquee")).toHaveCount(0);
  await page.mouse.up();
  await expect(chosen(page)).toHaveText(["Board"]);
  expect(await bounds(board)).toMatchObject({ x: before.x + 30, y: before.y + 40 });
  await item(page, "Undo").click();
  expect(await bounds(board)).toEqual(before);
  await page.keyboard.press("Shift+Escape");
  await expect(deepSelection(page)).toBeChecked();
  await expect(item(page, "Redo")).toBeEnabled();
});

test("Shift adds a range of layer rows, and Command or Control toggles one", async ({
  page,
}, info) => {
  await open(page, tree);
  await item(page, "Mint").click();
  await item(page, "Sunset").click({ modifiers: ["Shift"] });
  await expect(chosen(page)).toHaveText(["Mint", "Plum", "Safe", "Invisible", "Sunset"]);
  await page.screenshot({ path: info.outputPath("row-range.png") });
  await item(page, "Plum").click({ modifiers: ["ControlOrMeta"] });
  await expect(chosen(page)).toHaveText(["Mint", "Safe", "Invisible", "Sunset"]);
  // A frame in the selection carries its children.
  await item(page, "Palette").click({ modifiers: ["ControlOrMeta"] });
  await expect(chosen(page)).toHaveText(["Palette", "Sunset"]);
  await item(page, "Mint").click({ modifiers: ["ControlOrMeta"] });
  await expect(chosen(page)).toHaveText(["Palette", "Sunset"]);
  await item(page, "Mint").click();
  await expect(chosen(page)).toHaveText(["Mint"]);
});
