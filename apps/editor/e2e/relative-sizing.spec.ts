import { expect, test, type Locator, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { fromSheet, LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { createE2eDb, readE2eText } from "./collab-fixture.ts";
import { enable, invoke } from "./mcp-client.ts";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function spinbutton(page: Page, name: string) {
  return page.getByRole("spinbutton", { name, exact: true });
}

async function enter(page: Page, name: string, text: string) {
  const input = spinbutton(page, name);
  await input.fill(text);
  await input.press("Enter");
}

async function open(page: Page, fixture: Sheet) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "relative.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
}

async function boxSize(node: Locator) {
  const box = await node.boundingBox();

  if (box === null) throw new Error("Missing layer");

  return { width: Math.round(box.width * 100) / 100, height: Math.round(box.height * 100) / 100 };
}

const board: Layer = {
  ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 300, height: 200 }),
  name: "Board",
};

const card: Layer = {
  ...newLayer(
    LayerId.make("card"),
    "Rectangle",
    { x: 20, y: 20, width: 120, height: 80 },
    board.id,
  ),
  name: "Card",
  fill: "#3b82f6",
};

const second: Layer = {
  ...newLayer(
    LayerId.make("second"),
    "Rectangle",
    { x: 160, y: 20, width: 60, height: 60 },
    board.id,
  ),
  name: "Second",
  fill: "#10b981",
};

test("relative menu, typing, decimals, 150%, negatives, arrows, drag, mixed, and page-level rejection", async ({
  page,
}, info) => {
  await open(page, { version: 1, name: "Relative", layers: [board, card, second] });
  await expect(page.locator('[data-id="board"]')).toBeVisible();

  // Page-level layer has no Relative option, and typing 50% changes nothing.
  await button(page, "Board").click();
  await expect(page.getByLabel("Width sizing").locator("option")).toHaveText(["Fixed"]);
  await enter(page, "width", "50%");
  await expect(spinbutton(page, "width")).toHaveValue("300");
  await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");

  // Child menu has Fixed / Fill / Relative. Choosing Relative converts 120px in 300px -> 40%.
  await button(page, "Card").click();
  await expect(page.getByLabel("Width sizing").locator("option")).toHaveText([
    "Fixed",
    "Fill",
    "Relative",
  ]);
  await page.getByLabel("Width sizing").selectOption("relative");
  await expect(spinbutton(page, "width")).toHaveValue("40%");
  await expect(page.getByTestId("selection-size")).toHaveText("40% 120 × 80");

  // Capture screenshot of the size fields showing Relative 40% alongside Fixed 80.
  await page.screenshot({ path: info.outputPath("relative-size-fields.png") });

  // Single undo returns to Fixed 120.
  await button(page, "Undo").click();
  await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");
  await expect(spinbutton(page, "width")).toHaveValue("120");

  // Typing 50% switches to Relative; typing 33.5% draws at 101 px (round(33.5%, 1px) of 300).
  const cardEl = page.locator('[data-id="card"]');
  await enter(page, "width", "50%");
  await expect(page.getByLabel("Width sizing")).toHaveValue("relative");
  await expect(spinbutton(page, "width")).toHaveValue("50%");
  expect(await boxSize(cardEl)).toEqual({ width: 150, height: 80 });

  await enter(page, "width", "33.5%");
  await expect(spinbutton(page, "width")).toHaveValue("33.5%");
  expect(await boxSize(cardEl)).toEqual({ width: 101, height: 80 });

  // 150% is allowed; negative becomes 0%.
  await enter(page, "width", "150%");
  await expect(spinbutton(page, "width")).toHaveValue("150%");
  expect(await boxSize(cardEl)).toEqual({ width: 450, height: 80 });

  await enter(page, "width", "-12%");
  await expect(spinbutton(page, "width")).toHaveValue("0%");

  // Math and arrow keys work on Relative values.
  await enter(page, "width", "20%+30%");
  await expect(spinbutton(page, "width")).toHaveValue("50%");
  await spinbutton(page, "width").focus();
  await spinbutton(page, "width").press("ArrowUp");
  await expect(spinbutton(page, "width")).toHaveValue("51%");
  await spinbutton(page, "width").press("Shift+ArrowDown");
  await expect(spinbutton(page, "width")).toHaveValue("41%");

  // Dragging the W label scrubs the percentage in one undo step.
  const wLabel = page.locator("label.field:has(input[aria-label='width']) > span");
  const wBox = await wLabel.boundingBox();

  if (wBox === null) throw new Error("Missing W label");
  await page.mouse.move(wBox.x + wBox.width / 2, wBox.y + wBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(wBox.x + wBox.width / 2 + 9, wBox.y + wBox.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect(spinbutton(page, "width")).toHaveValue("50%");
  await button(page, "Undo").click();
  await expect(spinbutton(page, "width")).toHaveValue("41%");

  // Typing 120 switches back to Fixed.
  await enter(page, "width", "120");
  await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");
  await expect(spinbutton(page, "width")).toHaveValue("120");

  // Mixed selection (Fixed + Relative) shows Mixed; typing 50% sets both children to Relative.
  await enter(page, "width", "40%");
  await button(page, "Second").click({ modifiers: ["Shift"] });
  await expect(spinbutton(page, "width")).toHaveValue("");
  await expect(spinbutton(page, "width")).toHaveAttribute("title", "Mixed");
  await enter(page, "width", "50%");
  await expect(spinbutton(page, "width")).toHaveValue("50%");
  expect(await boxSize(cardEl)).toEqual({ width: 150, height: 80 });
  expect(await boxSize(page.locator('[data-id="second"]'))).toEqual({ width: 150, height: 60 });
});

test("padding content box, flex-shrink 0, min/max limits, fitted stack fix, parent Fit, resize handle, and absolute position", async ({
  page,
}) => {
  const stack: Layer = {
    ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 300, height: 200 }),
    name: "Stack",
    layout: { direction: "row", gap: 0, padding: 20, align: "start", justify: "start" },
  };

  const first: Layer = {
    ...newLayer(
      LayerId.make("first"),
      "Rectangle",
      { x: 0, y: 0, width: 130, height: 80 },
      stack.id,
    ),
    name: "First",
    fill: "#6366f1",
  };

  const other: Layer = {
    ...newLayer(
      LayerId.make("other"),
      "Rectangle",
      { x: 0, y: 0, width: 180, height: 80 },
      stack.id,
    ),
    name: "Other",
    fill: "#f59e0b",
  };

  await open(page, { version: 1, name: "StackRel", layers: [stack, first, other] });
  const firstEl = page.locator('[data-id="first"]');
  const otherEl = page.locator('[data-id="other"]');

  // 300px parent with 20px padding on both sides -> content box 260px -> 50% gives 130px.
  // Even with sibling 180px (130 + 180 > 260), flex-shrink: 0 keeps First at 130px.
  await button(page, "First").click();
  await enter(page, "width", "50%");
  await enter(page, "height", "50%");
  expect(await boxSize(firstEl)).toEqual({ width: 130, height: 80 });
  expect(await boxSize(otherEl)).toEqual({ width: 180, height: 80 });

  // Min and max limits apply together with Relative.
  await page.getByText("Size limits", { exact: true }).click();
  await enter(page, "Min width", "150");
  expect(await boxSize(firstEl)).toEqual({ width: 150, height: 80 });
  await enter(page, "Min width", "");
  expect(await boxSize(firstEl)).toEqual({ width: 130, height: 80 });

  // Dragging resize handle on width makes width Fixed while height stays Relative.
  await page.locator('[data-resize="first"][data-handle="e"]').hover();
  const rect = await firstEl.boundingBox();

  if (rect === null) throw new Error("Missing First");
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width + 20, rect.y + rect.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");
  await expect(page.getByLabel("Height sizing")).toHaveValue("relative");
  expect(await boxSize(firstEl)).toEqual({ width: 150, height: 80 });

  // One undo restores Relative width.
  await button(page, "Undo").click();
  await expect(page.getByLabel("Width sizing")).toHaveValue("relative");
  expect(await boxSize(firstEl)).toEqual({ width: 130, height: 80 });

  // Setting parent to Fit content turns children's Relative sides on that axis into Fixed.
  await button(page, "Stack").click();
  await page.getByLabel("Height sizing").selectOption("hug");
  await button(page, "First").click();
  await expect(page.getByLabel("Height sizing")).toHaveValue("fixed");
  await expect(spinbutton(page, "height")).toHaveValue("80");
  await expect(page.getByLabel("Width sizing")).toHaveValue("relative");

  // Choosing Relative for height of a child in a stack that fits its content fixes stack's height first.
  await page.getByLabel("Height sizing").selectOption("relative");
  await expect(page.getByLabel("Height sizing")).toHaveValue("relative");
  await button(page, "Stack").click();
  await expect(page.getByLabel("Height sizing")).toHaveValue("fixed");
  // One undo reverts both the child and the stack's height mode (and restores First as selected).
  await button(page, "Undo").click();
  await expect(page.getByLabel("Height sizing")).toHaveValue("fixed");
  await button(page, "Stack").click();
  await expect(page.getByLabel("Height sizing")).toHaveValue("hug");
  await button(page, "First").click();
  await expect(page.getByLabel("Height sizing")).toHaveValue("fixed");

  // Turning on Absolute position turns Relative width into Fixed at current size (130px).
  await page.getByLabel("Position", { exact: true }).selectOption("absolute");
  await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");
  await expect(spinbutton(page, "width")).toHaveValue("130");
  expect(await boxSize(firstEl)).toEqual({ width: 130, height: 80 });

  // An absolute child can become Relative again and resolves against its parent.
  await enter(page, "width", "50%");
  await expect(page.getByLabel("Width sizing")).toHaveValue("relative");
  expect(await boxSize(firstEl)).toEqual({ width: 150, height: 80 });

  // Undo reverts back to Fixed 130, and another undo reverts back to Flow Relative 50%.
  await button(page, "Undo").click();
  await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");
  await button(page, "Undo").click();
  await expect(page.getByLabel("Position", { exact: true })).toHaveValue("flow");
  await expect(page.getByLabel("Width sizing")).toHaveValue("relative");
});

test("HTML export/import and Web Snapshot import preserve Relative sizing", async ({ page }) => {
  const relCard: Layer = {
    ...card,
    widthSizing: { mode: "relative", percent: 50, min: null, max: null },
    heightSizing: { mode: "relative", percent: 33.5, min: null, max: null },
  };

  await open(page, { version: 1, name: "RoundTrip", layers: [board, relCard] });
  await button(page, "Board").click();
  const pending = page.waitForEvent("download");
  await button(page, "Export HTML").click();
  const download = await pending;
  const htmlPath = test.info().outputPath("roundtrip.html");
  await download.saveAs(htmlPath);

  const html = await readE2eText(htmlPath);
  expect(html).toContain("width: 50%");
  expect(html).toContain("height: 33.5%");
  expect(html).not.toContain("round(");

  // Re-import the exported HTML into a blank document.
  await button(page, "New document").click();
  await page.evaluate((markup) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", markup);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, html);

  await button(page, "Card").click();
  await expect(page.getByLabel("Width sizing")).toHaveValue("relative");
  await expect(spinbutton(page, "width")).toHaveValue("50%");
  await expect(page.getByLabel("Height sizing")).toHaveValue("relative");
  await expect(spinbutton(page, "height")).toHaveValue("33.5%");

  // Web snapshot import with stylesheet percentage width imports as Relative.
  const snapshotHtml =
    "<!doctype html><html><head><style>.wrap{display:flex;width:300px;height:200px;padding:20px;box-sizing:border-box}.half{width:50%;height:60px;background:#2563eb}</style></head><body><div class='wrap'><div class='half'></div></div></body></html>";

  await button(page, "New document").click();
  await page.evaluate((markup) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", markup);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, snapshotHtml);

  await button(page, "half").click();
  await expect(page.getByLabel("Width sizing")).toHaveValue("relative");
  await expect(spinbutton(page, "width")).toHaveValue("50%");
});

test("MCP reads and writes relative sizing via update_styles, get_computed_styles, get_jsx and write_html", async ({
  page,
}) => {
  const stack: Layer = {
    ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 300, height: 200 }),
    name: "Stack",
    layout: { direction: "row", gap: 0, padding: 20, align: "start", justify: "start" },
  };

  const item: Layer = {
    ...newLayer(
      LayerId.make("item"),
      "Rectangle",
      { x: 0, y: 0, width: 100, height: 60 },
      stack.id,
    ),
    name: "Item",
    fill: "#2563eb",
  };

  await open(page, { version: 1, name: "McpRel", layers: [stack, item] });
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    // update_styles sets Relative width and height.
    await invoke(client, "update_styles", {
      updates: [{ nodeIds: ["item"], styles: { width: "50%", height: "33.5%" } }],
    });

    // get_computed_styles returns the resolved pixel dimensions (50% of 260px = 130px; round(33.5% of 160px) = 54px).
    const computed = await invoke(client, "get_computed_styles", { nodeIds: ["item"] });
    expect(computed).toMatchObject({
      nodes: [{ id: "item", styles: { width: "130px", height: "54px" } }],
    });

    // get_jsx emits clean percentage styles for inline and exact/arbitrary classes for Tailwind.
    const inlineJsx = await invoke(client, "get_jsx", { nodeId: "stack", styles: "inline" });
    expect(JSON.stringify(inlineJsx)).toContain('\\"width\\":\\"50%\\"');
    expect(JSON.stringify(inlineJsx)).toContain('\\"height\\":\\"33.5%\\"');
    expect(JSON.stringify(inlineJsx)).not.toContain("round(");

    const tailwindJsx = await invoke(client, "get_jsx", { nodeId: "stack", styles: "tailwind" });
    expect(JSON.stringify(tailwindJsx)).toContain("w-1/2");
    expect(JSON.stringify(tailwindJsx)).toContain("h-[33.5%]");

    // write_html in HTML and JSX formats imports percentage widths as Relative.
    await invoke(client, "write_html", {
      targetNodeId: "stack",
      mode: "insert-children",
      html: '<div layer-name="HtmlRel" style="width:40%;height:50px;background:#10b981"></div>',
    });

    await invoke(client, "write_html", {
      targetNodeId: "stack",
      mode: "insert-children",
      format: "jsx",
      html: '<div layer-name="JsxRel" style={{ width: "25%", height: 50, backgroundColor: "#f59e0b" }} />',
    });

    const foundHtml = await invoke(client, "find_nodes", {
      name: "HtmlRel",
      filters: [{ styleName: "width", styleValue: "40%" }],
    });

    expect(foundHtml).toMatchObject({ total: 1 });

    const foundJsx = await invoke(client, "find_nodes", {
      name: "JsxRel",
      filters: [{ styleName: "width", styleValue: "25%" }],
    });

    expect(foundJsx).toMatchObject({ total: 1 });
  } finally {
    await client.close();
  }
});

test("shared room syncs relative sizing edits across two live editors", async ({ browser }) => {
  const tmp = await createE2eDb();

  const server = await startCollabServer({
    host: "127.0.0.1",
    port: 0,
    dbPath: tmp.dbPath,
    heartbeatIntervalMs: 2_000,
    peerTimeoutMs: 6_000,
  });

  const room = await server.createRoom({
    design: fromSheet({ version: 1, name: "SharedRel", layers: [board, card] }),
  });

  const token = Redacted.value(room.editorToken);

  const makeUrl = (name: string, color: string) =>
    "/#" +
    new URLSearchParams({
      room: room.roomId,
      token,
      server: server.wsUrl,
      name,
      color,
    }).toString();

  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  try {
    await Promise.all([
      pageA.goto(makeUrl("Alice", "#6346ed")),
      pageB.goto(makeUrl("Bob", "#0f9d7a")),
    ]);

    await Promise.all([
      expect(pageA.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 }),
      expect(pageB.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 }),
    ]);

    await button(pageA, "Card").click();
    await button(pageB, "Card").click();
    await enter(pageA, "width", "33.5%");

    await expect(spinbutton(pageB, "width")).toHaveValue("33.5%");
    await expect(pageB.getByLabel("Width sizing")).toHaveValue("relative");
    expect(await boxSize(pageB.locator('[data-id="card"]'))).toEqual({ width: 101, height: 80 });
  } finally {
    await Promise.all([ctxA.close(), ctxB.close()]);
    await server.close();
    await tmp.remove();
  }
});
