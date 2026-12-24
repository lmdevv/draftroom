import { sample } from "../src/sample.ts";
import { expect, test, type Page, type Locator } from "@playwright/test";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function box(element: Locator) {
  const rect = await element.boundingBox();

  if (rect === null) throw new Error("Expected a visible element");

  return rect;
}

async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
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
  await expect(frame.locator(".grip")).toBeVisible();
  await page.keyboard.press("r");
  await drag(page, x + 50, y + 70, 120, 80);
  const rect = frame.locator('[data-kind="Rectangle"]');
  await expect(rect.locator(".grip")).toBeVisible();
  await expect(page.getByLabel("x", { exact: true })).toHaveValue("50");
  await expect(page.getByLabel("y", { exact: true })).toHaveValue("70");
  await drag(page, x + 65, y + 80, 40, 30);
  await expect(rect).toHaveCSS("left", "90px");
  await page.keyboard.press("Control+z");
  await expect(rect).toHaveCSS("left", "50px");
  await button(page, "Redo").click();
  await expect(rect).toHaveCSS("left", "90px");
  await rect.click();
  const grip = await box(rect.locator(".grip"));
  await drag(page, grip.x + 5, grip.y + 5, 20, 25);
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
    await expect(frame.locator('[data-kind="' + tool + '"] .grip')).toBeVisible();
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
  await expect(button(page, "Actual size")).toHaveText("149%");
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
  await expect(button(page, "Actual size")).toHaveText("100%");
});

test("movement at 125% keeps children local and supports axis constraints", async ({ page }) => {
  await page.keyboard.press("=");
  await expect(button(page, "Actual size")).toHaveText("125%");
  const frame = page.locator('[data-kind="Frame"]');
  const child = page.locator('[data-name="FORMA"]');
  const before = await box(frame);
  const title = await box(child);
  await page.keyboard.down("Shift");
  await drag(page, before.x + 10, before.y + 180, 50, 15);
  await page.keyboard.up("Shift");
  await expect(frame).toHaveCSS("left", "40px");
  await expect(frame).toHaveCSS("top", "0px");
  expect((await box(child)).x - title.x).toBeCloseTo(50, 1);
  await expect(child).toHaveCSS("left", "20px");
  await page.keyboard.press("ArrowDown");
  await expect(frame).toHaveCSS("top", "1px");
  await page.keyboard.press("-");
  await expect(button(page, "Actual size")).toHaveText("100%");
  await button(page, "Zoom in").click();
  await expect(button(page, "Actual size")).toHaveText("125%");
  await button(page, "Zoom out").click();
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
  const title = page.locator('[data-name="FORMA"]');
  const before = await box(title);
  await title.dblclick();
  const input = page.getByRole("textbox", { name: "Edit on canvas" });
  await expect(input).toBeFocused();
  expect(await box(input)).toEqual(before);
  await page.keyboard.type("DRAFT");
  await input.press("Control+a");
  await page.evaluate(async () => navigator.clipboard.writeText("GRID"));
  await input.press("Control+v");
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
  await page.mouse.move(before.x + 100, before.y + 130);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(before.x + 126, before.y + 155, { steps: 3 });
  await page.mouse.up({ button: "middle" });
  expect((await box(frame)).x - before.x).toBeCloseTo(26, 1);
  await page.mouse.wheel(22, 36);
  await expect.poll(async () => (await box(frame)).y - before.y).toBeCloseTo(-11, 1);
  await page.keyboard.down("Space");
  await drag(page, before.x + 220, before.y + 210, 35, 40);
  await page.keyboard.up("Space");
  expect((await box(frame)).x - before.x).toBeCloseTo(39, 1);
  await expect(button(page, "Rectangle")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Undo")).toBeDisabled();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -8000);
  await expect(button(page, "Actual size")).toHaveText("800%");
  await page.mouse.wheel(0, 8000);
  await expect(button(page, "Actual size")).toHaveText("5%");
  await page.keyboard.up("Control");
});

test("a group drag moves both siblings and undoes together", async ({ page }) => {
  const left = page.locator('[data-name="09—12 OCT"]');
  const right = page.locator('[data-name="PORTO, PT"]');
  await left.click();
  await right.click({ modifiers: ["Shift"] });
  const at = await box(left);
  await drag(page, at.x + 5, at.y + 15, 10, -20);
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
