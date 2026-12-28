import { expect, type Locator, type Page } from "@playwright/test";

/** One command of an open menu. */
export const menuItem = (page: Page, name: string) =>
  page
    .getByRole("menuitem", { name, exact: true })
    .or(page.getByRole("menuitemcheckbox", { name, exact: true }));

/** Choose a command from the open menu, or from the submenu that `name` opens. */
export async function pick(page: Page, name: string, inner?: string) {
  await menuItem(page, name).click();

  if (inner !== undefined) await menuItem(page, inner).click();
}

/** Expect these commands, in this order, in the open menu. */
export async function expectItems(page: Page, menu: string, names: readonly string[]) {
  await expect(
    page.getByRole("menu", { name: menu, exact: true }).locator("[data-menu-item]"),
  ).toHaveText(names.map((name) => new RegExp("^" + name.replaceAll(/[()/]/g, "\\$&"))));
}

/**
 * The text of the file that was saved or opened last, as the browser keeps it. The file that the
 * list calls `home` has the key from before every file had one. Preferences live elsewhere.
 */
export function savedText(page: Page) {
  return page.evaluate(() => {
    const last = localStorage.getItem("draftroom.files.v2.last");
    const own = localStorage.getItem("draftroom.files.v2.design:" + String(last));

    if (own !== null) return own;
    const list = localStorage.getItem("draftroom.files.v1") ?? "";

    if (last !== null && !list.startsWith('{"version":2,"home":{"id":' + JSON.stringify(last)))
      throw new Error("The file that was used last is not stored: " + last);

    return localStorage.getItem("draftroom.document.v1");
  });
}

/** Everything that the browser keeps about files, for comparing it before and after. */
export function savedFiles(page: Page): Promise<(readonly [string, string])[]> {
  return page.evaluate(() =>
    Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? "")
      .map((key) => [key, localStorage.getItem(key) ?? ""] as const)
      .filter(([key]) => key === "draftroom.document.v1" || key.startsWith("draftroom.files."))
      .toSorted(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** Let the page store files again after {@link fillStorage}. */
export function freeStorage(page: Page) {
  return page.evaluate(() => {
    document.documentElement.dataset.storage = "free";
  });
}

/** Refuse to store files from now on, as a browser does when its storage is full. */
export function fillStorage(page: Page, part = "") {
  return page.evaluate((text) => {
    const save = localStorage.setItem.bind(localStorage);
    Storage.prototype.setItem = function (key, value) {
      const file = key === "draftroom.document.v1" || key.startsWith("draftroom.files.");

      const free = document.documentElement.dataset.storage === "free";

      if (file && !free && key.includes(text)) throw new DOMException("Full", "QuotaExceededError");
      save(key, value);
    };
  }, part);
}

/** Open the file list from the main menu. */
export async function openFiles(page: Page) {
  await page.getByRole("button", { name: "Main menu", exact: true }).click();
  await pick(page, "My files");
}

/** Show one tab of the left panel. */
export function showTab(page: Page, name: "Design" | "Components" | "Theme") {
  return page.getByRole("tab", { name, exact: true }).click();
}

/** Select a row in Layers, then return to the tab with the controls for it. */
export async function chooseLayer(page: Page, row: Locator, tab: "Components" | "Theme") {
  await showTab(page, "Design");
  await row.click();
  await showTab(page, tab);
}

/** Add a page and keep the name it starts with. */
export async function addPage(page: Page) {
  await page.getByRole("button", { name: "Add page", exact: true }).click();
  await page.getByLabel("Page name", { exact: true }).press("Enter");
}
