import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { readDesign, activePage } from "@draftroom/core";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function tab(page: Page, name: string) {
  return button(page, "Switch to " + name);
}

async function action(page: Page, name: string) {
  await button(page, "Page actions").click();
  await button(page, name).click();
}

async function savedFile(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing document");

  return Effect.runPromise(readDesign(raw));
}

test("pages isolate layer trees, camera and selection and survive download, reopen and reload", async ({
  page,
}, info) => {
  await page.goto("/");
  await expect(tab(page, "Canvas")).toHaveAttribute("aria-current", "page");
  const poster = page.locator('[data-id="poster"]');
  await button(page, "Zoom in").click();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(button(page, "Actual size")).toHaveText("125%");
  const original = await poster.boundingBox();
  await button(page, "FORMA").click();
  await button(page, "Add page").click();
  await expect(tab(page, "Page 2")).toHaveAttribute("aria-current", "page");
  await expect(poster).toHaveCount(0);
  await expect(page.getByLabel("Small nudge")).toBeVisible();
  await expect(button(page, "Actual size")).toHaveText("100%");
  await action(page, "Rename page");
  const name = page.getByLabel("Page name", { exact: true });
  await name.fill("Wayfinding");
  await name.press("Enter");
  await expect(tab(page, "Wayfinding")).toBeVisible();
  await button(page, "Ellipse").click();
  await page.mouse.move(490, 360);
  await page.mouse.down();
  await page.mouse.move(660, 530, { steps: 5 });
  await page.mouse.up();
  const circle = page.locator('[data-kind="Ellipse"]');
  await expect(circle).toHaveCount(1);
  await button(page, "Zoom out").click();
  await expect(button(page, "Actual size")).toHaveText("80%");
  const second = await circle.boundingBox();
  await tab(page, "Canvas").click();
  await expect(button(page, "Actual size")).toHaveText("125%");
  await expect(poster).toBeVisible();
  expect(await poster.boundingBox()).toEqual(original);
  await expect(page.locator(".bounds")).toHaveCount(0);
  await tab(page, "Wayfinding").click();
  await expect(button(page, "Actual size")).toHaveText("80%");
  expect(await circle.boundingBox()).toEqual(second);
  await action(page, "Move page up");
  const saved = await savedFile(page);
  expect(saved.pages.map((item) => item.name)).toEqual(["Wayfinding", "Canvas"]);
  expect(activePage(saved).layers).toMatchObject([{ kind: "Ellipse" }]);
  await page.reload();
  await expect(tab(page, "Wayfinding")).toHaveAttribute("aria-current", "page");
  await expect(circle).toHaveCount(1);
  const download = page.waitForEvent("download");
  await button(page, "Download document").click();
  const path = await (await download).path();
  await button(page, "New document").click();
  await expect(tab(page, "Wayfinding")).toHaveCount(0);
  await page.getByLabel("Open file").setInputFiles(path);
  await expect(tab(page, "Wayfinding")).toHaveAttribute("aria-current", "page");
  expect(await savedFile(page)).toEqual(saved);
  await tab(page, "Canvas").click();
  await expect(poster).toBeVisible();
  await button(page, "Page actions").click();
  await expect(button(page, "Move page down")).toBeDisabled();
  await page.screenshot({ path: info.outputPath("page-actions.png") });
  await button(page, "Delete page").click();
  await expect(poster).toHaveCount(0);
  await expect(tab(page, "Wayfinding")).toHaveAttribute("aria-current", "page");
  await button(page, "Page actions").click();
  await expect(button(page, "Delete page")).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  await expect(tab(page, "Canvas")).toHaveAttribute("aria-current", "page");
  await expect(poster).toBeVisible();
  await page.screenshot({ path: info.outputPath("pages.png") });
  await page.keyboard.press("Control+Shift+z");
  await expect(tab(page, "Canvas")).toHaveCount(0);
});

test("switching pages preserves redo and undo follows the edited page", async ({ page }) => {
  await page.goto("/");
  await button(page, "Add page").click();
  await tab(page, "Page 2").dblclick();
  const input = page.getByLabel("Page name", { exact: true });
  await input.fill("Uncommitted");
  await input.press("Escape");
  await expect(tab(page, "Page 2")).toBeVisible();
  await tab(page, "Canvas").click();
  await button(page, "FORMA").click();
  await page.keyboard.press("Delete");
  await tab(page, "Page 2").click();
  await button(page, "Undo").click();
  await expect(tab(page, "Canvas")).toHaveAttribute("aria-current", "page");
  await expect(button(page, "FORMA")).toBeVisible();
  await tab(page, "Page 2").click();
  await button(page, "Redo").click();
  await expect(tab(page, "Canvas")).toHaveAttribute("aria-current", "page");
  await expect(button(page, "FORMA")).toHaveCount(0);
  await expect(button(page, "Orbit 1")).toBeVisible();
});

test("unreadable multi-page autosave and invalid imports keep the original data available", async ({
  page,
}) => {
  await page.goto("/");

  const damaged = JSON.stringify({
    version: 2,
    name: "Recover",
    activePageId: "missing",
    pages: [{ id: "saved", name: "Cover", layers: [] }],
  });

  await page.evaluate((raw) => localStorage.setItem("draftroom.document.v1", raw), damaged);
  await page.reload();
  await expect(page.locator("output.status")).toContainText("Autosave paused");
  await button(page, "Add page").click();
  await expect(tab(page, "Page 2")).toBeVisible();
  await page.getByLabel("Open file").setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from(damaged),
  });
  await expect(page.locator("output.status")).toHaveText("Invalid Draftroom file");
  await expect(tab(page, "Page 2")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(damaged);
});

test("keyboard page actions skip disabled items and do not trigger canvas shortcuts", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  await button(page, "Add page").press("Enter");
  await expect(tab(page, "Page 2")).toBeVisible();
  await button(page, "Page actions").click();
  await expect(button(page, "Rename page")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(button(page, "Move page up")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(button(page, "Delete page")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(button(page, "Rename page")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByLabel("Page name", { exact: true }).fill("Typography");
  await page.keyboard.press("Enter");
  await expect(tab(page, "Typography")).toBeFocused();
  await button(page, "Page actions").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Page actions" })).toBeHidden();
  await expect(button(page, "Page actions")).toBeFocused();
});
