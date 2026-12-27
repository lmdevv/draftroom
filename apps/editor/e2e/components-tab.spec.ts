import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  ComponentId,
  LayerId,
  PageId,
  activePage,
  changeComponent,
  changePage,
  fromSheet,
  newLayer,
  readDesign,
  type DesignFile,
  type Sheet,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { menuItem, pick, showTab } from "./menu.ts";

const VIEWPORT = { width: 1484, height: 1066 } as const;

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

async function loadDesign(page: Page, design: DesignFile | Sheet, fileName = "doc.json") {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: fileName,
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
}

async function centerOf(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) throw new Error("Expected visible element bounds");

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function threeComponentDesign(): DesignFile {
  const pill = {
    ...newLayer(LayerId.make("pill"), "Frame", { x: 40, y: 40, width: 140, height: 48 }),
    name: "Primary Button",
    fill: "#5b45e0",
    radius: 10,
  };

  const pillText = {
    ...newLayer(
      LayerId.make("pill-label"),
      "Text",
      { x: 24, y: 12, width: 92, height: 24 },
      pill.id,
    ),
    name: "Label",
    text: "Publish",
    fill: "#ffffff",
    fontSize: 15,
    bold: true,
  };

  const badge = {
    ...newLayer(LayerId.make("badge"), "Frame", { x: 40, y: 120, width: 112, height: 36 }),
    name: "Status Badge",
    fill: "#dcfce7",
    radius: 18,
    border: { width: 1, color: "#16a34a", enabled: true },
  };

  const badgeDot = {
    ...newLayer(
      LayerId.make("badge-dot"),
      "Ellipse",
      { x: 12, y: 12, width: 12, height: 12 },
      badge.id,
    ),
    name: "Dot",
    fill: "#16a34a",
  };

  const badgeText = {
    ...newLayer(
      LayerId.make("badge-text"),
      "Text",
      { x: 32, y: 8, width: 70, height: 20 },
      badge.id,
    ),
    name: "Status",
    text: "Ready",
    fill: "#166534",
    fontSize: 13,
  };

  const note = {
    ...newLayer(LayerId.make("note-rect"), "Rectangle", { x: 240, y: 40, width: 100, height: 64 }),
    name: "Scratchpad",
    fill: "#fde68a",
    radius: 8,
  };

  const caption = {
    ...newLayer(LayerId.make("caption-text"), "Text", { x: 240, y: 130, width: 160, height: 28 }),
    name: "Heading",
    text: "Design tokens",
    fill: "#1f2937",
    fontSize: 16,
  };

  const card = {
    ...newLayer(LayerId.make("card"), "Frame", { x: 40, y: 40, width: 220, height: 120 }),
    name: "Metric Card",
    fill: "#fff7ed",
    radius: 14,
    border: { width: 2, color: "#f97316", enabled: true },
  };

  const cardMetric = {
    ...newLayer(
      LayerId.make("card-metric"),
      "Text",
      { x: 20, y: 24, width: 180, height: 36 },
      card.id,
    ),
    name: "Metric",
    text: "98.4%",
    fill: "#9a3412",
    fontSize: 28,
    bold: true,
  };

  const cardSub = {
    ...newLayer(
      LayerId.make("card-sub"),
      "Text",
      { x: 20, y: 70, width: 180, height: 22 },
      card.id,
    ),
    name: "Subtitle",
    text: "Uptime this month",
    fill: "#c2410c",
    fontSize: 13,
  };

  let file = fromSheet({
    version: 1,
    name: "Library",
    layers: [pill, pillText, badge, badgeDot, badgeText, note, caption],
  });

  file = Effect.runSync(changeComponent(file, { kind: "promote", id: pill.id }));
  file = Effect.runSync(changeComponent(file, { kind: "promote", id: badge.id }));
  const page2 = PageId.make("page-2");
  file = changePage(file, { kind: "add", id: page2, name: "Assets" });
  const second = file.pages[1];

  if (second === undefined) throw new Error("Expected page 2");
  file = {
    ...file,
    pages: [file.pages[0], { ...second, layers: [card, cardMetric, cardSub] }],
  };
  file = Effect.runSync(changeComponent(file, { kind: "promote", id: card.id }));
  file = changePage(file, { kind: "select", id: file.pages[0].id });

  return file;
}

test("empty Components tab shows count, magnifier, and centered empty state regardless of selection", async ({
  page,
}, info) => {
  await page.setViewportSize(VIEWPORT);

  const sheet: Sheet = {
    version: 1,
    name: "Empty",
    layers: [
      {
        ...newLayer(LayerId.make("rect"), "Rectangle", { x: 80, y: 80, width: 140, height: 90 }),
        name: "Box",
        fill: "#dbeafe",
      },
      {
        ...newLayer(LayerId.make("copy"), "Text", { x: 260, y: 90, width: 160, height: 32 }),
        name: "Note",
        text: "Hello world",
        fill: "#1e293b",
      },
    ],
  };

  await loadDesign(page, sheet, "empty.json");
  await button(page, "Note").click();
  await showTab(page, "Components");

  const panel = page.getByRole("tabpanel", { name: "Components", exact: true });
  await expect(panel).toContainText("No components");
  await expect(panel.getByRole("button", { name: "Search components", exact: true })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Components", exact: true })).toBeVisible();
  await expect(panel.locator(".components-empty svg")).toBeVisible();
  await page.screenshot({ path: info.outputPath("empty-components-tab.png") });
});

test("component list stays visible across selections, filters by name, updates previews, and places via click or Enter", async ({
  page,
}, info) => {
  await page.setViewportSize(VIEWPORT);
  await loadDesign(page, threeComponentDesign(), "library.json");

  // Select a rectangle and open Components: all 3 components (including Page 2) stay listed.
  await button(page, "Scratchpad").click();
  await showTab(page, "Components");

  const panel = page.getByRole("tabpanel", { name: "Components", exact: true });
  await expect(panel.locator(".components-count")).toHaveText("3 components");
  await expect(panel.locator(".component-row")).toHaveCount(3);
  await expect(panel.locator(".component-thumb")).toHaveCount(3);

  const thumbBox = await panel.locator(".component-thumb").first().boundingBox();
  expect(thumbBox?.width).toBe(40);
  expect(thumbBox?.height).toBe(40);

  await page.screenshot({ path: info.outputPath("components-list-three.png") });

  // Search filters the list by name and Escape clears/closes.
  await panel.getByRole("button", { name: "Search components", exact: true }).click();
  const search = panel.getByLabel("Filter components", { exact: true });
  await expect(search).toBeFocused();
  await search.fill("metric");
  await expect(panel.locator(".component-row")).toHaveCount(1);
  await expect(panel.locator(".component-row-name")).toHaveText("Metric Card");
  await search.fill("missing-xyz");
  await expect(panel).toContainText("No matching components");
  await search.press("Escape");
  await expect(panel.locator(".component-row")).toHaveCount(3);

  // Editing the main component updates its thumbnail preview.
  await showTab(page, "Design");
  await button(page, "Primary Button").click();
  await field(page, "Fill hex").fill("#15803d");
  await field(page, "Fill hex").press("Enter");
  await showTab(page, "Components");
  await expect(
    panel.locator('[data-component-layer="pill"] .component-thumb .object').first(),
  ).toHaveCSS("background-color", "rgb(21, 128, 61)");

  // One click adds a new instance at top level centered in visible canvas and selects it.
  const pillComponent = ComponentId.make("pill");
  const badgeComponent = ComponentId.make("badge");
  await panel.getByRole("button", { name: "Primary Button", exact: true }).click();
  let current = await saved(page);

  const firstInstances = activePage(current).layers.filter(
    (layer) => layer.instanceOf === pillComponent,
  );

  expect(firstInstances).toHaveLength(1);
  const firstInst = firstInstances[0];

  if (firstInst === undefined) throw new Error("Expected first instance");
  expect(firstInst.parent).toBeNull();
  await expect(page.locator('[data-bounds="' + firstInst.id + '"]')).toBeVisible();

  const stageBox = await page.getByTestId("canvas").boundingBox();
  const instBox = await page.locator('[data-id="' + firstInst.id + '"]').boundingBox();

  if (stageBox === null || instBox === null) throw new Error("Missing stage or instance bounds");
  expect(Math.abs(instBox.x + instBox.width / 2 - (stageBox.x + stageBox.width / 2))).toBeLessThan(
    8,
  );
  expect(
    Math.abs(instBox.y + instBox.height / 2 - (stageBox.y + stageBox.height / 2)),
  ).toBeLessThan(8);

  // A second click adds another instance.
  await panel.getByRole("button", { name: "Primary Button", exact: true }).click();
  current = await saved(page);
  expect(
    activePage(current).layers.filter((layer) => layer.instanceOf === pillComponent),
  ).toHaveLength(2);

  // Keyboard Enter on a focused row adds a third instance.
  const badgeRow = panel.getByRole("button", { name: "Status Badge", exact: true });
  await badgeRow.focus();
  await page.keyboard.press("Enter");
  current = await saved(page);
  expect(
    activePage(current).layers.filter((layer) => layer.instanceOf === badgeComponent),
  ).toHaveLength(1);

  // Single undo removes the Enter-added instance.
  await page.keyboard.press("Control+z");
  current = await saved(page);
  expect(
    activePage(current).layers.filter((layer) => layer.instanceOf === badgeComponent),
  ).toHaveLength(0);
});

test("dragging a component row places onto canvas, inside an ordinary frame, and at a stack slot", async ({
  page,
}, info) => {
  await page.setViewportSize(VIEWPORT);

  const chip = {
    ...newLayer(LayerId.make("chip"), "Frame", { x: 20, y: 20, width: 88, height: 36 }),
    name: "Tag Chip",
    fill: "#e11d74",
    radius: 18,
  };

  const chipText = {
    ...newLayer(LayerId.make("chip-text"), "Text", { x: 18, y: 8, width: 52, height: 20 }, chip.id),
    name: "Label",
    text: "New",
    fill: "#ffffff",
    fontSize: 13,
    bold: true,
  };

  const board = {
    ...newLayer(LayerId.make("board"), "Frame", { x: 20, y: 120, width: 260, height: 180 }),
    name: "Plain Frame",
    fill: "#ffffff",
    radius: 12,
  };

  const stack = {
    ...newLayer(LayerId.make("row-stack"), "Frame", { x: 320, y: 120, width: 420, height: 120 }),
    name: "Toolbar Stack",
    fill: "#ffffff",
    radius: 12,
    layout: {
      direction: "row" as const,
      gap: 16,
      padding: 20,
      align: "center" as const,
      justify: "start" as const,
    },
  };

  const slotA = {
    ...newLayer(
      LayerId.make("slot-a"),
      "Rectangle",
      { x: 0, y: 0, width: 90, height: 56 },
      stack.id,
    ),
    name: "First",
    fill: "#bfdbfe",
    radius: 8,
  };

  const slotB = {
    ...newLayer(
      LayerId.make("slot-b"),
      "Rectangle",
      { x: 0, y: 0, width: 90, height: 56 },
      stack.id,
    ),
    name: "Second",
    fill: "#fde68a",
    radius: 8,
  };

  let file = fromSheet({
    version: 1,
    name: "Drop Targets",
    layers: [chip, chipText, board, stack, slotA, slotB],
  });

  file = Effect.runSync(changeComponent(file, { kind: "promote", id: chip.id }));

  await loadDesign(page, file, "drop-targets.json");
  await showTab(page, "Components");

  const panel = page.getByRole("tabpanel", { name: "Components", exact: true });
  const row = panel.getByRole("button", { name: "Tag Chip", exact: true });

  // 1. Drag into the row stack between First and Second, capturing the live drag preview.
  const start = await centerOf(row);
  const aBox = await page.locator('[data-id="slot-a"]').boundingBox();
  const bBox = await page.locator('[data-id="slot-b"]').boundingBox();

  if (aBox === null || bBox === null) throw new Error("Missing stack children");
  const between = { x: (aBox.x + aBox.width + bBox.x) / 2, y: aBox.y + aBox.height / 2 };

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(between.x, between.y, { steps: 10 });
  await expect(page.getByTestId("component-drag-ghost")).toBeVisible();
  await expect(page.getByTestId("component-drop-indicator")).toBeVisible();
  await expect(page.locator('[data-id="row-stack"]')).toHaveAttribute("data-drop-target", "true");
  await page.screenshot({ path: info.outputPath("drag-into-stack.png") });
  await page.mouse.up();

  const chipComponent = ComponentId.make(chip.id);
  let doc = await saved(page);
  const stackChildren = activePage(doc).layers.filter((layer) => layer.parent === stack.id);
  expect(stackChildren.map((layer) => layer.name)).toEqual([
    "First",
    "Tag Chip instance",
    "Second",
  ]);
  expect(stackChildren[1]?.instanceOf).toBe(chipComponent);

  // 2. Drag into the ordinary free frame.
  const boardCenter = await centerOf(page.locator('[data-id="board"]'));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(boardCenter.x, boardCenter.y, { steps: 8 });
  await page.mouse.up();

  doc = await saved(page);
  const boardChildren = activePage(doc).layers.filter((layer) => layer.parent === board.id);
  expect(boardChildren).toHaveLength(1);
  expect(boardChildren[0]?.instanceOf).toBe(chipComponent);

  // 3. Drag onto empty canvas below the frames.
  const boardBox = await page.locator('[data-id="board"]').boundingBox();

  if (boardBox === null) throw new Error("Missing board");
  const emptySpot = { x: boardBox.x + 120, y: boardBox.y + boardBox.height + 90 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(emptySpot.x, emptySpot.y, { steps: 8 });
  await page.mouse.up();

  doc = await saved(page);

  const rootInstances = activePage(doc).layers.filter(
    (layer) => layer.parent === null && layer.instanceOf === chipComponent,
  );

  expect(rootInstances).toHaveLength(1);

  // Undo removes each drop as a single history step.
  await page.keyboard.press("Control+z");
  doc = await saved(page);
  expect(
    activePage(doc).layers.filter(
      (layer) => layer.parent === null && layer.instanceOf === chipComponent,
    ),
  ).toHaveLength(0);
});

test("selected instance uses pink selection, hexagon icon, and inspector header with Detach and conditional Reset", async ({
  page,
}, info) => {
  await page.setViewportSize(VIEWPORT);
  await loadDesign(page, threeComponentDesign(), "instance-visuals.json");

  await showTab(page, "Components");
  const panel = page.getByRole("tabpanel", { name: "Components", exact: true });
  await panel.getByRole("button", { name: "Primary Button", exact: true }).click();

  const doc = await saved(page);
  const pillComponent = ComponentId.make("pill");
  const instance = activePage(doc).layers.find((layer) => layer.instanceOf === pillComponent);

  if (instance === undefined) throw new Error("Expected Primary Button instance");

  // Pink selection frame, handles, and size label.
  const bounds = page.locator('[data-bounds="' + instance.id + '"]');
  await expect(bounds).toHaveAttribute("data-instance", "true");
  await expect(bounds).toHaveCSS("box-shadow", /rgb\(225, 29, 116\)/);
  await expect(bounds.locator(".grip-square").first()).toHaveCSS(
    "border-top-color",
    "rgb(225, 29, 116)",
  );
  const sizeBadge = page.getByTestId("selection-size");
  await expect(sizeBadge).toHaveAttribute("data-instance", "true");
  await expect(sizeBadge).toHaveCSS("background-color", "rgb(225, 29, 116)");

  // Inspector starts with component name + Detach instance, and NO Reset instance before overrides.
  const inspector = page.locator("aside.right");
  const header = inspector.locator(".instance-inspector-header");
  await expect(header).toBeVisible();
  await expect(header).toContainText("Primary Button");
  await expect(header.getByRole("button", { name: "Detach instance", exact: true })).toBeVisible();
  await expect(header.getByRole("button", { name: "Reset instance", exact: true })).toHaveCount(0);

  // Layer icon in Design tab is a Hexagon.
  await showTab(page, "Design");
  await expect(page.locator('[data-row="' + instance.id + '"] svg.lucide-hexagon')).toBeVisible();

  // Override the instance fill -> Reset instance icon button appears in the inspector header.
  await field(page, "Fill hex").fill("#0f766e");
  await field(page, "Fill hex").press("Enter");
  await expect(header.getByRole("button", { name: "Reset instance", exact: true })).toBeVisible();
  await inspector.evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.screenshot({ path: info.outputPath("selected-instance.png") });

  // Reset instance restores original fill and hides Reset instance again.
  await header.getByRole("button", { name: "Reset instance", exact: true }).click();
  await expect(page.locator('[data-id="' + instance.id + '"]')).toHaveCSS(
    "background-color",
    "rgb(91, 69, 224)",
  );
  await expect(header.getByRole("button", { name: "Reset instance", exact: true })).toHaveCount(0);

  // Detach instance converts to ordinary frame and removes the pink selection & header.
  await header.getByRole("button", { name: "Detach instance", exact: true }).click();
  await expect(header).toHaveCount(0);
  await expect(page.locator('[data-bounds="' + instance.id + '"]')).not.toHaveAttribute(
    "data-instance",
    "true",
  );
  await expect(sizeBadge).toHaveCSS("background-color", "rgb(50, 106, 218)");
});

test("Create component notice, right-click Rename/Delete, F2 rename, and single-step undo", async ({
  page,
}) => {
  await page.setViewportSize(VIEWPORT);

  const frame = {
    ...newLayer(LayerId.make("banner"), "Frame", { x: 40, y: 40, width: 180, height: 64 }),
    name: "Banner",
    fill: "#e0e7ff",
    radius: 10,
  };

  const label = {
    ...newLayer(
      LayerId.make("banner-label"),
      "Text",
      { x: 16, y: 20, width: 140, height: 24 },
      frame.id,
    ),
    name: "Title",
    text: "Announcement",
    fill: "#312e81",
  };

  await loadDesign(page, { version: 1, name: "Notice", layers: [frame, label] }, "notice.json");
  await button(page, "Banner").click();
  await page.keyboard.press("Control+Alt+k");
  await expect(page.locator("output.status")).toContainText("Created component Banner.");

  await showTab(page, "Components");
  const panel = page.getByRole("tabpanel", { name: "Components", exact: true });
  await expect(panel.locator(".components-count")).toHaveText("1 component");

  // Place two instances; rename one manually to test selective instance renaming.
  await panel.getByRole("button", { name: "Banner", exact: true }).click();
  await panel.getByRole("button", { name: "Banner", exact: true }).click();
  await field(page, "Layer name").fill("Hero Banner");
  await field(page, "Layer name").press("Enter");

  // Right-click Rename -> text selected, updates component & matching instance in one undo step.
  await panel.getByRole("button", { name: "Banner", exact: true }).click({ button: "right" });
  await expect(menuItem(page, "Rename")).toBeVisible();
  await expect(menuItem(page, "Delete")).toBeVisible();
  await pick(page, "Rename");

  const renameInput = panel.getByLabel("Component name", { exact: true });
  await expect(renameInput).toBeFocused();

  const selectionRange = await renameInput.evaluate((el: HTMLInputElement) => ({
    start: el.selectionStart,
    end: el.selectionEnd,
    length: el.value.length,
  }));

  expect(selectionRange).toEqual({ start: 0, end: 6, length: 6 });

  await renameInput.fill("Alert Bar");
  await renameInput.press("Enter");
  await expect(panel.getByRole("button", { name: "Alert Bar", exact: true })).toBeVisible();

  const bannerComponent = ComponentId.make(frame.id);
  let doc = await saved(page);

  const instanceNames = activePage(doc)
    .layers.filter((layer) => layer.instanceOf === bannerComponent)
    .map((layer) => layer.name);

  expect(instanceNames).toEqual(["Alert Bar instance", "Hero Banner"]);

  // Undo restores both component and matching instance name in one step.
  await page.keyboard.press("Control+z");
  await expect(panel.getByRole("button", { name: "Banner", exact: true })).toBeVisible();
  doc = await saved(page);
  expect(
    activePage(doc)
      .layers.filter((layer) => layer.instanceOf === bannerComponent)
      .map((layer) => layer.name),
  ).toEqual(["Banner instance", "Hero Banner"]);

  // F2 renames via keyboard too.
  await panel.getByRole("button", { name: "Banner", exact: true }).focus();
  await page.keyboard.press("F2");
  await expect(panel.getByLabel("Component name", { exact: true })).toBeFocused();
  await page.keyboard.type("Notice Strip");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("button", { name: "Notice Strip", exact: true })).toBeVisible();

  // Right-click Delete removes the component without confirmation; main & instances stay drawn.
  await panel.getByRole("button", { name: "Notice Strip", exact: true }).click({ button: "right" });
  await pick(page, "Delete");
  await expect(panel.locator(".components-count")).toHaveText("No components");

  doc = await saved(page);
  const mainFrame = activePage(doc).layers.find((layer) => layer.id === frame.id);
  expect(mainFrame).toBeDefined();
  expect(mainFrame?.componentId).toBeUndefined();
  expect(activePage(doc).layers.filter((layer) => layer.instanceOf !== undefined)).toHaveLength(0);
  await expect(page.locator('[data-id="banner"]')).toBeVisible();
  await expect(page.locator(".camera .copy")).toHaveCount(3);

  // Undo restores the component and linked instances in one step.
  await page.keyboard.press("Control+z");
  await expect(panel.locator(".components-count")).toHaveText("1 component");
  doc = await saved(page);
  expect(
    activePage(doc).layers.filter((layer) => layer.instanceOf === bannerComponent),
  ).toHaveLength(2);
});

test.describe("shared rooms and view-only Components tab", () => {
  let removeDb: (() => Promise<void>) | null = null;
  let server: CollabServer;

  test.beforeAll(async () => {
    const tmp = await createE2eDb();
    removeDb = tmp.remove;
    server = await startCollabServer({ dbPath: tmp.dbPath, port: 0, host: "127.0.0.1" });
  });

  test.afterAll(async () => {
    await server.close();

    if (removeDb !== null) await removeDb();
  });

  test("viewers can browse and search components in a shared room without adding or mutating", async ({
    browser,
  }) => {
    const room = await server.createRoom({ design: threeComponentDesign() });

    const editorUrl =
      "/#" +
      new URLSearchParams({
        room: room.roomId,
        token: Redacted.value(room.editorToken),
        server: server.wsUrl,
        name: "Editor",
        color: "#6346ed",
      }).toString();

    const viewerUrl =
      "/#" +
      new URLSearchParams({
        room: room.roomId,
        token: Redacted.value(room.viewerToken),
        server: server.wsUrl,
        name: "Viewer",
        color: "#0891b2",
      }).toString();

    const editorCtx = await browser.newContext({ viewport: VIEWPORT });
    const viewerCtx = await browser.newContext({ viewport: VIEWPORT });
    const editorPage = await editorCtx.newPage();
    const viewerPage = await viewerCtx.newPage();

    try {
      await Promise.all([editorPage.goto(editorUrl), viewerPage.goto(viewerUrl)]);
      await Promise.all([
        expect(editorPage.locator('[data-collab-status="synced"]')).toBeVisible({
          timeout: 15_000,
        }),
        expect(viewerPage.locator('[data-collab-status="synced"]')).toBeVisible({
          timeout: 15_000,
        }),
      ]);

      await showTab(viewerPage, "Components");
      const viewerPanel = viewerPage.getByRole("tabpanel", { name: "Components", exact: true });
      await expect(viewerPanel.locator(".components-count")).toHaveText("3 components");

      // Viewer search works.
      await viewerPanel.getByRole("button", { name: "Search components", exact: true }).click();
      const search = viewerPanel.getByLabel("Filter components", { exact: true });
      await search.fill("badge");
      await expect(viewerPanel.locator(".component-row")).toHaveCount(1);
      await search.press("Escape");
      await expect(viewerPanel.locator(".component-row")).toHaveCount(3);

      // Viewer clicking, Enter, F2, and right-clicking add or mutate nothing.
      const beforeCount = await viewerPage.locator(".camera > [data-id]").count();
      const row = viewerPanel.getByRole("button", { name: "Primary Button", exact: true });
      await row.click();
      await row.focus();
      await viewerPage.keyboard.press("Enter");
      await viewerPage.keyboard.press("F2");
      await row.click({ button: "right" });
      await expect(viewerPage.getByRole("menu", { name: "Component menu" })).toHaveCount(0);
      await expect(viewerPanel.getByLabel("Component name")).toHaveCount(0);
      expect(await viewerPage.locator(".camera > [data-id]").count()).toBe(beforeCount);

      // Editor renames and places an instance -> synced to viewer.
      await showTab(editorPage, "Components");
      const editorPanel = editorPage.getByRole("tabpanel", { name: "Components", exact: true });
      await editorPanel.getByRole("button", { name: "Primary Button", exact: true }).click();
      await expect(viewerPage.locator(".camera > [data-id]")).toHaveCount(beforeCount + 1);

      await editorPanel
        .getByRole("button", { name: "Primary Button", exact: true })
        .click({ button: "right" });
      await pick(editorPage, "Rename");
      const renameInput = editorPanel.getByLabel("Component name", { exact: true });
      await renameInput.fill("Action Button");
      await renameInput.press("Enter");
      await expect(
        viewerPanel.getByRole("button", { name: "Action Button", exact: true }),
      ).toBeVisible();
    } finally {
      await editorCtx.close();
      await viewerCtx.close();
    }
  });
});
