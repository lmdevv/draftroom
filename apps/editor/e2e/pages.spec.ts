import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { readDesign, activePage } from "@draftroom/core";
import { zoomBy } from "./zoom.ts";
import { addPage, expectItems, menuItem, pick } from "./menu.ts";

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
  await zoomBy(page, 1.25);
  await page.keyboard.press("Shift+ArrowRight");
  await expect(button(page, "Actual size")).toHaveText("125%");
  const original = await poster.boundingBox();
  await button(page, "FORMA").click();
  await addPage(page);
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
  await zoomBy(page, 0.8);
  await expect(button(page, "Actual size")).toHaveText("80%");
  const second = await circle.boundingBox();
  await tab(page, "Canvas").click();
  await expect(button(page, "Actual size")).toHaveText("125%");
  await expect(poster).toBeVisible();
  expect(await poster.boundingBox()).toEqual(original);
  // Coming back to a page brings its selection back too.
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "true");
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
  await addPage(page);
  await tab(page, "Page 2").dblclick();
  const input = page.getByLabel("Page name", { exact: true });
  await input.fill("Kept on Escape");
  await input.press("Escape");
  await expect(tab(page, "Kept on Escape")).toBeVisible();
  await button(page, "Undo").click();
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
  await addPage(page);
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
  await expect(page.getByLabel("Page name", { exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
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

test("page icons and dividers support keyboard, undo, switching and reset without editing layers", async ({
  page,
}, info) => {
  await page.goto("/");
  const canvas = tab(page, "Canvas");
  const menu = button(page, "Page actions");
  const divider = page.getByRole("separator", { name: "Page divider" });
  await addPage(page);
  await canvas.click();
  const before = await savedFile(page);
  await button(page, "FORMA").click();
  await action(page, "Add divider");
  await expect(divider).toHaveCount(1);
  const region = page.getByRole("region", { name: "Pages" });
  const rows = region.getByRole("listitem");
  await expect(rows.nth(1).getByRole("separator")).toHaveCount(1);
  await menu.click();
  await expect(button(page, "Reset page icon")).toBeDisabled();
  await expect(
    page.getByRole("group", { name: "Page icon" }).getByRole("button", { name: /^Use / }),
  ).toHaveCount(18);
  await expect(button(page, "Use Junk icon")).toBeVisible();
  await button(page, "Use Arrow icon").press("ArrowDown");
  await expect(button(page, "Use Design icon")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(button(page, "Use Vector icon")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeFocused();
  await expect(canvas.locator("svg")).toHaveAttribute("data-page-icon", "vector");
  await menu.click();
  await expect(button(page, "Use Vector icon")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("page-icons.png") });
  await button(page, "Move page down").click();
  await expect(rows.first().getByRole("separator")).toHaveCount(1);
  await expect(canvas).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".bounds")).toHaveCount(1);
  expect(activePage(await savedFile(page)).layers).toEqual(activePage(before).layers);
  await button(page, "Undo").click();
  await expect(rows.nth(1).getByRole("separator")).toHaveCount(1);
  await expect(page.locator(".bounds")).toHaveCount(1);
  await tab(page, "Page 2").click();
  await page.reload();
  await expect(tab(page, "Page 2")).toHaveAttribute("aria-current", "page");
  await expect(canvas.locator("svg")).toHaveAttribute("data-page-icon", "vector");
  await canvas.click();
  await action(page, "Use Junk icon");
  await expect(canvas.locator("svg")).toHaveAttribute("data-page-icon", "junk");
  await page.reload();
  await expect(tab(page, "Canvas").locator("svg")).toHaveAttribute("data-page-icon", "junk");
  await action(page, "Reset page icon");
  await expect(canvas.locator("svg")).toHaveAttribute("data-page-icon", "default");
  await divider.hover();
  await button(page, "Remove divider").click();
  await expect(divider).toHaveCount(0);
  expect(await savedFile(page)).toEqual(before);
});

test("a failed autosave keeps the prior file and the user can recover unsaved pages from Download", async ({
  page,
}, info) => {
  await page.goto("/");
  await addPage(page);
  const before = await savedFile(page);
  await page.evaluate(() => {
    const save = localStorage.setItem.bind(localStorage);
    Storage.prototype.setItem = function (key, value) {
      if (key === "draftroom.document.v1")
        throw new DOMException("Storage full", "QuotaExceededError");
      save(key, value);
    };
  });
  await action(page, "Use Design icon");
  await expect(page.locator("output.status")).toHaveText("Save failed. Download a copy.");
  await action(page, "Add divider");
  await addPage(page);
  await expect(tab(page, "Page 3")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("output.status")).toHaveText("Save failed. Download a copy.");
  expect(await savedFile(page)).toEqual(before);
  await expect(button(page, "Download document")).toHaveText("Download a copy");
  await page.screenshot({ path: info.outputPath("storage-warning.png") });
  const pending = page.waitForEvent("download");
  await button(page, "Download document").click();
  const copy = await (await pending).path();
  await page.reload();
  await expect(tab(page, "Page 2")).toHaveAttribute("aria-current", "page");
  await expect(tab(page, "Page 3")).toHaveCount(0);
  expect(await savedFile(page)).toEqual(before);
  await page.getByLabel("Open file").setInputFiles(copy);
  await expect(tab(page, "Page 3")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("output.status")).toHaveText("Saved locally");
  await expect(button(page, "Download document")).toHaveText("Download");
  await page.reload();
  await expect(tab(page, "Page 3")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("separator", { name: "Page divider" })).toHaveCount(1);
  const after = await savedFile(page);
  expect(after.pages[0]).toEqual(before.pages[0]);
  expect(after.pages[1]).toEqual({ ...before.pages[1], icon: "design" });
  expect(after.pages[2]?.name).toBe("Page 3");
});

test("a new page asks for its name, and any page has a menu without being opened", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "Add page").click();
  const name = page.getByLabel("Page name", { exact: true });
  await expect(name).toBeFocused();
  await page.keyboard.type("Signs");
  await page.keyboard.press("Enter");
  await expect(tab(page, "Signs")).toHaveAttribute("aria-current", "page");
  await tab(page, "Canvas").click({ button: "right" });
  await expect(tab(page, "Signs")).toHaveAttribute("aria-current", "page");
  await expectItems(page, "Page menu", [
    "Copy link",
    "Rename page",
    "Move page up",
    "Move page down",
    "Add divider",
    "Page icon",
    "Copy theme",
    "Paste theme",
    "Delete page",
  ]);
  await expect(menuItem(page, "Move page up")).toHaveAttribute("aria-disabled", "true");
  await page.screenshot({ path: info.outputPath("page-menu.png") });
  await pick(page, "Page icon", "Table");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(tab(page, "Canvas").locator("svg")).toHaveAttribute("data-page-icon", "table");
  await tab(page, "Canvas").click({ button: "right" });
  await pick(page, "Rename page");
  await expect(name).toHaveValue("Canvas");
  await name.fill("Poster");
  await name.press("Enter");
  await expect(tab(page, "Signs")).toHaveAttribute("aria-current", "page");
  await tab(page, "Poster").click({ button: "right" });
  await pick(page, "Delete page");
  await expect(tab(page, "Poster")).toHaveCount(0);
  await expect(tab(page, "Signs")).toHaveAttribute("aria-current", "page");
  await button(page, "Undo").click();
  await expect(tab(page, "Poster")).toBeVisible();
});

test("dragging a page moves it past pages and dividers in one undo step", async ({ page }) => {
  await page.goto("/");
  await addPage(page);
  await addPage(page);
  const rows = page.getByRole("region", { name: "Pages" }).getByRole("listitem");
  await tab(page, "Canvas").click({ button: "right" });
  await pick(page, "Add divider");
  const names = () => rows.evaluateAll((list) => list.map((row) => row.textContent));
  expect(await names()).toEqual(["Canvas", "", "Page 2", "Page 3"]);
  await tab(page, "Page 3").dragTo(rows.first(), { targetPosition: { x: 60, y: 3 } });
  expect(await names()).toEqual(["Page 3", "Canvas", "", "Page 2"]);
  await expect(tab(page, "Page 3")).toHaveAttribute("aria-current", "page");
  await tab(page, "Canvas").dragTo(rows.last(), { targetPosition: { x: 60, y: 26 } });
  expect(await names()).toEqual(["Page 3", "", "Page 2", "Canvas"]);
  await button(page, "Undo").click();
  expect(await names()).toEqual(["Page 3", "Canvas", "", "Page 2"]);
});

test("a divider can be dragged, duplicated and deleted, and the page list folds", async ({
  page,
}) => {
  await page.goto("/");
  await addPage(page);
  const region = page.locator(".pages-section");
  const rows = region.getByRole("listitem");
  const names = () => rows.evaluateAll((list) => list.map((row) => row.textContent));
  await tab(page, "Page 2").click({ button: "right" });
  await pick(page, "Add divider");
  expect(await names()).toEqual(["Canvas", "Page 2", ""]);
  await rows.last().dragTo(rows.first(), { targetPosition: { x: 60, y: 3 } });
  expect(await names()).toEqual(["", "Canvas", "Page 2"]);
  await button(page, "Undo").click();
  expect(await names()).toEqual(["Canvas", "Page 2", ""]);

  await rows.last().click({ button: "right" });
  await expectItems(page, "Divider menu", ["Duplicate divider", "Delete divider"]);
  await pick(page, "Duplicate divider");
  expect(await names()).toEqual(["Canvas", "Page 2", "", ""]);
  await rows.last().click({ button: "right" });
  await pick(page, "Delete divider");
  expect(await names()).toEqual(["Canvas", "Page 2", ""]);

  // The folded list still says which page is open.
  await region.getByRole("button", { name: "Pages", exact: true }).click();
  await expect(rows).toHaveCount(0);
  await expect(button(page, "Add page")).toHaveCount(0);
  await region.getByRole("button", { name: "Page 2", exact: true }).click();
  await expect(rows).toHaveCount(3);
});
