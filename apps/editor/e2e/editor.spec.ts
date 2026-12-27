import { sample } from "../src/sample.ts";
import { expect, test, type Page, type Locator } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function box(element: Locator) {
  const rect = await element.boundingBox();

  if (rect === null) throw new Error("Expected a visible element");

  return rect;
}

/** The corner that resizes one layer. */
async function resizer(page: Page, layer: Locator) {
  return page.locator(
    '[data-resize="' + (await layer.getAttribute("data-id")) + '"][data-handle="se"]',
  );
}

async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}

async function middleDrag(page: Page, x: number, y: number) {
  await page.mouse.move(x, y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(x + 30, y, { steps: 2 });
  await page.mouse.up({ button: "middle" });
}

async function wheel(page: Page, turns: number, deltaY: number): Promise<void> {
  if (turns === 0) return;
  await page.mouse.wheel(0, deltaY);
  await wheel(page, turns - 1, deltaY);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("FORMA", { exact: true }).last()).toBeVisible();
});

test("the starter poster can be edited, duplicated and reopened", async ({ page }, info) => {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({ path: info.outputPath("poster.png") });
  await button(page, "FORMA").click();
  const text = page.getByLabel("Text content");
  await text.fill("TYPE");
  await text.blur();
  await page.keyboard.press("Control+d");
  await expect(page.locator('[data-kind="Text"]').getByText("TYPE", { exact: true })).toHaveCount(
    2,
  );
  const download = page.waitForEvent("download");
  await button(page, "Download document").click();
  const path = await (await download).path();
  await button(page, "New document").click();
  await expect(page.locator("[data-id]")).toHaveCount(0);
  await page.getByLabel("Open file").setInputFiles(path);
  await expect(page.locator('[data-kind="Text"]').getByText("TYPE", { exact: true })).toHaveCount(
    2,
  );
});

test("create nested shapes, move, resize, undo a gesture, then reload", async ({ page }, info) => {
  await button(page, "New document").click();
  const stage = await box(page.getByTestId("canvas"));

  const x = stage.x + 180,
    y = stage.y + 140;

  await button(page, "Frame").click();
  await drag(page, x, y, 420, 460);
  const frame = page.locator('[data-kind="Frame"]');
  await expect(await resizer(page, frame)).toBeVisible();
  await page.keyboard.press("r");
  await drag(page, x + 50, y + 70, 120, 80);
  const rect = frame.locator('[data-kind="Rectangle"]');
  await expect(await resizer(page, rect)).toBeVisible();
  await expect(page.getByLabel("x", { exact: true })).toHaveValue("50");
  await expect(page.getByLabel("y", { exact: true })).toHaveValue("70");
  await drag(page, x + 65, y + 80, 40, 30);
  await expect(rect).toHaveCSS("left", "90px");
  await page.keyboard.press("Control+z");
  await expect(rect).toHaveCSS("left", "50px");
  await button(page, "Redo").click();
  await expect(rect).toHaveCSS("left", "90px");
  await rect.click();
  const grip = await box(await resizer(page, rect));
  await drag(page, grip.x + 9, grip.y + 9, 20, 25);
  await expect(rect).toHaveCSS("width", "140px");
  await expect(rect).toHaveCSS("height", "105px");
  const width = page.getByLabel("width", { exact: true });
  await width.fill("210");
  await width.press("Enter");
  await expect(rect).toHaveCSS("width", "210px");
  await page.keyboard.press("Delete");
  await expect(rect).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(rect).toHaveCSS("width", "210px");

  async function insert(tool: "Ellipse" | "Text", at: number) {
    await button(page, tool).click();
    await page.mouse.click(x + 215, y + at);

    if (tool === "Text") {
      await page.keyboard.type("Label");
      await page.keyboard.press("Escape");
    }

    await expect(await resizer(page, frame.locator('[data-kind="' + tool + '"]'))).toBeVisible();
    await expect(button(page, "Redo")).toBeDisabled();
  }

  await insert("Ellipse", 270);
  await insert("Text", 375);
  await page.screenshot({ path: info.outputPath("nested.png") });

  const ids = await page
    .locator("[data-id]")
    .evaluateAll((items) => items.map((item) => item.getAttribute("data-id")));

  expect(new Set(ids).size).toBe(4);
  await page.reload();
  await expect(rect).toHaveCSS("width", "210px");
  await expect(rect).toHaveCSS("left", "90px");
  expect(
    await page
      .locator("[data-id]")
      .evaluateAll((items) => items.map((item) => item.getAttribute("data-id"))),
  ).toEqual(ids);
  await page
    .getByLabel("Open file")
    .setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from("oops") });
  await expect(page.getByRole("status")).toHaveText("Invalid Draftroom file");
  await expect(rect).toHaveCSS("width", "210px");
});

test("cursor zoom and space pan preserve the drawing", async ({ page }) => {
  const frame = page.locator('[data-kind="Frame"]');
  const before = await box(frame);

  const x = before.x + 70,
    y = before.y + 130;

  await page.mouse.move(x, y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect(button(page, "Actual size")).toHaveText("154%");
  const after = await box(frame);
  expect(((x - after.x) * before.width) / after.width).toBeCloseTo(70, 1);
  expect(((y - after.y) * before.height) / after.height).toBeCloseTo(130, 1);
  await page.keyboard.down("Space");
  await drag(page, x, y, 50, 40);
  await page.keyboard.up("Space");
  const panned = await box(frame);
  expect(panned.x - after.x).toBeCloseTo(50, 1);
  expect(panned.y - after.y).toBeCloseTo(40, 1);
  await expect(button(page, "Select")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Undo")).toBeDisabled();
  await page.keyboard.press("Shift+1");
  const fitted = await box(frame);
  const area = await box(page.getByTestId("canvas"));
  expect(fitted.x).toBeGreaterThanOrEqual(area.x);
  expect(fitted.y).toBeGreaterThanOrEqual(area.y);
  expect(fitted.y + fitted.height).toBeLessThanOrEqual(area.y + area.height);
});

test("movement at 125% keeps children local and supports axis constraints", async ({ page }) => {
  await zoomBy(page, 1.25);
  await expect(button(page, "Actual size")).toHaveText("125%");
  const frame = page.locator('[data-kind="Frame"]');
  const child = page.locator('[data-name="FORMA"]');
  const before = await box(frame);
  const title = await box(child);
  await button(page, "Poster 01").click();
  await page.keyboard.down("Shift");
  await drag(page, before.x + 10, before.y + 180, 50, 15);
  await page.keyboard.up("Shift");
  await expect(frame).toHaveCSS("left", "40px");
  await expect(frame).toHaveCSS("top", "0px");
  expect((await box(child)).x - title.x).toBeCloseTo(50, 1);
  await expect(child).toHaveCSS("left", "20px");
  await page.keyboard.press("ArrowDown");
  await expect(frame).toHaveCSS("top", "1px");
  await zoomBy(page, 0.8);
  await expect(button(page, "Actual size")).toHaveText("100%");
  await zoomBy(page, 1.25);
  await expect(button(page, "Actual size")).toHaveText("125%");
  await zoomBy(page, 0.8);
  await expect(button(page, "Actual size")).toHaveText("100%");
});

test("a broken local document survives an editing session", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("draftroom.document.v1", "invalid"));
  await page.reload();
  await expect(page.getByRole("status")).toContainText("Autosave paused");
  await button(page, "New document").click();
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe("invalid");
});

test("inline text entry stays aligned and commits once on exit", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Its name follows the text while it is edited.
  const title = page.locator('[data-id="FORMA"]');
  const before = await box(title);
  await title.dblclick();
  const input = page.getByRole("textbox", { name: "Edit on canvas" });
  await expect(input).toBeFocused();
  expect(await box(input)).toEqual(before);
  await page.keyboard.type("DRAFT");
  await input.press("ControlOrMeta+a");
  await page.evaluate(async () => navigator.clipboard.writeText("GRID"));
  await input.press("ControlOrMeta+v");
  await expect(input).toHaveValue("GRID");
  await page.screenshot({ path: info.outputPath("inline.png") });
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(title).toHaveText("GRID");
  expect(await box(title)).toEqual(before);
  await page.keyboard.press("Enter");
  await expect(input).toBeFocused();
  await input.fill("PRINT");
  await page.mouse.click(265, 400);
  await expect(title).toHaveText("PRINT");
  await page.keyboard.press("Control+z");
  await expect(title).toHaveText("GRID");
  await page.keyboard.press("Control+z");
  await expect(title).toHaveText("FORMA");
  await expect(button(page, "Undo")).toBeDisabled();
});

test("middle mouse, wheel and temporary hand pan without changing the drawing tool", async ({
  page,
}) => {
  const frame = page.locator('[data-kind="Frame"]');
  const before = await box(frame);
  await button(page, "Rectangle").click();
  await expect(button(page, "Rectangle")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(before.x + 100, before.y + 130);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(before.x + 126, before.y + 155, { steps: 3 });
  await page.mouse.up({ button: "middle" });
  expect((await box(frame)).x - before.x).toBeCloseTo(26, 1);
  await expect(button(page, "Rectangle")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.wheel(22, 36);
  await expect.poll(async () => (await box(frame)).y - before.y).toBeCloseTo(-29, 1);
  await expect(button(page, "Rectangle")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.down("Space");
  await drag(page, before.x + 220, before.y + 210, 35, 40);
  await page.keyboard.up("Space");
  expect((await box(frame)).x - before.x).toBeCloseTo(28, 1);
  await expect(button(page, "Hand")).toHaveAttribute("aria-pressed", "false");
  await expect(button(page, "Rectangle")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Undo")).toBeDisabled();
  await page.keyboard.down("Control");
  // One wheel event never counts for more than a factor of 1.6.
  await wheel(page, 12, -8000);
  await expect(button(page, "Actual size")).toHaveText("25600%");
  await wheel(page, 21, 8000);
  await expect(button(page, "Actual size")).toHaveText("2%");
  await page.keyboard.up("Control");
});

test("the middle mouse button does not paste the selected text as a layer", async ({ page }) => {
  await page.locator('[data-id="FORMA"]').dblclick();
  const input = page.getByRole("textbox", { name: "Edit on canvas" });
  await expect(input).toBeFocused();
  await input.press("ControlOrMeta+a");
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  const layers = page.locator("[data-id]");
  const count = await layers.count();
  await page.evaluate(() => {
    window.addEventListener("paste", () => (document.title = "Pasted"));
  });
  const canvas = await box(page.getByTestId("canvas"));

  await middleDrag(page, canvas.x + 200, canvas.y + 300);
  // The toolbar is not part of the canvas.
  await middleDrag(page, canvas.x + 300, 20);

  await page.locator('[data-id="FORMA"]').click();
  await expect(button(page, "Undo")).toBeDisabled();
  await expect(layers).toHaveCount(count);
  expect(await page.title()).not.toBe("Pasted");
});

test("a group drag moves both siblings and undoes together", async ({ page }) => {
  const left = page.locator('[data-name="09—12 OCT"]');
  const right = page.locator('[data-name="PORTO, PT"]');
  await left.click();
  await right.click({ modifiers: ["Shift"] });
  const at = await box(left);
  await drag(page, at.x + 20, at.y + 15, 10, -20);
  await expect(left).toHaveCSS("top", "520px");
  await expect(right).toHaveCSS("top", "520px");
  await page.keyboard.press("Control+z");
  await expect(left).toHaveCSS("top", "540px");
  await expect(right).toHaveCSS("top", "540px");
  await expect(button(page, "Undo")).toBeDisabled();
});

const [poster, ...children] = sample.layers;

for (const [title, layers] of [
  ["duplicate IDs", [...sample.layers, poster]],
  ["orphaned layers", children],
  ["negative dimensions", [{ ...poster, height: -1 }]],
] as const) {
  test("rejects " + title + " without replacing the document", async ({ page }) => {
    await button(page, "New document").click();
    const before = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
    await page.getByLabel("Open file").setInputFiles({
      name: "invalid.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...sample, layers })),
    });
    await expect(page.getByRole("status")).toHaveText("Invalid Draftroom file");
    await expect(page.locator("[data-id]")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(before);
  });
}

test("fit selection frames nested rotated siblings without changing the file or history", async ({
  page,
}, info) => {
  const layers = sample.layers.map((node) =>
    node.id === "poster" ? { ...node, rotation: 31, border: { width: 3, color: "#404040" } } : node,
  );

  await page.getByLabel("Open file").setInputFiles({
    name: "angled.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...sample, name: "Angled", layers })),
  });
  const board = page.locator('[data-id="poster"]');
  await expect(board).toHaveCSS("border-top-width", "3px");
  const canvas = await box(page.locator("main"));
  const pageBounds = await box(board);
  expect(pageBounds.height).toBeLessThanOrEqual(canvas.height - 99.99);
  expect(pageBounds.y).toBeGreaterThan(canvas.y);
  expect(pageBounds.y + pageBounds.height).toBeLessThan(canvas.y + canvas.height);
  const data = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const saved = await data();
  const left = page.locator('[data-name="09—12 OCT"]');
  const right = page.locator('[data-name="PORTO, PT"]');
  await button(page, "09—12 OCT").click();
  await button(page, "PORTO, PT").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Shift+2");
  await expect(button(page, "Actual size")).not.toHaveText("100%");
  const first = await box(left);
  const last = await box(right);
  expect(first.x).toBeCloseTo(canvas.x + 48, 0);
  expect(last.x + last.width).toBeCloseTo(canvas.x + canvas.width - 48, 0);
  expect((first.y + last.y + last.height) / 2).toBeCloseTo(canvas.y + canvas.height / 2, 0);
  await expect(page.locator(".bounds")).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("fit-siblings.png") });
  await page.keyboard.press("Control+0");
  await expect(button(page, "Actual size")).toHaveText("100%");
  await button(page, "Zoom to selection").click();
  expect((await box(left)).x).toBeCloseTo(first.x, 1);
  await page.keyboard.press("Shift+1");
  expect((await box(board)).height).toBeCloseTo(pageBounds.height, 1);
  expect(await data()).toBe(saved);
  await button(page, "Undo").click();
  await expect(board).toHaveCSS("border-top-width", "0px");
});

test("fit selection respects input focus, tiny targets and an empty canvas", async ({ page }) => {
  await button(page, "®").click();
  const text = page.getByLabel("Text content");
  await text.focus();
  await page.keyboard.press("Shift+2");
  await expect(button(page, "Actual size")).toHaveText("100%");
  await text.press("Backspace");
  await text.blur();
  await page.keyboard.press("Shift+2");
  await expect(button(page, "Actual size")).toHaveText("2011%");
  await button(page, "New document").click();
  await expect(button(page, "Zoom to selection")).toHaveCount(0);
  await zoomBy(page, 1.25);
  await page.keyboard.press("Shift+2");
  await expect(button(page, "Actual size")).toHaveText("125%");
  await page.keyboard.press("ArrowLeft");
  const camera = await box(page.locator(".camera"));
  await page.keyboard.press("Shift+1");
  await expect(button(page, "Actual size")).toHaveText("125%");
  expect(await box(page.locator(".camera"))).toEqual(camera);
});

test("fit selection follows a scrolled flex row and fit page skips hidden roots", async ({
  page,
}) => {
  await button(page, "New document").click();

  const source = [
    '<section layer-name="Route" style="display:flex;flex-direction:column;overflow:scroll;width:200px;height:100px">',
    '<div style="width:200px;height:100px;background:#fa6700"></div>',
    '<div layer-name="Stop" style="width:200px;height:100px;background:#00aa88"></div>',
    "</section>",
  ].join("");

  await page.getByLabel("Open file").setInputFiles({
    name: "route.html",
    mimeType: "text/html",
    buffer: Buffer.from(source),
  });
  const stack = page.locator('[data-name="Route"] > .contents');
  await stack.evaluate((element) => {
    element.scrollTop = 100;
  });
  await button(page, "Stop").click();
  await page.keyboard.press("Shift+2");
  const stop = await box(page.locator('[data-name="Stop"]'));
  const viewport = await box(page.locator("main"));
  expect(stop.x).toBeCloseTo(viewport.x + 48, 0);
  expect(stop.y + stop.height / 2).toBeCloseTo(viewport.y + viewport.height / 2, 0);
  expect(await stack.evaluate((element) => element.scrollTop)).toBe(100);

  const remote = { ...poster, id: "remote", name: "Remote", x: 1550 };
  const hidden = { ...remote, id: "hidden", name: "Hidden", x: -9000, hidden: true };
  await page.getByLabel("Open file").setInputFiles({
    name: "spread.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...sample, layers: [...sample.layers, remote, hidden] })),
  });
  await expect(page.locator('[data-id="remote"]')).toBeVisible();
  await zoomBy(page, 1.25);
  await button(page, "Zoom to fit").click();
  const first = await box(page.locator('[data-id="poster"]'));
  const last = await box(page.locator('[data-id="remote"]'));
  expect(first.x).toBeCloseTo(viewport.x + 48, 0);
  expect(last.x + last.width).toBeCloseTo(viewport.x + viewport.width - 48, 0);
});

test("the compact inspector keeps a three-digit corner radius fully visible", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Poster 01", exact: true }).click();
  const radius = page.getByLabel("radius", { exact: true });
  await radius.fill("100");
  await radius.press("Enter");
  await page.setViewportSize({ width: 900, height: 700 });
  await expect(radius).toHaveValue("100");
  expect(await radius.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  await page.setViewportSize({ width: 720, height: 700 });
  expect(await radius.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  await radius.locator("..").screenshot({ path: info.outputPath("compact-radius.png") });
  await radius.press("ArrowUp");
  await radius.press("Enter");
  await expect(radius).toHaveValue("101");
});
