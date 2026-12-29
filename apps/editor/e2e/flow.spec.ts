import { expect, test, type Page, type Locator } from "@playwright/test";
import { Effect } from "effect";
import { activePage, readDesign, LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";

const frame = {
  ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 400, height: 300 }),
  name: "Gallery",
};

const card = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 25, y: 24, width: 80, height: 60 }, frame.id),
  name: "Card",
  fill: "#ffcbaa",
};

const dot = {
  ...newLayer(LayerId.make("dot"), "Ellipse", { x: 10, y: 12, width: 30, height: 30 }, card.id),
  name: "Dot",
  fill: "#ee6340",
};

const tile = {
  ...newLayer(
    LayerId.make("tile"),
    "Rectangle",
    { x: 150, y: 20, width: 100, height: 80 },
    frame.id,
  ),
  name: "Tile",
  fill: "#6957df",
};

const art: Sheet = { version: 1, name: "Stack study", layers: [frame, card, dot, tile] };

async function open(page: Page, sheet: Sheet, select = "Gallery") {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "stack.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await page.getByRole("button", { name: select, exact: true }).click();
}

async function bounds(object: Locator) {
  const rect = await object.boundingBox();

  if (rect === null) throw new Error("Layer must be visible");

  return rect;
}

async function metric(page: Page, name: string, value: string) {
  const field = page.getByLabel(name, { exact: true });
  await field.fill(value);
  await field.press("Enter");
}

test("switch frame direction, align, space and resize layers, then restore free coordinates", async ({
  page,
}, info) => {
  await open(page, art);
  const parent = await bounds(page.locator('[data-id="board"]'));
  const first = page.locator('[data-id="card"]');
  const second = page.locator('[data-id="tile"]');
  const direction = page.getByLabel("Direction", { exact: true });
  await direction.selectOption("row");
  await metric(page, "Gap", "24");
  await metric(page, "Padding", "20");
  await page.getByLabel("Align", { exact: true }).selectOption("center");
  expect(await bounds(first)).toMatchObject({ x: parent.x + 20, y: parent.y + 120 });
  expect(await bounds(second)).toMatchObject({ x: parent.x + 124, y: parent.y + 110 });
  await page.getByLabel("Justify", { exact: true }).selectOption("space-between");
  expect((await bounds(second)).x).toBe(parent.x + 280);
  await direction.selectOption("column");
  expect(await bounds(second)).toMatchObject({ x: parent.x + 150, y: parent.y + 200 });
  await page.getByLabel("Justify", { exact: true }).selectOption("start");
  await page.screenshot({ path: info.outputPath("stack.png") });
  await page.getByRole("button", { name: "Card", exact: true }).click();
  await metric(page, "height", "90");
  expect((await bounds(second)).y).toBe(parent.y + 134);

  const row = page
    .locator(".row")
    .filter({ has: page.getByRole("button", { name: "Card", exact: true }) });

  await row.getByLabel("Hide").click();
  expect((await bounds(second)).y).toBe(parent.y + 20);
  await row.getByLabel("Show").click();
  await page.reload();
  await page.getByRole("button", { name: "Gallery", exact: true }).click();
  await expect(direction).toHaveValue("column");
  expect((await bounds(second)).y).toBe(parent.y + 134);
  await direction.selectOption("free");
  expect(await bounds(first)).toMatchObject({ x: parent.x + 25, y: parent.y + 24 });
  expect(await bounds(second)).toMatchObject({ x: parent.x + 150, y: parent.y + 20 });
});

test("preview a stack insertion and commit the nested subtree once", async ({ page }, info) => {
  await open(page, art);
  await page.getByLabel("Direction", { exact: true }).selectOption("row");
  const first = page.locator('[data-id="card"]');
  const second = page.locator('[data-id="tile"]');
  const start = await bounds(first);
  const end = await bounds(second);
  await page.mouse.move(start.x + 65, start.y + 35);
  await page.mouse.down();
  await page.mouse.move(end.x + 82, end.y + 40, { steps: 5 });
  await expect(first).toHaveAttribute("data-insertion", "row");
  await page.screenshot({ path: info.outputPath("insert.png") });
  await page.mouse.up();
  expect((await bounds(second)).x).toBe(start.x);
  expect((await bounds(first)).x).toBe(start.x + 112);
  const dotLayer = first.locator('[data-id="dot"]');
  expect((await bounds(dotLayer)).x).toBe(start.x + 122);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(await bounds(first)).toEqual(start);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  expect((await bounds(first)).x).toBe(start.x + 112);
  await page.keyboard.press("r");
  await page.mouse.click(start.x + 174, start.y + 32);
  const nested = first.locator('[data-kind="Rectangle"]');
  await expect(nested).toHaveCSS("left", "12px");
  await expect(nested).toHaveCSS("top", "-18px");
});

test("rounded clipping, visible overflow and scroll change hit testing", async ({ page }, info) => {
  await open(page, {
    ...art,
    layers: [
      { ...frame, radius: 60 },
      { ...tile, x: 0, y: 0 },
      { ...card, x: 370, y: 210, height: 170 },
    ],
  });
  const box = await bounds(page.locator('[data-id="board"]'));
  const overflow = page.getByLabel("Overflow", { exact: true });

  const at = async (x: number, y: number) =>
    page.evaluate(
      ({ left, top }) =>
        document.elementFromPoint(left, top)?.closest("[data-id]")?.getAttribute("data-id"),
      { left: box.x + x, top: box.y + y },
    );

  // Sample the rounded corner between its edge and the northwest resize handle.
  expect(await at(12, 12)).toBeUndefined();
  expect(await at(412, 230)).toBeUndefined();
  await overflow.selectOption("visible");
  expect(await at(12, 12)).toBe("tile");
  expect(await at(412, 230)).toBe("card");
  await overflow.selectOption("hidden");
  expect(await at(412, 230)).toBeUndefined();
  await page.screenshot({ path: info.outputPath("clip.png") });
  await overflow.selectOption("scroll");
  await page.mouse.move(box.x + 220, box.y + 150);
  await page.mouse.wheel(0, 70);
  const content = page.locator('[data-id="board"] > .contents');
  await expect.poll(async () => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await bounds(page.locator('[data-id="board"]'))).toEqual(box);
});

test("resizing a flow child preserves its freeform origin in the saved file", async ({ page }) => {
  await open(page, {
    ...art,
    layers: [
      {
        ...frame,
        layout: { direction: "row", padding: 15, gap: 18, align: "center", justify: "start" },
      },
      card,
      dot,
      tile,
    ],
  });
  await page.getByRole("button", { name: "Card", exact: true }).click();
  const handle = await bounds(page.locator('[data-resize="card"][data-handle="se"]'));
  const second = page.locator('[data-id="tile"]');
  const initial = await bounds(second);
  await page.mouse.move(handle.x + 9, handle.y + 9);
  await page.mouse.down();
  await page.mouse.move(handle.x + 34, handle.y + 9, { steps: 4 });
  await page.mouse.up();
  expect((await bounds(second)).x).toBe(initial.x + 25);
  const saved = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (saved === null) throw new Error("Missing saved design");
  const file = await Effect.runPromise(readDesign(saved));
  expect(activePage(file).layers.find((item) => item.id === card.id)).toMatchObject({
    x: 25,
    y: 24,
    width: 105,
  });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(await bounds(second)).toEqual(initial);
});

test("pin a stack child in place, drag it, resize the parent and return it to flow", async ({
  page,
}, info) => {
  await open(page, art);
  const gallery = page.getByRole("button", { name: "Gallery", exact: true });
  const selectCard = page.getByRole("button", { name: "Card", exact: true });
  const first = page.locator('[data-id="card"]');
  const second = page.locator('[data-id="tile"]');
  const position = page.getByLabel("Position", { exact: true });
  await page.getByLabel("Direction", { exact: true }).selectOption("row");
  await selectCard.click();
  const original = await bounds(first);
  const inset = original.x - (await bounds(page.locator('[data-id="board"]'))).x;
  await position.selectOption("absolute");
  await expect(selectCard.getByTitle("Absolute position")).toBeVisible();
  expect(await bounds(first)).toEqual(original);
  expect((await bounds(second)).x).toBe(original.x);
  await expect(page.getByLabel("x", { exact: true })).toHaveValue("16");
  await page.mouse.move(original.x + 65, original.y + 40);
  await page.mouse.down();
  await page.mouse.move(original.x + 295, original.y + 200, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press("ArrowRight");
  const moved = await bounds(first);
  expect(moved).toMatchObject({ x: original.x + 231, y: original.y + 160 });
  await page.getByLabel("Horizontal pin").selectOption("end");
  await page.getByLabel("Vertical pin").selectOption("center");
  // One line to the right side, and a cross that marks the centered axis.
  await expect(page.locator(".pin-lines line")).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("absolute.png") });
  await gallery.click();
  await metric(page, "width", "500");
  await metric(page, "height", "340");
  const pinned = await bounds(first);
  expect(pinned).toMatchObject({ x: moved.x + 100, y: moved.y + 20 });
  await page.reload();
  await selectCard.click();
  await expect(position).toHaveValue("absolute");
  await expect(page.getByLabel("Horizontal pin")).toHaveValue("end");
  await position.selectOption("flow");
  await expect(selectCard.getByTitle("Absolute position")).toHaveCount(0);
  await expect(page.getByLabel("x", { exact: true })).toHaveCount(0);
  // Going absolute raised the card, so it returns to the flow as the last child.
  const board = await bounds(page.locator('[data-id="board"]'));
  expect((await bounds(second)).x).toBe(board.x + inset);
  expect((await bounds(first)).x).toBeGreaterThan((await bounds(second)).x);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(await bounds(first)).toMatchObject({ x: board.x + 347, y: board.y + 196 });
});

test("stretched nested frames preview constraints and undo in one step", async ({ page }) => {
  await open(page, {
    ...art,
    layers: [
      frame,
      { ...card, pins: { horizontal: "stretch", vertical: "stretch" } },
      { ...dot, pins: { horizontal: "end", vertical: "end" } },
    ],
  });
  const first = page.locator('[data-id="card"]');
  const inside = page.locator('[data-id="dot"]');
  const before = await bounds(first);
  const point = await bounds(inside);
  const handle = await bounds(page.locator('[data-resize="board"][data-handle="se"]'));
  await page.mouse.move(handle.x + 9, handle.y + 9);
  await page.mouse.down();
  await page.mouse.move(handle.x + 89, handle.y + 69, { steps: 5 });
  expect(await bounds(first)).toMatchObject({
    width: before.width + 80,
    height: before.height + 60,
  });
  expect(await bounds(inside)).toMatchObject({ x: point.x + 80, y: point.y + 60 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(await bounds(first)).toEqual(before);
  expect(await bounds(inside)).toEqual(point);
});

test("an absolute sibling cannot take a flow insertion slot", async ({ page }) => {
  const badge = {
    ...tile,
    id: LayerId.make("badge"),
    name: "Badge",
    x: 50,
    y: 190,
    width: 200,
    height: 30,
    pins: { horizontal: "center", vertical: "end" } as const,
  };

  await open(page, {
    ...art,
    layers: [
      {
        ...frame,
        layout: { direction: "row", padding: 16, gap: 12, align: "start", justify: "start" },
      },
      card,
      dot,
      badge,
      tile,
    ],
  });
  const fixed = page.locator('[data-id="badge"]');
  const first = page.locator('[data-id="card"]');
  const last = page.locator('[data-id="tile"]');
  const at = await bounds(fixed);
  const start = await bounds(first);
  const end = await bounds(last);
  await page.mouse.move(end.x + 50, end.y + 15);
  await page.mouse.down();
  await page.mouse.move(start.x + 18, start.y + 30, { steps: 4 });
  await page.mouse.up();
  expect((await bounds(last)).x).toBe(start.x);
  expect((await bounds(first)).x).toBe(start.x + 112);
  expect(await bounds(fixed)).toEqual(at);
  await page.getByRole("button", { name: "Gallery", exact: true }).click();
  await metric(page, "height", "400");
  expect(await bounds(fixed)).toEqual({ ...at, y: at.y + 100 });
});

test("clip shortcut updates rounded overflow, hit testing and history without intercepting input", async ({
  page,
}, info) => {
  await open(page, {
    ...art,
    layers: [
      { ...frame, radius: 46, fill: "#f7e5ba" },
      { ...tile, x: 0, y: 0 },
      { ...card, x: 325, y: 139, width: 155, height: 112, fill: "#d54e34" },
      dot,
    ],
  });
  const box = await bounds(page.locator('[data-id="board"]'));
  const overflow = page.getByLabel("Overflow", { exact: true });

  const hit = () =>
    page.evaluate(
      ({ x, y }) =>
        document
          .elementFromPoint(x + 432, y + 180)
          ?.closest("[data-id]")
          ?.getAttribute("data-id"),
      box,
    );

  expect(await hit()).toBeUndefined();
  await page.keyboard.press("Alt+c");
  await expect(overflow).toHaveValue("visible");
  expect(await hit()).toBe("card");
  await page.screenshot({ path: info.outputPath("keys-clip.png") });
  await page.mouse.move(box.x + 200, box.y + 267);
  await page.mouse.down();
  await expect(page.getByTestId("canvas")).toHaveAttribute("data-gesture", /.+/);
  await page.keyboard.press("Alt+c");
  await page.mouse.up();
  await expect(overflow).toHaveValue("visible");
  const name = page.getByLabel("Layer name", { exact: true });
  await name.press("Alt+c");
  await expect(overflow).toHaveValue("visible");
  await name.press("Escape");
  await page.getByRole("button", { name: "Gallery", exact: true }).click();
  await page.keyboard.down("Alt");
  await page.keyboard.down("c");
  await page.keyboard.down("c");
  await page.keyboard.up("c");
  await page.keyboard.up("Alt");
  await expect(overflow).toHaveValue("hidden");
  expect(await hit()).toBeUndefined();
  await page.keyboard.press("Control+z");
  expect(await hit()).toBe("card");
  await page.keyboard.press("Control+Shift+z");
  await page.reload();
  await expect(page.locator('[data-id="board"] > .contents')).toHaveCSS("overflow", "hidden");
});

test("clip shortcut skips protected and non-frame roots in a single undoable edit", async ({
  page,
}) => {
  const strip = {
    ...frame,
    id: LayerId.make("strip"),
    x: 412,
    width: 90,
    name: "Strip",
    overflow: "scroll",
  } as const;

  const sealed = { ...strip, id: LayerId.make("sealed"), name: "Sealed", x: 520, locked: true };
  const chip = { ...tile, name: "Chip", x: 625, parent: null };
  await open(page, { ...art, layers: [frame, card, strip, sealed, chip] });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const contents = (id: string) => page.locator('[data-id="' + id + '"] > .contents');
  await button("Card").click({ modifiers: ["ControlOrMeta"] });
  await button("Strip").click({ modifiers: ["ControlOrMeta"] });
  await button("Sealed").click({ modifiers: ["ControlOrMeta"] });
  await button("Chip").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Alt+c");
  await expect(contents("board")).toHaveCSS("overflow", "visible");
  await expect(contents("card")).toHaveCSS("overflow", "hidden");
  await expect(contents("strip")).toHaveCSS("overflow", "visible");
  await expect(contents("sealed")).toHaveCSS("overflow", "auto");
  await button("Undo").click();
  await expect(contents("board")).toHaveCSS("overflow", "hidden");
  await expect(contents("strip")).toHaveCSS("overflow", "auto");
  await button("Chip").click();
  await page.keyboard.press("Alt+c");
  await button("Undo").click();
  await expect(button("FORMA")).toBeVisible();
});

test("baseline alignment aligns two text sizes and a rectangle on first and last baseline and survives direction switches", async ({
  page,
}, info) => {
  const hug = { mode: "hug", min: null, max: null } as const;

  const row = {
    ...frame,
    width: 480,
    height: 180,
    layout: { direction: "row", padding: 16, gap: 16, align: "start", justify: "start" } as const,
  };

  const large = {
    ...newLayer(LayerId.make("large"), "Text", { x: 0, y: 0, width: 160, height: 96 }, row.id),
    name: "Large",
    text: "Alpha\nBeta",
    fontSize: 40,
    widthSizing: hug,
    heightSizing: hug,
  };

  const small = {
    ...newLayer(LayerId.make("small"), "Text", { x: 0, y: 0, width: 80, height: 20 }, row.id),
    name: "Small",
    text: "gamma",
    fontSize: 16,
    widthSizing: hug,
    heightSizing: hug,
  };

  const chip = {
    ...newLayer(LayerId.make("chip"), "Rectangle", { x: 0, y: 0, width: 48, height: 24 }, row.id),
    name: "Chip",
    fill: "#6957df",
  };

  await open(page, { version: 1, name: "Baseline study", layers: [row, large, small, chip] });
  await page.evaluate(() => document.fonts.ready);

  const contents = page.locator('[data-id="board"] > .contents');
  const largeEl = page.locator('[data-id="large"]');
  const smallEl = page.locator('[data-id="small"]');
  const chipEl = page.locator('[data-id="chip"]');
  const align = page.getByLabel("Align", { exact: true });
  const direction = page.getByLabel("Direction", { exact: true });

  const startLarge = await bounds(largeEl);
  const startSmall = await bounds(smallEl);
  const startChip = await bounds(chipEl);
  expect(startSmall.y).toBeCloseTo(startLarge.y, 1);
  expect(startChip.y).toBeCloseTo(startLarge.y, 1);

  await expect(align.locator("option")).toHaveText([
    "Start",
    "Center",
    "End",
    "First baseline",
    "Last baseline",
  ]);
  await align.selectOption("baseline");
  await expect(contents).toHaveCSS("align-items", "baseline");
  await page.screenshot({ path: info.outputPath("first-baseline.png") });

  const firstLarge = await bounds(largeEl);
  const firstSmall = await bounds(smallEl);
  const firstChip = await bounds(chipEl);
  expect(firstLarge.y).toBeCloseTo(startLarge.y, 1);
  expect(firstSmall.y).toBeGreaterThan(startSmall.y + 8);
  expect(firstChip.y).toBeGreaterThan(startChip.y + 4);
  expect(firstChip.y + firstChip.height).toBeLessThan(firstLarge.y + firstLarge.height - 10);

  // Keyboard-operable selection moves from First baseline to Last baseline in one undo step.
  await align.focus();
  await page.keyboard.press("ArrowDown");
  await expect(align).toHaveValue("last baseline");
  await expect(contents).toHaveCSS("align-items", "last baseline");
  await page.screenshot({ path: info.outputPath("last-baseline.png") });

  const rowBox = await bounds(page.locator('[data-id="board"]'));
  const lastLarge = await bounds(largeEl);
  const lastSmall = await bounds(smallEl);
  const lastChip = await bounds(chipEl);
  const firstSmallOffset = firstSmall.y - firstLarge.y;
  const firstChipOffset = firstChip.y - firstLarge.y;
  const lastSmallOffset = lastSmall.y - lastLarge.y;
  const lastChipOffset = lastChip.y - lastLarge.y;
  const smallShift = lastSmallOffset - firstSmallOffset;
  const chipShift = lastChipOffset - firstChipOffset;
  // Per CSS Box Alignment, `last baseline` aligns the baseline-sharing group to the end of the line.
  expect(lastLarge.y + lastLarge.height).toBeCloseTo(rowBox.y + rowBox.height - 16, 1);
  expect(smallShift).toBeGreaterThan(30);
  expect(Math.abs(chipShift - smallShift)).toBeLessThan(1.5);
  expect(lastChip.y).toBeGreaterThan(lastLarge.y + lastLarge.height / 2);
  expect(lastChip.y + lastChip.height).toBeLessThanOrEqual(lastLarge.y + lastLarge.height + 1);

  // Single undo returns from Last baseline to First baseline.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(align).toHaveValue("baseline");
  expect((await bounds(smallEl)).y).toBeCloseTo(firstSmall.y, 1);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(align).toHaveValue("last baseline");

  // CSS inspector emits `align-items: last baseline;`.
  await page.getByRole("button", { name: "Inspect CSS", exact: true }).click();
  await expect(page.getByLabel("Layer CSS", { exact: true })).toHaveValue(
    /align-items: last baseline;/,
  );

  // Switching to column falls back to start, says so, and restores baseline on return to row.
  await direction.selectOption("column");
  await expect(align.locator("option:checked")).toHaveText("Start (baseline in rows)");
  await expect(align.locator("option")).toHaveText([
    "Start (baseline in rows)",
    "Start",
    "Center",
    "End",
  ]);
  await expect(contents).toHaveCSS("align-items", "start");
  await direction.selectOption("row");
  await expect(align).toHaveValue("last baseline");
  expect((await bounds(chipEl)).y).toBeCloseTo(lastChip.y, 1);

  // Removing flex and returning to row also keeps the baseline setting.
  await page.getByRole("button", { name: "Remove flex", exact: true }).click();
  await expect(direction).toHaveValue("free");
  await direction.selectOption("row");
  await expect(align).toHaveValue("last baseline");

  // Adding flex back works the layout out from the positions, but keeps baseline.
  const beforeRemoval = await bounds(chipEl);
  await page.getByRole("button", { name: "Remove flex", exact: true }).click();
  await page.getByRole("button", { name: "Add flex", exact: true }).click();
  await expect(align).toHaveValue("last baseline");
  expect((await bounds(chipEl)).y).toBeCloseTo(beforeRemoval.y, 0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(align).toHaveValue("last baseline");

  // Exported HTML and saved storage both round-trip last baseline.
  await page.reload();
  await page.getByRole("button", { name: "Gallery", exact: true }).click();
  await expect(align).toHaveValue("last baseline");

  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export HTML", exact: true }).click();
  const exportedPath = info.outputPath("baseline.html");
  await (await pending).saveAs(exportedPath);
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await page.getByLabel("Open file", { exact: true }).setInputFiles(exportedPath);
  await expect(page.locator('[data-name="Gallery"] > .contents')).toHaveCSS(
    "align-items",
    "last baseline",
  );
  await page.getByRole("button", { name: "Gallery", exact: true }).click();
  await expect(align).toHaveValue("last baseline");

  // Explicitly changing alignment in a column clears the dormant baseline.
  await direction.selectOption("column");
  await align.selectOption("start");
  await expect(align.locator("option")).toHaveText(["Start", "Center", "End"]);
  await direction.selectOption("row");
  await expect(align).toHaveValue("start");
});

const item = (parent: Layer, name: string) => ({
  ...newLayer(LayerId.make(name), "Rectangle", { x: 0, y: 0, width: 40, height: 20 }, parent.id),
  name,
});

test("Align changes grids, alone and together with rows and columns", async ({ page }) => {
  const layout = { padding: 0, gap: 8, justify: "start" } as const;
  const grid = { columns: "80px 80px", rows: "auto", rowGap: 8, autoFlow: "row" } as const;

  const rowFrame: Layer = {
    ...newLayer(LayerId.make("row"), "Frame", { x: 0, y: 0, width: 200, height: 80 }),
    name: "Row frame",
    layout: { ...layout, direction: "row", align: "baseline" },
  };

  const gridFrame: Layer = {
    ...newLayer(LayerId.make("grid"), "Frame", { x: 0, y: 100, width: 200, height: 80 }),
    name: "Grid frame",
    layout: { ...layout, direction: "grid", align: "baseline", grid },
  };

  const columnFrame: Layer = {
    ...newLayer(LayerId.make("column"), "Frame", { x: 0, y: 200, width: 200, height: 80 }),
    name: "Column frame",
    layout: { ...layout, direction: "column", align: "start" },
  };

  const layers = [
    rowFrame,
    item(rowFrame, "A"),
    gridFrame,
    item(gridFrame, "B"),
    columnFrame,
    item(columnFrame, "C"),
  ];

  await open(page, { version: 1, name: "Flows", layers }, "Grid frame");

  const align = page.getByLabel("Align", { exact: true });
  const pick = (name: string) => page.getByRole("button", { name, exact: true });

  const css = (id: string, value: string) =>
    expect(page.locator(`[data-id="${id}"] > .contents`)).toHaveCSS("align-items", value);

  await expect(align).toHaveValue("baseline");
  await align.selectOption("end");
  await css("grid", "end");
  await align.selectOption("last baseline");
  await css("grid", "last baseline");

  await pick("Row frame").click({ modifiers: ["ControlOrMeta"] });
  await expect(align.locator("option:checked")).toHaveText("–");
  await align.selectOption("center");
  await css("grid", "center");
  await css("row", "center");

  // A column cannot hold baseline, so it stays as it is.
  await pick("Column frame").click({ modifiers: ["ControlOrMeta"] });
  await align.selectOption("baseline");
  await css("grid", "baseline");
  await css("row", "baseline");
  await css("column", "start");
});

test("the alignment grid places the children of a stack and spreads them out", async ({ page }) => {
  await open(page, {
    ...art,
    layers: [
      {
        ...frame,
        layout: { direction: "row", gap: 10, padding: 0, align: "start", justify: "start" },
      },
      card,
      tile,
    ],
  });
  const grid = page.getByRole("group", { name: "Alignment", exact: true });
  const cell = (name: string) => grid.getByRole("radio", { name, exact: true });
  const align = page.getByLabel("Align", { exact: true });
  const justify = page.getByLabel("Justify", { exact: true });
  await expect(cell("Top left")).toBeChecked();

  await cell("Bottom center").click();
  await expect(cell("Bottom center")).toBeChecked();
  await expect(align).toHaveValue("end");
  await expect(justify).toHaveValue("center");

  await cell("Middle right").dblclick();
  await expect(justify).toHaveValue("space-between");
  await expect(align).toHaveValue("center");
  const board = await bounds(page.locator('[data-id="board"]'));
  const first = await bounds(page.locator('[data-id="card"]'));
  const last = await bounds(page.locator('[data-id="tile"]'));
  expect(first.x).toBeCloseTo(board.x, 0);
  expect(last.x + last.width).toBeCloseTo(board.x + board.width, 0);

  // A spread stack only moves across.
  await cell("Top left").click();
  await expect(justify).toHaveValue("space-between");
  await expect(align).toHaveValue("start");
  await page.screenshot({ path: test.info().outputPath("alignment-grid.png") });

  await cell("Top left").dblclick();
  await expect(justify).toHaveValue("start");
});
