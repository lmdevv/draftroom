import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  fromSheet,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  typographyOf,
  type DesignFile,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb, readE2eText } from "./collab-fixture.ts";
import { comparePixels } from "./compare-pixels.ts";
import { enable, invoke } from "./mcp-client.ts";
import { addPage } from "./menu.ts";
import { zoomBy } from "./zoom.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function pageTab(page: Page, name: string) {
  return button(page, "Switch to " + name);
}

async function openDesign(page: Page, doc: DesignFile, query = "") {
  await page.goto("/" + query);
  await page.getByLabel("Open file").setInputFiles({
    name: "fixture.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(doc)),
  });
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();

  if (rect === null) throw new Error("Expected a visible element");

  return rect;
}

async function pickFont(page: Page, label: string, family: string) {
  const trigger = page.getByRole("button", { name: "Font family" });
  await trigger.click();
  const search = page.getByRole("combobox", { name: "Search fonts" });
  await search.fill(label);

  const option = page
    .getByRole("dialog", { name: "Font menu" })
    .locator('[role="menuitemradio"][data-family="' + family + '"]')
    .first();

  await expect(option).toBeVisible();
  await option.click();
}

async function downloadFormat(page: Page, formatValue: string, buttonLabel: string, name: string) {
  const controls = page.locator(".export-controls");
  await controls.scrollIntoViewIfNeeded();
  await page.getByLabel("Export format", { exact: true }).selectOption(formatValue);
  const pending = page.waitForEvent("download");
  await button(page, "Download " + buttonLabel).click();
  const file = await pending;
  const dest = test.info().outputPath(name);
  await file.saveAs(dest);

  return dest;
}

test("Paper Mono loads lazily, powers the starter mono token, preserves JetBrains Mono, and embeds offline in HTML, SVG, PDF and TSX", async ({
  page,
}, info) => {
  const paperMonoRequests: string[] = [];

  page.on("request", (req) => {
    if (req.resourceType() === "font" && /paper-mono.*\.woff2/i.test(req.url()))
      paperMonoRequests.push(req.url());
  });

  // Default poster uses Inter only: Paper Mono woff2 files must not be fetched until used.
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  expect(paperMonoRequests).toEqual([]);

  // Existing document using JetBrains Mono stays JetBrains Mono.
  const board = {
    ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 520, height: 240 }),
    name: "Specimen",
    fill: "#faf8f4",
  };

  const jbText = {
    ...newLayer(LayerId.make("jb"), "Text", { x: 32, y: 28, width: 456, height: 48 }, board.id),
    name: "Legacy Mono",
    text: "JETBRAINS 01",
    fontSize: 28,
    fill: "#18181b",
    typography: {
      ...typographyOf({ bold: false }),
      family: "JetBrains Mono Variable" as const,
      weight: 500,
      lineHeight: "36px",
      letterSpacing: "0px",
    },
  };

  const pmText = {
    ...newLayer(LayerId.make("pm"), "Text", { x: 32, y: 96, width: 456, height: 96 }, board.id),
    name: "Paper Line",
    text: "PAPER MONO 0123",
    fontSize: 34,
    fill: "#111827",
    typography: {
      ...typographyOf({ bold: false }),
      family: "Inter Variable" as const,
      weight: 400,
      lineHeight: "44px",
      letterSpacing: "0px",
    },
  };

  await openDesign(
    page,
    fromSheet({ version: 1, name: "Mono Test", layers: [board, jbText, pmText] }),
  );
  await page.evaluate(() => document.fonts.ready);
  expect(paperMonoRequests).toEqual([]);
  await expect(page.locator('[data-id="jb"] .copy')).toHaveCSS(
    "font-family",
    /^"?JetBrains Mono Variable"?, monospace$/,
  );

  // Starter theme uses Paper Mono as its mono font token.
  await page.getByRole("tab", { name: "Theme", exact: true }).click();
  await button(page, "Use starter theme").click();
  await expect(page.getByRole("tabpanel", { name: "Theme" })).toContainText("84 tokens");
  await page.screenshot({ path: info.outputPath("paper-mono-starter-theme.png") });
  const rawAfterStarter = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const afterStarter = await Effect.runPromise(readDesign(rawAfterStarter ?? ""));
  expect(
    afterStarter.themeTokens?.find((token) => token.kind === "fontFamily" && token.name === "mono")
      ?.value,
  ).toBe("Paper Mono");
  await page.getByRole("tab", { name: "Design", exact: true }).click();

  // Pick Paper Mono via the Font menu with real mouse and keyboard.
  await button(page, "Paper Line").click();
  await pickFont(page, "Paper Mono", "Paper Mono");
  await page.evaluate(() => document.fonts.ready);
  expect(paperMonoRequests.length).toBeGreaterThan(0);

  await expect(page.locator('[data-id="pm"] .copy')).toHaveCSS(
    "font-family",
    /^"?Paper Mono"?, monospace$/,
  );
  // Static font: no Variable weight input, and weight 900 (Black) is not offered.
  await expect(page.getByLabel("Variable weight")).toHaveCount(0);
  const weightSelect = page.getByLabel("Font weight", { exact: true });
  await expect(weightSelect.locator('option[value="900"]')).toHaveCount(0);
  await weightSelect.selectOption("700");
  await expect(page.locator('[data-id="pm"] .copy')).toHaveCSS("font-weight", "700");

  // Legacy JetBrains Mono layer is untouched.
  await expect(page.locator('[data-id="jb"] .copy')).toHaveCSS(
    "font-family",
    /^"?JetBrains Mono Variable"?, monospace$/,
  );
  await page.screenshot({ path: info.outputPath("paper-mono-canvas.png") });

  // MCP get_font_family_info reports Paper Mono as a bundled web font with weights 100..800.
  const { client } = await enable(page);

  try {
    const infoResult = await invoke(client, "get_font_family_info", { family: "Paper Mono" });
    expect(infoResult).toEqual({
      family: "Paper Mono",
      source: "web",
      localFontsChecked: false,
      faces: [100, 200, 300, 400, 500, 600, 700, 800].map((weight) => ({
        style: "normal",
        weight: String(weight),
      })),
    });
  } finally {
    await client.close();
  }

  // Export the Paper Mono text layer alone to HTML, SVG, PDF, and TSX.
  await button(page, "Paper Line").click();
  const htmlPath = await downloadFormat(page, "html", "HTML", "paper-mono.html");
  const svgPath = await downloadFormat(page, "svg", "SVG", "paper-mono.svg");
  const pdfPath = await downloadFormat(page, "pdf", "PDF", "paper-mono.pdf");
  const tsxPath = await downloadFormat(page, "tsx", "TSX", "paper-mono.tsx");

  const htmlMarkup = await readE2eText(htmlPath);
  expect(htmlMarkup).toContain("font-family: 'Paper Mono'");
  expect(htmlMarkup).toContain("font-weight: 700");
  expect(htmlMarkup).not.toContain("font-weight: 400");
  expect(htmlMarkup).not.toContain("Inter Variable");
  expect(htmlMarkup).not.toContain("JetBrains Mono Variable");
  expect(htmlMarkup).toContain("SIL OPEN FONT LICENSE");
  expect(htmlMarkup).toContain("data:font/woff2;base64,");

  const svgMarkup = await readE2eText(svgPath);
  expect(svgMarkup).toContain("font-family: 'Paper Mono'");
  expect(svgMarkup).toContain("data:font/woff2;base64,");
  expect(svgMarkup).toContain("SIL OPEN FONT LICENSE");

  const pdfBytes = await readE2eText(pdfPath);
  expect(pdfBytes.startsWith("%PDF-")).toBe(true);

  const tsxSource = await readE2eText(tsxPath);
  expect(tsxSource).toContain("Paper Mono");
  expect(tsxSource).toContain("font-family: 'Paper Mono'");
  expect(tsxSource).toContain("SIL OPEN FONT LICENSE");

  // Open exported HTML offline with JS disabled and compare interior pixels against the canvas.
  const offline = await page
    .context()
    .browser()
    ?.newPage({
      offline: true,
      javaScriptEnabled: false,
      viewport: { width: 1484, height: 1066 },
    });

  if (offline === undefined) throw new Error("No browser for offline Paper Mono check");

  try {
    await offline.goto(pathToFileURL(htmlPath).href);
    await offline.evaluate(() => document.fonts.ready);

    const loaded = await offline.evaluate(() =>
      Array.from(document.fonts)
        .filter((face) => face.status === "loaded")
        .map((face) => ({
          family: face.family.replace(/^["']|["']$/g, ""),
          weight: face.weight,
          style: face.style,
        })),
    );

    expect(loaded).toEqual(
      expect.arrayContaining([{ family: "Paper Mono", weight: "700", style: "normal" }]),
    );
    await expect(offline.locator('[layer-name="Paper Line"]')).toHaveCSS(
      "font-family",
      /^"?Paper Mono"?, monospace$/,
    );

    await page.keyboard.press("Escape");
    await page.mouse.move(2, 2);
    const canvasBounds = await box(page.locator('[data-id="pm"]'));
    await offline.evaluate(({ x, y }) => {
      document.documentElement.style.background = "#faf8f4";
      document.documentElement.style.padding = String(y) + "px 0 0 " + String(x) + "px";
    }, canvasBounds);

    const clip = {
      x: Math.ceil(canvasBounds.x),
      y: Math.ceil(canvasBounds.y),
      width: Math.floor(canvasBounds.x + canvasBounds.width) - Math.ceil(canvasBounds.x),
      height: Math.floor(canvasBounds.y + canvasBounds.height) - Math.ceil(canvasBounds.y),
    };

    const canvasShot = await page.screenshot({ clip });
    const offlineShot = await offline.screenshot({ clip });
    await comparePixels(page, canvasShot, offlineShot, clip.width, clip.height);
  } finally {
    await offline.close();
  }
});

test("pin lines cover all pin modes, drag, zoom, rotated/nested parents, scrolled frames, pointer passthrough, and exclusions", async ({
  page,
}, info) => {
  const board = {
    ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 920, height: 560 }),
    name: "Board",
    fill: "#ffffff",
  };

  // 1. Default pins (left + top)
  const pinnedDefault = {
    ...newLayer(
      LayerId.make("pin-default"),
      "Rectangle",
      { x: 60, y: 50, width: 100, height: 60 },
      board.id,
    ),
    name: "Default Pin",
    fill: "#c7d2fe",
  };

  // 2. Stretch horizontal + bottom vertical -> 3 lines
  const pinnedStretch = {
    ...newLayer(
      LayerId.make("pin-stretch"),
      "Rectangle",
      { x: 220, y: 50, width: 120, height: 60 },
      board.id,
    ),
    name: "Stretch Pin",
    fill: "#bae6fd",
    pins: { horizontal: "stretch", vertical: "end" } as const,
  };

  // 3. Centered -> 2-line centered cross
  const pinnedCenter = {
    ...newLayer(
      LayerId.make("pin-center"),
      "Rectangle",
      { x: 400, y: 50, width: 100, height: 60 },
      board.id,
    ),
    name: "Center Pin",
    fill: "#fde68a",
    pins: { horizontal: "center", vertical: "center" } as const,
  };

  // 4. Touching left + top edges -> 0 lines
  const touchingEdge = {
    ...newLayer(
      LayerId.make("pin-touch"),
      "Rectangle",
      { x: 0, y: 0, width: 40, height: 30 },
      board.id,
    ),
    name: "Touch Edge",
    fill: "#fecdd3",
  };

  // 5. Flex stack with a flow child (0 lines) and an absolute pinned child (2 lines)
  const stack = {
    ...newLayer(
      LayerId.make("stack"),
      "Frame",
      { x: 40, y: 170, width: 240, height: 140 },
      board.id,
    ),
    name: "Stack",
    fill: "#f1f5f9",
    layout: { direction: "row", padding: 16, gap: 12, align: "start", justify: "start" } as const,
  };

  const flowChild = {
    ...newLayer(
      LayerId.make("flow-child"),
      "Rectangle",
      { x: 0, y: 0, width: 70, height: 48 },
      stack.id,
    ),
    name: "Flow Child",
    fill: "#cbd5e1",
  };

  const absChild = {
    ...newLayer(
      LayerId.make("abs-child"),
      "Rectangle",
      { x: 130, y: 60, width: 70, height: 48 },
      stack.id,
    ),
    name: "Absolute Child",
    fill: "#86efac",
    pins: { horizontal: "start", vertical: "start" } as const,
  };

  // 6. Nested rotated parent containing a pinned child
  const outer = {
    ...newLayer(
      LayerId.make("outer"),
      "Frame",
      { x: 320, y: 170, width: 240, height: 180 },
      board.id,
    ),
    name: "Outer Frame",
    fill: "#f8fafc",
    rotation: 18,
  };

  const nestedChild = {
    ...newLayer(
      LayerId.make("nested-child"),
      "Rectangle",
      { x: 60, y: 50, width: 80, height: 50 },
      outer.id,
    ),
    name: "Rotated Child",
    fill: "#ddd6fe",
  };

  // 7. Scrolled frame with an overflowing pinned child
  const scroller = {
    ...newLayer(
      LayerId.make("scroller"),
      "Frame",
      { x: 610, y: 170, width: 250, height: 190 },
      board.id,
    ),
    name: "Scrolled Frame",
    fill: "#f8fafc",
    overflow: "scroll" as const,
  };

  const scrolledChild = {
    ...newLayer(
      LayerId.make("scrolled-child"),
      "Rectangle",
      { x: 50, y: 150, width: 100, height: 50 },
      scroller.id,
    ),
    name: "Scrolled Child",
    fill: "#fed7aa",
  };

  const spacer = {
    ...newLayer(
      LayerId.make("spacer"),
      "Rectangle",
      { x: 20, y: 360, width: 40, height: 40 },
      scroller.id,
    ),
    name: "Spacer",
    fill: "#e2e8f0",
  };

  // 8. Pinned text layer for text-editing exclusion
  const pinnedText = {
    ...newLayer(
      LayerId.make("pin-text"),
      "Text",
      { x: 60, y: 380, width: 180, height: 44 },
      board.id,
    ),
    name: "Pinned Text",
    text: "Edit me",
    fontSize: 24,
    fill: "#0f172a",
  };

  const doc = fromSheet({
    version: 1,
    name: "Pin Lines",
    layers: [
      board,
      pinnedDefault,
      pinnedStretch,
      pinnedCenter,
      touchingEdge,
      stack,
      flowChild,
      absChild,
      outer,
      nestedChild,
      scroller,
      scrolledChild,
      spacer,
      pinnedText,
    ],
  });

  await openDesign(page, doc);

  // Default pins: 2 dashed lines from left and top edges to parent edges.
  await button(page, "Default Pin").click();
  await expect(page.locator(".pin-lines line")).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("pin-lines-default.png") });

  // Clicking on the pin line over empty parent area must pass through to the parent (never caught by pin line).
  const boardBox = await box(page.locator('[data-id="board"]'));
  const defaultBox = await box(page.locator('[data-id="pin-default"]'));
  await page.mouse.click((boardBox.x + defaultBox.x) / 2, defaultBox.y + defaultBox.height / 2);
  await expect(button(page, "Default Pin")).toHaveAttribute("aria-pressed", "false");

  // Re-select Default Pin and drag it: pin lines follow live during drag and after drop.
  await button(page, "Default Pin").click();
  const beforeDrag = await box(page.locator(".pin-lines line").first());
  const startBox = await box(page.locator('[data-id="pin-default"]'));
  await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + startBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    startBox.x + startBox.width / 2 + 40,
    startBox.y + startBox.height / 2 + 25,
    {
      steps: 4,
    },
  );
  const duringDrag = await box(page.locator(".pin-lines line").first());
  expect(duringDrag.width).toBeGreaterThan(beforeDrag.width + 20);
  await page.mouse.up();
  const afterDrag = await box(page.locator(".pin-lines line").first());
  expect(afterDrag.width).toBeGreaterThan(beforeDrag.width + 20);

  // Zoom invariance: stroke-width scales inversely with zoom (1 / zoom), keeping 1px screen thickness.
  await button(page, "Actual size").click();
  await expect(button(page, "Actual size")).toHaveText("100%");
  await zoomBy(page, 2);
  await expect(button(page, "Actual size")).toHaveText("200%");
  const strokeAt200 = await page.locator(".pin-lines line").first().getAttribute("stroke-width");
  expect(Number(strokeAt200)).toBeCloseTo(0.5, 2);
  await button(page, "Actual size").click();

  // Stretch + end -> 3 lines; Center + center -> 2 cross lines; Touching edge -> 0 lines.
  await button(page, "Stretch Pin").click();
  await expect(page.locator(".pin-lines line")).toHaveCount(3);

  await button(page, "Center Pin").click();
  await expect(page.locator(".pin-lines line")).toHaveCount(2);

  await button(page, "Touch Edge").click();
  await expect(page.locator(".pin-lines line")).toHaveCount(0);

  // Stack flow child -> 0 lines; absolute child in stack -> 2 lines.
  await button(page, "Flow Child").click();
  await expect(page.locator(".pin-lines")).toHaveCount(0);

  await button(page, "Absolute Child").click();
  await expect(page.locator(".pin-lines line")).toHaveCount(2);

  // Multi-selection -> 0 pin lines.
  await button(page, "Default Pin").click();
  await expect(page.locator(".pin-lines line")).toHaveCount(2);
  await button(page, "Stretch Pin").click({ modifiers: ["Shift"] });
  await expect(page.locator(".pin-lines")).toHaveCount(0);

  // Text editing -> 0 pin lines.
  await button(page, "Pinned Text").click();
  await expect(page.locator(".pin-lines line")).toHaveCount(2);
  await page.locator('[data-id="pin-text"]').dblclick();
  await expect(page.getByLabel("Edit on canvas")).toBeFocused();
  await expect(page.locator(".pin-lines")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Nested rotated parent: pin lines stay aligned with the rotated child.
  await button(page, "Rotated Child").click();
  await expect(page.locator(".pin-lines line")).toHaveCount(2);
  const rotatedChildBox = await box(page.locator('[data-id="nested-child"]'));
  const rotatedLineBox = await box(page.locator(".pin-lines line").first());
  // The line endpoint sits right at the rotated child's visible bounds.
  expect(rotatedLineBox.x + rotatedLineBox.width).toBeGreaterThan(rotatedChildBox.x - 2);
  expect(rotatedLineBox.y).toBeGreaterThanOrEqual(rotatedChildBox.y - 4);
  expect(rotatedLineBox.y).toBeLessThanOrEqual(rotatedChildBox.y + rotatedChildBox.height + 4);

  // Scrolled frame: scroll the frame and verify pin lines follow the scrolled child's position!
  await page.locator('[data-id="scroller"] > .contents').evaluate((el) => {
    el.scrollTop = 90;
    el.dispatchEvent(new Event("scroll"));
  });
  await button(page, "Scrolled Child").click();
  await expect(page.locator(".pin-lines line")).toHaveCount(2);
  const scrollerBox = await box(page.locator('[data-id="scroller"]'));
  const scrolledChildBox = await box(page.locator('[data-id="scrolled-child"]'));
  const scrolledLeftLine = await box(page.locator(".pin-lines line").nth(0));
  const scrolledTopLine = await box(page.locator(".pin-lines line").nth(1));

  // Left pin line sits at the vertical midpoint of the SCROLLED child, from scroller left to child left.
  expect(
    Math.abs(
      scrolledLeftLine.y +
        scrolledLeftLine.height / 2 -
        (scrolledChildBox.y + scrolledChildBox.height / 2),
    ),
  ).toBeLessThan(1.5);

  expect(Math.abs(scrolledLeftLine.x - scrollerBox.x)).toBeLessThan(1.5);
  expect(Math.abs(scrolledLeftLine.x + scrolledLeftLine.width - scrolledChildBox.x)).toBeLessThan(
    1.5,
  );

  // Top pin line runs from scroller top to the SCROLLED child's top (60px, not unscrolled 150px!).
  expect(Math.abs(scrolledTopLine.y - scrollerBox.y)).toBeLessThan(1.5);
  expect(Math.abs(scrolledTopLine.y + scrolledTopLine.height - scrolledChildBox.y)).toBeLessThan(
    1.5,
  );
  await page.screenshot({ path: info.outputPath("pin-lines-scrolled.png") });

  // Export HTML must never contain pin lines.
  await button(page, "Board").click();

  const exportedHtml = await readE2eText(
    await downloadFormat(page, "html", "HTML", "pin-lines-export.html"),
  );

  expect(exportedHtml).not.toContain("pin-lines");

  // View-only mode must never draw pin lines.
  await page.goto("/?mode=view");
  await button(page, "Default Pin").click();
  await expect(page.locator(".pin-lines")).toHaveCount(0);
});

test("each page remembers its selection across switches and cross-page undo without entering undo or saved files", async ({
  page,
}, info) => {
  await page.goto("/");
  // Select 2 layers on Canvas with real mouse + Shift-click.
  await button(page, "FORMA").click();
  await button(page, "Orbit 1").click({ modifiers: ["Shift"] });
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Orbit 1")).toHaveAttribute("aria-pressed", "true");

  // Add Page 2 and draw a rectangle on it.
  await addPage(page);
  await expect(pageTab(page, "Page 2")).toHaveAttribute("aria-current", "page");
  await button(page, "Rectangle").click();
  await page.mouse.move(500, 320);
  await page.mouse.down();
  await page.mouse.move(660, 440, { steps: 4 });
  await page.mouse.up();
  const rectRow = page.locator("button[data-row]").first();
  await expect(rectRow).toHaveAttribute("aria-pressed", "true");

  // Saved document JSON does not store per-page selection memory.
  const rawSaved = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  expect(rawSaved).not.toContain("selection");

  // Switch back to Canvas: both FORMA and Orbit 1 are selected again.
  await pageTab(page, "Canvas").click();
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Orbit 1")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("page-memory-restored.png") });

  // Switch back to Page 2: Rectangle is selected again.
  await pageTab(page, "Page 2").click();
  await expect(rectRow).toHaveAttribute("aria-pressed", "true");

  // Nudge Rectangle 1 on Page 2, switch to Canvas, then press Undo (cross-page undo returns to Page 2).
  await page.keyboard.press("ArrowRight");
  await pageTab(page, "Canvas").click();
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Orbit 1")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+z");
  await expect(pageTab(page, "Page 2")).toHaveAttribute("aria-current", "page");

  // Switching back to Canvas MUST still remember Canvas's selection (not overwritten by undo!).
  await pageTab(page, "Canvas").click();
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Orbit 1")).toHaveAttribute("aria-pressed", "true");

  // Reloading the file clears session selection memory.
  await page.reload();
  await expect(pageTab(page, "Canvas")).toHaveAttribute("aria-current", "page");
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "false");
  await expect(button(page, "Orbit 1")).toHaveAttribute("aria-pressed", "false");
});

test.describe("per-page selection memory in collaborative rooms", () => {
  let removeDb: (() => Promise<void>) | null = null;
  let server: CollabServer;

  test.beforeAll(async () => {
    const tmp = await createE2eDb();
    removeDb = tmp.remove;

    server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
      heartbeatIntervalMs: 2_000,
      peerTimeoutMs: 6_000,
    });
  });

  test.afterAll(async () => {
    await server.close();
    await removeDb?.();
  });

  test("each collaborator keeps independent page selection memory and drops remotely deleted layers", async ({
    browser,
  }) => {
    const page1Id = PageId.make("p1");
    const page2Id = PageId.make("p2");
    const board1 = newLayer(LayerId.make("b1"), "Frame", { x: 0, y: 0, width: 420, height: 280 });

    const cardA = {
      ...newLayer(
        LayerId.make("card-a"),
        "Rectangle",
        { x: 30, y: 40, width: 120, height: 80 },
        board1.id,
      ),
      name: "Card A",
      fill: "#6366f1",
    };

    const cardB = {
      ...newLayer(
        LayerId.make("card-b"),
        "Rectangle",
        { x: 210, y: 40, width: 120, height: 80 },
        board1.id,
      ),
      name: "Card B",
      fill: "#10b981",
    };

    const board2 = newLayer(LayerId.make("b2"), "Frame", { x: 0, y: 0, width: 420, height: 280 });

    const badge = {
      ...newLayer(
        LayerId.make("badge"),
        "Rectangle",
        { x: 40, y: 40, width: 140, height: 70 },
        board2.id,
      ),
      name: "Badge",
      fill: "#f59e0b",
    };

    const doc: DesignFile = {
      version: 2,
      name: "Shared Pages",
      activePageId: page1Id,
      pages: [
        { id: page1Id, name: "Page 1", layers: [board1, cardA, cardB] },
        { id: page2Id, name: "Page 2", layers: [board2, badge] },
      ],
    };

    const room = await server.createRoom({ design: doc });
    const roomId = room.roomId;
    const token = Redacted.value(room.editorToken);

    const urlFor = (name: string, color: string) =>
      "/#" +
      new URLSearchParams({
        room: roomId,
        token,
        server: server.wsUrl,
        name,
        color,
      }).toString();

    const ctxA = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
    const ctxB = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
    const alice = await ctxA.newPage();
    const bob = await ctxB.newPage();

    try {
      await alice.goto(urlFor("Alice", "#2563eb"));
      await bob.goto(urlFor("Bob", "#dc2626"));
      await expect(alice.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
      await expect(bob.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

      // Alice selects Card A on Page 1; Bob selects Card B on Page 1.
      await button(alice, "Card A").click();
      await button(bob, "Card B").click();

      // Both switch to Page 2 and select Badge.
      await pageTab(alice, "Page 2").click();
      await button(alice, "Badge").click();
      await pageTab(bob, "Page 2").click();
      await button(bob, "Badge").click();

      // Bob switches back to Page 1 -> Bob gets Card B (not Alice's Card A).
      await pageTab(bob, "Page 1").click();
      await expect(button(bob, "Card B")).toHaveAttribute("aria-pressed", "true");
      await expect(button(bob, "Card A")).toHaveAttribute("aria-pressed", "false");

      // While Alice is still on Page 2, Bob deletes Card A on Page 1!
      await button(bob, "Card A").click();
      await bob.keyboard.press("Delete");
      await expect(button(bob, "Card A")).toHaveCount(0);

      // When Alice returns to Page 1, Card A no longer exists so it is not selected.
      await pageTab(alice, "Page 1").click();
      await expect(button(alice, "Card A")).toHaveCount(0);
      await expect(button(alice, "Card B")).toHaveAttribute("aria-pressed", "false");

      // Alice now selects Card B, leaves, and returns: Card B is remembered independently.
      await button(alice, "Card B").click();
      await pageTab(alice, "Page 2").click();
      await pageTab(alice, "Page 1").click();
      await expect(button(alice, "Card B")).toHaveAttribute("aria-pressed", "true");
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
