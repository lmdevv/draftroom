import { expect, test, type Page } from "@playwright/test";
import { menuItem, openFiles, pick, savedText } from "./menu.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const poster = (page: Page) => page.locator('[data-id="poster"]');

async function box(page: Page, selector: string) {
  const bounds = await page.locator(selector).boundingBox();

  if (bounds === null) throw new Error("Expected " + selector);

  return bounds;
}

/** A point of the canvas without layers. */
async function emptyPoint(page: Page) {
  const canvas = await box(page, "main");

  return { x: canvas.x + 40, y: canvas.y + 200 };
}

async function toggle(page: Page, menu: string, setting: string) {
  await button(page, menu).click();
  const item = menuItem(page, setting);
  const before = await item.getAttribute("aria-checked");
  await item.click();
  // Settings leave the menu open, so several can change in a row.
  await expect(item).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

test("right-click to pan drags the canvas and still opens the menu for a plain click", async ({
  page,
}, info) => {
  await page.goto("/");
  await expect(poster(page)).toBeVisible();
  const { x, y } = await emptyPoint(page);
  const start = await box(page, '[data-id="poster"]');

  async function drag() {
    await page.mouse.move(x, y);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(x + 40, y + 25, { steps: 4 });
    await page.mouse.move(x + 80, y + 50);
    await page.mouse.up({ button: "right" });
  }

  await drag();
  expect(await box(page, '[data-id="poster"]')).toEqual(start);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  const saved = await savedText(page);
  await toggle(page, "Main menu", "Right-click to pan");
  await drag();
  await expect(page.getByRole("menu")).toHaveCount(0);
  const moved = await box(page, '[data-id="poster"]');
  expect(moved.x).toBeCloseTo(start.x + 80, 0);
  expect(moved.y).toBeCloseTo(start.y + 50, 0);

  await poster(page).click({ button: "right", position: { x: 8, y: 8 } });
  await expect(page.getByRole("menu", { name: "Layer menu" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.click(x, y, { button: "right" });
  await expect(page.getByRole("menu", { name: "Canvas menu" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Kept for the next visit, and never written to the document.
  expect(await savedText(page)).toBe(saved);
  await expect(button(page, "Undo")).toBeDisabled();
  await page.reload();
  await expect(poster(page)).toBeVisible();
  const reopened = await box(page, '[data-id="poster"]');
  await drag();
  expect((await box(page, '[data-id="poster"]')).x).toBeCloseTo(reopened.x + 80, 0);
  await button(page, "Zoom options").click();
  await expect(menuItem(page, "Right-click to pan")).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: info.outputPath("zoom-options.png") });
});

test("zoom centers the selection when asked", async ({ page }) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  const selected = ".bounds";

  async function offset() {
    const canvas = await box(page, "main");
    const layer = await box(page, selected);

    return Math.hypot(
      layer.x + layer.width / 2 - canvas.x - canvas.width / 2,
      layer.y + layer.height / 2 - canvas.y - canvas.height / 2,
    );
  }

  expect(await offset()).toBeGreaterThan(20);
  await button(page, "Zoom in").click();
  expect(await offset()).toBeGreaterThan(20);
  await button(page, "Zoom out").click();

  await toggle(page, "Zoom options", "Zoom centers selection");
  await button(page, "Zoom in").click();
  expect(await offset()).toBeLessThan(2);
  await page.keyboard.press("-");
  expect(await offset()).toBeLessThan(2);

  await page.reload();
  await button(page, "FORMA").click();
  expect(await offset()).toBeGreaterThan(20);
  await page.keyboard.press("=");
  expect(await offset()).toBeLessThan(2);

  // Without a selection the middle of the view stays in place.
  await page.keyboard.press("Shift+Escape");
  const before = await box(page, '[data-id="poster"]');
  await page.keyboard.press("=");
  await page.keyboard.press("-");
  const after = await box(page, '[data-id="poster"]');
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
});

test("reduced agent animations stop the connection pulse, as does the system setting", async ({
  page,
}, info) => {
  await page.goto("/");

  /** The pulse that shows while an agent connects. */
  const pulse = () =>
    page.evaluate(() => {
      const status = document.createElement("span");
      status.dataset.status = "connecting";
      const indicator = document.createElement("i");
      indicator.className = "mcp-indicator";
      status.append(indicator);
      document.body.append(status);
      const { animationName } = getComputedStyle(indicator);
      status.remove();

      return animationName;
    });

  expect(await pulse()).toBe("mcp-pulse");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await pulse()).toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await toggle(page, "Main menu", "Reduce agent animations");
  expect(await pulse()).toBe("none");
  await page.reload();
  expect(await pulse()).toBe("none");
  await button(page, "Main menu").click();
  await expect(menuItem(page, "Reduce agent animations")).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: info.outputPath("main-menu.png") });
  await pick(page, "Reduce agent animations");
  expect(await pulse()).toBe("mcp-pulse");
});

test("the menus share the wheel, selection and view settings of the inspector", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "Zoom options").click();
  await expect(menuItem(page, "Invert zoom direction")).toHaveAttribute("aria-disabled", "true");
  await pick(page, "Scroll wheel zooms");
  await pick(page, "Invert zoom direction");
  await pick(page, "Use deep selection");
  await pick(page, "Layout guides");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+Escape");
  await expect(page.getByLabel("Invert wheel zoom")).toBeChecked();
  const point = await emptyPoint(page);
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, 100);
  await expect(button(page, "Actual size")).not.toHaveText("100%");
  await page.reload();
  await button(page, "Zoom options").click();
  await expect(menuItem(page, "Scroll wheel zooms")).toHaveAttribute("aria-checked", "true");
  await expect(menuItem(page, "Invert zoom direction")).toHaveAttribute("aria-checked", "true");
  await expect(menuItem(page, "Use deep selection")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await button(page, "Main menu").click();
  await pick(page, "Nudge settings");
  await expect(page.getByLabel("Small nudge")).toBeFocused();
  await button(page, "Main menu").click();
  await pick(page, "My files");
  await expect(page.getByLabel("Search files")).toBeVisible();
});

test("unreadable settings fall back to the defaults with a notice", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("draftroom.navigation.v1", "{broken"));
  await page.goto("/");
  await expect(page.locator("output.status")).toContainText("Could not read navigation settings");
  await button(page, "Main menu").click();
  await expect(menuItem(page, "Right-click to pan")).toHaveAttribute("aria-checked", "false");
});

test("number keys zoom instead of setting the opacity when they are set to", async ({ page }) => {
  await page.goto("/");
  const forma = page.locator('.camera [data-kind="Text"]').first();
  await button(page, "FORMA").click();
  await toggle(page, "Zoom options", "Zoom using number keys");
  await page.reload();
  await button(page, "FORMA").click();
  await page.keyboard.press("2");
  await expect(button(page, "Actual size")).not.toHaveText("100%");
  await page.keyboard.press("5");
  await page.keyboard.press("0");
  await expect(button(page, "Actual size")).toHaveText("100%");
  await expect(forma).toHaveCSS("opacity", "1");
  await toggle(page, "Zoom options", "Zoom using number keys");
  await page.keyboard.press("5");
  await expect(forma).toHaveCSS("opacity", "0.5");
});

test("Duplicate file adds a copy to My files and keeps the open file", async ({ page }) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  await page.keyboard.press("Delete");
  const before = await savedText(page);
  await button(page, "Main menu").click();
  await pick(page, "Duplicate file");
  await expect(page.locator("output.status")).toContainText("copy” in My files");
  expect(await savedText(page)).toBe(before);
  await openFiles(page);
  await expect(page.getByText("Forma • Poster study copy", { exact: true })).toBeVisible();
});
