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

/** The document as the browser keeps it. Preferences live elsewhere. */
export function savedText(page: Page) {
  return page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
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
