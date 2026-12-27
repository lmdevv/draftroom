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
    name: "scale-pins.json",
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
  ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 200, height: 160 }),
  name: "Board",
};

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Rectangle", { x: 20, y: 32, width: 60, height: 48 }, board.id),
  name: "Card",
  fill: "#3b82f6",
};

test("pin menus, Stretch proportional shares, 1px nudge, typing width, resize handle, and one-step undo", async ({
  page,
}, info) => {
  await open(page, { version: 1, name: "ScalePins", layers: [board, card] });
  await button(page, "Card").click();

  // Menu options match Paper's five labels and order.
  await expect(page.getByLabel("Horizontal pin").locator("option")).toHaveText([
    "Left",
    "Right",
    "Left + Right",
    "Center",
    "Stretch",
  ]);
  await expect(page.getByLabel("Vertical pin").locator("option")).toHaveText([
    "Top",
    "Bottom",
    "Top + Bottom",
    "Center",
    "Stretch",
  ]);

  // Choosing Stretch ("scale") turns x:20, w:60 in 200px parent into left: round(10%, 0.5px); right: round(60%, 0.5px); min-width: 1px.
  await page.getByLabel("Horizontal pin").selectOption("scale");
  await expect(spinbutton(page, "width")).toHaveValue("30%");

  const cardEl = page.locator('[data-id="card"]');

  const inlineCss = await cardEl.evaluate((el) => {
    if (!(el instanceof HTMLElement)) throw new Error("Expected HTMLElement");

    return {
      left: el.style.left,
      right: el.style.right,
      width: el.style.width,
      minWidth: el.style.minWidth,
    };
  });

  expect(inlineCss.left).toBe("round(10%, 0.5px)");
  expect(inlineCss.right).toBe("round(60%, 0.5px)");
  expect(inlineCss.width).toBe("");
  expect(inlineCss.minWidth).toBe("1px");

  // Capture screenshot of the pin menu and Width percentage display.
  await page.screenshot({ path: info.outputPath("proportional-pin-fields.png") });

  // Resizing parent to 300 gives x = 30, width = 90; one undo reverts both parent and child.
  await button(page, "Board").click();
  await enter(page, "width", "300");
  await button(page, "Card").click();
  await expect(spinbutton(page, "x")).toHaveValue("30");
  await expect(spinbutton(page, "width")).toHaveValue("30%");
  expect(await boxSize(cardEl)).toEqual({ width: 90, height: 48 });

  await button(page, "Undo").click();
  await button(page, "Card").click();
  await expect(spinbutton(page, "x")).toHaveValue("20");
  expect(await boxSize(cardEl)).toEqual({ width: 60, height: 48 });

  // Nudge 1px right (x 20 -> 21) updates shares to 10.5% and 59.5%. At parent width 300: x = 31.5, width = 90.
  await cardEl.click();
  await page.keyboard.press("ArrowRight");
  await expect(spinbutton(page, "x")).toHaveValue("21");
  await button(page, "Board").click();
  await enter(page, "width", "300");
  await button(page, "Card").click();
  await expect(spinbutton(page, "x")).toHaveValue("31.5");
  expect(await boxSize(cardEl)).toEqual({ width: 90, height: 48 });

  // Undo parent resize back to 200, then undo nudge back to x=20.
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await button(page, "Card").click();
  await expect(spinbutton(page, "x")).toHaveValue("20");

  // Typing 80 in Width keeps Horizontal pin = Stretch ("scale") and updates share to 40%.
  await enter(page, "width", "80");
  await expect(page.getByLabel("Horizontal pin")).toHaveValue("scale");
  await expect(spinbutton(page, "width")).toHaveValue("40%");
  expect(await boxSize(cardEl)).toEqual({ width: 80, height: 48 });

  // One undo returns to 30% (60px).
  await button(page, "Undo").click();
  await expect(page.getByLabel("Horizontal pin")).toHaveValue("scale");
  await expect(spinbutton(page, "width")).toHaveValue("30%");

  // Dragging resize handle keeps Horizontal pin = Stretch ("scale") and updates shares in one undo step.
  await page.locator('[data-resize="card"][data-handle="e"]').hover();
  const rect = await cardEl.boundingBox();

  if (rect === null) throw new Error("Missing Card");
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width + 20, rect.y + rect.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByLabel("Horizontal pin")).toHaveValue("scale");
  await expect(spinbutton(page, "width")).toHaveValue("40%");

  await button(page, "Undo").click();
  await expect(page.getByLabel("Horizontal pin")).toHaveValue("scale");
  await expect(spinbutton(page, "width")).toHaveValue("30%");
});

test("nested and rotated parents scale proportional pins accurately", async ({ page }) => {
  const outer: Layer = {
    ...newLayer(LayerId.make("outer"), "Frame", { x: 60, y: 60, width: 200, height: 200 }),
    name: "Outer",
    rotation: 20,
  };

  const middle: Layer = {
    ...newLayer(
      LayerId.make("middle"),
      "Frame",
      { x: 20, y: 40, width: 100, height: 100 },
      outer.id,
    ),
    name: "Middle",
    rotation: -10,
    fill: "#e0e7ff",
    pins: { horizontal: "scale", vertical: "scale" },
  };

  const inner: Layer = {
    ...newLayer(
      LayerId.make("inner"),
      "Rectangle",
      { x: 10, y: 20, width: 50, height: 40 },
      middle.id,
    ),
    name: "Inner",
    fill: "#6366f1",
    pins: { horizontal: "scale", vertical: "scale" },
  };

  await open(page, { version: 1, name: "NestedRotated", layers: [outer, middle, inner] });
  await button(page, "Outer").click();
  await enter(page, "width", "300");
  await enter(page, "height", "250");

  await button(page, "Inner").click();
  await expect(spinbutton(page, "width")).toHaveValue("50%");
  await expect(spinbutton(page, "height")).toHaveValue("40%");

  // Verify stored geometry via Undo/X: inner scaled from (10,20,50,40) to (15,25,75,50).
  const innerEl = page.locator('[data-id="inner"]');

  const sizes = await innerEl.evaluate((el) => {
    const cs = getComputedStyle(el);

    return { left: cs.left, top: cs.top, width: cs.width, height: cs.height };
  });

  expect(sizes).toEqual({ left: "15px", top: "25px", width: "75px", height: "50px" });
});

test("HTML export/import, MCP tools, and shared room preserve proportional scale pins", async ({
  browser,
}) => {
  const scaledCard: Layer = {
    ...card,
    pins: { horizontal: "scale", vertical: "scale" },
  };

  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  try {
    await open(page, { version: 1, name: "ScaleExport", layers: [board, scaledCard] });
    await button(page, "Board").click();
    const pending = page.waitForEvent("download");
    await button(page, "Export HTML").click();
    const download = await pending;
    const htmlPath = test.info().outputPath("scale-pins.html");
    await download.saveAs(htmlPath);

    const html = await readE2eText(htmlPath);
    // Chromium serializes all four inset sides as `inset: top right bottom left`.
    expect(html).toContain("inset: 20% 60% 50% 10%");
    expect(html).not.toContain("round(");

    // Re-importing exported HTML restores proportional scale pins.
    await button(page, "New document").click();
    await page.evaluate((markup) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", markup);
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
    }, html);

    await button(page, "Card").click();
    await expect(page.getByLabel("Horizontal pin")).toHaveValue("scale");
    await expect(page.getByLabel("Vertical pin")).toHaveValue("scale");
    await expect(spinbutton(page, "width")).toHaveValue("30%");

    // Browser MCP: update_styles, get_jsx (inline & tailwind), write_html.
    const { client } = await enable(page, true);

    try {
      await page.keyboard.press("Escape");

      const jsx = await invoke(client, "get_jsx", {
        nodeId: (await page.locator('[data-kind="Frame"]').first().getAttribute("data-id")) ?? "",
        styles: "tailwind",
      });

      expect(JSON.stringify(jsx)).toContain("left-[10%]");
      expect(JSON.stringify(jsx)).toContain("right-[60%]");

      const frameId =
        (await page.locator('[data-kind="Frame"]').first().getAttribute("data-id")) ?? "";

      await invoke(client, "write_html", {
        targetNodeId: frameId,
        mode: "insert-children",
        html: '<div layer-name="McpScale" style="position:absolute;left:25%;right:25%;top:10%;bottom:10%;background:#10b981"></div>',
      });

      const found = await invoke(client, "find_nodes", {
        name: "McpScale",
        filters: [{ styleName: "right", styleValue: "25%" }],
      });

      expect(found).toMatchObject({ total: 1 });
    } finally {
      await client.close();
    }
  } finally {
    await ctx.close();
  }

  // Shared room syncs proportional scale pin changes live.
  const tmp = await createE2eDb();

  const server = await startCollabServer({
    host: "127.0.0.1",
    port: 0,
    dbPath: tmp.dbPath,
    heartbeatIntervalMs: 2_000,
    peerTimeoutMs: 6_000,
  });

  const room = await server.createRoom({
    design: fromSheet({ version: 1, name: "SharedScale", layers: [board, card] }),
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
      pageA.goto(makeUrl("Alice", "#ef4444")),
      pageB.goto(makeUrl("Bob", "#3b82f6")),
    ]);
    await expect(pageA.locator('[data-id="card"]')).toBeVisible();
    await expect(pageB.locator('[data-id="card"]')).toBeVisible();

    await button(pageA, "Card").click();
    await pageA.getByLabel("Horizontal pin").selectOption("scale");

    await button(pageB, "Card").click();
    await expect(pageB.getByLabel("Horizontal pin")).toHaveValue("scale");
    await expect(spinbutton(pageB, "width")).toHaveValue("30%");
  } finally {
    await ctxA.close();
    await ctxB.close();
    await server.close();
    await tmp.remove();
  }
});
