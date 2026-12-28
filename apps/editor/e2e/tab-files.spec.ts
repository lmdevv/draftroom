import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  address,
  board,
  fileNames,
  openFromDisk,
  openFromLibrary,
  row,
  status,
} from "./file-library.ts";
import { addPage, openFiles, pick, savedText } from "./menu.ts";

test("a reload opens the file that the tab's address names", async ({ page, context }) => {
  await page.goto("/");
  await openFromDisk(page, "First", [board("f1"), board("f2", 1)]);
  await row(page, "f2").click();
  await expect.poll(async () => (await address(page)).node).toBe("f2");
  const other = await context.newPage();
  await other.goto("/");
  await openFromDisk(other, "Second", [board("s1")]);
  await page.reload();
  await expect(row(page, "f2")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, "s1")).toHaveCount(0);
  await other.reload();
  await expect(row(other, "s1")).toBeVisible();
});

test("each tab saves the file it shows", async ({ page, context }) => {
  await page.goto("/");
  await openFromDisk(page, "First", [board("f1"), board("f2", 1)]);
  await openFromDisk(page, "Second", [board("s1"), board("s2", 1)]);
  const other = await context.newPage();
  await other.goto("/");
  await openFromLibrary(other, "First");

  await row(page, "s2").click();
  await page.keyboard.press("Delete");
  await expect(status(page)).toHaveText("Saved locally");
  await row(other, "f2").click();
  await other.keyboard.press("Delete");
  await expect(status(other)).toHaveText("Saved locally");
  await addPage(page);
  await expect(status(page)).toHaveText("Saved locally");

  expect(await fileNames(page)).toEqual(expect.arrayContaining(["First", "Second"]));
  await page.reload();
  await expect(row(page, "s1")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Switch to Page 2" })).toBeVisible();
  await other.reload();
  await expect(row(other, "f1")).toBeVisible();
  await expect(row(other, "f2")).toHaveCount(0);
});

/** Two tabs, with "Second" open in the first one and "First" in the other. */
async function twoTabs(page: Page) {
  await page.goto("/");
  await openFromDisk(page, "First", [board("f1"), board("f2", 1)]);
  await openFromDisk(page, "Second", [board("s1"), board("s2", 1)]);
  const other = await page.context().newPage();
  await other.goto("/");
  await openFromLibrary(other, "First");

  return other;
}

async function rename(page: Page, name: string, next: string) {
  await page.getByRole("button", { name: "Open " + name, exact: true }).click({ button: "right" });
  await pick(page, "Rename");
  await page.getByLabel("File name", { exact: true }).fill(next);
  await page.getByLabel("File name", { exact: true }).press("Enter");
}

const fileButton = (page: Page, name: string) =>
  page.getByRole("button", { name: "Open " + name, exact: true });

test("a change to the file list shows in the other tab, and neither tab loses its own", async ({
  page,
}) => {
  const other = await twoTabs(page);
  await openFiles(page);
  await openFiles(other);
  await rename(other, "Second", "Renamed elsewhere");
  await expect(fileButton(page, "Renamed elsewhere")).toBeVisible();
  await rename(page, "First", "Renamed here");
  await expect(fileButton(other, "Renamed here")).toBeVisible();
  await page.keyboard.press("Escape");
  await other.keyboard.press("Escape");

  // Both open files have the new name, and an edit does not bring the old one back.
  await expect(page.getByLabel("Document name")).toHaveValue("Renamed elsewhere");
  await expect(other.getByLabel("Document name")).toHaveValue("Renamed here");
  await row(page, "s2").click();
  await page.keyboard.press("Delete");
  await row(other, "f2").click();
  await other.keyboard.press("Delete");
  await expect(status(other)).toHaveText("Saved locally");
  const names = await fileNames(page);
  expect(names).toEqual(expect.arrayContaining(["Renamed elsewhere", "Renamed here"]));
  expect(names).not.toContain("First");
  expect(names).not.toContain("Second");

  // Undo takes back the edit and keeps the name that the other tab gave.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row(page, "s2")).toBeVisible();
  await expect(page.getByLabel("Document name")).toHaveValue("Renamed elsewhere");
});

test("a file that another tab archives keeps its edits and stays in the archive", async ({
  page,
}) => {
  const other = await twoTabs(page);
  await openFiles(other);
  await fileButton(other, "Second").click({ button: "right" });
  await pick(other, "Archive");
  await expect(status(page)).toContainText("“Second” was moved to the archive in another tab.");
  await row(page, "s2").click();
  await page.keyboard.press("Delete");
  await expect(status(page)).toHaveText("Saved locally");

  await page.reload();
  await expect(status(page)).toContainText("“Second” is in the archive. “First” is open instead.");
  await openFiles(page);
  await expect(fileButton(page, "Second")).toHaveCount(0);
  await page.getByText("Archived items (1)").click();
  await page.getByRole("button", { name: "Restore file Second" }).click();
  await fileButton(page, "Second").click();
  await expect(row(page, "s1")).toBeVisible();
  await expect(row(page, "s2")).toHaveCount(0);
});

test("the address of an archived file says that it is in the archive", async ({ page }) => {
  const other = await twoTabs(page);
  const link = page.url();
  const notice = "“Second” is in the archive. “First” is open instead.";
  await openFiles(other);
  await fileButton(other, "Second").click({ button: "right" });
  await pick(other, "Archive");
  await other.keyboard.press("Escape");
  const visit = await page.context().newPage();
  await visit.goto(link);
  await expect(status(visit)).toHaveText(notice);
  await expect(row(visit, "f1")).toBeVisible();

  // The same link in a tab that is already open.
  await addPage(other);
  await expect(status(other)).toHaveText("Saved locally");
  await other.evaluate((url) => (location.hash = new URL(url).hash), link);
  await expect(status(other)).toHaveText(notice);
});

test("a link to a file in an archived folder says so", async ({ page }) => {
  const other = await twoTabs(page);
  const link = page.url();
  await openFiles(other);
  await fileButton(other, "Second").click({ button: "right" });
  await pick(other, "Move to…");
  await other.getByRole("button", { name: "New destination" }).click();
  await other.getByLabel("Folder name").fill("Work");
  await other.getByRole("button", { name: "Create and move" }).click();
  await expect(fileButton(other, "Second")).toBeVisible();
  await other.getByRole("button", { name: "All files", exact: true }).click();
  await expect(other.getByRole("button", { name: "Work", exact: true })).toBeVisible();
  await other.getByRole("button", { name: "Work", exact: true }).click({ button: "right" });
  await pick(other, "Archive");
  await other.keyboard.press("Escape");
  await other.evaluate((url) => (location.hash = new URL(url).hash), link);
  await expect(status(other)).toHaveText("“Second” is in the archive. “First” is open instead.");
});

test("a tab keeps working after another one opened a page of its file and edited it", async ({
  page,
}) => {
  await page.goto("/");
  await openFromDisk(page, "Shared", [board("a"), board("b", 1)]);
  await addPage(page);
  await page.getByRole("button", { name: "Switch to Canvas" }).click();
  await row(page, "b").click();
  await page.keyboard.press("Delete");
  await expect(status(page)).toHaveText("Saved locally");
  const other = await page.context().newPage();
  await other.goto("/");
  await other.getByRole("button", { name: "Switch to Page 2" }).click();
  await addPage(other);
  await expect(status(other)).toHaveText("Saved locally");
  await expect.poll(async () => (await savedText(page))?.includes("Page 3")).toBe(true);
  await openFromLibrary(page, "Forma • Poster study");
  await expect(status(page)).not.toContainText("another tab");
  await openFromLibrary(page, "Shared");
  await expect(page.getByRole("button", { name: "Switch to Page 3" })).toBeVisible();
});

test("two tabs that change the same file keep both versions", async ({ page }) => {
  await page.goto("/");
  await openFromDisk(page, "Shared", [board("a"), board("b", 1)]);
  const other = await page.context().newPage();
  await other.goto("/");
  await row(other, "a").click();
  await other.keyboard.press("Delete");
  await expect(status(other)).toHaveText("Saved locally");
  await row(page, "b").click();
  await page.keyboard.press("Delete");
  await expect(status(page)).toHaveText("Files changed in another tab. Download a copy.");
  await expect(row(page, "a")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download document", exact: true }).click();
  const copy = await readFile(await (await download).path(), "utf8");
  expect(copy).toContain('"A"');
  expect(copy).not.toContain('"B"');
  await other.reload();
  await expect(row(other, "b")).toBeVisible();
  await expect(row(other, "a")).toHaveCount(0);
});
