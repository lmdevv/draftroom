import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect } from "effect";
import { LayerId, PageId, newLayer, writeDesign, type DesignFile } from "@draftroom/core";

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) throw new Error("Missing bounding box");

  return box;
}

async function dragBy(page: Page, locator: Locator, dx: number, dy: number) {
  const box = await boxOf(locator);
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx, startY + dy, { steps: 8 });
  await page.mouse.up();
}

function makeLargeDocument(): DesignFile {
  const boardId = LayerId.make("board-1");

  const firstPage = {
    id: PageId.make("page-1"),
    name: "Main Page",
    layers: [
      {
        ...newLayer(boardId, "Frame", { x: 0, y: 0, width: 640, height: 420 }),
        name: "Poster Board",
        fill: "#ffffff",
      },
      ...Array.from({ length: 130 }, (_, row) => ({
        ...newLayer(
          LayerId.make("item-" + String(row + 1)),
          "Rectangle",
          { x: 24, y: 24 + (row % 8) * 32, width: 120, height: 24 },
          boardId,
        ),
        name: "Row " + String(row + 1).padStart(3, "0") + " — Extended Layer Label",
        fill: "#6346ed",
      })),
    ],
  };

  const extraPages = Array.from({ length: 7 }, (_, index) => ({
    id: PageId.make("page-" + String(index + 2)),
    name: "Page " + String(index + 2),
    layers: [],
  }));

  return {
    version: 2,
    name: "Resize Check",
    pages: [firstPage, ...extraPages],
    activePageId: firstPage.id,
  };
}

test("resizes left sidebar and page list by drag, double-click, keyboard, persists per browser, and updates layout", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");

  const sidebar = page.locator("aside.left");
  const main = page.locator("main");
  const toolbar = page.locator(".toolbar");
  const sidebarHandle = page.getByRole("separator", { name: "Resize left sidebar" });
  const pagesHandle = page.getByRole("separator", { name: "Resize page list" });
  const pagesList = page.locator(".pages-list");

  await expect(sidebarHandle).toBeVisible();
  await expect(pagesHandle).toBeVisible();

  const initialSidebar = await boxOf(sidebar);
  expect(Math.round(initialSidebar.width)).toBe(224);

  // Add enough pages so page list has overflow at default height.
  async function addExtraPages(remaining: number): Promise<void> {
    if (remaining <= 0) return;
    await page.getByRole("button", { name: "Add page", exact: true }).click();
    await page.keyboard.press("Enter");
    await addExtraPages(remaining - 1);
  }

  await addExtraPages(6);

  await page.getByRole("button", { name: "Switch to Canvas", exact: true }).click();

  // Drag left sidebar wider by +120px.
  await dragBy(page, sidebarHandle, 120, 0);
  const widenedSidebar = await boxOf(sidebar);
  expect(widenedSidebar.width).toBeGreaterThanOrEqual(336);
  expect(widenedSidebar.width).toBeLessThanOrEqual(352);

  // Toolbar remains centered inside <main>.
  const widenedMain = await boxOf(main);
  const widenedToolbar = await boxOf(toolbar);
  const mainCenter = widenedMain.x + widenedMain.width / 2;
  const toolbarCenter = widenedToolbar.x + widenedToolbar.width / 2;
  expect(Math.abs(mainCenter - toolbarCenter)).toBeLessThanOrEqual(2);

  // Artboard fit (Shift+1) fits to the new <main> width.
  await page.keyboard.press("Shift+1");
  const poster = page.locator('[data-id="poster"]');
  const fittedPoster = await boxOf(poster);
  const posterCenter = fittedPoster.x + fittedPoster.width / 2;
  expect(Math.abs(mainCenter - posterCenter)).toBeLessThanOrEqual(4);

  // Drag page list taller by +80px.
  const beforePages = await boxOf(pagesList);
  await dragBy(page, pagesHandle, 0, 80);
  const tallerPages = await boxOf(pagesList);
  expect(tallerPages.height).toBeGreaterThan(beforePages.height + 60);

  // Capture a screenshot at 1484x1066 for visual verification.
  await page.screenshot({ path: "test-results/panel-resize-1484x1066.png" });

  // Panel sizes are not part of the file or its undo stack.
  const undoButton = page.getByRole("button", { name: "Undo", exact: true });
  await page.getByRole("button", { name: "FORMA", exact: true }).click();
  const mainBeforeKeys = await boxOf(main);
  const formaBoxBefore = await boxOf(page.locator('[data-name="FORMA"]'));

  // Keyboard resize on separators must not nudge the selected layer.
  await sidebarHandle.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  const keyboardSidebar = await boxOf(sidebar);
  expect(Math.round(keyboardSidebar.width)).toBe(Math.round(widenedSidebar.width) + 64);

  await pagesHandle.focus();
  await page.keyboard.press("ArrowUp");
  const keyboardPages = await boxOf(pagesList);
  expect(Math.round(keyboardPages.height)).toBe(Math.round(tallerPages.height) - 16);

  const mainAfterKeys = await boxOf(main);
  const formaBoxAfter = await boxOf(page.locator('[data-name="FORMA"]'));
  expect(Math.round(formaBoxAfter.x - mainAfterKeys.x)).toBe(
    Math.round(formaBoxBefore.x - mainBeforeKeys.x),
  );
  expect(Math.round(formaBoxAfter.y - mainAfterKeys.y)).toBe(
    Math.round(formaBoxBefore.y - mainBeforeKeys.y),
  );

  // Persist across reload.
  await page.reload();
  await expect(sidebarHandle).toBeVisible();
  expect(Math.round((await boxOf(sidebar)).width)).toBe(Math.round(keyboardSidebar.width));
  expect(Math.round((await boxOf(pagesList)).height)).toBe(Math.round(keyboardPages.height));
  // Undo is disabled immediately after reload (panel resize did not enter undo history).
  await expect(undoButton).toBeDisabled();

  // Stays sensible in a small window and toolbar stays within <main>.
  await page.setViewportSize({ width: 820, height: 500 });
  const smallSidebar = await boxOf(sidebar);
  const smallMain = await boxOf(main);
  const smallToolbar = await boxOf(toolbar);
  const smallPages = await boxOf(pagesList);
  expect(smallSidebar.width).toBeLessThanOrEqual(280);
  expect(smallMain.width).toBeGreaterThanOrEqual(316);
  expect(smallToolbar.x).toBeGreaterThanOrEqual(smallMain.x);
  expect(smallToolbar.x + smallToolbar.width).toBeLessThanOrEqual(
    smallMain.x + smallMain.width + 1,
  );
  expect(smallPages.height).toBeLessThanOrEqual(240);
  await expect(page.locator(".layers-bar")).toBeVisible();

  // Restore viewport and double-click each separator to reset defaults.
  await page.setViewportSize({ width: 1484, height: 1066 });
  await sidebarHandle.dblclick();
  expect(Math.round((await boxOf(sidebar)).width)).toBe(224);

  await pagesHandle.dblclick();
  expect(Math.round((await boxOf(pagesList)).height)).toBeLessThanOrEqual(158);
});

test("long virtualized layer list and row width follow sidebar and page list resizes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  const raw = await Effect.runPromise(writeDesign(makeLargeDocument()));
  await page.addInitScript((docJson) => {
    localStorage.setItem("draftroom.document.v1", docJson);
  }, raw);
  await page.goto("/");

  const tree = page.locator('.layer-tree[data-virtualized="true"]');
  await expect(tree).toBeVisible();

  const sidebar = page.locator("aside.left");
  const sidebarHandle = page.getByRole("separator", { name: "Resize left sidebar" });
  const pagesHandle = page.getByRole("separator", { name: "Resize page list" });
  const firstRow = tree.locator(".row").first();

  const narrowRow = await boxOf(firstRow);
  await dragBy(page, sidebarHandle, 220, 0);
  const wideSidebar = await boxOf(sidebar);
  const wideRow = await boxOf(firstRow);
  expect(wideSidebar.width).toBeGreaterThanOrEqual(436);
  expect(wideRow.width).toBeGreaterThan(narrowRow.width);
  expect(wideRow.width).toBeGreaterThanOrEqual(wideSidebar.width - 24);

  // Resize page list taller and verify virtualized layer list adjusts without empty gaps.
  await dragBy(page, pagesHandle, 0, 140);
  const designPanel = page.locator("#left-panel-design");
  await designPanel.evaluate((el) => {
    el.scrollTop = 1200;
  });
  await expect(page.getByRole("button", { name: /Row 040/ })).toBeVisible();
});
