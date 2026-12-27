import { LayerId, newLayer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { addPage, expectItems, menuItem, openFiles, pick } from "./menu.ts";

function frame(name: string, x: number, fill: string) {
  return {
    ...newLayer(LayerId.make(name), "Frame", { x, y: 0, width: 320, height: 200 }),
    name,
    fill,
  };
}

const harbor = JSON.stringify({
  version: 1,
  name: "Harbor Book",
  layers: [frame("Bay", 0, "#145061"), frame("Pier", 340, "#f7ba70")],
});

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function saved(page: Page) {
  return page.evaluate(() => [
    localStorage.getItem("draftroom.document.v1"),
    localStorage.getItem("draftroom.files.v1"),
  ]);
}

async function openHarbor(page: Page) {
  await page.goto("/");
  await page.evaluate((raw) => localStorage.setItem("draftroom.document.v1", raw), harbor);
  await page.reload();
  await expect(button(page, "Bay")).toBeVisible();
}

test("Harbor moves independent copies through nested folders and finds them from the root", async ({
  page,
}, info) => {
  await openHarbor(page);
  await button(page, "Bay").click();
  await page.keyboard.press("Control+Shift+d");
  const search = page.getByRole("searchbox", { name: "Search files" });
  await expect(search).toBeFocused();
  expect(await saved(page)).toEqual([harbor, null]);
  await button(page, "Select Harbor Book").click();
  await button(page, "Duplicate files").click();
  await button(page, "Select Harbor Book").click();
  await button(page, "Select Harbor Book copy").click();
  await button(page, "Move").click();
  await button(page, "New destination").click();
  await page.getByLabel("Folder name").fill("Port");
  await button(page, "Create and move").click();
  await button(page, "New folder").click();
  await page.getByLabel("Folder name").fill("Posters");
  await button(page, "Create folder").click();
  await expect(page.getByText("This folder is empty.")).toBeVisible();
  await button(page, "Port").click();
  await button(page, "Select Harbor Book copy").click();
  await button(page, "Move").click();
  await page.getByLabel("Destination folder").selectOption({ label: "Port / Posters" });
  await button(page, "Move here").click();
  await expect(button(page, "Open Harbor Book")).toHaveCount(0);
  await button(page, "Open Harbor Book copy").click();
  await expect(button(page, "Undo")).toBeDisabled();
  await button(page, "Bay").click();
  await page.keyboard.press("Delete");
  await expect(button(page, "Bay")).toHaveCount(0);
  const title = page.getByLabel("Document name");
  await title.fill("Harbor Print");
  await title.press("Enter");
  await page.reload();
  await openFiles(page);
  await expect(button(page, "Posters")).toBeVisible();
  await button(page, "All files").click();
  await expect(button(page, "Open Harbor Print")).toHaveCount(0);
  await search.fill("HARbor");
  await expect(button(page, "Open Harbor Print")).toBeVisible();
  await expect(button(page, "Open Harbor Book")).toBeVisible();
  await page.screenshot({ path: info.outputPath("cross-folder.png") });
  await button(page, "Open Harbor Book").click();
  await expect(button(page, "Bay")).toBeVisible();
  await expect(button(page, "Pier")).toBeVisible();
  await openFiles(page);
  await button(page, "Posters").click();
  await button(page, "Open Harbor Print").click();
  await expect(button(page, "Bay")).toHaveCount(0);
  await expect(button(page, "Pier")).toBeVisible();
});

test("a selected artboard stays on the cover through reload, new file and reopening", async ({
  page,
}, info) => {
  await openHarbor(page);
  await openFiles(page);
  const cover = page.getByLabel("Cover for Harbor Book");
  const preview = button(page, "Open Harbor Book");
  await expect(preview.locator('[data-name="Bay"]')).toBeVisible();
  await cover.selectOption({ label: "Pier" });
  await expect(preview.locator('[data-name="Pier"]')).toHaveCSS(
    "background-color",
    "rgb(247, 186, 112)",
  );
  expect((await saved(page))[0]).toBe(harbor);
  await button(page, "New file").click();
  await expect(page.getByLabel("Document name")).toHaveValue("Untitled");
  await page.reload();
  await openFiles(page);
  await expect(cover).toHaveValue("Pier");
  await page.screenshot({ path: info.outputPath("pier-cover.png") });
  await preview.click();
  await expect(button(page, "Bay")).toBeVisible();
  await page.reload();
  await openFiles(page);
  await expect(cover).toHaveValue("Pier");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a failed working slot write restores the prior directory and file", async ({ page }) => {
  await openHarbor(page);
  await openFiles(page);
  await button(page, "Select Harbor Book").click();
  await button(page, "Duplicate files").click();
  const before = await saved(page);
  await page.evaluate(() => {
    const save = localStorage.setItem.bind(localStorage);
    Storage.prototype.setItem = function (key, value) {
      if (key === "draftroom.document.v1") throw new DOMException("Full", "QuotaExceededError");
      save(key, value);
    };
  });
  await button(page, "Open Harbor Book copy").click();
  await expect(page.getByRole("alert")).toContainText("Save failed");
  expect(await saved(page)).toEqual(before);
  await page.reload();
  await expect(page.getByLabel("Document name")).toHaveValue("Harbor Book");
  await openFiles(page);
  await button(page, "Open Harbor Book copy").click();
  await expect(page.getByLabel("Document name")).toHaveValue("Harbor Book copy");
});

test("an unreadable file directory is preserved along with the working document", async ({
  page,
}) => {
  await openHarbor(page);
  await page.evaluate(() => localStorage.setItem("draftroom.files.v1", "broken"));
  await page.reload();
  await expect(page.locator("output.status")).toContainText("Autosave paused");
  await expect(button(page, "Bay")).toBeVisible();
  await button(page, "New document").click();
  expect(await saved(page)).toEqual([harbor, "broken"]);
});

test("an interrupted file switch resumes from the working document commit point", async ({
  page,
}) => {
  await openHarbor(page);
  await openFiles(page);
  await button(page, "Select Harbor Book").click();
  await button(page, "Duplicate files").click();
  await page.evaluate(() => {
    const save = localStorage.setItem.bind(localStorage);
    let writes = 0;
    Storage.prototype.setItem = function (key, value) {
      if (key === "draftroom.files.v1" && ++writes === 2)
        throw new DOMException("Interrupted", "QuotaExceededError");
      save(key, value);
    };
  });
  await button(page, "Open Harbor Book copy").click();
  await expect(page.getByRole("alert")).toContainText("Save failed");
  const staged = await saved(page);
  await page.reload();
  await expect(page.getByLabel("Document name")).toHaveValue("Harbor Book copy");
  await openFiles(page);
  await expect(button(page, "Open Harbor Book")).toBeVisible();
  await page.evaluate(
    ({ raw, archive }) => {
      if (archive == null) throw new Error("Missing switch");
      localStorage.setItem("draftroom.document.v1", raw);
      localStorage.setItem("draftroom.files.v1", archive);
    },
    { raw: harbor, archive: staged[1] },
  );
  await page.reload();
  await expect(page.getByLabel("Document name")).toHaveValue("Harbor Book");
  await openFiles(page);
  await expect(button(page, "Open Harbor Book copy")).toBeVisible();
});

test("undo and redo across New preserve both file identities, even after a stale tab edits", async ({
  page,
  context,
}) => {
  await openHarbor(page);
  const other = await context.newPage();
  await other.goto("/");
  await expect(button(other, "Bay")).toBeVisible();
  await button(page, "New document").click();
  await button(page, "Undo").click();
  await expect(button(page, "Bay")).toBeVisible();
  await button(page, "Redo").click();
  await expect(page.getByLabel("Document name")).toHaveValue("Untitled");
  const before = await saved(page);
  await addPage(other);
  await expect(other.locator("output.status")).toContainText("Files changed in another tab");
  expect(await saved(page)).toEqual(before);
  await page.reload();
  await openFiles(page);
  await button(page, "Open Harbor Book").click();
  await expect(button(page, "Bay")).toBeVisible();
});

test("file menu supports keyboard and mouse commands, copy link, and leaves empty space without a menu", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openHarbor(page);
  await openFiles(page);

  // Empty space inside the dashboard opens no menu.
  const bodyBox = await page.locator(".files-body").boundingBox();

  if (bodyBox === null) throw new Error("Expected dashboard body");
  await page.mouse.click(bodyBox.x + bodyBox.width - 24, bodyBox.y + 120, { button: "right" });
  await expect(page.getByRole("menu")).toHaveCount(0);

  // Right-click on the current file card shows File menu above the modal dialog with Archive disabled.
  await page.locator(".file-card", { hasText: "Harbor Book" }).click({ button: "right" });
  await expectItems(page, "File menu", [
    "Open",
    "Copy link",
    "Rename",
    "Duplicate",
    "Move to…",
    "Archive",
  ]);
  await expect(menuItem(page, "Archive")).toHaveAttribute("aria-disabled", "true");
  await page.screenshot({ path: info.outputPath("grid-menu-light.png") });

  // Disabled Archive keeps the menu open and does nothing.
  await menuItem(page, "Archive").click({ force: true });
  await expect(page.getByRole("menu", { name: "File menu" })).toBeVisible();

  // Escape closes only the menu, leaving the dashboard dialog open.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Personal files" })).toBeVisible();

  // Shift+F10 and ContextMenu work on a focused file card and return focus on Escape.
  const openHarborBtn = button(page, "Open Harbor Book");
  await openHarborBtn.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu", { name: "File menu" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(openHarborBtn).toBeFocused();

  await page.keyboard.press("ContextMenu");
  await expect(page.getByRole("menu", { name: "File menu" })).toBeVisible();
  await pick(page, "Duplicate");
  await expect(button(page, "Open Harbor Book copy")).toBeVisible();

  // Copy link builds a real local link that opens that file in this browser.
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await expect(menuItem(page, "Archive")).not.toHaveAttribute("aria-disabled");
  await pick(page, "Copy link");
  await expect(page.locator(".files-notice")).toContainText("this browser only");
  const copiedLink = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedLink).toContain("#file=");
  expect(copiedLink).toContain("&page=");

  // Move to… opens the existing move form for the right-clicked file.
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await pick(page, "Move to…");
  await button(page, "New destination").click();
  await page.getByLabel("Folder name").fill("Deck");
  await button(page, "Create and move").click();
  await expect(button(page, "Open Harbor Book copy")).toBeVisible();
  await expect(button(page, "Open Harbor Book")).toHaveCount(0);

  // Open from the context menu switches to the file and closes the dashboard.
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await pick(page, "Open");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Document name")).toHaveValue("Harbor Book copy");

  // Navigating to the copied link opens Harbor Book copy even when Harbor Book is active.
  await openFiles(page);
  await button(page, "All files").click();
  await button(page, "Open Harbor Book").click();
  await expect(page.getByLabel("Document name")).toHaveValue("Harbor Book");

  const tab = await context.newPage();

  try {
    await tab.goto(copiedLink);
    await expect(tab.getByLabel("Document name")).toHaveValue("Harbor Book copy");
  } finally {
    await tab.close();
  }
});

test("in-place rename handles current file undo, non-current blur save, Escape and empty input", async ({
  page,
}) => {
  await openHarbor(page);
  await openFiles(page);
  await page.locator(".file-card", { hasText: "Harbor Book" }).click({ button: "right" });
  await pick(page, "Duplicate");
  await expect(button(page, "Open Harbor Book copy")).toBeVisible();

  // Rename selects the whole current name; Escape restores the old name without closing the dialog.
  await page.locator(".file-card", { hasText: /^Harbor BookCurrent/ }).click({ button: "right" });
  await pick(page, "Rename");
  const field = page.getByLabel("File name", { exact: true });
  await expect(field).toBeFocused();

  const selection = await field.evaluate((node) => {
    if (!(node instanceof HTMLInputElement)) return null;

    return { start: node.selectionStart, end: node.selectionEnd, length: node.value.length };
  });

  expect(selection).toEqual({ start: 0, end: "Harbor Book".length, length: "Harbor Book".length });

  await field.fill("Discarded Name");
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Personal files" })).toBeVisible();
  await expect(button(page, "Open Harbor Book")).toBeVisible();

  // An empty or whitespace-only name keeps the previous name.
  await page.locator(".file-card", { hasText: /^Harbor BookCurrent/ }).click({ button: "right" });
  await pick(page, "Rename");
  await field.fill("   ");
  await field.press("Enter");
  await expect(button(page, "Open Harbor Book")).toBeVisible();

  // Renaming the current file updates the open document title and stays safe with undo.
  await page.locator(".file-card", { hasText: /^Harbor BookCurrent/ }).click({ button: "right" });
  await pick(page, "Rename");
  await field.fill("Harbor Atlas");
  await field.press("Enter");
  await expect(button(page, "Open Harbor Atlas")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Document name")).toHaveValue("Harbor Atlas");
  await button(page, "Undo").click();
  await expect(page.getByLabel("Document name")).toHaveValue("Harbor Book");
  await button(page, "Redo").click();
  await expect(page.getByLabel("Document name")).toHaveValue("Harbor Atlas");

  // Leaving the rename input saves a non-current file's new name across reload.
  await openFiles(page);
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await pick(page, "Rename");
  await field.fill("Harbor Notes");
  await page.locator(".files-bar").click();
  await expect(button(page, "Open Harbor Notes")).toBeVisible();

  await page.reload();
  await openFiles(page);
  await expect(button(page, "Open Harbor Atlas")).toBeVisible();
  await expect(button(page, "Open Harbor Notes")).toBeVisible();
});

test("multi-selection menu actions apply once to all selected files and support archive and restore", async ({
  page,
}) => {
  await openHarbor(page);
  await openFiles(page);

  await page.locator(".file-card", { hasText: "Harbor Book" }).click({ button: "right" });
  await pick(page, "Duplicate");
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await pick(page, "Rename");
  await page.getByLabel("File name", { exact: true }).fill("Dock");
  await page.getByLabel("File name", { exact: true }).press("Enter");

  await page.locator(".file-card", { hasText: "Harbor Book" }).click({ button: "right" });
  await pick(page, "Duplicate");
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await pick(page, "Rename");
  await page.getByLabel("File name", { exact: true }).fill("Pier");
  await page.getByLabel("File name", { exact: true }).press("Enter");

  // Instrument directory writes to verify each multi-file menu command saves once.
  await page.evaluate(() => {
    const save = localStorage.setItem.bind(localStorage);
    document.documentElement.dataset.fileWrites = "0";
    Storage.prototype.setItem = function (key, value) {
      if (key === "draftroom.files.v1") {
        const current = Number(document.documentElement.dataset.fileWrites ?? "0");
        document.documentElement.dataset.fileWrites = String(current + 1);
      }

      save(key, value);
    };
  });

  const resetWrites = () =>
    page.evaluate(() => {
      document.documentElement.dataset.fileWrites = "0";
    });

  const readWrites = () =>
    page.evaluate(() => Number(document.documentElement.dataset.fileWrites ?? "0"));

  // Duplicate both selected files in one saved change.
  await button(page, "Select Dock").click();
  await button(page, "Select Pier").click();
  await resetWrites();
  await page.locator(".file-card", { hasText: "Dock" }).click({ button: "right" });
  await pick(page, "Duplicate");
  await expect(button(page, "Open Dock copy")).toBeVisible();
  await expect(button(page, "Open Pier copy")).toBeVisible();
  expect(await readWrites()).toBe(1);

  // Move both selected copies into a new folder in one saved change.
  await button(page, "Select Dock copy").click();
  await button(page, "Select Pier copy").click();
  await resetWrites();
  await page.locator(".file-card", { hasText: "Dock copy" }).click({ button: "right" });
  await pick(page, "Move to…");
  await button(page, "New destination").click();
  await page.getByLabel("Folder name").fill("Shed");
  await button(page, "Create and move").click();
  await expect(button(page, "Open Dock copy")).toBeVisible();
  await expect(button(page, "Open Pier copy")).toBeVisible();
  expect(await readWrites()).toBe(1);

  // Archive both selected copies in one saved change, then restore one.
  await button(page, "Select Dock copy").click();
  await button(page, "Select Pier copy").click();
  await resetWrites();
  await page.locator(".file-card", { hasText: "Dock copy" }).click({ button: "right" });
  await pick(page, "Archive");
  await expect(button(page, "Open Dock copy")).toHaveCount(0);
  await expect(button(page, "Open Pier copy")).toHaveCount(0);
  expect(await readWrites()).toBe(1);

  await page.getByText("Archived items (2)").click();
  await button(page, "Restore file Dock copy").click();
  await expect(button(page, "Open Dock copy")).toBeVisible();
  await expect(page.getByText("Archived items (1)")).toBeVisible();

  // Selecting the current file alongside another disables Archive on the batch.
  await button(page, "All files").click();
  await button(page, "Select Harbor Book").click();
  await button(page, "Select Dock").click();
  await page.locator(".file-card", { hasText: "Dock" }).click({ button: "right" });
  await expect(menuItem(page, "Archive")).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
});

test("list view persists across reload with metadata, cover choice, search location, times and dark mode", async ({
  page,
}, info) => {
  await openHarbor(page);
  await openFiles(page);

  await expect(button(page, "Grid view")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "List view")).toHaveAttribute("aria-pressed", "false");

  // Create a timestamped copy inside a subfolder while keeping Harbor Book without legacy timestamps.
  await page.locator(".file-card", { hasText: "Harbor Book" }).click({ button: "right" });
  await pick(page, "Duplicate");
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await pick(page, "Move to…");
  await button(page, "New destination").click();
  await page.getByLabel("Folder name").fill("Port");
  await button(page, "Create and move").click();
  await button(page, "All files").click();

  await button(page, "List view").click();
  await expect(button(page, "List view")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.files-list[data-view="list"]')).toBeVisible();

  // Reload and confirm List view stayed persisted on this device.
  await page.reload();
  await openFiles(page);
  await expect(button(page, "List view")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.files-list[data-view="list"]')).toBeVisible();

  // Legacy file shows Current mark, selection, cover picker and no fake time.
  const harborRow = page.locator(".file-row", { hasText: "Harbor Book" });
  await expect(harborRow).toContainText("Current");
  await expect(harborRow.locator(".file-time time")).toHaveCount(0);
  await page.getByLabel("Cover for Harbor Book").selectOption({ label: "Pier" });
  await expect(page.getByLabel("Cover for Harbor Book")).toHaveValue("Pier");

  // Search reveals the subfolder copy with its folder location and relative times.
  await page.getByRole("searchbox", { name: "Search files" }).fill("Harbor");
  const copyRow = page.locator(".file-row", { hasText: "Harbor Book copy" });
  await expect(copyRow).toContainText("My files / Port");
  await expect(copyRow.getByLabel("Last edited")).toHaveText("just now");
  await expect(copyRow.getByLabel("Created")).toHaveText("just now");
  await page.screenshot({ path: info.outputPath("list-view-light.png") });

  // Context menu works on list rows as well.
  await copyRow.click({ button: "right" });
  await expectItems(page, "File menu", [
    "Open",
    "Copy link",
    "Rename",
    "Duplicate",
    "Move to…",
    "Archive",
  ]);
  await page.screenshot({ path: info.outputPath("list-menu-light.png") });
  await page.keyboard.press("Escape");

  // Capture dark appearance in both list view and grid view with open menu.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: info.outputPath("list-view-dark.png") });
  await button(page, "Grid view").click();
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await expect(page.getByRole("menu", { name: "File menu" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("grid-menu-dark.png") });
});

test("read-only viewers only get Open and Copy link in the file menu", async ({ page }) => {
  await openHarbor(page);
  await page.goto("/?mode=view");
  await expect(page.locator(".viewer-bar")).toBeVisible();
  await openFiles(page);
  await expect(button(page, "New file")).toHaveCount(0);
  await expect(button(page, "Select Harbor Book")).toHaveCount(0);
  await page.locator(".file-card", { hasText: "Harbor Book" }).click({ button: "right" });
  await expectItems(page, "File menu", ["Open", "Copy link"]);
  await page.keyboard.press("Escape");
});

test("a failed storage write on rename or archive keeps the previous state", async ({ page }) => {
  await openHarbor(page);
  await openFiles(page);
  await page.locator(".file-card", { hasText: "Harbor Book" }).click({ button: "right" });
  await pick(page, "Duplicate");
  await expect(button(page, "Open Harbor Book copy")).toBeVisible();
  const before = await saved(page);

  await page.evaluate(() => {
    const save = localStorage.setItem.bind(localStorage);
    Storage.prototype.setItem = function (key, value) {
      if (key === "draftroom.document.v1" || key === "draftroom.files.v1") {
        throw new DOMException("Full", "QuotaExceededError");
      }

      save(key, value);
    };
  });

  // Failing to rename the current file keeps its old name.
  await page.locator(".file-card", { hasText: /^Harbor BookCurrent/ }).click({ button: "right" });
  await pick(page, "Rename");
  await page.getByLabel("File name", { exact: true }).fill("Unsaved Current");
  await page.getByLabel("File name", { exact: true }).press("Enter");
  await expect(page.getByRole("alert")).toContainText("Save failed");
  await expect(button(page, "Open Harbor Book")).toBeVisible();
  await expect(button(page, "Open Unsaved Current")).toHaveCount(0);

  // Failing to rename a non-current file keeps its old name.
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await pick(page, "Rename");
  await page.getByLabel("File name", { exact: true }).fill("Unsaved Copy");
  await page.getByLabel("File name", { exact: true }).press("Enter");
  await expect(page.getByRole("alert")).toContainText("Save failed");
  await expect(button(page, "Open Harbor Book copy")).toBeVisible();

  // Failing to archive keeps the file unarchived and leaves storage untouched.
  await page.locator(".file-card", { hasText: "Harbor Book copy" }).click({ button: "right" });
  await pick(page, "Archive");
  await expect(page.getByRole("alert")).toContainText("Save failed");
  await expect(button(page, "Open Harbor Book copy")).toBeVisible();
  expect(await saved(page)).toEqual(before);

  await page.reload();
  await openFiles(page);
  await expect(button(page, "Open Harbor Book")).toBeVisible();
  await expect(button(page, "Open Harbor Book copy")).toBeVisible();
});
