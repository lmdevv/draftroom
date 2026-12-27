import { LayerId, newLayer, readDesign, writeDesign } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Effect, Schema } from "effect";
import { directory, FileId } from "../src/file-directory.ts";
import { FolderId } from "../src/file-folders.ts";
import { expectItems, menuItem, openFiles, pick } from "./menu.ts";

function frame(name: string, x: number, fill: string) {
  return {
    ...newLayer(LayerId.make(name), "Frame", { x, y: 0, width: 320, height: 200 }),
    name,
    fill,
  };
}

const baseRaw = JSON.stringify({
  version: 1,
  name: "Old Atlas",
  layers: [frame("Bay", 0, "#145061")],
});

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function seedDashboard(page: Page) {
  const base = Effect.runSync(readDesign(baseRaw));
  const now = Date.now();
  const folderA = FolderId.make("folder-a");
  const folderB = FolderId.make("folder-b");
  const subFolder = FolderId.make("folder-sub");

  const library = Schema.encodeSync(Schema.fromJsonString(Schema.Struct({ directory })))({
    directory: {
      current: {
        id: FileId.make("file-old"),
        folder: null,
        createdAt: now - 300_000,
        updatedAt: now - 300_000,
      },
      folders: [
        { id: folderA, name: "Archive Yard", parent: null },
        { id: folderB, name: "Harbor Prints", parent: null },
        { id: subFolder, name: "Drafts", parent: folderA },
      ],
      files: [
        {
          id: FileId.make("file-mid"),
          folder: folderA,
          createdAt: now - 180_000,
          updatedAt: now - 120_000,
          design: { ...base, name: "Mid Poster" },
        },
        {
          id: FileId.make("file-new"),
          folder: subFolder,
          createdAt: now - 60_000,
          updatedAt: now - 10_000,
          design: { ...base, name: "Latest Deck" },
        },
      ],
    },
  });

  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await page.evaluate(
    ([docJson, filesJson]) => {
      localStorage.setItem("draftroom.document.v1", docJson);
      localStorage.setItem("draftroom.files.v1", filesJson);
    },
    [Effect.runSync(writeDesign(base)), library] as const,
  );
  await page.reload();
  await expect(button(page, "Bay")).toBeVisible();
  await openFiles(page);
}

test("Recents orders files across folders by last use and allows creating files directly", async ({
  page,
}) => {
  await seedDashboard(page);

  await button(page, "Recents").click();
  await expect(button(page, "Recents")).toHaveAttribute("aria-pressed", "true");

  const titles = page.locator(".file-card .file-title strong");
  await expect(titles).toHaveText(["Latest Deck", "Mid Poster", "Old Atlas"]);
  await expect(page.locator(".file-card", { hasText: "Latest Deck" })).toContainText(
    "My files / Archive Yard / Drafts",
  );

  // Screenshot Recents view at 1484x1066.
  await page.screenshot({ path: "test-results/dashboard-recents-1484x1066.png" });

  // Opening an older file promotes it to the top of Recents by last use.
  await button(page, "Open Mid Poster").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openFiles(page);
  await button(page, "Recents").click();
  await expect(titles).toHaveText(["Mid Poster", "Latest Deck", "Old Atlas"]);

  // Create a new file from Recents; it starts with a friendly two-word sentence-case name.
  await button(page, "New file").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const nameField = page.getByLabel("Document name");
  await expect(nameField).toHaveValue(/^[A-Z][a-z]+ [a-z]+$/);
  await nameField.fill("Fresh From Recents");
  await nameField.press("Enter");

  await openFiles(page);
  await button(page, "Recents").click();
  await expect(titles).toHaveText(["Fresh From Recents", "Mid Poster", "Latest Deck", "Old Atlas"]);
});

test("folder right-click menu supports open, rename, move, archive, restore, and read-only rules", async ({
  page,
}) => {
  await seedDashboard(page);

  // Right-click a folder to verify full Folder menu.
  await button(page, "Harbor Prints").click({ button: "right" });
  await expectItems(page, "Folder menu", ["Open", "Rename", "Move to…", "Archive"]);
  await page.screenshot({ path: "test-results/dashboard-folder-menu-1484x1066.png" });

  // Rename folder inline.
  await pick(page, "Rename");
  const folderInput = page.getByLabel("Folder name", { exact: true });
  await expect(folderInput).toBeFocused();
  await folderInput.fill("Dockyard");
  await folderInput.press("Enter");
  await expect(button(page, "Dockyard")).toBeVisible();

  // Duplicate sibling name fails cleanly without losing the folder.
  await button(page, "Dockyard").click({ button: "right" });
  await pick(page, "Rename");
  await folderInput.fill("Archive Yard");
  await folderInput.press("Enter");
  await expect(page.getByRole("alert")).toContainText("unique folder name");
  await expect(button(page, "Dockyard")).toBeVisible();

  // Move folder into Archive Yard via Move to…
  await button(page, "Dockyard").click({ button: "right" });
  await pick(page, "Move to…");
  await page.getByLabel("Destination folder").selectOption({ label: "Archive Yard" });
  await button(page, "Move here").click();
  await expect(button(page, "Dockyard")).toBeVisible();
  await expect(button(page, "Drafts")).toBeVisible();

  // Open Drafts from the folder menu.
  await button(page, "Drafts").click({ button: "right" });
  await pick(page, "Open");
  await expect(button(page, "Open Latest Deck")).toBeVisible();

  // Open Latest Deck so Archive Yard now contains the active file.
  await button(page, "Open Latest Deck").click();
  await openFiles(page);
  await button(page, "All files").click();

  // Archive is disabled for Archive Yard because it contains the currently open file.
  await button(page, "Archive Yard").click({ button: "right" });
  await expect(menuItem(page, "Archive")).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  // Switch back to root file, then archive and restore Archive Yard.
  await button(page, "Open Old Atlas").click();
  await openFiles(page);
  await button(page, "Archive Yard").click({ button: "right" });
  await pick(page, "Archive");
  await expect(button(page, "Archive Yard")).toHaveCount(0);
  await page.getByText("Archived items (1)").click();
  await button(page, "Restore folder Archive Yard").click();
  await expect(button(page, "Archive Yard")).toBeVisible();

  // Read-only viewer sees only Open in Folder menu.
  await page.goto("/?mode=view");
  await openFiles(page);
  await button(page, "Archive Yard").click({ button: "right" });
  await expectItems(page, "Folder menu", ["Open"]);
  await page.keyboard.press("Escape");
});

test("files and folders can be dropped onto folders and breadcrumbs", async ({ page }) => {
  await seedDashboard(page);

  // Drag root file Old Atlas onto Harbor Prints.
  const oldButton = button(page, "Open Old Atlas");
  const harborFolder = button(page, "Harbor Prints");
  await oldButton.dragTo(harborFolder);
  await expect(button(page, "Open Old Atlas")).toHaveCount(0);

  // Drag Archive Yard onto Harbor Prints.
  await button(page, "Archive Yard").dragTo(harborFolder);
  await expect(button(page, "Archive Yard")).toHaveCount(0);

  // Open Harbor Prints and confirm both moved items are inside.
  await harborFolder.click();
  await expect(button(page, "Open Old Atlas")).toBeVisible();
  await expect(button(page, "Archive Yard")).toBeVisible();

  // Drag Old Atlas back out to root via the My files breadcrumb.
  await button(page, "Open Old Atlas").dragTo(button(page, "All files"));
  await expect(button(page, "Open Old Atlas")).toHaveCount(0);
  await button(page, "All files").click();
  await expect(button(page, "Open Old Atlas")).toBeVisible();
});
