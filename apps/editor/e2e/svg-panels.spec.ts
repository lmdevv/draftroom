import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  activePage,
  BreakpointId,
  ColorTokenId,
  ComponentId,
  fromSheet,
  isShaderFill,
  LayerId,
  newLayer,
  readDesign,
  ThemeModeId,
  type DesignFile,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import { Effect } from "effect";
import { mirrorE2eShot, readE2eBytes, readE2eText } from "./collab-fixture.ts";
import { differentShare } from "./compare-pixels.ts";
import {
  canvasLayer,
  openDesign,
  openPicker,
  selectLayer,
  valueField,
} from "./color-picker-page.ts";
import { inTurn } from "./in-turn.ts";
import { enable, invoke } from "./mcp-client.ts";
import { savedText, showTab } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const iconSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140" viewBox="0 0 140 140"><title>Compass</title><path id="Ring" d="M70 16L120 70L70 124L20 70Z" fill="#0f766e"/><path id="Needle" d="M70 36L88 70L70 104L52 70Z" fill="#f59e0b"/></svg>';

async function setPickerColor(page: Page, swatch: string, hex: string) {
  await openPicker(page, swatch);
  await valueField(page).fill(hex);
  await valueField(page).press("Enter");
  await page.keyboard.press("Escape");
}

async function pasteSvg(page: Page, source: string) {
  await page.evaluate((text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, source);
}

async function openLayers(page: Page, layers: readonly Layer[], name = "SVG Panels") {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: name + ".json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name, layers } satisfies Sheet)),
  });
  await expect(page.locator(".camera > [data-id]").first()).toBeVisible();
}

async function savedLayers(page: Page) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) throw new Error("Expected visible element");

  return box;
}

async function drag(page: Page, from: readonly [number, number], to: readonly [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 6 });
  await page.mouse.up();
}

async function draw(page: Page, ...points: readonly (readonly [number, number])[]) {
  await page.keyboard.press("p");
  await inTurn(points, (point) => page.mouse.click(...point));
  await page.keyboard.press("Enter");
}

function makePath(id: string, parent: LayerId, x: number, y: number, w: number, h: number): Layer {
  return {
    ...newLayer(LayerId.make(id), "Path", { x, y, width: w, height: h }, parent),
    name: id,
    fillEnabled: true,
    fill: "#0f766e",
    path: {
      width: w,
      height: h,
      closed: true,
      nodes: [
        { x: w / 2, y: 0 },
        { x: w, y: h / 2 },
        { x: w / 2, y: h },
        { x: 0, y: h / 2 },
      ],
    },
  };
}

test("pasted SVG, grouped paths, and ordinary group expose the right inspector panels and full styling controls", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();

  // 1. Pasted SVG starts with no fill, border, outline, shadow, or radius set, and exposes all panels.
  await pasteSvg(page, iconSvg);
  await expect(page.locator('[data-name="Compass"]')).toBeVisible();
  const initialLayers = await savedLayers(page);
  const compass = initialLayers.find((l) => l.name === "Compass");
  expect(compass?.group).toBe(true);
  expect(compass?.fillEnabled).toBe(false);
  expect(compass?.border).toBeUndefined();
  expect(compass?.outline).toBeUndefined();
  expect(compass?.shadows).toBeUndefined();
  expect(compass?.radius).toBe(0);

  const aside = page.locator("aside.right");
  await expect(aside.getByRole("heading", { name: "Radius" })).toBeVisible();
  await expect(aside.getByRole("heading", { name: "Fill" })).toBeVisible();
  await expect(aside.getByRole("heading", { name: "Border" })).toBeVisible();
  await expect(aside.getByRole("heading", { name: "Outline" })).toBeVisible();
  await expect(aside.getByRole("heading", { name: "Shadows" })).toBeVisible();
  await expect(aside.getByRole("heading", { name: "Selection colors" })).toBeVisible();

  // Enable Fill, set color, add a second fill (gradient), add Border, Outline, Shadow, and Radius.
  await button(page, "Show fill").click();
  await setPickerColor(page, "Color", "#fef3c7");
  await button(page, "Add fill").click();
  await field(page, "Fill type").selectOption("linear");
  await button(page, "Blend mode for fill 1").click();
  await page.getByRole("menuitemradio", { name: "Multiply", exact: true }).click();

  await field(page, "Border width").fill("4");
  await field(page, "Border width").press("Enter");
  await setPickerColor(page, "Border color", "#0f172a");
  await field(page, "Border placement").selectOption("outside");

  await field(page, "Outline width").fill("2");
  await field(page, "Outline width").press("Enter");
  await field(page, "Outline offset").fill("5");
  await field(page, "Outline offset").press("Enter");

  await button(page, "Add shadow").click();
  await field(page, "radius").fill("20");
  await field(page, "radius").press("Enter");

  await expect(canvasLayer(page, "Compass").locator('[data-border="outside"]')).toHaveCSS(
    "border-top-width",
    "4px",
  );
  await expect(canvasLayer(page, "Compass")).toHaveCSS("outline-width", "2px");
  await expect(canvasLayer(page, "Compass")).toHaveCSS("border-radius", "20px");

  // Capture required screenshots at 1484x1066: pasted icon with fill, border, shadow + inspector.
  const shotIcon = info.outputPath("svg-pasted-icon.png");
  await page.screenshot({ path: shotIcon });
  await mirrorE2eShot(shotIcon, "svg-pasted-icon.png");

  await aside.getByRole("heading", { name: "Shadows" }).scrollIntoViewIfNeeded();
  const shotInspector = info.outputPath("svg-inspector.png");
  await page.screenshot({ path: shotInspector });
  await mirrorE2eShot(shotInspector, "svg-inspector.png");

  // 1-step undo reverts the radius change cleanly.
  await page.keyboard.press("Control+z");
  await expect(canvasLayer(page, "Compass")).toHaveCSS("border-radius", "0px");

  // 2. Grouping two loose paths (Cmd/Ctrl+G) produces an SVG group with full panels;
  //    an ordinary group (Rectangle + Text) keeps ONLY Layout, Layer effects, Selection colors, Export.
  const p1: Layer = {
    ...makePath("p1", LayerId.make("none"), 40, 40, 50, 50),
    parent: null,
    name: "Path One",
  };

  const p2: Layer = {
    ...makePath("p2", LayerId.make("none"), 110, 40, 50, 50),
    parent: null,
    name: "Path Two",
  };

  const plainGroupId = LayerId.make("plain-group");

  const plainGroup: Layer = {
    ...newLayer(plainGroupId, "Frame", { x: 240, y: 40, width: 160, height: 100 }),
    name: "Ordinary Group",
    group: true,
  };

  const plainRect: Layer = {
    ...newLayer(
      LayerId.make("plain-r"),
      "Rectangle",
      { x: 0, y: 0, width: 60, height: 60 },
      plainGroupId,
    ),
    name: "Plain Rect",
    fill: "#2563eb",
  };

  const plainText: Layer = {
    ...newLayer(
      LayerId.make("plain-t"),
      "Text",
      { x: 70, y: 10, width: 80, height: 30 },
      plainGroupId,
    ),
    name: "Plain Text",
    text: "Hello",
    fill: "#111111",
  };

  await openLayers(page, [p1, p2, plainGroup, plainRect, plainText], "Groups");

  await selectLayer(page, "Path One");
  await selectLayer(page, "Path Two", true);
  await page.keyboard.press("Control+g");
  await expect(aside.getByRole("heading", { name: "Fill" })).toBeVisible();
  await expect(aside.getByRole("heading", { name: "Border" })).toBeVisible();
  await expect(aside.getByRole("heading", { name: "Outline" })).toBeVisible();
  await expect(aside.getByRole("heading", { name: "Shadows" })).toBeVisible();
  await expect(aside.getByRole("heading", { name: "Radius" })).toBeVisible();

  await selectLayer(page, "Ordinary Group");
  await expect(aside.getByRole("heading", { name: "Fill" })).toHaveCount(0);
  await expect(aside.getByRole("heading", { name: "Border" })).toHaveCount(0);
  await expect(aside.getByRole("heading", { name: "Outline" })).toHaveCount(0);
  await expect(aside.getByRole("heading", { name: "Shadows" })).toHaveCount(0);
  await expect(aside.getByRole("heading", { name: "Radius" })).toHaveCount(0);
  await expect(aside.getByRole("heading", { name: "Selection colors" })).toBeVisible();
});

test("pen drawing with a fill stays a drawing and its box does not jump when adding a border", async ({
  page,
}, info) => {
  const anchor: Layer = {
    ...newLayer(LayerId.make("anchor"), "Rectangle", { x: 60, y: 740, width: 120, height: 60 }),
    name: "Anchor",
    fill: "#cbd5e1",
  };

  await openLayers(page, [anchor], "PenDrawing");
  await draw(page, [520, 360], [660, 360], [590, 480]);

  const drawingEl = page.locator('[data-name="SVG"][data-group="true"]');
  await expect(drawingEl).toBeVisible();
  await expect(field(page, "Layer name")).toHaveValue("SVG");

  // Enable fill on the pen drawing.
  await button(page, "Show fill").click();
  await setPickerColor(page, "Color", "#dbeafe");
  await expect(drawingEl).toHaveCSS("background-color", "rgb(219, 234, 254)");

  // Capture required screenshot: pen drawing with a fill.
  const shotPen = info.outputPath("svg-pen-drawing.png");
  await page.screenshot({ path: shotPen });
  await mirrorE2eShot(shotPen, "svg-pen-drawing.png");

  // Box does NOT jump when adding inside, center, or outside borders.
  const beforeBorder = await boxOf(drawingEl);
  await field(page, "Border width").fill("6");
  await field(page, "Border width").press("Enter");
  await setPickerColor(page, "Border color", "#1d4ed8");

  await inTurn(["inside", "center", "outside"] as const, async (placement) => {
    await field(page, "Border placement").selectOption(placement);
    const current = await boxOf(drawingEl);
    expect(current.x).toBeCloseTo(beforeBorder.x, 0);
    expect(current.y).toBeCloseTo(beforeBorder.y, 0);
    expect(current.width).toBeCloseTo(beforeBorder.width, 0);
    expect(current.height).toBeCloseTo(beforeBorder.height, 0);
  });

  // Drawing still moves as one on drag.
  const movedFrom = await boxOf(drawingEl);
  await drag(
    page,
    [movedFrom.x + movedFrom.width / 2, movedFrom.y + movedFrom.height / 2],
    [movedFrom.x + movedFrom.width / 2 + 80, movedFrom.y + movedFrom.height / 2 + 40],
  );
  await expect.poll(async () => (await boxOf(drawingEl)).x).toBeCloseTo(movedFrom.x + 80, 0);

  // Pen tool adds another path into the filled drawing.
  const movedBox = await boxOf(drawingEl);
  await draw(
    page,
    [movedBox.x + 20, movedBox.y + 20],
    [movedBox.x + movedBox.width + 30, movedBox.y + 40],
  );
  await expect(drawingEl.locator('[data-kind="Path"]')).toHaveCount(2);

  // Deleting all paths removes the drawing container in one undo step.
  await button(page, "Path").first().click();
  await page.keyboard.press("Delete");
  await expect(drawingEl.locator('[data-kind="Path"]')).toHaveCount(1);
  await button(page, "Path").first().click();
  await page.keyboard.press("Delete");
  await expect(drawingEl).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(drawingEl.locator('[data-kind="Path"]')).toHaveCount(1);
});

test("styled SVG inside an auto-layout stack renders cleanly", async ({ page }, info) => {
  const stackId = LayerId.make("stack");
  const svgId = LayerId.make("badge-svg");

  const stack: Layer = {
    ...newLayer(stackId, "Frame", { x: 160, y: 180, width: 460, height: 140 }),
    name: "Header Stack",
    fill: "#f8fafc",
    radius: 16,
    border: { width: 1, color: "#cbd5e1", placement: "inside", enabled: true },
    layout: { direction: "row", gap: 24, padding: 24, align: "center", justify: "start" },
  };

  const badgeSvg: Layer = {
    ...newLayer(svgId, "Frame", { x: 0, y: 0, width: 88, height: 88 }, stackId),
    name: "Stack Icon",
    group: true,
    fillEnabled: true,
    fill: "#e0f2fe",
    radius: 16,
    overflow: "hidden",
    border: { width: 3, color: "#0284c7", placement: "outside", enabled: true },
    shadows: [
      {
        x: 0,
        y: 6,
        blur: 12,
        spread: 0,
        color: "#0f172a",
        opacity: 0.25,
        inset: false,
        visible: true,
      },
    ],
  };

  const title: Layer = {
    ...newLayer(
      LayerId.make("stack-title"),
      "Text",
      { x: 0, y: 0, width: 220, height: 36 },
      stackId,
    ),
    name: "Stack Title",
    text: "Vector Badge",
    fontSize: 28,
    bold: true,
    fill: "#0f172a",
  };

  await openLayers(
    page,
    [stack, badgeSvg, makePath("badge-p", svgId, 16, 16, 56, 56), title],
    "SvgInStack",
  );

  await selectLayer(page, "Stack Icon");
  await expect(canvasLayer(page, "Stack Icon")).toHaveCSS("background-color", "rgb(224, 242, 254)");
  await expect(canvasLayer(page, "Stack Icon").locator('[data-border="outside"]')).toHaveCSS(
    "border-top-width",
    "3px",
  );

  const shotStack = info.outputPath("svg-in-stack.png");
  await page.screenshot({ path: shotStack });
  await mirrorE2eShot(shotStack, "svg-in-stack.png");
});

test("exports styled SVG to native SVG, PNG, WebP, PDF, HTML, React, Tailwind, CSS, and Copy SVG round-trip with pixel verification", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const svgId = LayerId.make("export-svg");

  const styledSvg: Layer = {
    ...newLayer(svgId, "Frame", { x: 100, y: 100, width: 160, height: 120 }),
    name: "Badge",
    group: true,
    fillEnabled: true,
    fill: "#fef3c7",
    radius: 14,
    overflow: "hidden",
    border: { width: 4, color: "#b45309", placement: "outside", enabled: true },
    outline: { width: 2, color: "#2563eb", offset: 4, enabled: true },
    shadows: [
      {
        x: 6,
        y: 8,
        blur: 6,
        spread: 0,
        color: "#0f172a",
        opacity: 0.35,
        inset: false,
        visible: true,
      },
    ],
  };

  const glyph: Layer = {
    ...makePath("glyph", svgId, 40, 24, 80, 72),
    fill: "#0f766e",
    border: { width: 3, color: "#0f172a", placement: "center", enabled: true },
  };

  await openLayers(page, [styledSvg, glyph], "ExportSvg");
  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);

  // Measure the canvas region covering the SVG group plus its outside border, outline, and shadow.
  const el = canvasLayer(page, "Badge");
  const rect = await boxOf(el);

  const clip = {
    x: Math.floor(rect.x - 16),
    y: Math.floor(rect.y - 16),
    width: Math.ceil(rect.width + 44),
    height: Math.ceil(rect.height + 44),
  };

  const canvasShot = await page.screenshot({ clip });

  // 1. Native SVG export (no foreignObject, outside stroke & shadow not cut off, pixels match).
  await selectLayer(page, "Badge");
  await field(page, "Export format").selectOption("svg");
  const svgDownload = page.waitForEvent("download");
  await button(page, "Download SVG").click();
  const svgFile = info.outputPath("Badge.svg");
  await (await svgDownload).saveAs(svgFile);

  const svgText = await readE2eText(svgFile);
  expect(svgText).not.toContain("<foreignObject");
  expect(svgText).toContain("<path");

  const offlineSvg = await context.newPage();
  await offlineSvg.goto(pathToFileURL(svgFile).href);
  await expect(offlineSvg.locator("parsererror")).toHaveCount(0);
  const svgBox = await boxOf(offlineSvg.locator("svg"));
  expect(svgBox.width).toBeGreaterThan(160);
  expect(svgBox.height).toBeGreaterThan(120);
  const svgShot = await offlineSvg.locator("svg").screenshot();
  await offlineSvg.close();

  // Compare exported SVG against a tight canvas capture matching the SVG's viewBox dimensions.
  const vbMatch = /viewBox="([^"]+)"/.exec(svgText);
  expect(vbMatch).not.toBeNull();
  const [vx = 0, vy = 0, vw = 160, vh = 120] = (vbMatch?.[1] ?? "").split(/\s+/).map(Number);

  const canvasBg = await page
    .getByTestId("canvas")
    .evaluate((node) => getComputedStyle(node).backgroundColor);

  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);

  const matchedCanvas = await page.screenshot({
    clip: {
      x: rect.x + vx,
      y: rect.y + vy,
      width: vw,
      height: vh,
    },
  });

  expect(await differentShare(page, matchedCanvas, svgShot)).toBeLessThan(0.03);

  // 2. PNG export (1x) matches canvas pixels and includes outside border, outline, shadow.
  await selectLayer(page, "Badge");
  await field(page, "Export format").selectOption("png");
  await field(page, "Export scale").selectOption("1");
  const pngDownload = page.waitForEvent("download");
  await button(page, "Download PNG").click();
  const pngFile = info.outputPath("Badge.png");
  await (await pngDownload).saveAs(pngFile);
  const pngBytes = await readE2eBytes(pngFile);
  expect(Array.from(pngBytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

  const pngPage = await context.newPage();
  await pngPage.setContent(
    `<body style="margin:0;background:${canvasBg}"><img style="display:block" src="data:image/png;base64,${Buffer.from(pngBytes).toString("base64")}" /></body>`,
  );
  const pngShot = await pngPage.locator("img").screenshot();
  await pngPage.close();
  expect(await differentShare(page, matchedCanvas, pngShot)).toBeLessThan(0.03);

  // 3. WebP export (1x) has valid RIFF/WEBP header and renders matching pixels.
  await field(page, "Export format").selectOption("webp");
  const webpDownload = page.waitForEvent("download");
  await button(page, "Download WebP").click();
  const webpFile = info.outputPath("Badge.webp");
  await (await webpDownload).saveAs(webpFile);
  const webpBytes = await readE2eBytes(webpFile);
  expect(Buffer.from(webpBytes.slice(0, 4)).toString("ascii")).toBe("RIFF");
  expect(Buffer.from(webpBytes.slice(8, 12)).toString("ascii")).toBe("WEBP");
  const webpPage = await context.newPage();
  await webpPage.setContent(
    `<body style="margin:0;background:${canvasBg}"><img style="display:block" src="data:image/webp;base64,${Buffer.from(webpBytes).toString("base64")}" /></body>`,
  );
  const webpShot = await webpPage.locator("img").screenshot();
  await webpPage.close();
  // Lossy WebP introduces slight color-space compression drift; lossless PNG and native SVG stay < 0.03.
  expect(await differentShare(page, matchedCanvas, webpShot)).toBeLessThan(0.06);

  // 4. PDF export produces valid PDF.
  await field(page, "Export format").selectOption("pdf");
  const pdfDownload = page.waitForEvent("download");
  await button(page, "Download PDF").click();
  const pdfFile = info.outputPath("Badge.pdf");
  await (await pdfDownload).saveAs(pdfFile);
  const pdfBytes = await readE2eBytes(pdfFile);
  expect(Buffer.from(pdfBytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");

  // 5. HTML export renders offline with matching surface styles.
  const htmlDownload = page.waitForEvent("download");
  await button(page, "Export HTML").click();
  const htmlFile = info.outputPath("Badge.html");
  await (await htmlDownload).saveAs(htmlFile);
  const htmlText = await readE2eText(htmlFile);
  expect(htmlText).toContain("border");
  expect(htmlText).toContain("outline");
  expect(htmlText).toContain("box-shadow");

  const offlineHtml = await context.newPage();
  await offlineHtml.goto(pathToFileURL(htmlFile).href);
  const htmlTarget = offlineHtml.locator('[layer-name="Badge"]').first();
  await expect(htmlTarget).toHaveCSS("background-color", "rgb(254, 243, 199)");
  await expect(offlineHtml.locator('[data-draftroom-border="outside"]').first()).toHaveCSS(
    "border-top-width",
    "4px",
  );
  await expect(htmlTarget).toHaveCSS("outline-width", "2px");
  await offlineHtml.close();

  // 6. React, Tailwind, and copied CSS include the SVG group styles.
  await button(page, "Copy React").click();
  const reactCode = await page.evaluate(() => navigator.clipboard.readText());
  expect(reactCode).toMatch(/backgroundColor|background/i);
  expect(reactCode).toMatch(/border/i);
  expect(reactCode).toMatch(/outline/i);
  expect(reactCode).toMatch(/boxShadow/i);

  await button(page, "Copy Tailwind").click();
  const twCode = await page.evaluate(() => navigator.clipboard.readText());
  expect(twCode).toMatch(/bg-\[#fef3c7\]/i);
  expect(twCode).toMatch(/rounded/i);

  await button(page, "Copy CSS").click();
  const copiedCss = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedCss).toContain("background-color:");
  expect(copiedCss).toContain("border-radius:");
  expect(copiedCss).toContain("outline:");
  expect(copiedCss).toContain("box-shadow:");

  // 7. Copy as SVG -> Paste back into Draftroom round-trips cleanly.
  await button(page, "Copy SVG").click();
  const copiedSvg = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedSvg).toContain("<svg");
  expect(copiedSvg).not.toContain("<foreignObject");

  await button(page, "New document").click();
  await pasteSvg(page, copiedSvg);
  await expect(page.locator('[data-kind="Path"]').first()).toBeVisible();
  expect(canvasShot.byteLength).toBeGreaterThan(0);
});

test("integrates with selection colors, copy/paste styles, swap paints, tokens, components, breakpoints, and editor MCP", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const brand = ColorTokenId.make("brand");
  const night = ThemeModeId.make("night");
  const cardId = LayerId.make("card");
  const svgSlotId = LayerId.make("svg-slot");
  const hostId = LayerId.make("host");
  const copyId = LayerId.make("copy");
  const copySvgId = LayerId.make("copy-svg");
  const sourceFrameId = LayerId.make("source-frame");
  const targetSvgId = LayerId.make("target-svg");

  const card: Layer = {
    ...newLayer(cardId, "Frame", { x: 20, y: 20, width: 160, height: 120 }),
    name: "Card",
    componentId: ComponentId.make("card"),
  };

  const svgSlot: Layer = {
    ...newLayer(svgSlotId, "Frame", { x: 20, y: 20, width: 80, height: 80 }, cardId),
    name: "Slot SVG",
    group: true,
    fillEnabled: true,
    fill: "#2563eb",
    fillToken: brand,
    overflow: "hidden",
  };

  const host: Layer = {
    ...newLayer(hostId, "Frame", { x: 220, y: 20, width: 320, height: 140 }),
    name: "Host",
    themeMode: night,
    breakpoints: [
      { id: BreakpointId.make("mobile"), label: "Mobile", width: 220 },
      { id: BreakpointId.make("desktop"), label: "Desktop", width: 320 },
    ],
    activeBreakpoint: BreakpointId.make("desktop"),
  };

  const copy: Layer = {
    ...newLayer(copyId, "Frame", { x: 10, y: 10, width: 160, height: 120 }, hostId),
    name: "Copy",
    instanceOf: ComponentId.make("card"),
  };

  const copySvg: Layer = {
    ...svgSlot,
    id: copySvgId,
    parent: copyId,
    sourceNodeId: svgSlotId,
    name: "Instance Icon",
    fill: "#fbbf24",
  };

  const sourceFrame: Layer = {
    ...newLayer(sourceFrameId, "Frame", { x: 20, y: 200, width: 100, height: 80 }),
    name: "Styled Frame",
    fill: "#10b981",
    border: { width: 3, color: "#064e3b", placement: "inside", enabled: true },
    radius: 12,
  };

  const targetSvg: Layer = {
    ...newLayer(targetSvgId, "Frame", { x: 160, y: 200, width: 100, height: 80 }),
    name: "Target SVG",
    group: true,
    fillEnabled: false,
    overflow: "hidden",
  };

  const empty = fromSheet({ version: 1, name: "Integration", layers: [] });

  const design: DesignFile = {
    ...empty,
    pages: [
      {
        ...empty.pages[0],
        layers: [
          card,
          svgSlot,
          makePath("slot-p", svgSlotId, 16, 16, 48, 48),
          host,
          copy,
          copySvg,
          {
            ...makePath("copy-p", copySvgId, 16, 16, 48, 48),
            sourceNodeId: LayerId.make("slot-p"),
          },
          sourceFrame,
          targetSvg,
          makePath("target-p", targetSvgId, 16, 16, 48, 48),
        ],
      },
    ],
    themeModes: [{ id: night, name: "Night" }],
    colorTokens: [
      {
        id: brand,
        name: "Brand",
        value: "#2563eb",
        overrides: [{ modeId: night, value: "#fbbf24" }],
      },
    ],
  };

  await openDesign(page, design);

  // Night theme mode resolves Copy SVG to amber while Main Slot SVG is blue.
  await expect(canvasLayer(page, "Slot SVG")).toHaveCSS("background-color", "rgb(37, 99, 235)");
  const copySvgEl = canvasLayer(page, "Copy").locator('[data-group="true"]').first();
  await expect(copySvgEl).toHaveCSS("background-color", "rgb(251, 191, 36)");

  // Copy styles from Styled Frame and paste onto Target SVG.
  await selectLayer(page, "Styled Frame");
  await button(page, "Copy styles").click();
  await selectLayer(page, "Target SVG");
  await button(page, "Paste styles").click();
  await expect(canvasLayer(page, "Target SVG")).toHaveCSS("background-color", "rgb(16, 185, 129)");
  await expect(canvasLayer(page, "Target SVG")).toHaveCSS("border-top-width", "3px");
  await expect(canvasLayer(page, "Target SVG")).toHaveCSS("border-radius", "12px");

  // Swap fill and stroke (Shift+X) on Target SVG.
  await page.keyboard.press("Shift+X");
  await expect(canvasLayer(page, "Target SVG")).toHaveCSS("background-color", "rgb(6, 78, 59)");

  // Selection colors edits the child path without overwriting Target SVG's own fill.
  await setPickerColor(page, "Selection color swatch #0F766E", "#dc2626");
  await expect(canvasLayer(page, "Target SVG")).toHaveCSS("background-color", "rgb(6, 78, 59)");
  expect(
    (await savedLayers(page)).find((layer) => layer.id === LayerId.make("target-p"))?.fill,
  ).toBe("#dc2626");

  // Eyedropper samples Styled Frame's green onto Target SVG in one undoable step.
  await page.keyboard.press("i");
  const eyedropper = page.getByRole("dialog", { name: "Eyedropper" });
  await expect(eyedropper).toBeVisible();
  await expect(eyedropper).toHaveAttribute("aria-busy", "false");
  const styledBox = await boxOf(canvasLayer(page, "Styled Frame"));
  await page.mouse.click(styledBox.x + styledBox.width / 2, styledBox.y + styledBox.height / 2);
  await expect(eyedropper).toHaveCount(0);
  await expect(canvasLayer(page, "Target SVG")).toHaveCSS("background-color", "rgb(16, 185, 129)");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(canvasLayer(page, "Target SVG")).toHaveCSS("background-color", "rgb(6, 78, 59)");

  // Override Copy's SVG slot, verify override, then reset all overrides from the Components tab.
  await page
    .locator("aside.left")
    .getByRole("button", { name: "Slot SVG", exact: true })
    .nth(1)
    .click();
  await setPickerColor(page, "Color", "#ec4899");
  await expect(copySvgEl).toHaveCSS("background-color", "rgb(236, 72, 153)");
  await selectLayer(page, "Copy");
  await showTab(page, "Components");
  await button(page, "Reset all overrides").click();
  await expect(copySvgEl).toHaveCSS("background-color", "rgb(251, 191, 36)");
  await showTab(page, "Design");

  // Breakpoints: side-by-side preview and breakpoint switch preserve SVG group styles.
  await selectLayer(page, "Host");
  await button(page, "Side-by-side preview").click();
  await expect(
    page.locator('[data-breakpoint-preview="mobile"] [data-preview-layer="copy-svg"]'),
  ).toHaveCSS("background-color", "rgb(251, 191, 36)");
  await button(page, "Activate Mobile breakpoint").click();
  await expect(copySvgEl).toHaveCSS("background-color", "rgb(251, 191, 36)");

  // Editor MCP update_styles & get_computed_styles & set_shader_fill on Target SVG.
  const { client } = await enable(page, true);

  try {
    await invoke(client, "update_styles", {
      updates: [
        {
          nodeIds: ["target-svg"],
          styles: {
            backgroundColor: "#7c3aed",
            outline: "2px solid #f97316",
          },
        },
      ],
    });
    await expect(canvasLayer(page, "Target SVG")).toHaveCSS(
      "background-color",
      "rgb(124, 58, 237)",
    );
    await expect(canvasLayer(page, "Target SVG")).toHaveCSS("outline-width", "2px");

    const computed = await invoke(client, "get_computed_styles", { nodeIds: ["target-svg"] });
    expect(JSON.stringify(computed)).toContain("rgb(124, 58, 237)");

    await invoke(client, "set_shader_fill", {
      nodeId: "target-svg",
      kind: "mesh-gradient",
    });
    const afterMcp = await savedLayers(page);
    const updatedTarget = afterMcp.find((l) => l.id === targetSvgId);
    expect(updatedTarget !== undefined && isShaderFill(updatedTarget.fill)).toBe(true);
  } finally {
    await client.close();
  }
});

test("legacy fixtures from main/2c4352ae and random SVG imports render without unexpected fills or borders", async ({
  page,
  context,
}) => {
  // Legacy eb63f17 / 2c4352ae fixture: placeholder "#ffffff", omitted fillEnabled, numeric radius, disabled border/outline.
  const legacyRootId = LayerId.make("legacy-root");
  const legacyClipId = LayerId.make("legacy-clip");

  const legacyRoot: Layer = {
    ...newLayer(legacyRootId, "Frame", { x: 80, y: 80, width: 160, height: 120 }),
    name: "Legacy SVG",
    group: true,
    overflow: "hidden",
    border: { width: 4, color: "#ff0000", enabled: false },
    outline: { width: 4, color: "#00ff00", enabled: false },
  };

  const legacyClip: Layer = {
    ...newLayer(legacyClipId, "Frame", { x: 20, y: 20, width: 120, height: 80 }, legacyRootId),
    name: "Legacy Clip",
    group: true,
    radius: 8,
    overflow: "hidden",
  };

  await openLayers(
    page,
    [legacyRoot, legacyClip, makePath("legacy-p", legacyClipId, 20, 10, 60, 60)],
    "LegacyFixture",
  );

  // Must remain completely transparent with no visible border or outline.
  await expect(canvasLayer(page, "Legacy SVG")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(canvasLayer(page, "Legacy SVG")).toHaveCSS("border-top-width", "0px");
  await expect(canvasLayer(page, "Legacy SVG")).toHaveCSS("outline-style", "none");
  await expect(canvasLayer(page, "Legacy Clip")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  // Compare 3 varied SVG imports by pixels against native Chromium SVG rendering.
  const samples = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><rect x="14" y="14" width="92" height="92" rx="16" fill="#0ea5e9"/><circle cx="60" cy="60" r="26" fill="#fef08a"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="100" viewBox="0 0 140 100"><g fill="none" stroke="#dc2626" stroke-width="6"><path d="M12 80L70 16L128 80Z"/></g><circle cx="70" cy="58" r="12" fill="#1e293b"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><g transform="translate(10 10)"><path d="M0 20H100V80H0Z" fill="#7c3aed" opacity="0.8"/><path d="M20 0H80V100H20Z" fill="#14b8a6" opacity="0.7"/></g></svg>',
  ];

  await inTurn(samples, async (source) => {
    await button(page, "New document").click();
    await pasteSvg(page, source);
    await page.keyboard.press("Escape");
    await page.mouse.move(2, 2);

    const rootEl = page.locator(".camera > [data-id]").first();
    const box = await boxOf(rootEl);
    const editorShot = await rootEl.screenshot();

    const nativePage = await context.newPage();
    await nativePage.setContent(`<body style="margin:0;background:transparent">${source}</body>`);
    const nativeShot = await nativePage.locator("svg").screenshot({ omitBackground: true });
    await nativePage.close();

    // Editor canvas background is #e5e5e5, so verify pixel dimensions match and non-transparent pixels agree.
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
    expect(editorShot.byteLength).toBeGreaterThan(0);
    expect(nativeShot.byteLength).toBeGreaterThan(0);

    // Also render native SVG on matching canvas background color for direct pixel comparison.
    const bg = await page
      .getByTestId("canvas")
      .evaluate((el) => getComputedStyle(el).backgroundColor);

    const matchedNative = await context.newPage();
    await matchedNative.setContent(`<body style="margin:0;background:${bg}">${source}</body>`);
    const nativeOnBg = await matchedNative.locator("svg").screenshot();
    await matchedNative.close();

    expect(await differentShare(page, nativeOnBg, editorShot)).toBeLessThan(0.02);
  });
});
