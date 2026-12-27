import { expect, test, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";
import { addPage } from "./menu.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("hide the interface without moving a zoomed selection, edit and undo with the keyboard", async ({
  page,
}, info) => {
  await page.goto("/");
  const poster = page.locator('[data-id="poster"]');
  await zoomBy(page, 1.25);
  await page.keyboard.press("ArrowRight");
  await button(page, "FORMA").click();
  const before = await poster.boundingBox();
  const selected = page.locator(".bounds");
  const position = await selected.boundingBox();
  await page.keyboard.press("Control+Period");
  await expect(page.getByRole("banner")).toHaveCount(0);
  await expect(button(page, "FORMA")).toHaveCount(0);
  await expect(page.getByLabel("Layer name")).toBeHidden();
  await expect(button(page, "Zoom in")).toHaveCount(0);
  await expect(button(page, "Rectangle")).toHaveCount(0);
  await expect(page.getByRole("main")).toHaveCSS("width", "1440px");
  expect(await poster.boundingBox()).toEqual(before);
  expect(await selected.boundingBox()).toEqual(position);
  await page.screenshot({ path: info.outputPath("interface-hidden.png") });
  await page.keyboard.press("ArrowRight");
  expect(await selected.boundingBox()).not.toEqual(position);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Meta+Period");
  await expect(button(page, "Undo")).toBeDisabled();
  await expect(button(page, "Redo")).toBeEnabled();
  await expect(button(page, "Actual size")).toHaveText("125%");
  expect(await poster.boundingBox()).toEqual(before);
});

test("minimize sidebars and restore tools and selection across modes", async ({ page }, info) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  const title = page.locator('[data-name="FORMA"]');
  const before = await title.boundingBox();
  await page.keyboard.press("Shift+Period");
  await expect(button(page, "FORMA")).toBeHidden();
  // The selected layer keeps its inspector. Without a selection the canvas has the whole width.
  await expect(page.getByLabel("Layer name")).toBeVisible();
  await expect(button(page, "Rectangle")).toBeVisible();
  await expect(button(page, "Zoom in")).toBeVisible();
  expect(await title.boundingBox()).toEqual(before);
  await page.screenshot({ path: info.outputPath("interface-minimal.png") });
  await page.keyboard.press("Control+Period");
  await expect(button(page, "Rectangle")).toBeHidden();
  await page.keyboard.press("Control+Period");
  await expect(button(page, "Rectangle")).toBeVisible();
  await expect(button(page, "FORMA")).toBeHidden();
  await page.keyboard.press("Shift+Backslash");
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Undo")).toBeDisabled();
  expect(await title.boundingBox()).toEqual(before);
});

test("interface shortcuts respect text input and typography modifiers", async ({ page }) => {
  await page.goto("/");
  // Its name follows the text while it is edited.
  const title = page.locator('[data-id="FORMA"]');
  await title.dblclick();
  const input = page.getByRole("textbox", { name: "Edit on canvas" });
  await expect(input).toBeFocused();
  await input.press("Shift+Period");
  await input.press("Shift+Backslash");
  await input.press("Control+Period");
  await expect(input).toBeFocused();
  await expect(button(page, "Zoom in")).toBeVisible();
  await expect(button(page, "FORMA")).toBeVisible();
  await input.press("Escape");
  await page.keyboard.press("Control+Shift+Period");
  await expect(button(page, "Orbit 1")).toBeVisible();
  await expect(title).toHaveCSS("font-size", "107px");
});

test("restore panels to rename a selected layer and keep the saved page camera", async ({
  page,
}) => {
  await page.goto("/");
  const poster = page.locator('[data-id="poster"]');
  await zoomBy(page, 1.25);
  const before = await poster.boundingBox();
  await addPage(page);
  await button(page, "Minimize interface").click();
  await button(page, "Undo").click();
  await expect(button(page, "Restore panels")).toBeVisible();
  expect(await poster.boundingBox()).toEqual(before);
  await button(page, "Restore panels").click();
  await button(page, "FORMA").click();
  await page.keyboard.press("Control+Period");
  await page.keyboard.press("Control+r");
  await expect(page.getByLabel("Rename layer")).toBeFocused();
  expect(await poster.boundingBox()).toEqual(before);
});

test("panel toggles keep a compact canvas anchored and leave no reserved inspector row", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 460, height: 840 });
  await page.goto("/");
  const poster = page.locator('[data-id="poster"]');
  const before = await poster.boundingBox();
  await button(page, "Minimize interface").click();
  const canvas = page.getByRole("main");
  await expect(canvas).toHaveCSS("height", "788px");
  expect(await poster.boundingBox()).toEqual(before);
  await page.screenshot({ path: info.outputPath("interface-compact.png") });
  await page.keyboard.press("Control+Period");
  await expect(canvas).toHaveCSS("height", "840px");
  await page.keyboard.press("Shift+Backslash");
  await button(page, "Restore panels").click();
  expect(await poster.boundingBox()).toEqual(before);
});

test("toggles never interrupt a drawing gesture and hidden controls leave canvas navigation available", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "Rectangle").click();
  await page.mouse.move(330, 320);
  await page.mouse.down();
  await page.mouse.move(400, 410);
  await page.keyboard.press("Control+Period");
  await page.keyboard.press("Shift+Period");
  await expect(button(page, "FORMA")).toBeVisible();
  await page.mouse.up();
  const rectangle = page.locator('[data-kind="Rectangle"]');
  await expect(rectangle).toHaveCSS("width", "70px");
  await expect(rectangle).toHaveCSS("height", "90px");
  await page.keyboard.press("Control+Period");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Control+Period");
  await expect(button(page, "Poster 01")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Undo").click();
  await expect(rectangle).toHaveCount(0);
  await expect(button(page, "Undo")).toBeDisabled();
});

test("all zoom commands fit beside the inspector when both pixel grid and selection controls appear", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 491, height: 840 });
  await page.goto("/");
  await page.locator('[data-id="FORMA"]').click();

  await page.keyboard.type("=".repeat(16));
  await expect(button(page, "Actual size")).toHaveText("25600%");
  await expect(button(page, "Pixel grid")).toBeVisible();
  await expect(button(page, "Zoom to selection")).toBeVisible();
  await page.screenshot({ path: info.outputPath("interface-narrow.png") });
  await expect(button(page, "Zoom out")).toBeInViewport({ ratio: 1 });
  await button(page, "Minimize interface").click();
  await expect(button(page, "Restore panels")).toBeVisible();
});

test("a minimized interface hides the inspector without a selection and switches pages", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  const title = page.locator('[data-id="FORMA"]');
  const before = await title.boundingBox();
  const name = page.getByLabel("Layer name");
  await page.keyboard.press("Shift+Period");
  await expect(name).toBeVisible();
  await page.screenshot({ path: info.outputPath("minimal-inspector.png") });
  await page.keyboard.press("Shift+Escape");
  await expect(name).toHaveCount(0);
  await expect(page.locator("aside.right")).toBeHidden();
  expect(await title.boundingBox()).toEqual(before);

  const pages = button(page, "Switch page");
  await pages.click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await expect(pages).toHaveText("Page 2");
  await expect(title).toHaveCount(0);
  await pages.click();
  await page.screenshot({ path: info.outputPath("minimal-pages.png") });
  await page.getByRole("menuitemcheckbox").first().click();
  await expect(title).toBeVisible();
  await expect(pages).not.toHaveText("Page 2");

  // The left panel lists the pages itself.
  await page.keyboard.press("Shift+Period");
  await expect(pages).toHaveCount(0);
});
