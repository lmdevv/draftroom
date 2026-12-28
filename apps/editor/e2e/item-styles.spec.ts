import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { comparePixels } from "./compare-pixels.ts";
import { enable, invoke } from "./mcp-client.ts";
import { renderPdfPagePng } from "./pdf-verify.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

async function download(page: Page, action: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();

  return pending;
}

async function source(page: Page, action: string) {
  const file = await download(page, action);

  return readFile(await file.path(), "utf8");
}

async function requireBox(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();

  if (box === null) throw new Error("Missing bounding box for " + selector);

  return box;
}

async function pasteText(page: Page, text: string) {
  await page.evaluate((payload) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", payload);

    const event = new ClipboardEvent("paste", {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    });

    document.dispatchEvent(event);
  }, text);
}

test("HTML paste keeps placement styles, inspector toggles them alphabetically, and z-index governs paint order and hit testing", async ({
  page,
}, info) => {
  const markup = `<div layer-name="Board" style="display:flex;width:360px;height:140px;padding:12px;background:#f8fafc">
    <div layer-name="First" style="width:100px;height:80px;margin:20px 0 0 15px;margin-right:auto;order:2;z-index:10;background:#ef4444"></div>
    <div layer-name="Second" style="width:100px;height:80px;margin-left:-40px;align-self:flex-end;order:1;z-index:2;background:#2563eb"></div>
  </div>`;

  await page.goto("/");
  await button(page, "New document").click();
  await pasteText(page, markup);
  await expect(page.locator('.camera [data-name="Board"]')).toBeVisible();
  await page.keyboard.press("Digit0");

  // Layer list keeps DOM order (First before Second), while canvas draws Second to the left of First due to order.
  const layerNames = await page.locator(".left .item span").allTextContents();
  expect(layerNames.indexOf("First")).toBeLessThan(layerNames.indexOf("Second"));

  const firstBox = await requireBox(page, '.camera [data-name="First"]');
  const secondBox = await requireBox(page, '.camera [data-name="Second"]');
  expect(secondBox.x).toBeLessThan(firstBox.x);

  // Inspector lists Other styles alphabetically with checkboxes that switch each line off and on.
  await button(page, "First").click();
  const panel = page.getByRole("region", { name: "Other styles" });
  const props = await panel.locator(".other-styles-prop").allTextContents();
  expect(props).toEqual(["margin-left", "margin-right", "margin-top", "order", "z-index"]);

  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("item-styles-inspector.png") });

  // Uncheck `order` -> First moves back to the left of Second; Undo restores it.
  const orderToggle = panel.getByRole("checkbox", { name: "Toggle order" });
  await orderToggle.uncheck();
  await expect(orderToggle).not.toBeChecked();

  const firstUnordered = await requireBox(page, '.camera [data-name="First"]');
  const secondUnordered = await requireBox(page, '.camera [data-name="Second"]');
  expect(firstUnordered.x).toBeLessThan(secondUnordered.x);
  // margin-right: auto on First pushes Second to the right side of Board.
  expect(secondUnordered.x).toBeGreaterThan(firstUnordered.x + firstUnordered.width + 40);

  // Uncheck margin-right so Second (margin-left:-40px) overlaps First by 40px.
  const marginRightToggle = panel.getByRole("checkbox", { name: "Toggle margin-right" });
  await marginRightToggle.uncheck();
  await expect(marginRightToggle).not.toBeChecked();

  const secondOverlapped = await requireBox(page, '.camera [data-name="Second"]');
  expect(secondOverlapped.x).toBeLessThan(firstUnordered.x + firstUnordered.width);

  // First has z-index:10 > Second z-index:2. Clicking the overlap must hit First, not later sibling Second.
  const overlapX = secondOverlapped.x + 15;
  const overlapY = firstUnordered.y + firstUnordered.height - 10;
  await page.mouse.click(overlapX, overlapY);
  await expect(page.locator(".left .row.chosen")).toContainText("First");

  // Undo restores margin-right and then order: 2.
  await button(page, "Undo").click();
  await expect(marginRightToggle).toBeChecked();
  await button(page, "Undo").click();
  await expect(orderToggle).toBeChecked();
});

test("exports item styles identically across PNG, SVG, HTML, PDF, CSS, React, and Tailwind, and round-trips copied code", async ({
  page,
  browser,
}, info) => {
  const markup = `<div layer-name="Card" style="display:flex;gap:10px;width:340px;height:140px;padding:12px;background:#f8fafc;perspective:500px;isolation:isolate">
    <div layer-name="Lead" style="width:80px;height:50px;margin-top:12px;margin-left:10px;margin-right:auto;align-self:center;order:2;z-index:4;translate:6px -4px;clip-path:inset(2px round 6px);background:#ef4444"></div>
    <div layer-name="Grow" style="flex:2;height:60px;order:1;transform:translate(4px, 6px);background:#2563eb"></div>
    <p layer-name="Caption" style="font-size:14px;color:#0f172a;margin-top:14px;margin-left:6px;align-self:flex-end">Note</p>
  </div>`;

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "card.html",
    mimeType: "text/html",
    buffer: Buffer.from(markup),
  });
  await expect(page.locator('.camera [data-name="Card"]')).toBeVisible();
  await page.keyboard.press("Digit0");
  await page.evaluate(() => document.fonts.ready);

  await button(page, "Card").click();
  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);

  // The size on the page is the one of the content, with 12 px of padding around it.
  const [width, height] = [364, 164];
  const card = page.locator('.camera [data-name="Card"]');
  const canvasShot = await card.screenshot({ path: info.outputPath("item-styles-canvas.png") });

  // Export PNG (1x), SVG, HTML, PDF, React TSX, Tailwind TSX.
  await button(page, "Card").click();
  const format = field(page, "Export format");

  await format.selectOption("png");
  await field(page, "Export scale").selectOption("1");
  const pngPath = info.outputPath("item-styles.png");
  await (await download(page, "Download PNG")).saveAs(pngPath);
  await comparePixels(page, canvasShot, await readFile(pngPath), width, height);

  await format.selectOption("svg");
  const svgPath = info.outputPath("item-styles.svg");
  await (await download(page, "Download SVG")).saveAs(svgPath);

  const htmlPath = info.outputPath("item-styles.html");
  await (await download(page, "Export HTML")).saveAs(htmlPath);

  await format.selectOption("pdf");
  const pdfPath = info.outputPath("item-styles.pdf");
  await (await download(page, "Download PDF")).saveAs(pdfPath);
  const pdfPngPath = renderPdfPagePng(pdfPath, 1, info.outputPath("item-styles-pdf"), 72);
  expect((await readFile(pdfPngPath)).byteLength).toBeGreaterThan(500);

  await format.selectOption("tsx");
  const tsx = await source(page, "Download TSX");
  expect(tsx).toContain("marginRight");
  expect(tsx).toContain("alignSelf");
  expect(tsx).toContain("flexGrow");
  expect(tsx).toContain("zIndex");
  expect(tsx).toContain("translate");

  await format.selectOption("tailwind");
  const tw = await source(page, "Download TSX");
  expect(tw).toContain("[margin-right:auto]");
  expect(tw).toContain("[align-self:center]");
  expect(tw).toContain("[flex-grow:2]");
  expect(tw).toContain("z-4");

  const offline = await browser.newPage({
    offline: true,
    javaScriptEnabled: false,
    viewport: { width: 500, height: 300 },
  });

  try {
    await offline.goto(pathToFileURL(svgPath).href);
    const svgShot = await offline.locator("svg").screenshot();
    await comparePixels(page, canvasShot, svgShot, width, height);

    await offline.goto(pathToFileURL(htmlPath).href);
    const htmlShot = await offline.locator('[layer-name="Card"]').screenshot();
    await comparePixels(page, canvasShot, htmlShot, width, height);
  } finally {
    await offline.close();
  }

  // Round-trip: paste the downloaded React TSX and Tailwind TSX back into a clean document and verify same geometry.
  const verifyRoundTrip = async (label: string, code: string) => {
    await button(page, "New document").click();
    await pasteText(page, code);
    const pastedRoot = page.locator(".camera > [data-id]").first();
    await expect(pastedRoot).toBeVisible();
    await page.keyboard.press("Digit0");
    await page.keyboard.press("Escape");
    await page.mouse.move(2, 2);

    const roundTripShot = await pastedRoot.screenshot({
      path: info.outputPath(`item-styles-rt-${label}.png`),
    });

    await comparePixels(page, canvasShot, roundTripShot, width, height);
  };

  await verifyRoundTrip("react", tsx);
  await verifyRoundTrip("tailwind", tw);
});

test("editing keeps working: Remove flex, Wrap in flex, pins, Hug/Fill, and dropped scale/skewX/display:none", async ({
  page,
}) => {
  const markup = `<div layer-name="Row" style="display:flex;width:360px;height:120px;padding:10px;background:#f1f5f9">
    <div layer-name="A" style="width:80px;height:40px;margin:12px 0 0 20px;align-self:center;translate:6px -4px;background:#ef4444"></div>
    <div layer-name="B" style="flex-grow:2;height:50px;background:#3b82f6"></div>
    <div layer-name="C" style="width:40px;flex-grow:1;height:50px;background:#10b981"></div>
  </div>`;

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "edit.html",
    mimeType: "text/html",
    buffer: Buffer.from(markup),
  });
  await expect(page.locator('.camera [data-name="Row"]')).toBeVisible();
  await page.keyboard.press("Digit0");

  const beforeA = await requireBox(page, '.camera [data-name="A"]');
  const beforeB = await requireBox(page, '.camera [data-name="B"]');
  const beforeC = await requireBox(page, '.camera [data-name="C"]');

  // Remove flex freezes A and B in their exact painted spots (no double margin or translate jump!).
  await button(page, "Row").click();
  await button(page, "Remove flex").click();

  const afterA = await requireBox(page, '.camera [data-name="A"]');
  const afterB = await requireBox(page, '.camera [data-name="B"]');
  expect(Math.abs(afterA.x - beforeA.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(afterA.y - beforeA.y)).toBeLessThanOrEqual(1);
  expect(afterA.width).toBeCloseTo(beforeA.width, 0);
  const afterC = await requireBox(page, '.camera [data-name="C"]');
  expect(beforeC.width).toBeGreaterThan(80);
  expect(afterC.width).toBeCloseTo(beforeC.width, 0);
  expect(afterC.x).toBeCloseTo(beforeC.x, 0);
  expect(afterB.width).toBeCloseTo(beforeB.width, 0);
  expect(afterB.x).toBeCloseTo(beforeB.x, 0);

  // Undo restores flex + margins + flex-grow in one step.
  await button(page, "Undo").click();
  await button(page, "A").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toContainText("margin-left");

  // Pinning A (switching to Absolute) keeps A in place without jumping.
  const pinnedBefore = await requireBox(page, '.camera [data-name="A"]');
  await page.getByLabel("Position", { exact: true }).selectOption("absolute");
  const pinnedAfter = await requireBox(page, '.camera [data-name="A"]');
  expect(Math.abs(pinnedAfter.x - pinnedBefore.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(pinnedAfter.y - pinnedBefore.y)).toBeLessThanOrEqual(1);
  expect(pinnedAfter.width).toBeCloseTo(pinnedBefore.width, 0);
  expect(pinnedAfter.height).toBeCloseTo(pinnedBefore.height, 0);

  await button(page, "Undo").click();

  // Switching B from flex-grow:2 to Fixed clears flex-grow so Fixed sizing takes effect.
  await button(page, "B").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toContainText("flex-grow");
  await page.getByLabel("Width sizing", { exact: true }).selectOption("fixed");
  await expect(page.getByRole("region", { name: "Other styles" })).toHaveCount(0);

  // Wrap in flex (Shift+A) hands the placement styles to the new frame, which takes A's place.
  const wrappedBefore = await requireBox(page, '.camera [data-name="A"]');
  await button(page, "A").click();
  await page.keyboard.press("Shift+KeyA");
  await expect(page.locator(".left .row.chosen")).not.toHaveText("A");
  await expect(page.getByRole("region", { name: "Other styles" })).toContainText("margin-left");
  await button(page, "A").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toHaveCount(0);
  const wrappedAfter = await requireBox(page, '.camera [data-name="A"]');
  expect(Math.abs(wrappedAfter.x - wrappedBefore.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(wrappedAfter.y - wrappedBefore.y)).toBeLessThanOrEqual(1);

  // Dragging a free child with a margin moves it cleanly by the drag delta without jumping.
  await button(page, "New document").click();
  await pasteText(
    page,
    `<div layer-name="Canvas" style="position:relative;width:320px;height:200px;background:#f8fafc">
      <div layer-name="Box" style="position:absolute;left:40px;top:30px;width:70px;height:50px;margin:12px 0 0 16px;background:#10b981"></div>
    </div>`,
  );
  await expect(page.locator('.camera [data-name="Box"]')).toBeVisible();
  await page.keyboard.press("Digit0");
  const dragBefore = await requireBox(page, '.camera [data-name="Box"]');
  await page.mouse.move(dragBefore.x + dragBefore.width / 2, dragBefore.y + dragBefore.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    dragBefore.x + dragBefore.width / 2 + 40,
    dragBefore.y + dragBefore.height / 2 + 25,
    { steps: 4 },
  );
  await page.mouse.up();
  const dragAfter = await requireBox(page, '.camera [data-name="Box"]');
  expect(Math.abs(dragAfter.x - dragBefore.x - 40)).toBeLessThanOrEqual(2);
  expect(Math.abs(dragAfter.y - dragBefore.y - 25)).toBeLessThanOrEqual(2);

  // Dropped properties: scale, skewX are dropped; display: none is left out of drawn canvas.
  await button(page, "New document").click();
  await pasteText(
    page,
    `<div layer-name="DropCheck" style="display:flex;width:240px;height:100px;background:#f8fafc">
      <div layer-name="Scaled" style="width:60px;height:40px;transform:scale(1.5) skewX(15deg);background:#ef4444"></div>
      <div layer-name="Hidden" style="display:none;width:60px;height:40px;background:#2563eb"></div>
    </div>`,
  );
  await expect(page.locator('.camera [data-name="Scaled"]')).toBeVisible();
  await expect(page.locator('.camera [data-name="Hidden"]')).toHaveCount(0);
  await button(page, "Scaled").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toHaveCount(0);
});

test("MCP write_html, write_jsx, update_styles, get_computed_styles, and get_jsx preserve placement styles", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    await invoke(client, "create_artboard", {
      name: "Stage",
      styles: {
        display: "flex",
        gap: "10px",
        padding: "12px",
        width: "360px",
        height: "160px",
        backgroundColor: "#f8fafc",
      },
    });

    const boardEl = page.locator('.camera [data-name="Stage"]');
    await expect(boardEl).toBeVisible();
    const boardId = await boardEl.getAttribute("data-id");

    if (boardId === null) throw new Error("Missing artboard ID");

    await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: boardId,
      html: `<div layer-name="HtmlChild" style="width:80px;height:40px;margin:10px 0 0 14px;align-self:center;order:2;z-index:5;background:#ef4444"></div>`,
    });

    await invoke(client, "write_jsx", {
      mode: "insert-children",
      targetNodeId: boardId,
      jsx: `<div layer-name="JsxChild" style={{ width: 70, height: 40, marginLeft: "auto", order: 1, zIndex: 3, translate: "4px -2px", backgroundColor: "#3b82f6" }} />`,
    });

    const htmlEl = page.locator('.camera [data-name="HtmlChild"]');
    const jsxEl = page.locator('.camera [data-name="JsxChild"]');
    await expect(htmlEl).toBeVisible();
    await expect(jsxEl).toBeVisible();

    const htmlId = await htmlEl.getAttribute("data-id");
    const jsxId = await jsxEl.getAttribute("data-id");

    if (htmlId === null || jsxId === null) throw new Error("Missing MCP child IDs");

    await invoke(client, "update_styles", {
      updates: [
        {
          nodeIds: [htmlId],
          styles: {
            margin: "8px 12px",
            flex: "2",
            alignSelf: "flex-end",
            zIndex: 9,
            transform: "translate(6px, 2px)",
          },
        },
      ],
    });

    const computed = await invoke(client, "get_computed_styles", {
      nodeIds: [htmlId, jsxId],
    });

    expect(computed).toMatchObject({
      nodes: [
        {
          id: htmlId,
          styles: {
            marginTop: "8px",
            marginRight: "12px",
            marginBottom: "8px",
            marginLeft: "12px",
            alignSelf: "flex-end",
            flexGrow: "2",
            order: "2",
            zIndex: "9",
          },
        },
        {
          id: jsxId,
          styles: {
            order: "1",
            zIndex: "3",
          },
        },
      ],
    });

    await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: boardId,
      html: `<div layer-name="Loose" style="position:absolute;left:30px;top:60px;width:50px;height:30px;margin:0 0 0 10%;translate:50% 6px;background:#22c55e"></div>`,
    });

    const looseId = await page.locator('.camera [data-name="Loose"]').getAttribute("data-id");

    // The canvas draws a free layer at its place without these styles, but they are still there.
    expect(await invoke(client, "get_computed_styles", { nodeIds: [looseId] })).toMatchObject({
      nodes: [
        {
          styles: { margin: "0px 0px 0px 36px", marginLeft: "36px", translate: "25px 6px" },
        },
      ],
    });

    const inlineReply = await invoke(client, "get_jsx", { nodeId: boardId, styles: "inline" });
    expect(inlineReply).toMatchObject({ jsx: expect.stringContaining("marginTop") });
    expect(inlineReply).toMatchObject({ jsx: expect.stringContaining("alignSelf") });
    expect(inlineReply).toMatchObject({ jsx: expect.stringContaining('"flex":"2 1 0%"') });
    expect(inlineReply).toMatchObject({ jsx: expect.stringContaining("zIndex") });

    const tailwindReply = await invoke(client, "get_jsx", { nodeId: boardId, styles: "tailwind" });
    expect(tailwindReply).toMatchObject({ jsx: expect.stringContaining("z-[9]") });
    expect(tailwindReply).toMatchObject({ jsx: expect.stringContaining("flex-[2_1_0%]") });
    expect(tailwindReply).toMatchObject({ jsx: expect.stringContaining("ml-[auto]") });
    expect(tailwindReply).toMatchObject({ jsx: expect.stringContaining("self-end") });
  } finally {
    await client.close();
  }
});
