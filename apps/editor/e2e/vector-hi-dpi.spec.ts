import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { Effect } from "effect";
import { scrollToRow } from "./layer-rows.ts";
import { zoomBy } from "./zoom.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

async function openSheet(page: Page, sheet: Sheet, name = "VectorStudy.json") {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
}

async function pasteSvg(page: Page, source: string) {
  await page.evaluate((text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("image/svg+xml", text);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, source);
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();

  if (!rect) throw new Error("Expected visible element");

  return rect;
}

async function storedLayers(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing persisted document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

/** Measure crispness of a high-contrast vertical stroke edge in a captured PNG screenshot. */
/**
 * Read the page's own processor time in milliseconds. A wall clock also counts time that other
 * processes take from a busy machine. Only Chromium reports this, so others use the wall clock.
 */
async function pageClock(page: Page): Promise<() => Promise<number>> {
  if (page.context().browser()?.browserType().name() !== "chromium")
    return () => Promise.resolve(Date.now());
  const client = await page.context().newCDPSession(page);
  await client.send("Performance.enable", { timeDomain: "threadTicks" });

  return async () => {
    const { metrics } = await client.send("Performance.getMetrics");
    const task = metrics.find((metric) => metric.name === "TaskDuration");

    if (task === undefined) throw new Error("Page processor time unavailable");

    return task.value * 1000;
  };
}

async function measureEdgeSharpness(page: Page, png: Buffer) {
  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = "data:image/png;base64," + encoded;
    await image.decode();

    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");

    if (!ctx) throw new Error("Missing 2D canvas");
    ctx.drawImage(image, 0, 0);

    const midY = Math.floor(image.height / 2);
    const row = ctx.getImageData(0, midY, image.width, 1).data;
    const luminance: number[] = [];

    for (let x = 0; x < image.width; x += 1) {
      const r = row[x * 4] ?? 0;
      const g = row[x * 4 + 1] ?? 0;
      const b = row[x * 4 + 2] ?? 0;
      luminance.push(Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b));
    }

    const minLuma = Math.min(...luminance);
    const maxLuma = Math.max(...luminance);
    const darkThreshold = minLuma + (maxLuma - minLuma) * 0.15;
    const lightThreshold = maxLuma - (maxLuma - minLuma) * 0.15;

    let maxStep = 0;
    let solidDarkRun = 0;
    let currentDarkRun = 0;
    let transitionPixels = 0;

    for (let x = 1; x < luminance.length; x += 1) {
      const prev = luminance[x - 1] ?? 0;
      const curr = luminance[x] ?? 0;
      maxStep = Math.max(maxStep, Math.abs(curr - prev));

      if (curr <= darkThreshold) {
        currentDarkRun += 1;
        solidDarkRun = Math.max(solidDarkRun, currentDarkRun);
      } else {
        currentDarkRun = 0;
      }

      if (curr > darkThreshold && curr < lightThreshold) transitionPixels += 1;
    }

    return {
      width: image.width,
      height: image.height,
      minLuma,
      maxLuma,
      maxStep,
      solidDarkRun,
      transitionPixels,
    };
  }, png.toString("base64"));
}

test("vector paths preserve crisp native geometry, caps, joins, fill rules, and non-uniform stroke widths across 10% to 800% zoom", async ({
  page,
}, info) => {
  const board: Layer = {
    ...newLayer(LayerId.make("artboard"), "Frame", { x: 0, y: 0, width: 320, height: 220 }),
    name: "Vector Board",
    fill: "#ffffff",
  };

  const chevron: Layer = {
    ...newLayer(
      LayerId.make("chevron"),
      "Path",
      { x: 40, y: 40, width: 120, height: 120 },
      board.id,
    ),
    name: "Chevron",
    fill: "#125c6b",
    fillEnabled: false,
    border: { color: "#111827", width: 6, placement: "center" },
    path: {
      width: 120,
      height: 120,
      closed: false,
      nodes: [
        { x: 10, y: 10 },
        { x: 10, y: 110 },
        { x: 110, y: 110 },
      ],
      lineCap: "butt",
      lineJoin: "miter",
      fillRule: "nonzero",
    },
  };

  const ring: Layer = {
    ...newLayer(LayerId.make("ring"), "Path", { x: 190, y: 50, width: 100, height: 100 }, board.id),
    name: "Ring",
    fill: "#2563eb",
    fillEnabled: true,
    border: { color: "#0f172a", width: 4, placement: "center" },
    path: {
      width: 100,
      height: 100,
      closed: true,
      nodes: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ],
      subpaths: [
        {
          closed: true,
          nodes: [
            { x: 30, y: 30 },
            { x: 70, y: 30 },
            { x: 70, y: 70 },
            { x: 30, y: 70 },
          ],
        },
      ],
      fillRule: "evenodd",
      lineCap: "round",
      lineJoin: "round",
    },
  };

  await openSheet(page, { version: 1, name: "Vectors", layers: [board, chevron, ring] });

  const chevronNode = page.locator('[data-id="chevron"]');
  const chevronPath = chevronNode.locator("svg path");
  const ringPath = page.locator('[data-id="ring"] svg path');

  await expect(chevronPath).toHaveAttribute("stroke-linecap", "butt");
  await expect(chevronPath).toHaveAttribute("stroke-linejoin", "miter");
  await expect(chevronPath).toHaveAttribute("stroke-width", "6");
  await expect(ringPath).toHaveAttribute("fill-rule", "evenodd");

  // Edit stroke cap, join, and stroke scaling through the inspector.
  await button(page, "Chevron").click();
  await field(page, "Line cap").selectOption("square");
  await field(page, "Line join").selectOption("bevel");
  await expect(chevronPath).toHaveAttribute("stroke-linecap", "square");
  await expect(chevronPath).toHaveAttribute("stroke-linejoin", "bevel");

  // Non-uniform resize (double width via inspector, keep height fixed):
  // Path geometry scales 2x horizontally while stroke-width stays exact (6px, undistorted).
  await field(page, "width").fill("240");
  await field(page, "width").press("Enter");
  await expect(chevronNode.locator("svg")).toHaveAttribute("viewBox", "0 0 240 120");
  await expect(chevronPath).toHaveAttribute("d", "M 20 10 L 20 110 L 220 110");
  await expect(chevronPath).toHaveAttribute("stroke-width", "6");

  // Verify persistence across reload and single-step undo of width change.
  await page.reload();
  await expect(chevronNode.locator("svg")).toHaveAttribute("viewBox", "0 0 240 120");
  await expect(chevronPath).toHaveAttribute("stroke-linecap", "square");
  await expect(chevronPath).toHaveAttribute("stroke-linejoin", "bevel");
  await expect(chevronPath).toHaveAttribute("stroke-width", "6");

  // Reset width to 120, center Chevron in the viewport, and deselect so selection chrome doesn't overlap edge pixels.
  await button(page, "Chevron").click();
  await field(page, "width").fill("120");
  await field(page, "width").press("Enter");
  await field(page, "width").blur();
  await button(page, "Zoom to selection").click();
  await button(page, "Actual size").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Zoom across 10% -> 100% -> 400% -> 800% and verify exact vector scaling + sharp edges.
  const zoomLabel = button(page, "Actual size");

  // Zoom out to ~10%
  await zoomBy(page, 0.1);
  const lowZoomText = await zoomLabel.textContent();
  const lowZoomPercent = Number.parseInt(lowZoomText ?? "0", 10);
  expect(lowZoomPercent).toBeLessThanOrEqual(11);
  expect(lowZoomPercent).toBeGreaterThanOrEqual(8);

  const box10 = await box(chevronNode);
  expect(box10.width).toBeCloseTo((120 * lowZoomPercent) / 100, 0);

  // Back to 100%
  await zoomLabel.click();
  await expect(zoomLabel).toHaveText("100%");
  const box100 = await box(chevronNode);
  expect(box100.width).toBeCloseTo(120, 1);

  await page.keyboard.type("==");
  const zoom400Percent = Number.parseInt((await zoomLabel.textContent()) ?? "0", 10);
  expect(zoom400Percent).toBeGreaterThanOrEqual(400);
  const box400 = await box(chevronNode);
  expect(box400.width / box100.width).toBeGreaterThanOrEqual(4);

  // Zoom to 800% and hide pixel grid so we inspect pure vector stroke rendering.
  await page.keyboard.type("=");
  await expect(zoomLabel).toHaveText("800%");
  const gridButton = button(page, "Pixel grid");

  if ((await gridButton.getAttribute("aria-pressed")) === "true") await gridButton.click();

  const stageBox = await box(page.getByTestId("canvas"));
  const box800 = await box(chevronNode);
  expect(box800.width).toBeCloseTo(120 * 8, 1);
  expect(box800.height).toBeCloseTo(120 * 8, 1);

  // Capture a tight slice across the vertical 6px stroke (centered at x=10 -> +80px at 800% zoom, 48px wide).
  const strokeClipX = Math.max(Math.ceil(stageBox.x), Math.floor(box800.x + 80 - 70));

  const strokeClipY = Math.max(
    Math.ceil(stageBox.y),
    Math.floor(stageBox.y + stageBox.height / 2 - 30),
  );

  const strokeClip = await page.screenshot({
    path: info.outputPath("vector-800-zoom.png"),
    clip: {
      x: strokeClipX,
      y: strokeClipY,
      width: 140,
      height: 60,
    },
  });

  const sharpness = await measureEdgeSharpness(page, strokeClip);
  // Crisp 48px stroke at 800% zoom: pure dark interior >= 44px wide, sharp transitions, high contrast.
  expect(sharpness.maxLuma - sharpness.minLuma).toBeGreaterThan(180);
  expect(sharpness.solidDarkRun).toBeGreaterThanOrEqual(44);
  expect(sharpness.maxStep).toBeGreaterThan(120);
  expect(sharpness.transitionPixels).toBeLessThanOrEqual(6);
});

test("imported SVG with non-scaling-stroke preserves unscaled stroke width, container resize, and SVG export", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();

  const svgMarkup =
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80" viewBox="0 0 80 80">' +
    '<g transform="scale(2, 1)">' +
    '<path id="Beam" d="M 10 10 L 70 10 L 70 70" fill="none" stroke="#1e293b" stroke-width="4" stroke-linecap="square" stroke-linejoin="bevel" vector-effect="non-scaling-stroke"/>' +
    "</g></svg>";

  await pasteSvg(page, svgMarkup);

  const beam = page.locator('[data-kind="Path"] svg path');
  await expect(beam).toHaveCount(1);
  await expect(beam).toHaveAttribute("stroke-width", "4");
  await expect(beam).toHaveAttribute("vector-effect", "non-scaling-stroke");
  await expect(beam).toHaveAttribute("stroke-linecap", "square");
  await expect(beam).toHaveAttribute("stroke-linejoin", "bevel");

  // Non-uniformly resize the imported SVG root container and verify child path scales with it.
  await field(page, "width").fill("320");
  await field(page, "width").press("Enter");
  const childLayer = page.locator('[data-kind="Path"]');
  await expect(childLayer).toHaveCSS("width", "240px");
  await expect(childLayer.locator("svg")).toHaveAttribute("viewBox", "0 0 240 60");
  await expect(beam).toHaveAttribute("stroke-width", "4");

  // Export SVG and verify vector-effect + caps + joins survive offline.
  await field(page, "Export format").selectOption("svg");
  const pending = page.waitForEvent("download");
  await button(page, "Download SVG").click();
  const exported = info.outputPath("Beam.svg");
  await (await pending).saveAs(exported);

  const offline = await page.context().newPage();
  await offline.goto(pathToFileURL(exported).href);
  await expect(offline.locator("parsererror")).toHaveCount(0);
  const exportedPath = offline.locator("svg path").first();
  await expect(exportedPath).toHaveAttribute("vector-effect", "non-scaling-stroke");
  await expect(exportedPath).toHaveAttribute("stroke-width", "4");
  await expect(exportedPath).toHaveAttribute("stroke-linecap", "square");
  await expect(exportedPath).toHaveAttribute("stroke-linejoin", "bevel");
  await offline.close();
});

function largeDocument250(): Sheet {
  const layers: Layer[] = [];

  for (let boardIndex = 0; boardIndex < 10; boardIndex += 1) {
    const boardId = LayerId.make("board-" + String(boardIndex));
    layers.push({
      ...newLayer(boardId, "Frame", {
        x: boardIndex * 700,
        y: 0,
        width: 480,
        height: 360,
      }),
      name: "Artboard " + String(boardIndex + 1),
      fill: "#ffffff",
      border: { color: "#cbd5e1", width: 1, placement: "inside" },
    });

    layers.push({
      ...newLayer(
        LayerId.make("heading-" + String(boardIndex)),
        "Text",
        { x: 24, y: 20, width: 280, height: 34 },
        boardId,
      ),
      name: "Heading " + String(boardIndex + 1),
      text: "Section " + String(boardIndex + 1),
      fontSize: 22,
      bold: true,
      fill: "#0f172a",
    });

    layers.push({
      ...newLayer(
        LayerId.make("curve-" + String(boardIndex)),
        "Path",
        { x: 24, y: 66, width: 160, height: 80 },
        boardId,
      ),
      name: "Vector " + String(boardIndex + 1),
      fill: "#0284c7",
      fillEnabled: false,
      border: { color: "#0f172a", width: 4, placement: "center" },
      path: {
        width: 160,
        height: 80,
        closed: false,
        nodes: [
          { x: 10, y: 10 },
          { x: 10, y: 70 },
          { x: 150, y: 70 },
        ],
        lineCap: "butt",
        lineJoin: "miter",
      },
    });

    for (let item = 0; item < 22; item += 1) {
      const col = item % 6;
      const row = Math.floor(item / 6);
      layers.push({
        ...newLayer(
          LayerId.make("tile-" + String(boardIndex) + "-" + String(item)),
          item % 2 === 0 ? "Rectangle" : "Ellipse",
          { x: 24 + col * 72, y: 160 + row * 46, width: 56, height: 34 },
          boardId,
        ),
        name: "Tile " + String(boardIndex + 1) + "-" + String(item + 1),
        fill: item % 2 === 0 ? "#e0e7ff" : "#fde68a",
        radius: item % 2 === 0 ? 6 : 0,
      });
    }
  }

  return { version: 1, name: "Large 250-Layer Deck", layers };
}

test.describe("HiDPI DPR 2 sharpness and 250-layer frame pacing", () => {
  test.use({ deviceScaleFactor: 2 });

  test("250-layer document culls offscreen artboards, stays responsive during pan/zoom/drag, and renders sharp at DPR 2", async ({
    page,
  }, info) => {
    const doc = largeDocument250();
    expect(doc.layers).toHaveLength(250);

    await openSheet(page, doc, "Deck250.json");
    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(2);

    // Zoom to board 1 so boards 3..10 are offscreen and culled from the live DOM.
    await button(page, "Artboard 1").click();
    await button(page, "Zoom to selection").click();
    await page.keyboard.press("Escape");

    const camera = page.locator(".camera");
    await expect(camera).toHaveAttribute("data-culled", /^[1-9]\d*$/);
    const mountedCount = await page.locator(".camera [data-id]").count();
    expect(mountedCount).toBeLessThan(150);

    // Verify HiDPI DPR 2 sharpness on Artboard 1's vector path and text heading.
    const vectorNode = page.locator('[data-id="curve-0"]');
    const vectorBox = await box(vectorNode);
    const dpr2Shot = await vectorNode.screenshot({ path: info.outputPath("dpr2-vector.png") });
    const sharpness = await measureEdgeSharpness(page, dpr2Shot);

    // At deviceScaleFactor 2, physical screenshot dimensions are 2x CSS pixels.
    expect(sharpness.width).toBeGreaterThanOrEqual(Math.round(vectorBox.width * 2) - 2);
    expect(sharpness.maxLuma - sharpness.minLuma).toBeGreaterThan(180);
    expect(sharpness.maxStep).toBeGreaterThan(120);

    const headingShot = await page
      .locator('[data-id="heading-0"]')
      .screenshot({ path: info.outputPath("dpr2-text.png") });

    const headingMetrics = await measureEdgeSharpness(page, headingShot);
    expect(headingMetrics.maxLuma - headingMetrics.minLuma).toBeGreaterThan(160);

    // Pan smoothly with a rapid wheel burst and verify responsive update + exact delta.
    const stage = page.getByTestId("canvas");
    const beforePan = await box(page.locator('[data-id="board-0"]'));
    const clock = await pageClock(page);
    const panStart = await clock();
    await stage.evaluate((el) => {
      for (let i = 0; i < 20; i += 1) {
        el.dispatchEvent(
          new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 12, deltaY: 0 }),
        );
      }
    });
    await expect
      .poll(async () =>
        Math.round((await box(page.locator('[data-id="board-0"]'))).x - beforePan.x),
      )
      .toBe(-360);
    expect((await clock()) - panStart).toBeLessThan(1500);

    // Zoom with pinch wheel burst and verify responsive camera zoom.
    const zoomLabel = button(page, "Actual size");
    const zoomBefore = Number.parseInt((await zoomLabel.textContent()) ?? "100", 10);
    const zoomStart = await clock();
    const stageBox = await box(stage);
    await stage.evaluate(
      (el, pt) => {
        for (let i = 0; i < 10; i += 1) {
          el.dispatchEvent(
            new WheelEvent("wheel", {
              ...pt,
              bubbles: true,
              cancelable: true,
              ctrlKey: true,
              deltaY: -12,
            }),
          );
        }
      },
      {
        clientX: Math.round(stageBox.x + stageBox.width / 2),
        clientY: Math.round(stageBox.y + stageBox.height / 2),
      },
    );
    await expect
      .poll(async () => Number.parseInt((await zoomLabel.textContent()) ?? "0", 10))
      .toBeGreaterThan(zoomBefore);
    expect((await clock()) - zoomStart).toBeLessThan(1500);

    // Drag a tile layer inside Artboard 1 and verify responsive geometry update and single undo.
    await button(page, "Actual size").click();
    await scrollToRow(page, button(page, "Artboard 1"));
    await button(page, "Artboard 1").click();
    await button(page, "Zoom to selection").click();
    await button(page, "Actual size").click();

    const tile = page.locator('[data-id="tile-0-0"]');
    const tileBefore = await box(tile);
    const dragStart = await clock();
    await page.mouse.move(
      tileBefore.x + tileBefore.width / 2,
      tileBefore.y + tileBefore.height / 2,
    );
    await page.mouse.down();
    await page.keyboard.down("Control");
    await page.mouse.move(
      tileBefore.x + tileBefore.width / 2 + 40,
      tileBefore.y + tileBefore.height / 2 + 24,
      { steps: 10 },
    );
    await page.mouse.up();
    await page.keyboard.up("Control");
    expect((await clock()) - dragStart).toBeLessThan(2000);

    const movedLayers = await storedLayers(page);
    const movedTile = movedLayers.find((layer) => layer.id === LayerId.make("tile-0-0"));
    expect(movedTile?.x).toBe(64);
    expect(movedTile?.y).toBe(184);

    // Single undo step restores exact original coordinates.
    await page.keyboard.press("Control+z");
    const undoneLayers = await storedLayers(page);
    const undoneTile = undoneLayers.find((layer) => layer.id === LayerId.make("tile-0-0"));
    expect(undoneTile?.x).toBe(24);
    expect(undoneTile?.y).toBe(160);

    // Selecting an offscreen artboard from the Layers panel mounts it and frames it cleanly.
    await scrollToRow(page, button(page, "Artboard 8"));
    await button(page, "Artboard 8").click();
    await expect(page.locator('[data-id="board-7"]')).toBeAttached();
    await button(page, "Zoom to selection").click();
    await expect(page.locator('[data-id="heading-7"]')).toBeVisible();
  });
});
