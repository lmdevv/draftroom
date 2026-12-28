import { expect, test, type Locator, type Page } from "@playwright/test";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { timedClicks } from "./timed-clicks.ts";
import { savedText } from "./menu.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function openSheet(page: Page, sheet: Sheet, fileName = "canvas-habits.json") {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: fileName,
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
}

/** Stop the page's timers, so that a slow machine does not miss what shows only for a moment. */
async function stopClock(page: Page) {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
}

async function selectRange(field: Locator, start: number, end: number) {
  await field.evaluate(
    (element, offsets) => {
      if (!(element instanceof HTMLTextAreaElement)) throw new Error("Missing textarea");
      element.focus();
      element.setSelectionRange(offsets.start, offsets.end);
    },
    { start, end },
  );
}

test.describe("text editing across window blur and recovery", () => {
  const sheet: Sheet = {
    version: 1,
    name: "BlurText",
    layers: [
      {
        ...newLayer(LayerId.make("note"), "Text", { x: 80, y: 80, width: 380, height: 64 }),
        name: "Note",
        text: "Harbor light",
        fontSize: 32,
      },
    ],
  };

  test("stays open with its selection across another tab and keeps one undo step", async ({
    page,
    context,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    await button(page, "Note").click();
    await page.keyboard.press("Enter");
    const field = page.getByLabel("Edit on canvas");
    await expect(field).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type("house");
    await expect(field).toHaveValue("Harbor lighthouse");
    await selectRange(field, 7, 17);
    await expect(page.getByRole("toolbar", { name: "Format selected text" })).toBeVisible();

    // Switching to another tab blurs the window; editing and selection must stay open.
    const otherTab = await context.newPage();
    await otherTab.goto("about:blank");
    await otherTab.bringToFront();

    // Even while another tab is active, the editor remains mounted and persisted to localStorage.
    await expect(field).toHaveCount(1);
    await expect
      .poll(async () => {
        const raw = await savedText(page);

        return raw !== null && raw.includes("Harbor lighthouse");
      })
      .toBe(true);

    // Return to the Draftroom tab and verify the exact selection is still active.
    await page.bringToFront();
    await otherTab.close();
    await expect(field).toBeFocused();

    const offsets = await field.evaluate((element) => {
      if (!(element instanceof HTMLTextAreaElement)) throw new Error("Missing textarea");

      return [element.selectionStart, element.selectionEnd] as const;
    });

    expect(offsets).toEqual([7, 17]);
    await expect(page.getByRole("toolbar", { name: "Format selected text" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("text-after-tab-return.png") });

    // Replacing the preserved selection continues cleanly and commits as one undo step.
    await page.keyboard.type("beacon");
    await expect(field).toHaveValue("Harbor beacon");
    await field.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(page.locator('[data-id="note"] .copy')).toHaveText("Harbor beacon");

    await page.keyboard.press("Control+z");
    await expect(page.locator('[data-id="note"] .copy')).toHaveText("Harbor light");
    await page.keyboard.press("Control+Shift+z");
    await expect(page.locator('[data-id="note"] .copy')).toHaveText("Harbor beacon");
  });

  test("keeps typed text safe if the tab is closed or crashes while editing", async ({
    page,
    context,
  }) => {
    await openSheet(page, sheet);

    await button(page, "Note").click();
    await page.keyboard.press("Enter");
    const field = page.getByLabel("Edit on canvas");
    await expect(field).toBeFocused();
    await field.fill("Saved before crash");

    // Wait for the crash-safety checkpoint while the editor stays open (no blur/close event).
    await expect
      .poll(async () => {
        const raw = await savedText(page);

        return raw !== null && raw.includes("Saved before crash");
      })
      .toBe(true);

    // Simulate a sudden crash/close without closing the text editor: open a fresh tab on the same origin.
    const recovered = await context.newPage();
    await recovered.goto("/");
    await expect(recovered.locator('[data-id="note"] .copy')).toHaveText("Saved before crash");
    await recovered.close();
  });

  test("keeps a newly drawn text layer safe if the tab closes before exiting edit mode", async ({
    page,
    context,
  }) => {
    await openSheet(page, sheet);

    await page.keyboard.press("t");
    const stage = await page.getByTestId("canvas").boundingBox();

    if (stage === null) throw new Error("Missing canvas");
    await page.mouse.click(stage.x + 260, stage.y + 320);
    const field = page.getByLabel("Edit on canvas");
    await expect(field).toBeFocused();
    await page.keyboard.type("Fresh caption");

    await expect
      .poll(async () => {
        const raw = await savedText(page);

        return raw !== null && raw.includes("Fresh caption");
      })
      .toBe(true);

    const recovered = await context.newPage();
    await recovered.goto("/");
    await expect(recovered.locator(".copy", { hasText: "Fresh caption" })).toBeVisible();
    await recovered.close();
  });
});

test.describe("selection chrome hides temporarily on nudge, undo/redo, and Selection colors", () => {
  const frameId = LayerId.make("card");

  const sheet: Sheet = {
    version: 1,
    name: "ChromeHide",
    layers: [
      {
        ...newLayer(frameId, "Frame", { x: 80, y: 80, width: 320, height: 200 }),
        name: "Card",
        fill: "#ffffff",
      },
      {
        ...newLayer(
          LayerId.make("chip-a"),
          "Rectangle",
          { x: 24, y: 24, width: 100, height: 70 },
          frameId,
        ),
        name: "Chip A",
        fill: "#3b82f6",
      },
      {
        ...newLayer(
          LayerId.make("chip-b"),
          "Rectangle",
          { x: 148, y: 24, width: 100, height: 70 },
          frameId,
        ),
        name: "Chip B",
        fill: "#3b82f6",
      },
    ],
  };

  test("hides outlines, handles, and size label while nudging and on undo/redo, returning after timeout or pointer move", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    await button(page, "Chip A").click();
    const outlines = page.locator(".selection-overlay .bounds");
    const handles = page.locator(".selection-overlay [data-handle]");
    const sizeLabel = page.getByTestId("selection-size");

    await expect(outlines).toHaveCount(1);
    await expect(handles).not.toHaveCount(0);
    await expect(sizeLabel).toBeVisible();

    await stopClock(page);

    // Nudging hides outlines, handles, and the size label immediately.
    await page.keyboard.press("ArrowRight");
    await expect(outlines).toHaveCount(0);
    await expect(handles).toHaveCount(0);
    await expect(sizeLabel).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("chrome-hidden-nudge.png") });

    // They return automatically shortly after the last arrow key.
    await page.clock.runFor(700);
    await expect(outlines).toHaveCount(1);
    await expect(handles).not.toHaveCount(0);
    await expect(sizeLabel).toBeVisible();

    // Pointer movement restores them immediately without waiting for the timer.
    await page.keyboard.press("ArrowDown");
    await expect(outlines).toHaveCount(0);
    await page.mouse.move(400, 400);
    await expect(outlines).toHaveCount(1);
    await expect(sizeLabel).toBeVisible();

    // Undo and redo also hide outlines, handles, and size label briefly.
    await page.keyboard.press("Control+z");
    await expect(outlines).toHaveCount(0);
    await expect(handles).toHaveCount(0);
    await expect(sizeLabel).toHaveCount(0);
    await page.mouse.move(440, 420);
    await expect(outlines).toHaveCount(1);

    await page.keyboard.press("Control+Shift+z");
    await expect(outlines).toHaveCount(0);
    await expect(sizeLabel).toHaveCount(0);
    await page.clock.runFor(700);
    await expect(outlines).toHaveCount(1);
    await expect(sizeLabel).toBeVisible();
  });

  test("hides selection chrome while changing a color in Selection colors", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    await button(page, "Card").click();
    const outlines = page.locator(".selection-overlay .bounds");
    const handles = page.locator(".selection-overlay [data-handle]");
    const sizeLabel = page.getByTestId("selection-size");

    await expect(outlines).toHaveCount(1);
    await expect(sizeLabel).toBeVisible();

    const swatch = page.getByRole("button", { name: "Selection color swatch #3B82F6" });
    await swatch.click();
    await expect(
      page.getByRole("dialog", { name: "Selection color #3B82F6 color picker" }),
    ).toBeVisible();

    // Opening the picker changes nothing, so the outlines stay until the color changes.
    await expect(outlines).toHaveCount(1);
    const value = page.getByRole("dialog").getByLabel("Color value", { exact: true });
    await stopClock(page);
    await value.fill("#0ea5e9");
    await value.press("Enter");
    await expect(outlines).toHaveCount(0);
    await expect(handles).toHaveCount(0);
    await expect(sizeLabel).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("chrome-hidden-selection-colors.png") });

    // The outlines come back while the picker is still open.
    await page.clock.runFor(700);
    await expect(outlines).toHaveCount(1);
    await expect(value).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(handles).not.toHaveCount(0);
    await expect(sizeLabel).toBeVisible();

    // Editing a Selection colors hex field directly also hides chrome briefly.
    const hexField = page.getByLabel("Selection color #0EA5E9", { exact: true });
    await hexField.fill("#059669");
    await hexField.press("Enter");
    await expect(outlines).toHaveCount(0);
    await expect(sizeLabel).toHaveCount(0);
    await page.clock.runFor(700);
    await expect(outlines).toHaveCount(1);
    await expect(sizeLabel).toBeVisible();
  });
});

test.describe("Mod while resizing a frame keeps children in place", () => {
  const frameId = LayerId.make("shell");

  const sheet: Sheet = {
    version: 1,
    name: "ModResize",
    layers: [
      {
        ...newLayer(frameId, "Frame", { x: 160, y: 120, width: 220, height: 160 }),
        name: "Shell",
        fill: "#ffffff",
      },
      {
        ...newLayer(
          LayerId.make("badge"),
          "Rectangle",
          { x: 130, y: 30, width: 60, height: 50 },
          frameId,
        ),
        name: "Badge",
        fill: "#f97316",
        pins: { horizontal: "end", vertical: "stretch" },
      },
    ],
  };

  test("toggling Control mid-drag switches immediately and commits in one undo step", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    await button(page, "Shell").click();
    const badge = page.locator('[data-id="badge"]');
    const beforeBadge = await badge.boundingBox();
    const grip = await page.locator('[data-resize="shell"][data-handle="nw"]').boundingBox();

    if (beforeBadge === null || grip === null) throw new Error("Missing resize geometry");
    const cx = grip.x + grip.width / 2;
    const cy = grip.y + grip.height / 2;

    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx - 50, cy - 40, { steps: 4 });

    // Without Mod, the stretched/end-pinned child moves and stretches with the frame.
    const withoutMod = await badge.boundingBox();

    if (withoutMod === null) throw new Error("Missing badge box");
    expect(withoutMod.height).toBeCloseTo(beforeBadge.height + 40, 1);

    // Pressing Control mid-drag immediately restores the child to its exact canvas box.
    await page.keyboard.down("Control");

    const withMod = await badge.boundingBox();

    if (withMod === null) throw new Error("Missing badge box with Mod");
    expect(withMod.x).toBeCloseTo(beforeBadge.x, 1);
    expect(withMod.y).toBeCloseTo(beforeBadge.y, 1);
    expect(withMod.width).toBeCloseTo(beforeBadge.width, 1);
    expect(withMod.height).toBeCloseTo(beforeBadge.height, 1);
    await page.screenshot({ path: info.outputPath("mod-resize-frame-children-fixed.png") });

    // Releasing Control mid-drag immediately switches back to pinned resizing.
    await page.keyboard.up("Control");

    const releasedMod = await badge.boundingBox();

    if (releasedMod === null) throw new Error("Missing badge box after release");
    expect(releasedMod.height).toBeCloseTo(beforeBadge.height + 40, 1);

    // Press Control again and release mouse to commit in one undo step.
    await page.keyboard.down("Control");
    await page.mouse.up();
    await page.keyboard.up("Control");

    const committed = await badge.boundingBox();

    if (committed === null) throw new Error("Missing committed badge box");
    expect(committed.x).toBeCloseTo(beforeBadge.x, 1);
    expect(committed.y).toBeCloseTo(beforeBadge.y, 1);
    expect(committed.height).toBeCloseTo(beforeBadge.height, 1);

    // One undo restores both frame and child.
    await page.keyboard.press("Control+z");
    await expect(page.locator('[data-id="shell"]')).toHaveCSS("width", "220px");
    await expect(badge).toHaveCSS("left", "130px");
  });
});

test.describe("Mod while dropping into a flex frame makes layer Absolute", () => {
  const stackId = LayerId.make("flex-row");

  const sheet: Sheet = {
    version: 1,
    name: "ModDrop",
    layers: [
      {
        ...newLayer(stackId, "Frame", { x: 80, y: 80, width: 320, height: 180 }),
        name: "Flex Row",
        fill: "#f4f4f8",
        layout: { direction: "row", gap: 12, padding: 16, align: "start", justify: "start" },
      },
      {
        ...newLayer(
          LayerId.make("slot-a"),
          "Rectangle",
          { x: 0, y: 0, width: 80, height: 60 },
          stackId,
        ),
        name: "Slot A",
        fill: "#3b82f6",
      },
      {
        ...newLayer(
          LayerId.make("slot-b"),
          "Rectangle",
          { x: 0, y: 0, width: 80, height: 60 },
          stackId,
        ),
        name: "Slot B",
        fill: "#10b981",
      },
      {
        ...newLayer(LayerId.make("floater"), "Rectangle", { x: 80, y: 310, width: 70, height: 50 }),
        name: "Floater",
        fill: "#ef4444",
      },
    ],
  };

  test("drops a layer into a flex frame as Absolute at the drop spot and undoes in one step", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    const stack = page.locator('[data-id="flex-row"]');
    const slotB = page.locator('[data-id="slot-b"]');
    const floater = page.locator('[data-id="floater"]');
    const stackBox = await stack.boundingBox();
    const beforeB = await slotB.boundingBox();
    const startBox = await floater.boundingBox();

    if (stackBox === null || beforeB === null || startBox === null)
      throw new Error("Missing drop geometry");

    const fromX = startBox.x + startBox.width / 2;
    const fromY = startBox.y + startBox.height / 2;
    const dropX = stackBox.x + 240;
    const dropY = stackBox.y + 125;

    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.keyboard.down("Control");
    await page.mouse.move(dropX, dropY, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Control");

    // The dropped layer is now a child of the flex frame with Absolute positioning at the drop place.
    const dropped = page.locator('[data-id="flex-row"] [data-id="floater"]');
    await expect(dropped).toHaveCount(1);

    const droppedBox = await dropped.boundingBox();
    const afterB = await slotB.boundingBox();

    if (droppedBox === null || afterB === null) throw new Error("Missing dropped geometry");
    expect(droppedBox.x + droppedBox.width / 2).toBeCloseTo(dropX, 2);
    expect(droppedBox.y + droppedBox.height / 2).toBeCloseTo(dropY, 2);
    // Existing flex siblings did not move.
    expect(afterB.x).toBeCloseTo(beforeB.x, 1);
    expect(afterB.y).toBeCloseTo(beforeB.y, 1);

    await expect(button(page, "Floater").getByTitle("Absolute position")).toBeVisible();
    await page.screenshot({ path: info.outputPath("mod-drop-flex-absolute.png") });

    // Survives reload and undoes cleanly in one step.
    await page.reload();
    await expect(page.locator('[data-id="flex-row"] [data-id="floater"]')).toHaveCount(1);

    // One undo (in fresh tab or before reload) — test undo on a fresh load.
    await openSheet(page, sheet);
    const s2 = await stack.boundingBox();
    const f2 = await floater.boundingBox();

    if (s2 === null || f2 === null) throw new Error("Missing boxes");
    await page.mouse.move(f2.x + f2.width / 2, f2.y + f2.height / 2);
    await page.mouse.down();
    await page.keyboard.down("Control");
    await page.mouse.move(s2.x + 240, s2.y + 125, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Control");
    await expect(page.locator('[data-id="flex-row"] [data-id="floater"]')).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await expect(page.locator('[data-id="flex-row"] [data-id="floater"]')).toHaveCount(0);
    await expect(page.locator('[data-id="floater"]')).toHaveCount(1);
  });
});

test.describe("Enter on a hidden text layer shows it and opens the editor", () => {
  const sheet: Sheet = {
    version: 1,
    name: "HiddenText",
    layers: [
      {
        ...newLayer(LayerId.make("secret"), "Text", { x: 100, y: 100, width: 320, height: 60 }),
        name: "Secret",
        text: "Hidden note",
        hidden: true,
      },
      {
        ...newLayer(LayerId.make("locked-secret"), "Text", {
          x: 100,
          y: 200,
          width: 320,
          height: 60,
        }),
        name: "Locked secret",
        text: "Stay hidden",
        hidden: true,
        locked: true,
      },
    ],
  };

  test("unhides and edits a hidden text layer as one undo step with typed text, skipping locked layers", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    // Locked hidden text stays hidden when pressing Enter.
    await button(page, "Locked secret").click();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Edit on canvas")).toHaveCount(0);
    await expect(page.locator('[data-id="locked-secret"]')).toHaveCount(0);

    // Unlocked hidden text shows and opens the inline editor on Enter.
    await button(page, "Secret").click();
    await expect(page.locator('[data-id="secret"]')).toHaveCount(0);
    await page.keyboard.press("Enter");

    const field = page.getByLabel("Edit on canvas");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Hidden note");
    await page.screenshot({ path: info.outputPath("hidden-text-revealed-editing.png") });

    await field.fill("Revealed note");
    await field.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(page.locator('[data-id="secret"] .copy')).toHaveText("Revealed note");

    // One undo reverts both the typed text and hides the layer again.
    await page.keyboard.press("Control+z");
    await expect(page.locator('[data-id="secret"]')).toHaveCount(0);

    // Redo restores both visibility and the typed text in one step.
    await page.keyboard.press("Control+Shift+z");
    await expect(page.locator('[data-id="secret"] .copy')).toHaveText("Revealed note");
  });
});

test.describe("double-click, hold and drag moves the inner layer at every depth", () => {
  const boardId = LayerId.make("board");
  const outerId = LayerId.make("outer");
  const middleId = LayerId.make("middle");
  const innerId = LayerId.make("inner");

  const sheet: Sheet = {
    version: 1,
    name: "DeepHoldDrag",
    layers: [
      {
        ...newLayer(boardId, "Frame", { x: 60, y: 60, width: 420, height: 320 }),
        name: "Board",
        fill: "#ffffff",
      },
      {
        ...newLayer(outerId, "Frame", { x: 30, y: 30, width: 340, height: 240 }, boardId),
        name: "Outer",
        fill: "#eef2ff",
      },
      {
        ...newLayer(middleId, "Frame", { x: 30, y: 30, width: 220, height: 150 }, outerId),
        name: "Middle",
        fill: "#dbeafe",
      },
      {
        ...newLayer(innerId, "Rectangle", { x: 30, y: 30, width: 80, height: 60 }, middleId),
        name: "Inner",
        fill: "#2563eb",
      },
    ],
  };

  test("selects on the second press and drags the nested layer at 2 and 3 levels deep", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    const outer = page.locator('[data-id="outer"]');
    const middle = page.locator('[data-id="middle"]');
    const inner = page.locator('[data-id="inner"]');

    const beforeOuter = await outer.boundingBox();
    const beforeMiddle = await middle.boundingBox();
    const beforeInner = await inner.boundingBox();

    if (beforeOuter === null || beforeMiddle === null || beforeInner === null)
      throw new Error("Missing nested geometry");

    const x = beforeInner.x + beforeInner.width / 2;
    const y = beforeInner.y + beforeInner.height / 2;

    const clicks = await timedClicks(page);

    // Click 1 selects Outer; second press immediately selects Middle and drags ONLY Middle.
    await clicks({ x, y, count: 2, hold: true });
    await expect(page.getByLabel("Layer name", { exact: true })).toHaveValue("Middle");
    await page.mouse.move(x + 40, y + 25, { steps: 5 });
    await page.mouse.up();

    const afterOuter1 = await outer.boundingBox();
    const afterMiddle1 = await middle.boundingBox();

    if (afterOuter1 === null || afterMiddle1 === null) throw new Error("Missing boxes after drag");
    expect(afterOuter1.x).toBeCloseTo(beforeOuter.x, 1);
    expect(afterOuter1.y).toBeCloseTo(beforeOuter.y, 1);
    expect(afterMiddle1.x).toBeCloseTo(beforeMiddle.x + 40, 1);
    expect(afterMiddle1.y).toBeCloseTo(beforeMiddle.y + 25, 1);

    // Undo and go down to Inner (3 levels deep) with two fast double clicks, the last press held.
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Shift+Escape");
    await clicks({ x, y, count: 3 });
    await expect(page.getByLabel("Layer name", { exact: true })).toHaveValue("Middle");
    await page.keyboard.press("Shift+Escape");
    await clicks({ x, y, count: 4, hold: true });
    await expect(page.getByLabel("Layer name", { exact: true })).toHaveValue("Inner");
    await page.mouse.move(x + 50, y + 30, { steps: 5 });
    await page.mouse.up();

    const afterMiddle2 = await middle.boundingBox();
    const afterInner2 = await inner.boundingBox();

    if (afterMiddle2 === null || afterInner2 === null) throw new Error("Missing inner boxes");
    expect(afterMiddle2.x).toBeCloseTo(beforeMiddle.x, 1);
    expect(afterMiddle2.y).toBeCloseTo(beforeMiddle.y, 1);
    expect(afterInner2.x).toBeCloseTo(beforeInner.x + 50, 1);
    expect(afterInner2.y).toBeCloseTo(beforeInner.y + 30, 1);
    await page.screenshot({ path: info.outputPath("double-click-hold-drag-inner.png") });
  });
});

test.describe("floating windows move by title, clamp, reset on double-click, and close on Enter", () => {
  const sheet: Sheet = {
    version: 1,
    name: "FloatingWindows",
    layers: [
      {
        ...newLayer(LayerId.make("card"), "Rectangle", { x: 120, y: 120, width: 180, height: 120 }),
        name: "Card",
        fill: "#6346ed",
      },
      {
        ...newLayer(LayerId.make("copy"), "Text", { x: 120, y: 280, width: 240, height: 48 }),
        name: "Copy",
        text: "Floating test",
      },
    ],
  };

  test("color picker drags by title, stays in view, resets on double-click, and closes on Enter only outside fields", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    await button(page, "Card").click();
    await button(page, "Color").click();
    const picker = page.locator("dialog.color-popover");
    await expect(picker).toBeVisible();

    const initial = await picker.boundingBox();
    const header = picker.locator(".cp-header");
    const headerBox = await header.boundingBox();

    if (initial === null || headerBox === null) throw new Error("Missing color picker geometry");

    // Drag the picker by the empty center of its title bar toward the top-left corner and past it.
    const grabX = headerBox.x + headerBox.width / 2;
    const grabY = headerBox.y + headerBox.height / 2;
    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    await page.mouse.move(grabX - 900, grabY - 600, { steps: 6 });
    await page.mouse.up();

    const clamped = await picker.boundingBox();

    if (clamped === null) throw new Error("Missing clamped picker box");
    expect(clamped.x).toBeGreaterThanOrEqual(8);
    expect(clamped.y).toBeGreaterThanOrEqual(8);
    expect(clamped.x).toBeLessThan(initial.x - 100);
    await page.screenshot({ path: info.outputPath("floating-picker-dragged.png") });

    // Double-click the title bar to put the picker back where it opened.
    const movedHeader = await header.boundingBox();

    if (movedHeader === null) throw new Error("Missing moved header box");
    await page.mouse.dblclick(
      movedHeader.x + movedHeader.width / 2,
      movedHeader.y + movedHeader.height / 2,
    );

    const restored = await picker.boundingBox();

    if (restored === null) throw new Error("Missing restored picker box");
    expect(restored.x).toBeCloseTo(initial.x, 1);
    expect(restored.y).toBeCloseTo(initial.y, 1);

    // Enter inside a color text field commits the color without closing the picker.
    const valueField = picker.getByLabel("Color value", { exact: true });
    await valueField.fill("#10b981");
    await valueField.press("Enter");
    await expect(picker).toBeVisible();
    await expect(page.locator('[data-id="card"]')).toHaveCSS(
      "background-color",
      "rgb(16, 185, 129)",
    );

    // Enter when focus is on the 2D color area slider (not a text field) closes the picker.
    await picker.getByRole("slider", { name: "Saturation and brightness" }).focus();
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(0);
  });

  test("formatting panel and shortcut panel drag, reset on double-click, and close on Enter", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    await button(page, "Copy").click();
    await button(page, "Text settings").click();
    const formatting = page.locator("section.formatting-panel");
    await expect(formatting).toBeVisible();
    const startFmt = await formatting.boundingBox();
    const fmtHead = await formatting.locator(".formatting-head").boundingBox();

    if (startFmt === null || fmtHead === null) throw new Error("Missing formatting panel geometry");

    const fmtStartX = fmtHead.x + 60;
    const fmtStartY = fmtHead.y + fmtHead.height / 2;
    await page.mouse.move(fmtStartX, fmtStartY);
    await page.mouse.down();
    await page.mouse.move(fmtStartX - 200, fmtStartY + 80, { steps: 5 });
    await page.mouse.up();

    const movedFmt = await formatting.boundingBox();

    if (movedFmt === null) throw new Error("Missing moved formatting box");
    expect(movedFmt.x).toBeCloseTo(startFmt.x - 200, 1);
    expect(movedFmt.y).toBeCloseTo(startFmt.y + 80, 1);

    const movedFmtHead = await formatting.locator(".formatting-head").boundingBox();

    if (movedFmtHead === null) throw new Error("Missing moved formatting head");
    await page.mouse.dblclick(movedFmtHead.x + 60, movedFmtHead.y + movedFmtHead.height / 2);

    const resetFmt = await formatting.boundingBox();

    if (resetFmt === null) throw new Error("Missing reset formatting box");
    expect(resetFmt.x).toBeCloseTo(startFmt.x, 1);
    expect(resetFmt.y).toBeCloseTo(startFmt.y, 1);

    await page.keyboard.press("Enter");
    await expect(formatting).toHaveCount(0);

    // Keyboard shortcuts panel drags, resets on title double-click, and closes on Enter.
    await page.keyboard.press("Control+Shift+?");
    const shortcuts = page.locator("section.shortcut-panel");
    await expect(shortcuts).toBeVisible();
    const startSc = await shortcuts.boundingBox();
    const scHead = await shortcuts.locator(".shortcut-title").boundingBox();

    if (startSc === null || scHead === null) throw new Error("Missing shortcut panel geometry");

    const scStartX = scHead.x + 80;
    const scStartY = scHead.y + scHead.height / 2;
    await page.mouse.move(scStartX, scStartY);
    await page.mouse.down();
    await page.mouse.move(scStartX + 140, scStartY + 100, { steps: 5 });
    await page.mouse.up();

    const movedSc = await shortcuts.boundingBox();

    if (movedSc === null) throw new Error("Missing moved shortcut panel");
    expect(movedSc.x).toBeCloseTo(startSc.x + 140, 1);

    const movedScHead = await shortcuts.locator(".shortcut-title").boundingBox();

    if (movedScHead === null) throw new Error("Missing moved shortcut head");
    await page.mouse.dblclick(movedScHead.x + 80, movedScHead.y + movedScHead.height / 2);

    const resetSc = await shortcuts.boundingBox();

    if (resetSc === null) throw new Error("Missing reset shortcut panel");
    expect(resetSc.x).toBeCloseTo(startSc.x, 1);
    expect(resetSc.y).toBeCloseTo(startSc.y, 1);

    await page.keyboard.press("Enter");
    await expect(shortcuts).toHaveCount(0);
  });
});

test.describe("color fields accept loose text", () => {
  const sheet: Sheet = {
    version: 1,
    name: "LooseColors",
    layers: [
      {
        ...newLayer(LayerId.make("swatch"), "Rectangle", {
          x: 100,
          y: 100,
          width: 160,
          height: 120,
        }),
        name: "Swatch",
        fill: "#6346ed",
      },
      {
        ...newLayer(LayerId.make("mate"), "Rectangle", { x: 300, y: 100, width: 160, height: 120 }),
        name: "Mate",
        fill: "#6346ed",
      },
    ],
  };

  test("accepts semicolons, declarations, quotes, and spaces in fill hex, picker value, and Selection colors", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    await button(page, "Swatch").click();
    const swatch = page.locator('[data-id="swatch"]');
    const fillHex = page.getByLabel("Fill hex", { exact: true });

    await fillHex.fill("red;");
    await fillHex.press("Enter");
    await expect(swatch).toHaveCSS("background-color", "rgb(255, 0, 0)");

    await fillHex.fill("  '#0f0;'  ");
    await fillHex.press("Enter");
    await expect(swatch).toHaveCSS("background-color", "rgb(0, 255, 0)");

    await fillHex.fill("background: blue;");
    await fillHex.press("Enter");
    await expect(swatch).toHaveCSS("background-color", "rgb(0, 0, 255)");

    await fillHex.fill('  "rgb(1 2 3);"  ');
    await fillHex.press("Enter");
    await expect(swatch).toHaveCSS("background-color", "rgb(1, 2, 3)");

    // Invalid multi-declaration input still reverts to the saved color.
    await fillHex.fill("background: red; color: blue;");
    await fillHex.press("Enter");
    await expect(swatch).toHaveCSS("background-color", "rgb(1, 2, 3)");

    // Floating color picker's Color value field also accepts loose CSS text.
    await button(page, "Color").click();

    const valueField = page.locator("dialog.color-popover").getByLabel("Color value", {
      exact: true,
    });

    await valueField.fill("color: rgb(12 34 56 / 50%);");
    await valueField.press("Enter");
    await expect(swatch).toHaveCSS("background-color", "rgba(12, 34, 56, 0.5)");
    await page.keyboard.press("Escape");

    // Selection colors also accepts loose color text.
    await button(page, "Swatch").click();
    await button(page, "Mate").click({ modifiers: ["Shift"] });
    const selInput = page.getByLabel("Selection color #6346ED", { exact: true });
    await selInput.fill("background: #f59e0b;");
    await selInput.press("Enter");
    await expect(page.locator('[data-id="mate"]')).toHaveCSS(
      "background-color",
      "rgb(245, 158, 11)",
    );
  });
});

test.describe("path editing with P, M, half-pixel snapping, and SVG wrapper", () => {
  test("wraps a new empty-canvas path in an SVG, edits with P and M without leaving, and snaps to half pixels", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await page.goto("/");
    await button(page, "New document").click();
    await page.keyboard.press("Control+0");

    // Draw an open path on empty canvas -> creates an SVG wrapper holding the Path in one undo step.
    await page.keyboard.press("p");
    await page.mouse.click(520, 420);
    await page.mouse.click(620, 420);
    await page.keyboard.press("Enter");

    const svgGroup = page.locator('[data-name="SVG"][data-group="true"]');
    const pathLayer = svgGroup.locator('[data-kind="Path"]');
    await expect(svgGroup).toHaveCount(1);
    await expect(pathLayer).toHaveCount(1);

    // Undo removes both SVG and Path together; Redo restores them.
    await page.keyboard.press("Control+z");
    await expect(svgGroup).toHaveCount(0);
    await page.keyboard.press("Control+Shift+z");
    await expect(pathLayer).toHaveCount(1);

    // Enter path edit mode (starts in Move tool), then press P to switch to Pen without leaving.
    await page.keyboard.press("Enter");
    const overlay = page.locator(".pen-overlay");
    await expect(overlay).toHaveAttribute("data-pen-tool", "move");
    const nodes = page.locator('[data-pen="node"]');
    await expect(nodes).toHaveCount(2);

    await page.keyboard.press("p");
    await expect(overlay).toHaveAttribute("data-pen-tool", "pen");
    await expect(nodes).toHaveCount(2);

    // Continue the open path from the end point by clicking empty canvas.
    await page.mouse.click(720, 480);
    await expect(nodes).toHaveCount(3);
    await expect(overlay).toHaveAttribute("data-pen-tool", "pen");

    // Add a point on the first segment by clicking it in Pen mode.
    await page.mouse.click(570, 420);
    await expect(nodes).toHaveCount(4);

    // Drag an interior point in Pen mode to give it smooth curve handles without moving its anchor.
    const midBox = await nodes.nth(1).boundingBox();

    if (midBox === null) throw new Error("Missing middle node box");
    const midX = midBox.x + midBox.width / 2;
    const midY = midBox.y + midBox.height / 2;
    await page.mouse.move(midX, midY);
    await page.mouse.down();
    await page.mouse.move(midX + 24, midY - 18, { steps: 5 });
    await page.mouse.up();
    await expect(pathLayer.locator("svg path")).toHaveAttribute("d", /C/);
    await page.screenshot({ path: info.outputPath("path-edit-pen-mode.png") });

    // Clicking that interior point without dragging removes it in Pen mode.
    await page.mouse.click(midX, midY);
    await expect(nodes).toHaveCount(3);

    // Press M to switch back to Move tool without leaving edit mode, and drag a point.
    await page.keyboard.press("m");
    await expect(overlay).toHaveAttribute("data-pen-tool", "move");
    const lastBox = await nodes.nth(2).boundingBox();

    if (lastBox === null) throw new Error("Missing last node box");
    const lastX = lastBox.x + lastBox.width / 2;
    const lastY = lastBox.y + lastBox.height / 2;
    await page.mouse.move(lastX, lastY);
    await page.mouse.down();
    await page.mouse.move(lastX + 20, lastY + 10, { steps: 4 });
    await page.mouse.up();

    const movedBox = await nodes.nth(2).boundingBox();

    if (movedBox === null) throw new Error("Missing moved node box");
    expect(movedBox.x + movedBox.width / 2).toBeCloseTo(lastX + 20, 1);
    expect(movedBox.y + movedBox.height / 2).toBeCloseTo(lastY + 10, 1);

    // Zoom in to 200% and verify points snap to half pixels (0.5) when pixel snapping is enabled.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+=");
    await page.keyboard.press("Control+=");
    await page.keyboard.press("p");
    await page.mouse.click(500, 300);
    await page.mouse.click(541, 300);
    await page.keyboard.press("Enter");

    const secondPath = page.locator('[data-kind="Path"]').last().locator("svg path");
    const snappedD = await secondPath.getAttribute("d");
    expect(snappedD).toMatch(/\.5\b/);
  });

  test("keeps old standalone Path layers unchanged without wrapping them", async ({ page }) => {
    const legacy: Sheet = {
      version: 1,
      name: "LegacyPath",
      layers: [
        {
          ...newLayer(LayerId.make("old-path"), "Path", { x: 100, y: 100, width: 120, height: 60 }),
          name: "Legacy",
          fillEnabled: false,
          border: { color: "#111111", width: 2, placement: "center" },
          path: {
            width: 120,
            height: 60,
            closed: false,
            nodes: [
              { x: 0, y: 0 },
              { x: 120, y: 60 },
            ],
          },
        },
      ],
    };

    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, legacy, "legacy-path.json");
    await expect(page.locator(".camera > [data-id='old-path'][data-kind='Path']")).toHaveCount(1);
    await expect(page.locator('[data-name="SVG"]')).toHaveCount(0);
  });
});

test.describe("wrapping a picture layer in a frame keeps the picture layer", () => {
  test("Shift+F and Wrap in frame keep primary and stacked image layers intact inside a new Frame", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await page.goto("/");

    const src = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 120;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Missing canvas context");
      ctx.fillStyle = "#1d4ed8";
      ctx.fillRect(0, 0, 160, 120);
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(80, 60, 36, 0, Math.PI * 2);
      ctx.fill();

      return canvas.toDataURL("image/png");
    });

    const sheet: Sheet = {
      version: 1,
      name: "PictureWrap",
      layers: [
        {
          ...newLayer(LayerId.make("photo"), "Rectangle", {
            x: 120,
            y: 120,
            width: 160,
            height: 120,
          }),
          name: "Photo",
          fill: { kind: "image", src, width: 160, height: 120, fit: "cover" },
        },
        {
          ...newLayer(LayerId.make("layered"), "Rectangle", {
            x: 340,
            y: 120,
            width: 160,
            height: 120,
          }),
          name: "LayeredPhoto",
          fill: "#111827",
          fillStack: {
            above: [
              {
                fill: { kind: "image", src, width: 160, height: 120, fit: "cover" },
                fillOpacity: 1,
                fillEnabled: true,
              },
            ],
            below: [],
          },
        },
      ],
    };

    await openSheet(page, sheet, "picture-wrap.json");
    await expect(page.locator('[data-id="photo"]')).toBeVisible();

    // Shift+F wraps the primary-image picture layer in a new Frame rather than converting it.
    await button(page, "Photo").click();
    await page.keyboard.press("Shift+f");
    const wrappedPhoto = page.locator('[data-kind="Frame"] > .contents > [data-id="photo"]');
    await expect(wrappedPhoto).toHaveCount(1);
    await expect(wrappedPhoto).toHaveAttribute("data-kind", "Rectangle");
    await expect(wrappedPhoto).toHaveCSS("background-image", /data:image\/png/);

    // Shift+F also wraps a rectangle whose image fill is in a stacked paint layer.
    await button(page, "LayeredPhoto").click();
    await page.keyboard.press("Shift+f");
    const wrappedLayered = page.locator('[data-kind="Frame"] > .contents > [data-id="layered"]');
    await expect(wrappedLayered).toHaveCount(1);
    await expect(wrappedLayered).toHaveAttribute("data-kind", "Rectangle");
    await page.screenshot({ path: info.outputPath("picture-wrapped-in-frame.png") });

    // Undo restores the unwrapped picture layer, and Wrap in frame wraps it again.
    await page.keyboard.press("Control+z");
    await expect(wrappedLayered).toHaveCount(0);
    await expect(page.locator('.camera > [data-id="layered"]')).toHaveCount(1);
    await button(page, "Wrap in frame").click();
    await expect(wrappedLayered).toHaveCount(1);

    // Reload preserves both wrapped picture layers.
    await page.reload();
    await expect(wrappedPhoto).toHaveCount(1);
    await expect(wrappedLayered).toHaveCount(1);
  });
});
