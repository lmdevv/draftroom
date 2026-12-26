import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, type Layer } from "@draftroom/core";

// The expected values were measured in Paper on 2026-12-26.
const field = (page: Page, name: string) => page.getByRole("spinbutton", { name, exact: true });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function enter(page: Page, name: string, text: string, key = "Enter") {
  await field(page, name).fill(text);
  await field(page, name).press(key);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
  await button(page, "Rectangle").click();
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(600, 400);
  await page.mouse.up();

  for (const [name, value] of [
    ["x", "100"],
    ["y", "100"],
    ["width", "120"],
    ["height", "80"],
  ] as const) {
    // Fields share one document, so they have to change in order.
    // oxlint-disable-next-line no-await-in-loop
    await enter(page, name, value);
  }
});

test("number fields accept math, percentages, units and relative entries", async ({ page }) => {
  const x = field(page, "x");

  for (const [text, result] of [
    ["100+20", "120"],
    ["+10", "130"],
    ["*2", "260"],
    ["50%", "130"],
    ["(10+20)*4", "120"],
    ["abc", "120"],
    ["", "120"],
    ["2rem", "120"],
    ["10,5", "120"],
    ["1.5e2", "120"],
    ["2^3", "120"],
    ["/2", "60"],
    ["-10", "-10"],
    ["10.456", "10.46"],
    ["120px", "120"],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop
    await enter(page, "x", text);
    // oxlint-disable-next-line no-await-in-loop
    await expect(x, text).toHaveValue(result);
  }

  await button(page, "Undo").click();
  await expect(x).toHaveValue("10.46");
});

test("Escape and Tab keep the entry, arrows apply at once and values stay in range", async ({
  page,
}) => {
  const x = field(page, "x");
  await enter(page, "x", "77", "Escape");
  await expect(x).toHaveValue("77");
  await enter(page, "x", "88", "Tab");
  await expect(x).toHaveValue("88");
  await expect(field(page, "y")).toBeFocused();
  await x.focus();
  await x.press("ArrowUp");
  await expect(x).toHaveValue("89");
  await x.press("Shift+ArrowUp");
  await expect(x).toHaveValue("97");
  await expect(x).toBeFocused();
  await x.press("Enter");
  await button(page, "Undo").click();
  await expect(x).toHaveValue("89");

  await enter(page, "rotation", "370");
  await expect(field(page, "rotation")).toHaveValue("10");
  await enter(page, "rotation", "-45");
  await expect(field(page, "rotation")).toHaveValue("315");
  await enter(page, "rotation", "45deg");
  await field(page, "rotation").press("Shift+ArrowUp");
  await expect(field(page, "rotation")).toHaveValue("60");
  await enter(page, "radius", "15");
  await enter(page, "radius", "50%");
  await expect(field(page, "radius")).toHaveValue("7.5");
  await enter(page, "radius", "9999");
  await expect(field(page, "radius")).toHaveValue("9999");
  await enter(page, "radius", "-4");
  await expect(field(page, "radius")).toHaveValue("0");
  await enter(page, "opacity", "99");
  await field(page, "opacity").press("Shift+ArrowDown");
  await expect(field(page, "opacity")).toHaveValue("89");
  await enter(page, "opacity", "50%");
  await expect(field(page, "opacity")).toHaveValue("50");
  await enter(page, "opacity", "150");
  await expect(field(page, "opacity")).toHaveValue("100");
  await enter(page, "opacity", "33.337");
  await expect(field(page, "opacity")).toHaveValue("33.3");
  await enter(page, "opacity", "-5");
  await expect(field(page, "opacity")).toHaveValue("0");
});

test("a rotated layer shows and keeps its turned corner", async ({ page }) => {
  await enter(page, "rotation", "30");
  await expect(field(page, "x")).toHaveValue("128.04");
  await expect(field(page, "y")).toHaveValue("75.36");
  await enter(page, "width", "200");
  await enter(page, "height", "160");
  await expect(field(page, "x")).toHaveValue("128.04");
  await expect(field(page, "y")).toHaveValue("75.36");
  await enter(page, "rotation", "0");
  await expect(field(page, "x")).toHaveValue("74.64");
  await expect(field(page, "y")).toHaveValue("114.64");
  await enter(page, "rotation", "30");
  await enter(page, "x", "-400");
  await expect(field(page, "x")).toHaveValue("-400");
  await expect(field(page, "y")).toHaveValue("75.36");
});

test("the first click selects the whole number", async ({ page }) => {
  await field(page, "x").click();
  await page.keyboard.type("42");
  await page.keyboard.press("Enter");
  await expect(field(page, "x")).toHaveValue("42");
});

test("opacity fields read 50% as 50", async ({ page }) => {
  for (const [text, result] of [
    ["80", "80"],
    ["50%", "50"],
    ["50%", "50"],
  ] as const) {
    // Each entry starts from the one before it.
    // oxlint-disable-next-line no-await-in-loop
    await enter(page, "Fill opacity", text);
    // oxlint-disable-next-line no-await-in-loop
    await expect(field(page, "Fill opacity")).toHaveValue(result);
  }
});

test("a layer that fills its parent uses its rendered size", async ({ page }) => {
  const parent: Layer = {
    ...newLayer(LayerId.make("pier"), "Frame", { x: 0, y: 0, width: 100, height: 300 }),
    name: "Pier",
  };

  const rope: Layer = {
    ...newLayer(LayerId.make("rope"), "Text", { x: 0, y: 0, width: 500, height: 40 }, parent.id),
    name: "Rope",
    text: "Rope",
    widthSizing: { mode: "fill", min: null, max: null },
  };

  await page.getByLabel("Open file").setInputFiles({
    name: "pier.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ version: 1, name: "Pier", layers: [parent, { ...rope, rotation: 90 }] }),
    ),
  });
  await button(page, "Rope").click();
  await expect(field(page, "x")).toHaveValue("70");
  await expect(field(page, "y")).toHaveValue("-30");
  await enter(page, "x", "80");
  await expect(field(page, "x")).toHaveValue("80");
  await expect(field(page, "y")).toHaveValue("-30");

  await button(page, "Fill with placeholder text").click();
  const copy = page.locator('[data-id="rope"] .copy');
  await expect(copy).not.toHaveText("Rope");
  const { height } = await copy.evaluate((node: HTMLElement) => ({ height: node.offsetHeight }));
  expect(height).toBeLessThanOrEqual(40);
});
