import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import {
  blurFilter,
  LayerId,
  PageId,
  newLayer,
  typographyOf,
  writeDesign,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { openFiles } from "./menu.ts";

const safariMacUA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";

const documentKey = "draftroom.document.v1";

function buildFixture(): DesignFile {
  const editorialPage = PageId.make("page-editorial");
  const specsPage = PageId.make("page-specs");

  const board1: Layer = {
    ...newLayer(LayerId.make("board-editorial"), "Frame", { x: 0, y: 0, width: 640, height: 420 }),
    name: "Editorial Cover",
    fill: "#f7f4ec",
    overflow: "hidden",
  };

  const swatch: Layer = {
    ...newLayer(
      LayerId.make("swatch"),
      "Rectangle",
      { x: 40, y: 150, width: 280, height: 140 },
      board1.id,
    ),
    name: "Accent Band",
    fill: {
      kind: "linear",
      angle: 120,
      stops: [
        { position: 0, color: "#1d4ed8", opacity: 1 },
        { position: 100, color: "#f97316", opacity: 1 },
      ],
    },
    radius: 18,
  };

  const headlineBase = newLayer(
    LayerId.make("headline"),
    "Text",
    { x: 40, y: 34, width: 380, height: 54 },
    board1.id,
  );

  const headline: Layer = {
    ...headlineBase,
    name: "Serif Headline",
    text: "Harbor Monograph",
    fontSize: 36,
    fill: "#16213e",
    typography: {
      ...typographyOf(headlineBase),
      family: "Source Serif 4 Variable",
      weight: 600,
    },
  };

  const bodyBase = newLayer(
    LayerId.make("body-copy"),
    "Text",
    { x: 40, y: 94, width: 360, height: 40 },
    board1.id,
  );

  const bodyCopy: Layer = {
    ...bodyBase,
    name: "Sans Copy",
    text: "Read-only viewing with bundled typography and layered glass.",
    fontSize: 15,
    fill: "#334155",
    typography: {
      ...typographyOf(bodyBase),
      family: "Inter Variable",
      weight: 400,
    },
  };

  const glassCard: Layer = {
    ...newLayer(
      LayerId.make("glass-card"),
      "Frame",
      { x: 64, y: 176, width: 232, height: 92 },
      board1.id,
    ),
    name: "Frosted Card",
    fill: "#ffffff",
    fillOpacity: 0.45,
    radius: 14,
    filters: [blurFilter(14, "backdrop")],
    border: { width: 1, color: "#ffffff", opacity: 0.7, enabled: true },
  };

  const glassLabelBase = newLayer(
    LayerId.make("glass-label"),
    "Text",
    { x: 18, y: 30, width: 190, height: 28 },
    glassCard.id,
  );

  const glassLabel: Layer = {
    ...glassLabelBase,
    name: "Glass Label",
    text: "WebKit backdrop blur",
    fontSize: 15,
    fill: "#0f172a",
    typography: {
      ...typographyOf(glassLabelBase),
      family: "Inter Variable",
      weight: 600,
    },
  };

  const rotatedBadge: Layer = {
    ...newLayer(
      LayerId.make("rotated-badge"),
      "Rectangle",
      { x: 450, y: 48, width: 130, height: 54 },
      board1.id,
    ),
    name: "Rotated Stamp",
    fill: "#be123c",
    radius: 10,
    rotation: -12,
  };

  const clippedFrame: Layer = {
    ...newLayer(
      LayerId.make("clipped-frame"),
      "Frame",
      { x: 360, y: 156, width: 112, height: 112 },
      board1.id,
    ),
    name: "Clipped Box",
    fill: "#e2e8f0",
    radius: 10,
    overflow: "hidden",
  };

  const clippedChild: Layer = {
    ...newLayer(
      LayerId.make("clipped-child"),
      "Ellipse",
      { x: 62, y: 58, width: 88, height: 88 },
      clippedFrame.id,
    ),
    name: "Clipped Orb",
    fill: "#0f766e",
  };

  const unclippedFrame: Layer = {
    ...newLayer(
      LayerId.make("unclipped-frame"),
      "Frame",
      { x: 496, y: 156, width: 108, height: 108 },
      board1.id,
    ),
    name: "Unclipped Box",
    fill: "#fef3c7",
    radius: 10,
    overflow: "visible",
  };

  const unclippedChild: Layer = {
    ...newLayer(
      LayerId.make("unclipped-child"),
      "Rectangle",
      { x: 66, y: 66, width: 64, height: 64 },
      unclippedFrame.id,
    ),
    name: "Overflow Tag",
    fill: "#6346ed",
    radius: 12,
    rotation: 16,
  };

  const board2: Layer = {
    ...newLayer(LayerId.make("board-specs"), "Frame", { x: 0, y: 0, width: 520, height: 320 }),
    name: "Specs Sheet",
    fill: "#0f172a",
    overflow: "hidden",
  };

  const specsTitleBase = newLayer(
    LayerId.make("specs-title"),
    "Text",
    { x: 36, y: 36, width: 320, height: 48 },
    board2.id,
  );

  const specsTitle: Layer = {
    ...specsTitleBase,
    name: "Specs Title",
    text: "Page Two Specs",
    fontSize: 32,
    fill: "#f8fafc",
    typography: {
      ...typographyOf(specsTitleBase),
      family: "Source Serif 4 Variable",
      weight: 600,
    },
  };

  const specsDiamond: Layer = {
    ...newLayer(
      LayerId.make("specs-diamond"),
      "Rectangle",
      { x: 340, y: 120, width: 110, height: 110 },
      board2.id,
    ),
    name: "Rotated Accent",
    fill: "#38bdf8",
    radius: 16,
    rotation: 18,
  };

  return {
    version: 2,
    name: "Safari Showcase",
    activePageId: editorialPage,
    pages: [
      {
        id: editorialPage,
        name: "Editorial",
        layers: [
          board1,
          swatch,
          headline,
          bodyCopy,
          glassCard,
          glassLabel,
          rotatedBadge,
          clippedFrame,
          clippedChild,
          unclippedFrame,
          unclippedChild,
        ],
      },
      {
        id: specsPage,
        name: "Specs",
        layers: [board2, specsTitle, specsDiamond],
      },
    ],
  };
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function seedFixture(page: Page, url = "/") {
  const encoded = await Effect.runPromise(writeDesign(buildFixture()));
  await page.goto(url);
  await page.evaluate(
    ([key, value]) => {
      localStorage.setItem(key, value);
    },
    [documentKey, encoded] as const,
  );
  await page.reload();
  await page.evaluate(async () => document.fonts.ready.then(() => true));

  return encoded;
}

test.describe("Safari viewing mode", () => {
  test.use({ userAgent: safariMacUA });

  test("opens multi-page fixture in Safari view-only mode and preserves storage across pan, zoom, page switches, blocked edits, and reload", async ({
    page,
  }, info) => {
    const initialRaw = await seedFixture(page);

    const viewerBar = page.locator('.viewer-bar[data-viewer-mode="true"]');
    await expect(viewerBar).toBeVisible();
    await expect(viewerBar.getByRole("status")).toHaveText("Safari view-only mode");

    // Editing chrome is hidden while viewer controls stay accessible.
    await Promise.all(
      [
        "Frame",
        "Rectangle",
        "Ellipse",
        "Pen",
        "Text",
        "Undo",
        "Redo",
        "New document",
        "Import images",
        "Add page",
        "Page actions",
      ].map((label) => expect(button(page, label)).toHaveCount(0)),
    );

    await expect(page.getByLabel("Document name")).toHaveAttribute("readonly", "");
    await expect(button(page, "Open document")).toBeVisible();
    await expect(button(page, "Main menu")).toBeVisible();
    await expect(button(page, "Zoom out")).toBeVisible();
    await expect(button(page, "Zoom in")).toBeVisible();
    await expect(button(page, "Zoom to fit")).toBeVisible();
    await expect(button(page, "Switch to editing")).toBeVisible();

    // Bundled web fonts, rotated layer bounds, backdrop blur, and overflow modes render cleanly.
    const headline = page.locator('[data-id="headline"]');
    const bodyCopy = page.locator('[data-id="body-copy"]');
    await expect(headline).toBeVisible();
    await expect(headline).toContainText("Harbor Monograph");
    await expect(headline.locator(".copy")).toHaveCSS("font-family", /Source Serif 4 Variable/);
    await expect(bodyCopy.locator(".copy")).toHaveCSS("font-family", /Inter Variable/);

    const fontsLoaded = await page.evaluate(() => ({
      serif: document.fonts.check('600 36px "Source Serif 4 Variable"'),
      sans: document.fonts.check('400 15px "Inter Variable"'),
    }));

    expect(fontsLoaded).toEqual({ serif: true, sans: true });

    const rotated = page.locator('[data-id="rotated-badge"]');
    await expect(rotated).toBeVisible();
    const rotatedBox = await rotated.boundingBox();
    expect(rotatedBox).not.toBeNull();
    // A 130x54 rectangle rotated -12deg spans a taller bounding box than 54px at 100% zoom.
    expect(rotatedBox?.height ?? 0).toBeGreaterThan(60);

    await expect(page.locator('[data-id="clipped-frame"] > .contents')).toHaveCSS(
      "overflow",
      "hidden",
    );
    await expect(page.locator('[data-id="unclipped-frame"] > .contents')).toHaveCSS(
      "overflow",
      "visible",
    );

    // Selecting a layer opens read-only inspection and Inspect CSS (including -webkit-backdrop-filter), without transform handles.
    const glass = page.locator('[data-id="glass-card"]');
    await expect(glass).toHaveCSS("backdrop-filter", "blur(14px)");
    await button(page, "Frosted Card").click();
    await expect(page.locator(".grip, .rotation-grip")).toHaveCount(0);
    await button(page, "Inspect CSS").click();
    const cssBox = page.getByLabel("Layer CSS", { exact: true });
    await expect(cssBox).toBeVisible();
    const cssText = await cssBox.inputValue();
    expect(cssText).toContain("backdrop-filter: blur(14px);");
    expect(cssText).toContain("-webkit-backdrop-filter: blur(14px);");

    await page.screenshot({ path: info.outputPath("safari-viewer-page1.png") });

    // Switch pages via sidebar and viewer bar without persisting activePageId changes.
    await button(page, "Switch to Specs").click();
    await expect(page.locator('[data-id="board-specs"]')).toBeVisible();
    await expect(page.locator('[data-id="board-editorial"]')).toHaveCount(0);
    await expect(page.getByLabel("Active page")).toHaveValue("page-specs");

    await page.screenshot({ path: info.outputPath("safari-viewer-page2.png") });

    await button(page, "Previous page").click();
    await expect(page.locator('[data-id="board-editorial"]')).toBeVisible();
    await expect(page.getByLabel("Active page")).toHaveValue("page-editorial");

    // Zoom via toolbar button and Safari gesture events, then fit back to canvas.
    const zoomReadout = button(page, "Actual size");
    const initialZoom = await zoomReadout.textContent();
    await button(page, "Zoom in").click();
    const zoomedIn = await zoomReadout.textContent();
    expect(zoomedIn).not.toBe(initialZoom);

    await page.locator('[data-testid="canvas"]').evaluate((element) => {
      const box = element.getBoundingClientRect();

      const fire = (type: string, scale: number) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, {
          scale: { value: scale },
          clientX: { value: box.left + box.width / 2 },
          clientY: { value: box.top + box.height / 2 },
        });
        element.dispatchEvent(event);
      };

      fire("gesturestart", 1);
      fire("gesturechange", 1.2);
      fire("gestureend", 1.2);
    });
    await expect(zoomReadout).not.toHaveText(zoomedIn ?? "");

    await button(page, "Zoom to fit").click();

    // Dragging starting on a layer pans the viewport instead of moving the layer.
    const styleBeforeDrag = await rotated.evaluate((el) => ({
      left: el.style.left,
      top: el.style.top,
    }));

    const boxBeforeDrag = await rotated.boundingBox();
    expect(boxBeforeDrag).not.toBeNull();
    const dragX = (boxBeforeDrag?.x ?? 0) + (boxBeforeDrag?.width ?? 0) / 2;
    const dragY = (boxBeforeDrag?.y ?? 0) + (boxBeforeDrag?.height ?? 0) / 2;
    await page.mouse.move(dragX, dragY);
    await page.mouse.down();
    await page.mouse.move(dragX + 60, dragY + 40, { steps: 6 });
    await page.mouse.up();

    const boxAfterDrag = await rotated.boundingBox();
    expect(Math.abs((boxAfterDrag?.x ?? 0) - ((boxBeforeDrag?.x ?? 0) + 60))).toBeLessThan(3);
    expect(Math.abs((boxAfterDrag?.y ?? 0) - ((boxBeforeDrag?.y ?? 0) + 40))).toBeLessThan(3);

    const styleAfterDrag = await rotated.evaluate((el) => ({
      left: el.style.left,
      top: el.style.top,
    }));

    expect(styleAfterDrag).toEqual(styleBeforeDrag);

    // Attempt destructive shortcuts and double-click text edit; none may mutate the document.
    await button(page, "Serif Headline").click();
    await page.keyboard.press("Delete");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Control+d");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("r");
    await page.keyboard.press("f");
    await headline.dblclick();
    await expect(page.getByLabel("Edit on canvas")).toHaveCount(0);
    await expect(headline).toBeVisible();

    // Dashboard opens cleanly in read-only mode.
    await openFiles(page);
    await expect(page.getByRole("dialog", { name: "Personal files" })).toBeVisible();
    await expect(button(page, "New file")).toHaveCount(0);
    await expect(button(page, "New folder")).toHaveCount(0);
    await button(page, "Back to editor").click();

    // A reload shows the page the viewer was on. The stored document keeps its own active page.
    await button(page, "Next page").click();
    await expect(page.locator('[data-id="board-specs"]')).toBeVisible();

    const rawBeforeReload = await page.evaluate((key) => localStorage.getItem(key), documentKey);
    expect(rawBeforeReload).toBe(initialRaw);

    await page.reload();
    await expect(viewerBar.getByRole("status")).toHaveText("Safari view-only mode");
    await expect(page.locator('[data-id="board-specs"]')).toBeVisible();
    await expect(page.locator('[data-id="board-editorial"]')).toHaveCount(0);

    const rawAfterReload = await page.evaluate((key) => localStorage.getItem(key), documentKey);
    expect(rawAfterReload).toBe(initialRaw);

    await button(page, "Previous page").click();
    await expect(page.locator('[data-id="headline"]')).toContainText("Harbor Monograph");
  });

  test("allows explicit Switch to editing and ?mode=edit override on Safari UA", async ({
    page,
  }) => {
    const initialRaw = await seedFixture(page);

    await button(page, "Switch to editing").click();
    await expect(page.locator('.viewer-bar[data-viewer-mode="true"]')).toHaveCount(0);
    await expect(button(page, "Rectangle")).toBeVisible();
    await expect(button(page, "Add page")).toBeVisible();

    await button(page, "Rotated Stamp").click();
    await page.keyboard.press("Delete");
    await expect(page.locator('[data-id="rotated-badge"]')).toHaveCount(0);

    const updatedRaw = await page.evaluate((key) => localStorage.getItem(key), documentKey);
    expect(updatedRaw).not.toBe(initialRaw);

    // Explicit ?mode=edit bypasses auto Safari viewer mode and supports -webkit-backdrop-filter import.
    await page.goto("/?mode=edit");
    await expect(page.locator('.viewer-bar[data-viewer-mode="true"]')).toHaveCount(0);
    await expect(button(page, "Rectangle")).toBeVisible();

    await page.getByLabel("Open file").setInputFiles({
      name: "webkit-glass.html",
      mimeType: "text/html",
      buffer: Buffer.from(
        '<div layer-name="WebKit Glass" style="width:180px;height:90px;background:rgba(255,255,255,0.3);-webkit-backdrop-filter:blur(9px)"></div>',
      ),
    });
    const imported = page.locator('[data-name="WebKit Glass"]');
    await expect(imported).toBeVisible();
    await expect(imported).toHaveCSS("backdrop-filter", "blur(9px)");
  });
});

test.describe("non-Safari browser", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
  });

  test("honors ?mode=view with generic View-only mode banner", async ({ page }) => {
    await page.goto("/?mode=view");
    const viewerBar = page.locator('.viewer-bar[data-viewer-mode="true"]');
    await expect(viewerBar).toBeVisible();
    await expect(viewerBar.getByRole("status")).toHaveText("View-only mode");
    await expect(button(page, "Rectangle")).toHaveCount(0);
  });
});
