import { Effect } from "effect";
import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { expect, test, type Locator, type Page } from "@playwright/test";

const id = (name: string) => LayerId.make(name);

async function open(page: Page, layers: Sheet["layers"], query = "") {
  await page.goto("/" + query);
  await page.getByLabel("Open file").setInputFiles({
    name: "list.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "List", layers })),
  });
  await expect(page.locator("[data-row]").first()).toBeVisible();
}

async function savedLayers(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function rowOf(page: Page, rowId: string) {
  return page.locator(".row").filter({ has: page.locator(`[data-row="${rowId}"]`) });
}

async function boxOf(locator: Locator) {
  const rect = await locator.boundingBox();

  if (rect === null) throw new Error("Expected visible element");

  return rect;
}

/** Drag using HTML5 drag events at exact coordinates so depth-by-x and screenshots are deterministic. */
async function dragRowHover(
  page: Page,
  sourceId: string,
  targetId: string,
  at: { readonly x: number; readonly y: number },
  drop: boolean,
) {
  const source = page.locator(`[data-row="${sourceId}"]`);
  const targetRow = rowOf(page, targetId);
  const srcBox = await boxOf(source);
  const dstBox = await boxOf(targetRow);
  const clientX = dstBox.x + at.x;
  const clientY = dstBox.y + at.y;

  await page.mouse.move(srcBox.x + srcBox.width / 2, srcBox.y + srcBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(clientX, clientY, { steps: 6 });

  if (drop) await page.mouse.up();
}

test("layer list supports cross-parent gaps, depth by x, open first-child, closed frame, multi-row drag and locked guards", async ({
  page,
}, info) => {
  const outer: Layer = {
    ...newLayer(id("outer"), "Frame", { x: 20, y: 20, width: 260, height: 220 }),
    name: "Outer",
    fill: "#f1ede4",
  };

  const inner: Layer = {
    ...newLayer(id("inner"), "Frame", { x: 20, y: 20, width: 160, height: 140 }, outer.id),
    name: "Inner",
    fill: "#dfe8ef",
  };

  const c1: Layer = {
    ...newLayer(id("c1"), "Rectangle", { x: 10, y: 10, width: 40, height: 40 }, inner.id),
    name: "C1",
    fill: "#3a7ca5",
  };

  const c2: Layer = {
    ...newLayer(id("c2"), "Rectangle", { x: 60, y: 10, width: 40, height: 40 }, inner.id),
    name: "C2",
    fill: "#2f6690",
  };

  const closedBox: Layer = {
    ...newLayer(id("closed"), "Frame", { x: 320, y: 20, width: 140, height: 120 }),
    name: "Closed",
    fill: "#ece8f5",
  };

  const insideClosed: Layer = {
    ...newLayer(
      id("insideClosed"),
      "Rectangle",
      { x: 12, y: 12, width: 40, height: 40 },
      closedBox.id,
    ),
    name: "Inside Closed",
    fill: "#6d597a",
  };

  const stack: Layer = {
    ...newLayer(id("stack"), "Frame", { x: 320, y: 180, width: 220, height: 120 }),
    name: "Stack",
    fill: "#e5ece9",
    layout: { direction: "row", gap: 10, padding: 12, align: "start", justify: "start" },
  };

  const s1: Layer = {
    ...newLayer(id("s1"), "Rectangle", { x: 0, y: 0, width: 50, height: 40 }, stack.id),
    name: "S1",
    fill: "#5b8e7d",
  };

  const sAbs: Layer = {
    ...newLayer(id("sAbs"), "Rectangle", { x: 110, y: 50, width: 40, height: 30 }, stack.id),
    name: "S Abs",
    fill: "#ee6c4d",
    pins: { horizontal: "start", vertical: "start" },
  };

  const locked: Layer = {
    ...newLayer(id("locked"), "Frame", { x: 20, y: 280, width: 120, height: 80 }),
    name: "Locked",
    locked: true,
  };

  const looseA: Layer = {
    ...newLayer(id("looseA"), "Rectangle", { x: 180, y: 280, width: 50, height: 40 }),
    name: "Loose A",
    fill: "#d95d39",
  };

  const looseB: Layer = {
    ...newLayer(id("looseB"), "Rectangle", { x: 240, y: 280, width: 50, height: 40 }),
    name: "Loose B",
    fill: "#f0a202",
  };

  await open(page, [
    outer,
    inner,
    c1,
    c2,
    closedBox,
    insideClosed,
    stack,
    s1,
    sAbs,
    locked,
    looseA,
    looseB,
  ]);

  // Collapse Closed frame.
  await rowOf(page, "closed").getByRole("button", { name: "Collapse" }).click();
  await expect(page.locator('[data-row="insideClosed"]')).toHaveCount(0);

  // 1. Depth by x on shared bottom gap below C2 (depth 2):
  //    right of icon -> depth 2 (inside Inner); 1 step left -> depth 1 (inside Outer); far left -> depth 0 (root).
  const c2Item = await boxOf(page.locator('[data-row="c2"]'));
  const c2Row = await boxOf(rowOf(page, "c2"));
  const iconOffset = c2Item.x - c2Row.x;

  await dragRowHover(page, "looseA", "c2", { x: iconOffset + 20, y: c2Row.height - 3 }, false);
  await expect(page.locator(".drop-line")).toHaveAttribute("data-depth", "2");
  await page.mouse.move(c2Row.x + iconOffset - 8, c2Row.y + c2Row.height - 3, { steps: 3 });
  await expect(page.locator(".drop-line")).toHaveAttribute("data-depth", "1");
  await page.screenshot({ path: info.outputPath("list-drop-line.png") });
  await page.mouse.up();

  // Loose A should now be inside Outer after Inner (depth 1).
  let layers = await savedLayers(page);
  expect(layers.filter((l) => l.parent === outer.id).map((l) => l.id)).toEqual(["inner", "looseA"]);
  await expect(page.locator('[data-row="looseA"]')).toHaveAttribute("aria-pressed", "true");

  // 2. Open frame >= 25% puts dragged row as its first child.
  const innerRow = await boxOf(rowOf(page, "inner"));
  await dragRowHover(
    page,
    "looseB",
    "inner",
    { x: innerRow.width / 2, y: innerRow.height * 0.6 },
    true,
  );
  layers = await savedLayers(page);
  expect(layers.filter((l) => l.parent === inner.id).map((l) => l.id)).toEqual([
    "looseB",
    "c1",
    "c2",
  ]);

  // 3. Closed frame middle half (25%-75%) highlights frame, opens it on drop, and inserts as first child.
  const closedRow = await boxOf(rowOf(page, "closed"));
  await dragRowHover(
    page,
    "looseA",
    "closed",
    { x: closedRow.width / 2, y: closedRow.height * 0.5 },
    false,
  );
  await expect(page.locator('[data-row="closed"]')).toHaveAttribute("data-drop-target", "true");
  await page.screenshot({ path: info.outputPath("list-drop-closed.png") });
  await page.mouse.up();
  await expect(page.locator('[data-row="insideClosed"]')).toBeVisible();
  layers = await savedLayers(page);
  expect(layers.filter((l) => l.parent === closedBox.id).map((l) => l.id)).toEqual([
    "looseA",
    "insideClosed",
  ]);

  // 4. Multi-row drag: select C1 and C2, drag C2 into Stack above S1 -> both join flow in layer order in 1 undo step.
  await button(page, "C1").click();
  await button(page, "C2").click({ modifiers: ["ControlOrMeta"] });
  const s1Row = await boxOf(rowOf(page, "s1"));
  await dragRowHover(page, "c2", "s1", { x: s1Row.width / 2, y: 4 }, true);
  layers = await savedLayers(page);
  expect(layers.filter((l) => l.parent === stack.id).map((l) => l.id)).toEqual([
    "c1",
    "c2",
    "s1",
    "sAbs",
  ]);
  expect(layers.find((l) => l.id === c1.id)?.pins ?? null).toBeNull();
  expect(layers.find((l) => l.id === c2.id)?.pins ?? null).toBeNull();
  await expect(page.locator('[data-row="c1"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-row="c2"]')).toHaveAttribute("aria-pressed", "true");

  // Single undo moves both C1 and C2 back to Inner.
  await button(page, "Undo").click();
  layers = await savedLayers(page);
  expect(layers.filter((l) => l.parent === inner.id).map((l) => l.id)).toEqual([
    "looseB",
    "c1",
    "c2",
  ]);

  // 5. Dragging an UNSELECTED row selects it and moves only that one.
  const lockedRow = await boxOf(rowOf(page, "locked"));
  // Locked target rejects drop inside.
  await dragRowHover(
    page,
    "looseB",
    "locked",
    { x: lockedRow.width / 2, y: lockedRow.height * 0.5 },
    true,
  );
  layers = await savedLayers(page);
  expect(layers.filter((l) => l.parent === locked.id)).toEqual([]);
  await expect(page.locator('[data-row="looseB"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-row="c1"]')).toHaveAttribute("aria-pressed", "false");

  // 6. Reordering an absolute child inside its own stack keeps it absolute.
  await dragRowHover(page, "sAbs", "s1", { x: s1Row.width / 2, y: 4 }, true);
  layers = await savedLayers(page);
  expect(layers.filter((l) => l.parent === stack.id).map((l) => l.id)).toEqual(["sAbs", "s1"]);
  expect(layers.find((l) => l.id === sAbs.id)?.pins).toEqual({
    horizontal: "start",
    vertical: "start",
  });
});

async function dropOnCanvasTarget(page: Page, sourceId: string) {
  const from = await boxOf(page.locator(`[data-row="${sourceId}"]`));
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height, { steps: 4 });
  const to = await boxOf(page.getByTestId("drop-root"));
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 4 });
  await expect(page.getByTestId("drop-root")).toHaveAttribute("data-drop-target", "true");
  await page.mouse.up();
}

function childrenOf(layers: readonly Layer[], parent: LayerId | null) {
  return layers.flatMap((layer) => (layer.parent === parent ? [layer.id] : []));
}

test("Move to canvas lifts a row to just above its frame and leaves rows on the canvas alone", async ({
  page,
}) => {
  const back = newLayer(id("back"), "Rectangle", { x: 20, y: 20, width: 60, height: 40 });
  const board = newLayer(id("board"), "Frame", { x: 100, y: 20, width: 200, height: 140 });
  const kid = newLayer(id("kid"), "Ellipse", { x: 20, y: 20, width: 60, height: 40 }, board.id);
  const mid = newLayer(id("mid"), "Rectangle", { x: 320, y: 20, width: 60, height: 40 });
  const top = newLayer(id("top"), "Rectangle", { x: 400, y: 20, width: 60, height: 40 });
  const layers = [back, board, kid, mid, top];
  const lifted = ["back", "board", "kid", "mid", "top"];
  await open(page, layers);

  await page.locator('[data-row="back"]').click();
  await page.locator('[data-row="kid"]').click({ modifiers: ["ControlOrMeta"] });
  await dropOnCanvasTarget(page, "kid");
  let saved = await savedLayers(page);
  expect(childrenOf(saved, null)).toEqual(lifted);
  expect(saved.find((layer) => layer.id === kid.id)).toMatchObject({ x: 120, y: 40 });
  await expect(page.locator('[data-row][aria-pressed="true"]')).toHaveCount(2);
  await button(page, "Undo").click();
  expect(await savedLayers(page)).toEqual(layers);

  await page.locator('[data-row="kid"]').click();
  await dropOnCanvasTarget(page, "kid");
  saved = await savedLayers(page);
  expect(childrenOf(saved, null)).toEqual(lifted);
});

test("rows dropped together keep their list order, and a selected parent moves as a whole", async ({
  page,
}) => {
  const frameAt = (name: string, x: number): Layer => ({
    ...newLayer(id(name), "Frame", { x, y: 20, width: 140, height: 140 }),
    name: name.toUpperCase(),
  });

  const a = frameAt("a", 20);
  const a0 = newLayer(id("a0"), "Rectangle", { x: 10, y: 10, width: 40, height: 40 }, a.id);
  const b = frameAt("b", 180);
  const b0 = newLayer(id("b0"), "Rectangle", { x: 10, y: 10, width: 40, height: 40 }, b.id);
  const c = frameAt("c", 340);
  // X lies over C, so it stays in view once it is inside.
  const x = newLayer(id("x"), "Ellipse", { x: 400, y: 80, width: 40, height: 40 });
  await open(page, [a, a0, b, b0, c, x]);

  // X is saved last, and listed before B once it is in A.
  const low = await boxOf(rowOf(page, "a0"));
  await dragRowHover(page, "x", "a0", { x: low.width / 2, y: low.height - 3 }, true);
  expect(childrenOf(await savedLayers(page), a.id)).toEqual(["a0", "x"]);

  await page.locator('[data-row="b0"]').click({ modifiers: ["ControlOrMeta"] });
  const empty = await boxOf(rowOf(page, "c"));
  await dragRowHover(page, "b0", "c", { x: empty.width / 2, y: empty.height / 2 }, true);
  expect(childrenOf(await savedLayers(page), c.id)).toEqual(["x", "b0"]);

  // C and its child X are both selected. Dragging the row of X moves C with everything in it.
  await page.locator('[data-row="c"]').click();
  await page.locator('[data-id="x"]').click({ modifiers: ["ControlOrMeta", "Shift"] });
  await expect(page.locator('[data-row="c"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-row="x"]')).toHaveAttribute("aria-pressed", "true");
  await dragRowHover(page, "x", "a", { x: empty.width / 2, y: 3 }, false);
  await expect(page.locator('[data-row="c"]')).toHaveAttribute("data-dragging", "true");
  await page.mouse.up();
  const saved = await savedLayers(page);
  expect(childrenOf(saved, null)).toEqual(["c", "a", "b"]);
  expect(childrenOf(saved, c.id)).toEqual(["x", "b0"]);
});

test("inline layer rename supports double-click, Mod+R, Escape/Enter/blur save, Tab navigation, shortcut isolation and guards", async ({
  page,
}, info) => {
  const outer: Layer = {
    ...newLayer(id("outer"), "Frame", { x: 20, y: 20, width: 200, height: 140 }),
    name: "Outer",
  };

  const alpha: Layer = {
    ...newLayer(id("alpha"), "Rectangle", { x: 10, y: 10, width: 60, height: 40 }, outer.id),
    name: "Alpha",
  };

  const locked: Layer = {
    ...newLayer(id("locked"), "Rectangle", { x: 80, y: 10, width: 60, height: 40 }, outer.id),
    name: "Locked",
    locked: true,
  };

  const hidden: Layer = {
    ...newLayer(id("hidden"), "Rectangle", { x: 10, y: 60, width: 60, height: 40 }, outer.id),
    name: "Hidden",
    hidden: true,
  };

  const beta: Layer = {
    ...newLayer(id("beta"), "Rectangle", { x: 80, y: 60, width: 60, height: 40 }, outer.id),
    name: "Beta",
  };

  // Extra rows so the last row starts below the fold and Mod+R must scroll it into view.
  const extras: Layer[] = Array.from({ length: 24 }, (_, index) => ({
    ...newLayer(id("extra-" + String(index)), "Rectangle", {
      x: 260,
      y: 20 + index * 20,
      width: 40,
      height: 16,
    }),
    name: "Extra " + String(index + 1),
  }));

  await open(page, [outer, alpha, locked, hidden, beta, ...extras]);

  // 1. Double-click opens inline field with whole name selected and disables dragging on rows.
  await button(page, "Alpha").dblclick();
  const field = page.getByLabel("Rename layer");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Alpha");
  expect(
    await field.evaluate((el: HTMLInputElement) => ({
      start: el.selectionStart,
      end: el.selectionEnd,
    })),
  ).toEqual({ start: 0, end: 5 });
  await expect(page.locator('[data-row="beta"]')).toHaveAttribute("draggable", "false");
  await page.screenshot({ path: info.outputPath("list-inline-rename.png") });

  // Typing canvas shortcuts like 'r' or 'Alt+l' does not switch tools or collapse layers.
  await page.keyboard.type("r1");
  await page.keyboard.press("Alt+l");
  await expect(button(page, "Select")).toHaveAttribute("aria-pressed", "true");
  await expect(field).toHaveValue("r1");

  // Escape keeps the typed name in one undo step, and Undo takes it back.
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(button(page, "r1")).toBeVisible();
  await button(page, "Undo").click();
  await expect(button(page, "Alpha")).toBeVisible();

  // 2. Empty name keeps the old name; blur saves a non-empty name.
  await button(page, "Alpha").dblclick();
  await field.fill("   ");
  await field.press("Enter");
  await expect(button(page, "Alpha")).toBeVisible();
  await button(page, "Alpha").dblclick();
  await field.fill("Alpha Blur");
  await field.blur();
  await expect(button(page, "Alpha Blur")).toBeVisible();

  // 3. Tab keeps typed name and steps to next visible editable row (skipping Locked & Hidden) without changing selection.
  await button(page, "Alpha Blur").click();
  await page.keyboard.press("Control+r");
  await expect(field).toBeFocused();
  await field.fill("Alpha Tab");
  await field.press("Tab");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Beta");
  await expect(page.locator('[data-row="alpha"]')).toHaveAttribute("aria-pressed", "true");
  await field.fill("Beta Tab");
  await field.press("Shift+Tab");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Alpha Tab");
  await field.press("Enter");
  await expect(button(page, "Alpha Tab")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Beta Tab")).toBeVisible();

  // 4. Mod+R opens Design tab from Components, unfolds folded parents, and scrolls row into view.
  await button(page, "Extra 24").click();
  await page.locator(".left-panel[data-open='true']").evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.getByRole("tab", { name: "Components", exact: true }).click();
  await page.keyboard.press("Control+r");
  await expect(page.getByRole("tab", { name: "Design", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Extra 24");
  await expect(field).toBeInViewport();
  await field.press("Enter");

  // 5. Multiple selected layers -> Mod+R does nothing.
  await button(page, "Alpha Tab").click();
  await button(page, "Beta Tab").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Control+r");
  await expect(field).toHaveCount(0);

  // 6. Locked & hidden rows ignore double-click; inspector Layer name field still works.
  await button(page, "Locked").dblclick();
  await expect(field).toHaveCount(0);
  await button(page, "Hidden").dblclick();
  await expect(field).toHaveCount(0);
  await button(page, "Alpha Tab").click();
  const inspectorName = page.getByLabel("Layer name", { exact: true });
  await inspectorName.fill("Inspector Name");
  await inspectorName.press("Enter");
  await expect(button(page, "Inspector Name")).toBeVisible();

  // 7. Read-only viewer mode cannot open inline rename via double-click or Mod+R.
  await open(page, [outer, alpha], "?mode=view");
  await button(page, "Alpha").dblclick();
  await page.keyboard.press("Control+r");
  await expect(page.getByLabel("Rename layer")).toHaveCount(0);
});
