import { Effect } from "effect";
import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const hug = { mode: "hug", min: null, max: null } as const;

const id = (name: string) => LayerId.make(name);

async function open(page: Page, layers: Sheet["layers"]) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "stacks.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Stacks", layers })),
  });
  await expect(page.locator("[data-id]").first()).toBeVisible();
}

async function savedLayers(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function boxOf(node: Locator) {
  const rect = await node.boundingBox();

  if (rect === null) throw new Error("Expected visible bounding box");

  return rect;
}

async function centerOf(node: Locator) {
  const rect = await boxOf(node);

  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

async function childIds(page: Page, parentId: string) {
  return page
    .locator(`[data-id="${parentId}"] > .contents > [data-id]`)
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-id")));
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

test("row and column hug stacks grow on canvas drops, preview slots without shifting siblings, undo, redo and reload", async ({
  page,
}, info) => {
  const row: Layer = {
    ...newLayer(id("row"), "Frame", { x: 200, y: 20, width: 220, height: 100 }),
    name: "Row",
    fill: "#f2eadb",
    widthSizing: hug,
    heightSizing: hug,
    layout: { direction: "row", gap: 12, padding: 16, align: "start", justify: "start" },
  };

  const a: Layer = {
    ...newLayer(id("a"), "Rectangle", { x: 0, y: 0, width: 80, height: 60 }, row.id),
    name: "A",
    fill: "#3a7ca5",
  };

  const b: Layer = {
    ...newLayer(id("b"), "Rectangle", { x: 0, y: 0, width: 80, height: 60 }, row.id),
    name: "B",
    fill: "#2f6690",
  };

  const col: Layer = {
    ...newLayer(id("col"), "Frame", { x: 200, y: 200, width: 140, height: 180 }),
    name: "Column",
    fill: "#e5ece9",
    widthSizing: hug,
    heightSizing: hug,
    layout: { direction: "column", gap: 10, padding: 16, align: "start", justify: "start" },
  };

  const c: Layer = {
    ...newLayer(id("c"), "Rectangle", { x: 0, y: 0, width: 80, height: 50 }, col.id),
    name: "C",
    fill: "#5b8e7d",
  };

  const d: Layer = {
    ...newLayer(id("d"), "Rectangle", { x: 0, y: 0, width: 80, height: 50 }, col.id),
    name: "D",
    fill: "#8cb369",
  };

  const loose1: Layer = {
    ...newLayer(id("loose1"), "Rectangle", { x: 20, y: 30, width: 64, height: 60 }),
    name: "Loose 1",
    fill: "#d95d39",
  };

  const loose2: Layer = {
    ...newLayer(id("loose2"), "Rectangle", { x: 20, y: 220, width: 80, height: 48 }),
    name: "Loose 2",
    fill: "#f0a202",
  };

  await open(page, [row, a, b, col, c, d, loose1, loose2]);

  const rowEl = page.locator('[data-id="row"]');
  const aEl = page.locator('[data-id="a"]');
  const bEl = page.locator('[data-id="b"]');
  const l1El = page.locator('[data-id="loose1"]');

  const rowBefore = await boxOf(rowEl);
  const aBefore = await boxOf(aEl);
  const bBefore = await boxOf(bEl);

  // Drop Loose 1 over the first half of B -> inserts between A and B.
  const start1 = await centerOf(l1El);
  const drop1 = { x: bBefore.x + 12, y: bBefore.y + bBefore.height / 2 };
  await page.mouse.move(start1.x, start1.y);
  await page.mouse.down();
  await page.mouse.move(drop1.x, drop1.y, { steps: 8 });
  await expect(rowEl).toHaveAttribute("data-drop-target", "true");
  await expect(bEl).toHaveAttribute("data-insertion", "row");
  // Existing siblings must not jump during drag; dragged layer stays under pointer.
  expect(await boxOf(aEl)).toEqual(aBefore);
  expect(await boxOf(bEl)).toEqual(bBefore);
  expect(
    Math.hypot((await centerOf(l1El)).x - drop1.x, (await centerOf(l1El)).y - drop1.y),
  ).toBeLessThan(2);
  await page.screenshot({ path: info.outputPath("stack-drop-preview.png") });
  await page.mouse.up();

  expect(await childIds(page, "row")).toEqual(["a", "loose1", "b"]);
  await expect(l1El).toHaveCSS("position", "relative");
  expect((await boxOf(rowEl)).width).toBeCloseTo(rowBefore.width + 64 + 12, 1);
  expect((await boxOf(bEl)).x).toBeCloseTo(bBefore.x + 64 + 12, 1);
  await page.screenshot({ path: info.outputPath("stack-drop-after.png") });

  // Column stack: drop Loose 2 over the upper half of C -> becomes first child and grows column height.
  const colEl = page.locator('[data-id="col"]');
  const cEl = page.locator('[data-id="c"]');
  const l2El = page.locator('[data-id="loose2"]');
  const colBefore = await boxOf(colEl);
  const cBefore = await boxOf(cEl);
  const start2 = await centerOf(l2El);
  await page.mouse.move(start2.x, start2.y);
  await page.mouse.down();
  await page.mouse.move(cBefore.x + cBefore.width / 2, cBefore.y + 10, { steps: 8 });
  await expect(colEl).toHaveAttribute("data-drop-target", "true");
  await expect(cEl).toHaveAttribute("data-insertion", "column");
  expect(await boxOf(cEl)).toEqual(cBefore);
  await page.mouse.up();

  expect(await childIds(page, "col")).toEqual(["loose2", "c", "d"]);
  expect((await boxOf(colEl)).height).toBeCloseTo(colBefore.height + 48 + 10, 1);

  // Single undo reverts column drop, second undo reverts row drop, redo + reload persists both.
  await button(page, "Undo").click();
  expect(await childIds(page, "col")).toEqual(["c", "d"]);
  expect(await childIds(page, "row")).toEqual(["a", "loose1", "b"]);
  await button(page, "Undo").click();
  expect(await childIds(page, "row")).toEqual(["a", "b"]);
  await button(page, "Redo").click();
  await button(page, "Redo").click();
  await page.reload();
  expect(await childIds(page, "row")).toEqual(["a", "loose1", "b"]);
  expect(await childIds(page, "col")).toEqual(["loose2", "c", "d"]);
});

test("wrapped stack, grid, 125% zoom and scrolled stack insert at the pointer slot", async ({
  page,
}) => {
  const wrap: Layer = {
    ...newLayer(id("wrap"), "Frame", { x: 140, y: 10, width: 220, height: 180 }),
    name: "Wrap",
    fill: "#f4ede4",
    layout: {
      direction: "row",
      gap: 10,
      padding: 15,
      align: "start",
      justify: "start",
      wrap: { enabled: true, gap: 10, align: "start" },
    },
  };

  const w1: Layer = {
    ...newLayer(id("w1"), "Rectangle", { x: 0, y: 0, width: 80, height: 50 }, wrap.id),
    name: "W1",
    fill: "#264653",
  };

  const w2: Layer = { ...w1, id: id("w2"), name: "W2", fill: "#2a9d8f" };
  const w3: Layer = { ...w1, id: id("w3"), name: "W3", fill: "#e9c46a" };
  const w4: Layer = { ...w1, id: id("w4"), name: "W4", fill: "#f4a261" };

  const grid: Layer = {
    ...newLayer(id("grid"), "Frame", { x: 400, y: 10, width: 220, height: 180 }),
    name: "Grid",
    fill: "#e8eef2",
    layout: {
      direction: "grid",
      gap: 10,
      padding: 15,
      align: "start",
      justify: "start",
      grid: { columns: "repeat(2, 85px)", rows: "60px 60px", rowGap: 10, autoFlow: "row" },
    },
  };

  const g1: Layer = {
    ...newLayer(id("g1"), "Rectangle", { x: 0, y: 0, width: 85, height: 60 }, grid.id),
    name: "G1",
    fill: "#577590",
  };

  const g2: Layer = { ...g1, id: id("g2"), name: "G2", fill: "#43aa8b" };

  const scroller: Layer = {
    ...newLayer(id("scroll"), "Frame", { x: 140, y: 230, width: 160, height: 140 }),
    name: "Scroll",
    fill: "#ece8f5",
    overflow: "scroll",
    layout: { direction: "column", gap: 10, padding: 12, align: "start", justify: "start" },
  };

  const s1: Layer = {
    ...newLayer(id("s1"), "Rectangle", { x: 0, y: 0, width: 120, height: 70 }, scroller.id),
    name: "S1",
    fill: "#6d597a",
  };

  const s2: Layer = { ...s1, id: id("s2"), name: "S2", fill: "#b56576" };
  const s3: Layer = { ...s1, id: id("s3"), name: "S3", fill: "#e56b6f" };

  const chipW: Layer = {
    ...newLayer(id("chipW"), "Rectangle", { x: 20, y: 20, width: 80, height: 50 }),
    name: "Chip W",
    fill: "#d62828",
  };

  const chipG: Layer = {
    ...newLayer(id("chipG"), "Rectangle", { x: 20, y: 100, width: 85, height: 60 }),
    name: "Chip G",
    fill: "#f77f00",
  };

  const chipS: Layer = {
    ...newLayer(id("chipS"), "Rectangle", { x: 20, y: 260, width: 120, height: 50 }),
    name: "Chip S",
    fill: "#003049",
  };

  await open(page, [wrap, w1, w2, w3, w4, grid, g1, g2, scroller, s1, s2, s3, chipW, chipG, chipS]);
  await zoomBy(page, 1.25);

  // Wrapped row: drop Chip W on the first half of W4 (second line, second column) -> between W3 and W4.
  const w4Box = await boxOf(page.locator('[data-id="w4"]'));
  const startW = await centerOf(page.locator('[data-id="chipW"]'));
  await page.mouse.move(startW.x, startW.y);
  await page.mouse.down();
  await page.mouse.move(w4Box.x + 10, w4Box.y + w4Box.height / 2, { steps: 8 });
  await page.mouse.up();
  expect(await childIds(page, "wrap")).toEqual(["w1", "w2", "w3", "chipW", "w4"]);

  // Grid: drop Chip G onto G2 -> inserts before G2.
  const g2Center = await centerOf(page.locator('[data-id="g2"]'));
  const startG = await centerOf(page.locator('[data-id="chipG"]'));
  await page.mouse.move(startG.x, startG.y);
  await page.mouse.down();
  await page.mouse.move(g2Center.x, g2Center.y, { steps: 8 });
  await page.mouse.up();
  expect(await childIds(page, "grid")).toEqual(["g1", "chipG", "g2"]);

  // Scrolled column stack: scroll down so S3 is visible, then drop Chip S onto upper half of S3.
  await page.locator('[data-id="scroll"] > .contents').evaluate((el) => {
    el.scrollTop = 100;
  });
  const s3Box = await boxOf(page.locator('[data-id="s3"]'));
  const startS = await centerOf(page.locator('[data-id="chipS"]'));
  await page.mouse.move(startS.x, startS.y);
  await page.mouse.down();
  await page.mouse.move(s3Box.x + s3Box.width / 2, s3Box.y + 10, { steps: 8 });
  await page.mouse.up();
  expect(await childIds(page, "scroll")).toEqual(["s1", "s2", "chipS", "s3"]);
});

test("multi-layer order, stack-to-stack flow, absolute child preservation, detaching and Alt copy", async ({
  page,
}) => {
  const stackA: Layer = {
    ...newLayer(id("stackA"), "Frame", { x: 20, y: 20, width: 220, height: 140 }),
    name: "Stack A",
    fill: "#f1ede4",
    layout: { direction: "row", gap: 10, padding: 14, align: "start", justify: "start" },
  };

  const flowA: Layer = {
    ...newLayer(id("flowA"), "Rectangle", { x: 0, y: 0, width: 64, height: 50 }, stackA.id),
    name: "Flow A",
    fill: "#3d5a80",
  };

  const absA: Layer = {
    ...newLayer(id("absA"), "Rectangle", { x: 130, y: 74, width: 52, height: 42 }, stackA.id),
    name: "Abs A",
    fill: "#ee6c4d",
    pins: { horizontal: "start", vertical: "start" },
  };

  const stackB: Layer = {
    ...newLayer(id("stackB"), "Frame", { x: 290, y: 20, width: 320, height: 180 }),
    name: "Stack B",
    fill: "#e6eef2",
    layout: { direction: "row", gap: 10, padding: 14, align: "start", justify: "start" },
  };

  const b1: Layer = {
    ...newLayer(id("b1"), "Rectangle", { x: 0, y: 0, width: 64, height: 50 }, stackB.id),
    name: "B1",
    fill: "#2a9d8f",
  };

  const b2: Layer = { ...b1, id: id("b2"), name: "B2", fill: "#264653" };

  const first: Layer = {
    ...newLayer(id("first"), "Rectangle", { x: 20, y: 210, width: 60, height: 50 }),
    name: "First",
    fill: "#e76f51",
  };

  const second: Layer = {
    ...newLayer(id("second"), "Rectangle", { x: 100, y: 210, width: 60, height: 50 }),
    name: "Second",
    fill: "#f4a261",
  };

  await open(page, [stackA, flowA, absA, stackB, b1, b2, first, second]);

  // 1. Flow child from Stack A -> Stack B joins flow before B2.
  const b2Box = await boxOf(page.locator('[data-id="b2"]'));
  const flowStart = await centerOf(page.locator('[data-id="flowA"]'));
  await page.mouse.move(flowStart.x, flowStart.y);
  await page.mouse.down();
  await page.mouse.move(b2Box.x + 10, b2Box.y + b2Box.height / 2, { steps: 8 });
  await page.mouse.up();
  expect(await childIds(page, "stackB")).toEqual(["b1", "flowA", "b2"]);
  await expect(page.locator('[data-id="flowA"]')).toHaveCSS("position", "relative");

  // 2. Absolute child inside Stack A -> Stack B stays absolute at the drop screen position.
  const stackBBox = await boxOf(page.locator('[data-id="stackB"]'));
  const absStart = await centerOf(page.locator('[data-id="absA"]'));
  const absDrop = { x: stackBBox.x + 250, y: stackBBox.y + 130 };
  await page.mouse.move(absStart.x, absStart.y);
  await page.mouse.down();
  await page.mouse.move(absDrop.x, absDrop.y, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('[data-id="stackB"] [data-id="absA"]')).toHaveCount(1);
  await expect(page.locator('[data-id="absA"]')).toHaveCSS("position", "absolute");
  const absAfter = await centerOf(page.locator('[data-id="absA"]'));
  expect(Math.hypot(absAfter.x - absDrop.x, absAfter.y - absDrop.y)).toBeLessThan(2);

  // 3. Alt+drag copy of First into Stack B before B1 creates a flow copy, leaving First outside.
  const b1Box = await boxOf(page.locator('[data-id="b1"]'));
  const firstStart = await centerOf(page.locator('[data-id="first"]'));
  await page.keyboard.down("Alt");
  await page.mouse.move(firstStart.x, firstStart.y);
  await page.mouse.down();
  await page.mouse.move(b1Box.x + 10, b1Box.y + b1Box.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Alt");

  const afterCopy = await savedLayers(page);
  const stackBChildren = afterCopy.filter((item) => item.parent === stackB.id && item.pins == null);
  expect(stackBChildren.map((item) => item.name)).toEqual(["First", "B1", "Flow A", "B2"]);
  expect(afterCopy.find((item) => item.id === first.id)?.parent).toBeNull();
  await button(page, "Undo").click();
  expect(await childIds(page, "stackB")).toEqual(["b1", "flowA", "b2", "absA"]);

  // 4. Two selected layers grabbed by Second land in layer order [first, second] before B1.
  await page.locator('[data-id="first"]').click();
  await page.locator('[data-id="second"]').click({ modifiers: ["Shift"] });
  const b1Now = await boxOf(page.locator('[data-id="b1"]'));
  const secondStart = await centerOf(page.locator('[data-id="second"]'));
  await page.mouse.move(secondStart.x, secondStart.y);
  await page.mouse.down();
  await page.mouse.move(b1Now.x + 10, b1Now.y + b1Now.height / 2, { steps: 8 });
  await page.mouse.up();
  expect(await childIds(page, "stackB")).toEqual(["first", "second", "b1", "flowA", "b2", "absA"]);

  // 5. Drag Flow A out of Stack B onto empty canvas -> lands where dropped.
  const flowNow = await centerOf(page.locator('[data-id="flowA"]'));
  const outDrop = { x: stackBBox.x + 120, y: stackBBox.y + 260 };
  await page.mouse.move(flowNow.x, flowNow.y);
  await page.mouse.down();
  await page.mouse.move(outDrop.x, outDrop.y, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.camera > [data-id="flowA"]')).toHaveCount(1);
  const outAfter = await centerOf(page.locator('[data-id="flowA"]'));
  expect(Math.hypot(outAfter.x - outDrop.x, outAfter.y - outDrop.y)).toBeLessThan(2);
});

test("a drag inside a stack moves a mixed selection without pulling the loose layer in", async ({
  page,
}) => {
  const stack: Layer = {
    ...newLayer(id("stack"), "Frame", { x: 200, y: 20, width: 300, height: 220 }),
    name: "Stack",
    fill: "#f2eadb",
    layout: { direction: "row", gap: 12, padding: 16, align: "start", justify: "start" },
  };

  const flow: Layer = {
    ...newLayer(id("flow"), "Rectangle", { x: 0, y: 0, width: 80, height: 60 }, stack.id),
    name: "Flow",
    fill: "#3a7ca5",
  };

  const badge: Layer = {
    ...newLayer(id("badge"), "Rectangle", { x: 150, y: 120, width: 60, height: 50 }, stack.id),
    name: "Badge",
    fill: "#d95d39",
    pins: { horizontal: "start", vertical: "start" },
  };

  const loose: Layer = {
    ...newLayer(id("loose"), "Rectangle", { x: 40, y: 270, width: 70, height: 50 }),
    name: "Loose",
    fill: "#5b8e7d",
  };

  const layers = [stack, flow, badge, loose];
  await open(page, layers);
  await page.locator('[data-id="loose"]').click();
  await page.locator('[data-id="badge"]').click({ modifiers: ["Shift"] });
  const start = await centerOf(page.locator('[data-id="badge"]'));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // Control turns snapping off, so the distance is exact.
  await page.keyboard.down("Control");
  await page.mouse.move(start.x + 8, start.y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Control");

  expect(await savedLayers(page)).toEqual([stack, flow, { ...badge, x: 158 }, { ...loose, x: 48 }]);
  await button(page, "Undo").click();
  expect(await savedLayers(page)).toEqual(layers);
});

test("Alt-dragging a stack child with a loose layer selected copies only the child, into its slot", async ({
  page,
}, info) => {
  const loose: Layer = {
    ...newLayer(id("loose"), "Rectangle", { x: 20, y: 200, width: 70, height: 50 }),
    name: "Loose",
    fill: "#5b8e7d",
  };

  const stack: Layer = {
    ...newLayer(id("stack"), "Frame", { x: 120, y: 20, width: 460, height: 110 }),
    name: "Stack",
    fill: "#f2eadb",
    layout: { direction: "row", gap: 12, padding: 16, align: "start", justify: "start" },
  };

  const a: Layer = {
    ...newLayer(id("a"), "Rectangle", { x: 0, y: 0, width: 80, height: 60 }, stack.id),
    name: "A",
    fill: "#3a7ca5",
  };

  const b: Layer = { ...a, id: id("b"), name: "B", fill: "#2f6690" };
  const c: Layer = { ...a, id: id("c"), name: "C", fill: "#d95d39" };
  await open(page, [loose, stack, a, b, c]);
  await page.locator('[data-id="loose"]').click();
  await page.locator('[data-id="c"]').click({ modifiers: ["Shift"] });
  const start = await centerOf(page.locator('[data-id="c"]'));
  const target = await boxOf(page.locator('[data-id="a"]'));
  await page.keyboard.down("Alt");
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(target.x + 10, start.y, { steps: 8 });
  await page.screenshot({ path: info.outputPath("stack-slot-copy.png") });
  await page.mouse.up();
  await page.keyboard.up("Alt");

  const after = await savedLayers(page);
  expect(after.map((layer) => layer.name)).toEqual(["Loose", "Stack", "C", "A", "B", "C"]);
  expect(after[5]?.id).toBe("c");
  await expect(page.locator(`[data-row="${String(after[2]?.id)}"]`)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator('[data-row][aria-pressed="true"]')).toHaveCount(1);
  await button(page, "Undo").click();
  expect(await savedLayers(page)).toEqual([loose, stack, a, b, c]);
});

test("a drop in the gap between grid cells lands between them", async ({ page }) => {
  const grid: Layer = {
    ...newLayer(id("grid"), "Frame", { x: 200, y: 10, width: 230, height: 270 }),
    name: "Grid",
    fill: "#e8eef2",
    layout: {
      direction: "grid",
      gap: 30,
      padding: 15,
      align: "start",
      justify: "start",
      grid: { columns: "85px 85px", rows: "60px 60px 60px", rowGap: 30, autoFlow: "row" },
    },
  };

  const g1: Layer = {
    ...newLayer(id("g1"), "Rectangle", { x: 0, y: 0, width: 85, height: 60 }, grid.id),
    name: "G1",
    fill: "#577590",
  };

  const g2: Layer = { ...g1, id: id("g2"), name: "G2", fill: "#43aa8b" };
  const g3: Layer = { ...g1, id: id("g3"), name: "G3", fill: "#90be6d" };

  const beside: Layer = {
    ...newLayer(id("beside"), "Rectangle", { x: 20, y: 20, width: 85, height: 60 }),
    name: "Beside",
    fill: "#f3722c",
  };

  const above: Layer = { ...beside, id: id("above"), name: "Above", y: 120, fill: "#f94144" };
  await open(page, [grid, g1, g2, g3, beside, above]);

  const drop = async (name: string, to: { readonly x: number; readonly y: number }) => {
    const start = await centerOf(page.locator(`[data-id="${name}"]`));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
  };

  const first = await boxOf(page.locator('[data-id="g1"]'));
  await drop("beside", { x: first.x + first.width + 15, y: first.y + 30 });
  expect(await childIds(page, "grid")).toEqual(["g1", "beside", "g2", "g3"]);
  // The gap under the first column is above G2, which has moved to the second row.
  await drop("above", { x: first.x + 40, y: first.y + first.height + 15 });
  expect(await childIds(page, "grid")).toEqual(["g1", "beside", "above", "g2", "g3"]);
});
