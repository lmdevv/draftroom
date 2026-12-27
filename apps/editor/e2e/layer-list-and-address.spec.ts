import { Effect, Redacted, Schema } from "effect";
import {
  activePage,
  ComponentId,
  fromSheet,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  RoomId,
  setLayoutDirection,
  type DesignFile,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createE2eDb } from "./collab-fixture.ts";

const CreatedRoomSchema = Schema.Struct({
  roomId: RoomId,
  sessionToken: Schema.NonEmptyString,
});

const decodeCreatedRoom = Schema.decodeUnknownSync(CreatedRoomSchema);

const id = (name: string) => LayerId.make(name);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

function rowOf(page: Page, layerId: string) {
  return page.locator(".row").filter({ has: page.locator(`[data-row="${layerId}"]`) });
}

async function openSheet(page: Page, sheet: Sheet | DesignFile, name = "fixture.json") {
  await page.goto("/");
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(page.locator("[data-row]").first()).toBeVisible();
}

async function savedLayers(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function boxOf(locator: Locator) {
  const rect = await locator.boundingBox();

  if (rect === null) throw new Error("Expected visible element");

  return rect;
}

async function centerOf(locator: Locator) {
  const rect = await boxOf(locator);

  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

test("absolute stack children show corner brackets around the usual layer icon across stacks, instances, and rooms", async ({
  browser,
}, info) => {
  const rowStack: Layer = {
    ...newLayer(id("row-stack"), "Frame", { x: 20, y: 20, width: 220, height: 120 }),
    name: "Row Stack",
    fill: "#f1ede4",
    layout: { direction: "row", gap: 10, padding: 12, align: "start", justify: "start" },
  };

  const rowFlow: Layer = {
    ...newLayer(id("row-flow"), "Rectangle", { x: 0, y: 0, width: 50, height: 40 }, rowStack.id),
    name: "Row Flow",
    fill: "#3a7ca5",
  };

  const rowAbs: Layer = {
    ...newLayer(id("row-abs"), "Ellipse", { x: 120, y: 40, width: 44, height: 44 }, rowStack.id),
    name: "Row Abs",
    fill: "#d95d39",
    pins: { horizontal: "start", vertical: "start" },
  };

  const colStack: Layer = {
    ...newLayer(id("col-stack"), "Frame", { x: 260, y: 20, width: 180, height: 140 }),
    name: "Col Stack",
    fill: "#e8eef2",
    layout: { direction: "column", gap: 8, padding: 12, align: "start", justify: "start" },
  };

  const colAbs: Layer = {
    ...newLayer(id("col-abs"), "Text", { x: 80, y: 70, width: 70, height: 24 }, colStack.id),
    name: "Col Abs",
    text: "Note",
    pins: { horizontal: "start", vertical: "start" },
  };

  const gridStack: Layer = {
    ...newLayer(id("grid-stack"), "Frame", { x: 460, y: 20, width: 200, height: 140 }),
    name: "Grid Stack",
    fill: "#eef2e8",
    layout: setLayoutDirection(
      { direction: "free", gap: 8, padding: 12, align: "start", justify: "start" },
      "grid",
    ),
  };

  const gridAbs: Layer = {
    ...newLayer(id("grid-abs"), "Rectangle", { x: 90, y: 60, width: 48, height: 36 }, gridStack.id),
    name: "Grid Abs",
    fill: "#2a9d8f",
    pins: { horizontal: "start", vertical: "start" },
  };

  const freeFrame: Layer = {
    ...newLayer(id("free-frame"), "Frame", { x: 20, y: 180, width: 180, height: 110 }),
    name: "Free Frame",
    fill: "#f5eff7",
  };

  const freePinned: Layer = {
    ...newLayer(
      id("free-pinned"),
      "Rectangle",
      { x: 20, y: 20, width: 50, height: 40 },
      freeFrame.id,
    ),
    name: "Free Pinned",
    fill: "#7c3aed",
    pins: { horizontal: "end", vertical: "start" },
  };

  const compId = ComponentId.make("chip-component");

  const mainComp: Layer = {
    ...newLayer(id("main-comp"), "Frame", { x: 240, y: 180, width: 180, height: 100 }),
    name: "Chip Main",
    componentId: compId,
    fill: "#f8efe4",
    layout: { direction: "row", gap: 8, padding: 12, align: "start", justify: "start" },
  };

  const mainBadge: Layer = {
    ...newLayer(id("main-badge"), "Rectangle", { x: 0, y: 0, width: 40, height: 32 }, mainComp.id),
    name: "Main Badge",
    fill: "#e76f51",
  };

  const instComp: Layer = {
    ...newLayer(id("inst-comp"), "Frame", { x: 10, y: 50, width: 120, height: 60 }, rowStack.id),
    name: "Chip Instance",
    instanceOf: compId,
    fill: "#f8efe4",
    layout: { direction: "row", gap: 8, padding: 12, align: "start", justify: "start" },
  };

  const instBadge: Layer = {
    ...newLayer(id("inst-badge"), "Rectangle", { x: 0, y: 0, width: 40, height: 32 }, instComp.id),
    name: "Main Badge",
    sourceNodeId: mainBadge.id,
    fill: "#e76f51",
  };

  const fixture: Sheet = {
    version: 1,
    name: "Absolute Marks",
    layers: [
      rowStack,
      rowFlow,
      rowAbs,
      instComp,
      instBadge,
      colStack,
      colAbs,
      gridStack,
      gridAbs,
      freeFrame,
      freePinned,
      mainComp,
      mainBadge,
    ],
  };

  const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
  const page = await context.newPage();

  try {
    await openSheet(page, fixture, "absolute-marks.json");

    // Row, Column, and Grid absolute children show the corner-bracket mark with tooltip + accessible name.
    await Promise.all(
      (
        [
          ["row-abs", "Row Abs"],
          ["col-abs", "Col Abs"],
          ["grid-abs", "Grid Abs"],
        ] as const
      ).flatMap(([rowId, name]) => {
        const btn = button(page, name);

        return [
          expect(btn).toBeVisible(),
          expect(btn.getByTitle("Absolute position")).toBeVisible(),
          expect(btn.getByRole("img", { name: "Absolute position", exact: true })).toBeVisible(),
          expect(page.locator(`[data-row="${rowId}"] .absolute-brackets`)).toBeVisible(),
        ];
      }),
    );

    // Flow child and freeform pinned child do NOT show the mark.
    await expect(button(page, "Row Flow").getByTitle("Absolute position")).toHaveCount(0);
    await expect(button(page, "Free Pinned").getByTitle("Absolute position")).toHaveCount(0);
    await expect(
      button(page, "Free Pinned").getByRole("img", { name: "Absolute position" }),
    ).toHaveCount(0);

    // Icon size and row height stay identical between flow and absolute siblings.
    const flowRowBox = await boxOf(rowOf(page, "row-flow"));
    const absRowBox = await boxOf(rowOf(page, "row-abs"));
    expect(absRowBox.height).toBe(flowRowBox.height);

    const flowIconBox = await boxOf(page.locator('[data-row="row-flow"] > svg'));

    const absIconBox = await boxOf(
      page.locator('[data-row="row-abs"] .layer-icon-absolute > svg').first(),
    );

    expect(absIconBox.width).toBeCloseTo(flowIconBox.width, 1);
    expect(absIconBox.height).toBeCloseTo(flowIconBox.height, 1);

    // Toggling Position on an instance inside a stack updates its mark at once.
    await button(page, "Chip Instance").click();
    await expect(button(page, "Chip Instance").getByTitle("Absolute position")).toHaveCount(0);
    await page.getByLabel("Position", { exact: true }).selectOption("absolute");
    await expect(
      button(page, "Chip Instance").getByRole("img", { name: "Absolute position", exact: true }),
    ).toBeVisible();

    // Toggling Position on a child inside a main component propagates to the instance child at once.
    await page.locator('[data-row="main-badge"]').click();
    await page.getByLabel("Position", { exact: true }).selectOption("absolute");
    await expect(
      page.locator('[data-row="inst-badge"]').getByRole("img", { name: "Absolute position" }),
    ).toBeVisible();

    await page.screenshot({ path: info.outputPath("absolute-marks-1484x1066.png") });

    await page.setViewportSize({ width: 780, height: 700 });
    await page.screenshot({ path: info.outputPath("absolute-marks-narrow.png") });
  } finally {
    await context.close();
  }

  // Room sync: toggling Absolute in one tab updates the corner-bracket mark in the peer's layer list at once.
  const { dbPath, remove } = await createE2eDb();
  let server: CollabServer | undefined;

  try {
    const activeServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
    server = activeServer;

    const room = await activeServer.createRoom({
      design: fromSheet({
        version: 1,
        name: "Room Absolute",
        layers: [rowStack, rowFlow],
      }),
    });

    const token = Redacted.value(room.editorToken);

    const roomUrl = (name: string) =>
      "/#" +
      new URLSearchParams({
        room: room.roomId,
        token,
        server: activeServer.wsUrl,
        name,
      }).toString();

    const [ctxA, ctxB] = await Promise.all([browser.newContext(), browser.newContext()]);
    const [pageA, pageB] = await Promise.all([ctxA.newPage(), ctxB.newPage()]);

    try {
      await Promise.all([pageA.goto(roomUrl("Alice")), pageB.goto(roomUrl("Bob"))]);
      await expect(pageA.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
      await expect(pageB.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

      await expect(button(pageB, "Row Flow").getByTitle("Absolute position")).toHaveCount(0);
      await button(pageA, "Row Flow").click();
      await pageA.getByLabel("Position", { exact: true }).selectOption("absolute");

      await expect(
        button(pageB, "Row Flow").getByRole("img", { name: "Absolute position", exact: true }),
      ).toBeVisible({ timeout: 10_000 });

      await pageA.getByLabel("Position", { exact: true }).selectOption("flow");
      await expect(button(pageB, "Row Flow").getByTitle("Absolute position")).toHaveCount(0, {
        timeout: 10_000,
      });
    } finally {
      await Promise.all([ctxA.close(), ctxB.close()]);
    }
  } finally {
    if (server !== undefined) await server.close();
    await remove();
  }
});

test("long names scroll sideways on canvas and keyboard selection, stay still on scroll/drag, and work with 5,000 virtualized layers", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1484, height: 1066 });

  const deepLayers: Layer[] = [];
  let parent: LayerId | null = null;

  for (let depth = 0; depth < 14; depth += 1) {
    const layerId = id("nest-" + String(depth));
    deepLayers.push({
      ...newLayer(
        layerId,
        "Frame",
        {
          x: depth === 0 ? 40 : 12,
          y: depth === 0 ? 40 : 12,
          width: 440 - depth * 20,
          height: 360 - depth * 18,
        },
        parent,
      ),
      name: depth === 0 ? "Root Shell" : "Level " + String(depth),
      fill: depth % 2 === 0 ? "#f2efe9" : "#e5ecf2",
    });
    parent = layerId;
  }

  const deepLong: Layer = {
    ...newLayer(id("deep-long"), "Rectangle", { x: 10, y: 10, width: 70, height: 40 }, parent),
    name: "DeeplyNestedPrimaryCallToActionButtonHeaderLabel",
    fill: "#d95d39",
  };

  const deepSibling: Layer = {
    ...newLayer(id("deep-sib"), "Rectangle", { x: 90, y: 10, width: 50, height: 40 }, parent),
    name: "Deep Tag",
    fill: "#2a9d8f",
  };

  const shallow: Layer = {
    ...newLayer(id("shallow"), "Rectangle", { x: 520, y: 40, width: 90, height: 70 }),
    name: "Shallow Box",
    fill: "#3a7ca5",
  };

  await openSheet(page, {
    version: 1,
    name: "Deep Names",
    layers: [...deepLayers, deepLong, deepSibling, shallow],
  });

  const designPanel = page.locator("#left-panel-design");
  const deepLabel = page.locator('[data-row="deep-long"] .layer-label');

  // Deep row's name has full readable width rather than collapsing to 0 px.
  const initialMetrics = await designPanel.evaluate((panel) => {
    const label = panel.querySelector<HTMLElement>('[data-row="deep-long"] .layer-label');

    return {
      scrollWidth: panel.scrollWidth,
      clientWidth: panel.clientWidth,
      scrollLeft: panel.scrollLeft,
      labelWidth: label?.getBoundingClientRect().width ?? 0,
    };
  });

  expect(initialMetrics.scrollWidth).toBeGreaterThan(initialMetrics.clientWidth);
  expect(initialMetrics.labelWidth).toBeGreaterThan(180);
  expect(initialMetrics.scrollLeft).toBe(0);

  // Selecting the deeply nested layer on the canvas (deep-click with Ctrl) scrolls sideways to reveal the start of its name.
  const deepTarget = await centerOf(page.locator('[data-id="deep-long"]'));
  await page.keyboard.down("Control");
  await page.mouse.click(deepTarget.x, deepTarget.y);
  await page.keyboard.up("Control");
  await expect(page.locator('[data-row="deep-long"]')).toHaveAttribute("aria-pressed", "true");

  const afterCanvasReveal = await designPanel.evaluate((panel) => {
    const pRect = panel.getBoundingClientRect();

    const lRect = panel
      .querySelector<HTMLElement>('[data-row="deep-long"] .layer-label')
      ?.getBoundingClientRect();

    const barRect = panel.querySelector<HTMLElement>(".layers-bar")?.getBoundingClientRect();

    return {
      scrollLeft: panel.scrollLeft,
      labelLeftOffset: lRect ? lRect.left - pRect.left : -1,
      visibleNameWidth: lRect
        ? Math.min(lRect.right, pRect.right) - Math.max(lRect.left, pRect.left)
        : 0,
      barLeftOffset: barRect ? barRect.left - pRect.left : -1,
    };
  });

  expect(afterCanvasReveal.scrollLeft).toBeGreaterThan(100);
  expect(afterCanvasReveal.labelLeftOffset).toBeGreaterThanOrEqual(0);
  expect(afterCanvasReveal.labelLeftOffset).toBeLessThan(30);
  expect(afterCanvasReveal.visibleNameWidth).toBeGreaterThan(150);
  // Layers bar stays pinned horizontally instead of scrolling off-screen.
  expect(afterCanvasReveal.barLeftOffset).toBeGreaterThanOrEqual(-1);
  expect(afterCanvasReveal.barLeftOffset).toBeLessThan(20);

  await page.screenshot({ path: info.outputPath("deep-name-revealed-1484x1066.png") });
  await page.setViewportSize({ width: 780, height: 700 });
  // Trigger reveal at the narrow viewport too so the narrow screenshot shows both vertical and horizontal reveal.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await page.screenshot({ path: info.outputPath("deep-name-revealed-narrow.png") });
  await page.setViewportSize({ width: 1484, height: 1066 });
  // Re-select deep-long cleanly for the Tab-to-sibling assertion below.
  await page.keyboard.down("Control");
  await page.mouse.click(deepTarget.x, deepTarget.y);
  await page.keyboard.up("Control");
  await expect(page.locator('[data-row="deep-long"]')).toHaveAttribute("aria-pressed", "true");

  // Selecting a sibling whose name is ALREADY visible horizontally does NOT move scrollLeft.
  const scrollBeforeSibling = await designPanel.evaluate((el) => el.scrollLeft);
  await page.keyboard.press("Tab");
  await expect(page.locator('[data-row="deep-sib"]')).toHaveAttribute("aria-pressed", "true");
  expect(await designPanel.evaluate((el) => el.scrollLeft)).toBe(scrollBeforeSibling);

  // Selecting a shallow layer on the canvas scrolls back left so its name is visible.
  const shallowTarget = await centerOf(page.locator('[data-id="shallow"]'));
  await page.mouse.click(shallowTarget.x, shallowTarget.y);
  await expect(page.locator('[data-row="shallow"]')).toHaveAttribute("aria-pressed", "true");
  expect(await designPanel.evaluate((el) => el.scrollLeft)).toBe(0);

  // Selecting the deep layer by keyboard from a folded branch opens it and scrolls sideways.
  await page.keyboard.press("Alt+l");
  await expect(deepLabel).toHaveCount(0);
  await page.keyboard.down("Control");
  await page.mouse.click(deepTarget.x, deepTarget.y);
  await page.keyboard.up("Control");
  await expect(deepLabel).toBeVisible();
  expect(await designPanel.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);

  // Manually scrolling the list sideways stays put and never fights the user.
  await designPanel.evaluate((el) => {
    el.scrollLeft = 40;
  });
  await page.waitForTimeout(100);
  expect(await designPanel.evaluate((el) => el.scrollLeft)).toBe(40);

  // Dragging a row in the layer list does not cause horizontal scroll jumps.
  const sibBtn = page.locator('[data-row="deep-sib"]');
  const sibBox = await boxOf(sibBtn);
  await page.mouse.move(sibBox.x + 12, sibBox.y + sibBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sibBox.x + 12, sibBox.y - 20, { steps: 4 });
  expect(await designPanel.evaluate((el) => el.scrollLeft)).toBe(40);
  await page.mouse.up();
  expect(await designPanel.evaluate((el) => el.scrollLeft)).toBe(40);

  // 5,000 layers: virtualized DOM count stays small while vertical + horizontal reveal work on a deep distant layer.
  const bigLayers: Layer[] = [];

  for (let i = 0; i < 4985; i += 1) {
    bigLayers.push({
      ...newLayer(id("bulk-" + String(i)), "Rectangle", {
        x: (i % 50) * 30,
        y: Math.floor(i / 50) * 30,
        width: 20,
        height: 20,
      }),
      name: "Item " + String(i),
      fill: "#cbd5e1",
    });
  }

  let bigParent: LayerId | null = null;

  for (let depth = 0; depth < 14; depth += 1) {
    const lid = id("big-nest-" + String(depth));
    bigLayers.push({
      ...newLayer(
        lid,
        "Frame",
        {
          x: depth === 0 ? 1800 : 8,
          y: depth === 0 ? 40 : 8,
          width: 320 - depth * 12,
          height: 220 - depth * 10,
        },
        bigParent,
      ),
      name: "Big Depth " + String(depth),
      fill: "#f1f5f9",
    });
    bigParent = lid;
  }

  const target5k: Layer = {
    ...newLayer(id("big-target"), "Rectangle", { x: 8, y: 8, width: 60, height: 36 }, bigParent),
    name: "FiveThousandthDeeplyNestedTargetLayerName",
    fill: "#e11d48",
  };

  bigLayers.push(target5k);

  await openSheet(page, { version: 1, name: "Five Thousand", layers: bigLayers }, "5000.json");

  await expect(page.locator('.layer-tree[data-virtualized="true"]')).toBeVisible();
  const mountedCount = await page.locator("[data-row]").count();
  expect(mountedCount).toBeLessThan(100);
  expect(mountedCount).toBeGreaterThan(10);

  // Select the 5,000th deep layer via deep-link hash change (same selection reveal path as canvas/keyboard).
  const currentParams = new URLSearchParams(
    await page.evaluate(() => window.location.hash.slice(1)),
  );

  currentParams.set("node", target5k.id);
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, "#" + currentParams.toString());

  await expect(page.locator('[data-row="big-target"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-row="big-target"] .layer-label')).toBeVisible();

  const metrics5k = await designPanel.evaluate((panel) => {
    const pRect = panel.getBoundingClientRect();

    const lRect = panel
      .querySelector<HTMLElement>('[data-row="big-target"] .layer-label')
      ?.getBoundingClientRect();

    return {
      scrollTop: panel.scrollTop,
      scrollLeft: panel.scrollLeft,
      mounted: panel.querySelectorAll("[data-row]").length,
      labelInViewX: lRect !== undefined && lRect.left >= pRect.left - 1 && lRect.left < pRect.right,
      labelInViewY:
        lRect !== undefined && lRect.top >= pRect.top - 1 && lRect.bottom <= pRect.bottom + 1,
    };
  });

  expect(metrics5k.scrollTop).toBeGreaterThan(100_000);
  expect(metrics5k.scrollLeft).toBeGreaterThan(100);
  expect(metrics5k.mounted).toBeLessThan(100);
  expect(metrics5k.labelInViewX).toBe(true);
  expect(metrics5k.labelInViewY).toBe(true);
});

test("holding Space while dragging keeps parent across frames, stacks, flow children, and multi-selection without panning or scrolling", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1484, height: 1066 });

  const alpha: Layer = {
    ...newLayer(id("alpha"), "Rectangle", { x: 20, y: 20, width: 60, height: 50 }),
    name: "Alpha",
    fill: "#d95d39",
  };

  const beta: Layer = {
    ...newLayer(id("beta"), "Rectangle", { x: 96, y: 20, width: 60, height: 50 }),
    name: "Beta",
    fill: "#2a9d8f",
  };

  const rowStack: Layer = {
    ...newLayer(id("row-stack"), "Frame", { x: 220, y: 20, width: 280, height: 120 }),
    name: "Row Stack",
    fill: "#f1ede4",
    layout: { direction: "row", gap: 10, padding: 14, align: "start", justify: "start" },
  };

  const flow1: Layer = {
    ...newLayer(id("flow-1"), "Rectangle", { x: 0, y: 0, width: 60, height: 50 }, rowStack.id),
    name: "Flow 1",
    fill: "#3a7ca5",
  };

  const flow2: Layer = {
    ...newLayer(id("flow-2"), "Rectangle", { x: 0, y: 0, width: 60, height: 50 }, rowStack.id),
    name: "Flow 2",
    fill: "#2f6690",
  };

  const colStack: Layer = {
    ...newLayer(id("col-stack"), "Frame", { x: 540, y: 20, width: 200, height: 160 }),
    name: "Col Stack",
    fill: "#e8eef2",
    layout: { direction: "column", gap: 10, padding: 14, align: "start", justify: "start" },
  };

  const col1: Layer = {
    ...newLayer(id("col-1"), "Rectangle", { x: 0, y: 0, width: 80, height: 40 }, colStack.id),
    name: "Col 1",
    fill: "#6d597a",
  };

  const freeBox: Layer = {
    ...newLayer(id("free-box"), "Frame", { x: 20, y: 200, width: 180, height: 140 }),
    name: "Free Box",
    fill: "#f5eff7",
  };

  const inside: Layer = {
    ...newLayer(id("inside"), "Rectangle", { x: 20, y: 20, width: 50, height: 40 }, freeBox.id),
    name: "Inside",
    fill: "#e76f51",
  };

  await openSheet(page, {
    version: 1,
    name: "Space Drag",
    layers: [alpha, beta, rowStack, flow1, flow2, colStack, col1, freeBox, inside],
  });

  const stage = page.getByTestId("canvas");

  const cameraTransform = () =>
    page.locator(".camera").evaluate((el) => getComputedStyle(el).transform);

  const initialCamera = await cameraTransform();

  // 1. Multi-selection dragged over a stack: Space hides drop highlight & insertion line, keeps parent null, does not pan/scroll, 1 undo step.
  await page.locator('[data-id="alpha"]').click();
  await page.locator('[data-id="beta"]').click({ modifiers: ["Shift"] });

  const startAlpha = await centerOf(page.locator('[data-id="alpha"]'));
  const stackCenter = await centerOf(page.locator('[data-id="row-stack"]'));

  await page.mouse.move(startAlpha.x, startAlpha.y);
  await page.mouse.down();
  await page.mouse.move(stackCenter.x, stackCenter.y, { steps: 8 });
  await expect(page.locator('[data-id="row-stack"]')).toHaveAttribute("data-drop-target", "true");

  await page.keyboard.down("Space");
  await expect(page.locator('[data-id="row-stack"]')).not.toHaveAttribute(
    "data-drop-target",
    "true",
  );
  await expect(stage).not.toHaveAttribute("data-navigation", "pan");

  // Drag further while holding Space (including hold time) -> stack never adopts them and camera does not pan.
  await page.mouse.move(stackCenter.x + 25, stackCenter.y + 15, { steps: 6 });
  await page.waitForTimeout(250);
  await expect(page.locator('[data-id="row-stack"]')).not.toHaveAttribute(
    "data-drop-target",
    "true",
  );
  expect(await cameraTransform()).toBe(initialCamera);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.screenshot({ path: info.outputPath("space-drag-over-stack.png") });

  // Releasing Space mid-drag brings the drop target highlight back immediately.
  await page.keyboard.up("Space");
  await expect(page.locator('[data-id="row-stack"]')).toHaveAttribute("data-drop-target", "true");

  // Hold Space again and drop -> both layers keep parent null in one undo step.
  await page.keyboard.down("Space");
  await expect(page.locator('[data-id="row-stack"]')).not.toHaveAttribute(
    "data-drop-target",
    "true",
  );
  await page.mouse.up();
  await page.keyboard.up("Space");

  let layers = await savedLayers(page);
  expect(layers.find((l) => l.id === alpha.id)?.parent).toBeNull();
  expect(layers.find((l) => l.id === beta.id)?.parent).toBeNull();
  expect(layers.find((l) => l.id === alpha.id)?.x).toBeGreaterThan(150);

  // Single undo restores both layers.
  await button(page, "Undo").click();
  layers = await savedLayers(page);
  expect(layers.find((l) => l.id === alpha.id)).toMatchObject({ x: 20, y: 20, parent: null });
  expect(layers.find((l) => l.id === beta.id)).toMatchObject({ x: 96, y: 20, parent: null });

  // 2. Child of a freeform frame dragged outside onto canvas while holding Space keeps its parent.
  const insideStart = await centerOf(page.locator('[data-id="inside"]'));
  await page.mouse.move(insideStart.x, insideStart.y);
  await page.mouse.down();
  await page.keyboard.down("Space");
  await page.mouse.move(insideStart.x + 260, insideStart.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Space");

  layers = await savedLayers(page);
  expect(layers.find((l) => l.id === inside.id)?.parent).toBe(freeBox.id);
  expect(layers.find((l) => l.id === inside.id)?.x).toBeGreaterThan(200);
  await button(page, "Undo").click();
  layers = await savedLayers(page);
  expect(layers.find((l) => l.id === inside.id)).toMatchObject({
    x: 20,
    y: 20,
    parent: freeBox.id,
  });

  // 3. Flow child of a stack dragged out over another stack: Space keeps it in its original stack (reordering along its flow).
  const flow1Start = await centerOf(page.locator('[data-id="flow-1"]'));
  const colCenter = await centerOf(page.locator('[data-id="col-stack"]'));
  await page.mouse.move(flow1Start.x, flow1Start.y);
  await page.mouse.down();
  await page.mouse.move(colCenter.x, colCenter.y, { steps: 8 });
  await expect(page.locator('[data-id="col-stack"]')).toHaveAttribute("data-drop-target", "true");

  await page.keyboard.down("Space");
  await expect(page.locator('[data-id="col-stack"]')).not.toHaveAttribute(
    "data-drop-target",
    "true",
  );
  await page.mouse.up();
  await page.keyboard.up("Space");

  layers = await savedLayers(page);
  expect(layers.find((l) => l.id === flow1.id)?.parent).toBe(rowStack.id);
  expect(layers.filter((l) => l.parent === rowStack.id).map((l) => l.id)).toEqual([
    "flow-2",
    "flow-1",
  ]);

  // One undo restores Flow 1 before Flow 2.
  await button(page, "Undo").click();
  layers = await savedLayers(page);
  expect(layers.filter((l) => l.parent === rowStack.id).map((l) => l.id)).toEqual([
    "flow-1",
    "flow-2",
  ]);

  // 4. Space alone still pans the canvas.
  const camBeforePan = await cameraTransform();
  await page.keyboard.down("Space");
  await expect(stage).toHaveAttribute("data-navigation", "pan");
  await page.mouse.move(400, 400);
  await page.mouse.down();
  await page.mouse.move(520, 460, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  expect(await cameraTransform()).not.toBe(camBeforePan);
});

test("browser address follows open page and single selection without history entries, groups rapid changes, keeps reload camera, and stays secret-free in rooms", async ({
  browser,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("Expected baseURL");
  const page1Id = PageId.make("home-page");
  const page2Id = PageId.make("specs-page");

  const cardA: Layer = {
    ...newLayer(id("card-a"), "Rectangle", { x: 20, y: 20, width: 120, height: 80 }),
    name: "Card A",
    fill: "#3a7ca5",
  };

  const cardB: Layer = {
    ...newLayer(id("card-b"), "Rectangle", { x: 180, y: 20, width: 120, height: 80 }),
    name: "Card B",
    fill: "#2a9d8f",
  };

  const manyCards: Layer[] = Array.from({ length: 12 }, (_, index) => ({
    ...newLayer(id("rapid-" + String(index)), "Rectangle", {
      x: 20 + index * 30,
      y: 140,
      width: 24,
      height: 24,
    }),
    name: "Rapid " + String(index),
    fill: "#6346ed",
  }));

  const specsBoard: Layer = {
    ...newLayer(id("specs-board"), "Frame", { x: 0, y: 0, width: 600, height: 420 }),
    name: "Specs Board",
    fill: "#f1ede4",
  };

  const specsBadge: Layer = {
    ...newLayer(
      id("specs-badge"),
      "Rectangle",
      { x: 40, y: 40, width: 40, height: 30 },
      specsBoard.id,
    ),
    name: "Specs Badge",
    fill: "#d95d39",
  };

  const twoPageFile: DesignFile = {
    version: 2,
    name: "Address Deck",
    activePageId: page1Id,
    pages: [
      { id: page1Id, name: "Home", layers: [cardA, cardB, ...manyCards] },
      { id: page2Id, name: "Specs", layers: [specsBoard, specsBadge] },
    ],
  };

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();

  try {
    // Visit a prior page first so we can prove Back leaves the editor cleanly.
    await page.goto("about:blank");
    await openSheet(page, twoPageFile, "address-deck.json");

    const historyBefore = await page.evaluate(() => window.history.length);

    await expect.poll(() => page.evaluate(() => window.location.hash)).toContain("page=" + page1Id);
    expect(await page.evaluate(() => window.location.hash)).not.toContain("node=");

    // Single selection puts page + node in the address.
    await button(page, "Card A").click();
    await expect
      .poll(() => page.evaluate(() => window.location.hash))
      .toContain("node=" + cardA.id);

    // Multi-selection removes node, keeping only file + page.
    await button(page, "Card B").click({ modifiers: ["Shift"] });
    await expect.poll(() => page.evaluate(() => window.location.hash)).not.toContain("node=");
    expect(await page.evaluate(() => window.location.hash)).toContain("page=" + page1Id);

    // Switching page + selecting a tiny layer updates the address.
    await page.getByRole("button", { name: "Switch to Specs", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.location.hash)).toContain("page=" + page2Id);

    // Measure camera before selecting the tiny badge so we can verify reload keeps the reload camera.
    const specsPageCamera = await page
      .locator(".camera")
      .evaluate((el) => getComputedStyle(el).transform);

    await button(page, "Specs Badge").click();
    await expect
      .poll(() => page.evaluate(() => window.location.hash))
      .toContain("node=" + specsBadge.id);

    const badgeUrl = page.url();

    // No history entries were added across all page and selection changes.
    expect(await page.evaluate(() => window.history.length)).toBe(historyBefore);

    // Reloading reopens the file, Specs page, and Specs Badge selection while keeping the reload camera (NOT zooming 10x onto the 40x30 badge).
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Switch to Specs", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(button(page, "Specs Badge")).toHaveAttribute("aria-pressed", "true");
    expect(await page.locator(".camera").evaluate((el) => getComputedStyle(el).transform)).toBe(
      specsPageCamera,
    );

    // Opening the address in a new tab also opens the file, Specs page, and Specs Badge.
    const tab2 = await ctx.newPage();

    try {
      await tab2.goto(badgeUrl);
      await expect(
        tab2.getByRole("button", { name: "Switch to Specs", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(button(tab2, "Specs Badge")).toHaveAttribute("aria-pressed", "true");
    } finally {
      await tab2.close();
    }

    // Rapidly selecting 12 layers groups replaceState calls so it never exceeds a few per second.
    await page.getByRole("button", { name: "Switch to Home", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.location.hash)).toContain("page=" + page1Id);
    await page.waitForTimeout(400);

    await page.evaluate(() => {
      const orig = window.history.replaceState.bind(window.history);
      let count = 0;
      document.documentElement.dataset.replaceStateCount = "0";

      window.history.replaceState = (...args) => {
        count += 1;
        document.documentElement.dataset.replaceStateCount = String(count);

        return orig(...args);
      };
    });

    const startedAt = Date.now();
    await button(page, "Rapid 0").click();
    await Promise.all(Array.from({ length: 11 }, () => page.keyboard.press("Tab")));

    await expect
      .poll(() => page.evaluate(() => window.location.hash), { timeout: 2_000 })
      .toContain("node=rapid-11");

    const elapsedMs = Date.now() - startedAt;

    const replaceCalls = Number(
      await page.evaluate(() => document.documentElement.dataset.replaceStateCount ?? "0"),
    );

    expect(replaceCalls).toBeGreaterThanOrEqual(1);
    expect(replaceCalls).toBeLessThan(12);
    expect(replaceCalls).toBeLessThanOrEqual(Math.ceil(elapsedMs / 320) + 3);

    // Back leaves the editor cleanly because replaceState added zero entries.
    await page.goBack();
    expect(page.url()).toBe("about:blank");
  } finally {
    await ctx.close();
  }

  // Shared room test: address follows page/layer, never adds secrets, never brings back stripped tokens, and survives reload.
  const { dbPath, remove } = await createE2eDb();
  let server: CollabServer | undefined;

  try {
    const activeServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
    server = activeServer;

    const room = await activeServer.createRoom({ design: twoPageFile });
    const token = Redacted.value(room.editorToken);

    const roomCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const roomPage = await roomCtx.newPage();

    try {
      // Create an invite link (one-time token) and accept it so the app strips the invite token and stores member auth off-URL.
      const adminToken = activeServer.adminToken;

      if (adminToken === null) throw new Error("Expected initial server adminToken");

      const memberBootstrap = await fetch(activeServer.url + "/api/rooms", {
        method: "POST",
        headers: {
          Origin: baseURL,
          "Content-Type": "application/json",
          Authorization: "Bearer " + Redacted.value(adminToken),
        },
        body: JSON.stringify({
          design: twoPageFile,
          teamName: "Address Team",
          ownerName: "Ada",
          ownerEmail: "ada@example.test",
          linkAccess: "team",
        }),
      });

      expect(memberBootstrap.ok).toBe(true);
      const created = decodeCreatedRoom(await memberBootstrap.json());

      const inviteRes = await fetch(
        activeServer.url + "/api/rooms/" + encodeURIComponent(created.roomId) + "/invitations",
        {
          method: "POST",
          headers: {
            Origin: baseURL,
            "Content-Type": "application/json",
            Authorization: "Bearer " + created.sessionToken,
          },
          body: JSON.stringify({
            recipients: [{ email: "lin@example.test", displayName: "Lin", role: "editor" }],
            editorBaseUrl: baseURL,
          }),
        },
      );

      expect(inviteRes.ok).toBe(true);
      const sentMail = await Effect.runPromise(activeServer.mailSender.readSent);
      const linMail = sentMail.find((mail) => mail.to === "lin@example.test");

      if (linMail === undefined) throw new Error("Missing invitation mail");

      const inviteToken = new URLSearchParams(new URL(linMail.inviteUrl).hash.slice(1)).get(
        "invite",
      );

      expect(inviteToken).toBeTruthy();

      await roomPage.goto(linMail.inviteUrl);
      const acceptDialog = roomPage.getByTestId("accept-invite-dialog");
      await expect(acceptDialog).toBeVisible();
      // Invite token is stripped immediately and does not get overwritten or restored.
      expect(await roomPage.evaluate(() => window.location.hash)).toBe("");

      await acceptDialog.getByTestId("accept-invite-submit").click();
      await expect(roomPage.locator('[data-collab-status="synced"]')).toBeVisible({
        timeout: 10_000,
      });

      // Select Specs page and Specs Badge -> address follows without ANY token or invite secret.
      await roomPage.getByRole("button", { name: "Switch to Specs", exact: true }).click();
      await button(roomPage, "Specs Badge").click();
      await expect
        .poll(() => roomPage.evaluate(() => window.location.hash))
        .toContain("node=" + specsBadge.id);

      const memberHref = roomPage.url();
      expect(memberHref).toContain("room=" + created.roomId);
      expect(memberHref).toContain("page=" + page2Id);
      expect(memberHref).toContain("node=" + specsBadge.id);
      expect(memberHref).not.toContain("token=");
      expect(memberHref).not.toContain("invite=");
      expect(memberHref).not.toContain(inviteToken ?? "never");
      expect(memberHref).not.toContain(created.sessionToken);

      // Reload as signed-in member -> reopens room, Specs page, and Specs Badge with zero tokens in URL.
      await roomPage.reload();
      await expect(roomPage.locator('[data-collab-status="synced"]')).toBeVisible({
        timeout: 10_000,
      });
      await expect(
        roomPage.getByRole("button", { name: "Switch to Specs", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(button(roomPage, "Specs Badge")).toHaveAttribute("aria-pressed", "true");
      expect(roomPage.url()).not.toContain("token=");
      expect(roomPage.url()).not.toContain("invite=");
    } finally {
      await roomCtx.close();
    }

    // Guest link with token already in the hash: reload keeps working, and if the app strips the token it never comes back.
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guestPage = await guestCtx.newPage();

    try {
      const guestHash =
        "#" +
        new URLSearchParams({
          room: room.roomId,
          token,
          server: activeServer.wsUrl,
          name: "Guest",
        }).toString();

      await guestPage.goto("/" + guestHash);
      await expect(guestPage.locator('[data-collab-status="synced"]')).toBeVisible({
        timeout: 10_000,
      });

      await guestPage.getByRole("button", { name: "Switch to Specs", exact: true }).click();
      await button(guestPage, "Specs Badge").click();
      await expect
        .poll(() => guestPage.evaluate(() => window.location.hash))
        .toContain("node=" + specsBadge.id);

      await guestPage.reload();
      await expect(guestPage.locator('[data-collab-status="synced"]')).toBeVisible({
        timeout: 10_000,
      });
      await expect(
        guestPage.getByRole("button", { name: "Switch to Specs", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(button(guestPage, "Specs Badge")).toHaveAttribute("aria-pressed", "true");

      // Simulate token removal from the address bar -> subsequent selection never restores it.
      await guestPage.evaluate((wsUrl) => {
        const params = new URLSearchParams(window.location.hash.slice(1));
        params.delete("token");
        params.set("server", wsUrl);
        window.history.replaceState(null, "", "#" + params.toString());
      }, activeServer.wsUrl);

      await button(guestPage, "Specs Board").click();
      await expect
        .poll(() => guestPage.evaluate(() => window.location.hash))
        .toContain("node=" + specsBoard.id);

      expect(guestPage.url()).not.toContain("token=");
      expect(guestPage.url()).not.toContain(token);
    } finally {
      await guestCtx.close();
    }
  } finally {
    if (server !== undefined) await server.close();
    await remove();
  }
});
