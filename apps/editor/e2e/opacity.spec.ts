import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const ink = (page: Page) => page.locator('[data-id="FORMA"]');

const field = (page: Page) => page.getByRole("spinbutton", { name: "opacity", exact: true });

/** Two digits count as a pair within 750 ms, so a busy machine must not add time between them. */
async function setKeyTime(page: Page, at: number) {
  await page.evaluate((time) => {
    Object.defineProperty(KeyboardEvent.prototype, "timeStamp", {
      configurable: true,
      get: () => time,
    });
  }, at);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "FORMA").click();
});

test("a digit updates immediately, each pair undoes once, and leading zeros survive reload", async ({
  page,
}, info) => {
  await setKeyTime(page, 10_000);
  await page.keyboard.press("5");
  await expect(ink(page)).toHaveCSS("opacity", "0.5");
  await expect(field(page)).toHaveValue("50");
  await page.keyboard.press("8");
  await expect(ink(page)).toHaveCSS("opacity", "0.58");
  await expect(field(page)).toHaveValue("58");
  await page.screenshot({ path: info.outputPath("opacity-title.png") });
  await page.keyboard.type("05");
  await expect(field(page)).toHaveValue("5");
  await button(page, "Undo").click();
  await expect(ink(page)).toHaveCSS("opacity", "0.58");
  await button(page, "Undo").click();
  await expect(ink(page)).toHaveCSS("opacity", "1");
  await expect(button(page, "Undo")).toBeDisabled();
  await button(page, "Redo").click();
  await button(page, "Redo").click();
  await page.reload();
  await setKeyTime(page, 10_000);
  await expect(ink(page)).toHaveCSS("opacity", "0.05");
  await button(page, "FORMA").click();
  await page.keyboard.press("0");
  await expect(field(page)).toHaveValue("100");
  await page.keyboard.press("0");
  await expect(ink(page)).toHaveCSS("opacity", "0");
  await page.keyboard.press("0");
  await expect(ink(page)).toHaveCSS("opacity", "1");
});

test("slow presses start new entries, repeats are ignored, selection and focus end a pair", async ({
  page,
}) => {
  await setKeyTime(page, 10_000);
  await page.keyboard.down("4");
  await page.keyboard.down("4");
  await page.keyboard.up("4");
  await expect(field(page)).toHaveValue("40");
  await page.keyboard.press("7");
  await expect(field(page)).toHaveValue("47");
  await page.keyboard.press("6");
  await expect(field(page)).toHaveValue("60");
  await setKeyTime(page, 11_000);
  await page.keyboard.press("8");
  await expect(field(page)).toHaveValue("80");
  await button(page, "Orbit 2").click();
  await page.keyboard.press("3");
  await expect(field(page)).toHaveValue("30");
  await expect(ink(page)).toHaveCSS("opacity", "0.8");
  await page.getByLabel("Layer name").focus();
  await page.getByLabel("Layer name").blur();
  await page.keyboard.press("2");
  await expect(field(page)).toHaveValue("20");
  await button(page, "Undo").click();
  await expect(page.locator('[data-id="ring1"]')).toHaveCSS("opacity", "0.3");
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await expect(ink(page)).toHaveCSS("opacity", "0.6");
  await button(page, "Undo").click();
  await expect(ink(page)).toHaveCSS("opacity", "0.47");
});

test("numeric input stays in fields and inline text, modified numbers retain zoom and repeated values preserve history", async ({
  page,
}) => {
  await page.keyboard.press("0");
  await expect(button(page, "Undo")).toBeDisabled();
  await page.keyboard.press("Shift+2");
  await expect(button(page, "Actual size")).not.toHaveText("100%");
  await page.keyboard.press("Control+0");
  await expect(button(page, "Actual size")).toHaveText("100%");
  await page.keyboard.press("Alt+5");
  await expect(field(page)).toHaveValue("100");
  await field(page).fill("37");
  await field(page).press("Enter");
  await page.keyboard.type("37");
  await expect(field(page)).toHaveValue("37");
  await page.keyboard.press("Control+z");
  await expect(ink(page)).toHaveCSS("opacity", "1");
  await expect(button(page, "Undo")).toBeDisabled();
  await ink(page).dblclick();
  const input = page.getByRole("textbox", { name: "Edit on canvas" });
  await input.pressSequentially("45");
  await input.press("Escape");
  await expect(ink(page)).toHaveText("45");
  await expect(ink(page)).toHaveCSS("opacity", "1");
});

test("multi-selection edits skip protected layers and target each selected subtree only once", async ({
  page,
}, info) => {
  await setKeyTime(page, 10_000);
  await page.keyboard.type("25");
  await button(page, "Orbit 2").click({ modifiers: ["ControlOrMeta"] });
  await expect(field(page)).toHaveAttribute("placeholder", "–");
  await expect(field(page)).toHaveAccessibleDescription("Mixed");
  await page.keyboard.type("65");
  await expect(field(page)).toHaveValue("65");
  const ring = page.locator('[data-id="ring1"]');
  await expect(ring).toHaveCSS("opacity", "0.65");
  await expect(ink(page)).toHaveCSS("opacity", "0.65");
  await page.screenshot({ path: info.outputPath("opacity-mixed.png") });
  await field(page).fill("82");
  await field(page).press("Enter");
  await expect(ink(page)).toHaveCSS("opacity", "0.82");
  await expect(ring).toHaveCSS("opacity", "0.82");
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await expect(ink(page)).toHaveCSS("opacity", "0.25");
  await expect(ring).toHaveCSS("opacity", "1");
  await button(page, "Orbit 2").click();
  await page.keyboard.press("Control+Shift+l");
  await button(page, "FORMA").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("6");
  await expect(ink(page)).toHaveCSS("opacity", "0.6");
  await expect(ring).toHaveCSS("opacity", "1");
  await button(page, "Poster 01").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.type("34");
  await expect(page.locator('[data-id="poster"]')).toHaveCSS("opacity", "0.34");
  await expect(ink(page)).toHaveCSS("opacity", "0.6");
});

test("AZERTY and number pad keys work without taking over navigation", async ({ page }) => {
  await page.locator("body").dispatchEvent("keydown", { code: "Digit5", key: "(", bubbles: true });
  await expect(field(page)).toHaveValue("50");
  await page.locator("body").dispatchEvent("keydown", { code: "Numpad2", key: "2", bubbles: true });
  await expect(field(page)).toHaveValue("52");
  await page.keyboard.press("Shift+Numpad2");
  await expect(button(page, "Actual size")).not.toHaveText("100%");
  await page
    .locator("body")
    .dispatchEvent("keydown", { code: "Numpad0", key: "0", ctrlKey: true, bubbles: true });
  await expect(button(page, "Actual size")).toHaveText("100%");
  await expect(field(page)).toHaveValue("52");
  const y = page.getByLabel("y", { exact: true });
  const start = Number(await y.inputValue());
  await page.keyboard.press("Numpad2");
  await expect(y).toHaveValue(String(start + 1));
  await expect(field(page)).toHaveValue("52");
});
