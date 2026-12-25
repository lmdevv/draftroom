import { expect, test, type Page } from "@playwright/test";
import { LayerId, PageId, newLayer, type DesignFile } from "@draftroom/core";

const board = {
  ...newLayer(LayerId.make("board"), "Frame", { x: 40, y: 40, width: 320, height: 220 }),
  name: "Board",
  locked: true,
};

const card = {
  ...newLayer(
    LayerId.make("card"),
    "Rectangle",
    { x: 24, y: 24, width: 120, height: 80 },
    board.id,
  ),
  name: "Card",
  fill: "#6b45cd",
  locked: true,
};

const pill = {
  ...newLayer(LayerId.make("pill"), "Ellipse", { x: 170, y: 40, width: 90, height: 90 }, board.id),
  name: "Pill",
  fill: "#42b6a5",
};

const badge = {
  ...newLayer(LayerId.make("badge"), "Rectangle", { x: 400, y: 80, width: 90, height: 90 }),
  name: "Badge",
  fill: "#f96d4e",
  locked: true,
};

const otherLocked = {
  ...newLayer(LayerId.make("other-locked"), "Rectangle", { x: 40, y: 40, width: 100, height: 100 }),
  name: "Other Locked",
  fill: "#f8b34a",
  locked: true,
};

const multiPage: DesignFile = {
  version: 2,
  name: "Unlock All Fixture",
  activePageId: PageId.make("page-1"),
  pages: [
    {
      id: PageId.make("page-1"),
      name: "Page 1",
      layers: [board, card, pill, badge],
    },
    {
      id: PageId.make("page-2"),
      name: "Page 2",
      layers: [otherLocked],
    },
  ],
};

async function openDesign(page: Page, file: DesignFile = multiPage) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "unlock-all.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page.getByRole("button", { name: "Board", exact: true })).toBeVisible();
}

test("Cmd/Ctrl+Shift+Alt+L unlocks every locked layer on the active page in one undo step and is listed in Shortcuts", async ({
  page,
}, info) => {
  await openDesign(page);

  // Verify shortcut is listed in the Shortcuts section when nothing is selected.
  const shortcutRow = page.locator(".shortcut").filter({ hasText: "Unlock all" });
  await expect(shortcutRow).toBeVisible();
  await expect(shortcutRow.locator("kbd")).toContainText("Shift Alt L");

  // Confirm three locked layers on page 1 before unlocking.
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toHaveCount(3);
  await page.screenshot({ path: info.outputPath("unlock-all-before.png") });

  // Press Control+Shift+Alt+L: all three locked layers on the active page unlock in one undo step.
  await page.keyboard.press("Control+Shift+Alt+l");
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-id="badge"]')).not.toHaveCSS("pointer-events", "none");
  await page.screenshot({ path: info.outputPath("unlock-all-after.png") });

  // Pressing again with nothing locked must not create an extra undo entry.
  await page.keyboard.press("Control+Shift+Alt+l");

  // One undo step restores all three locks together.
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toHaveCount(3);

  // Meta+Shift+Alt+L also unlocks every locked layer on the active page.
  await page.keyboard.press("Meta+Shift+Alt+l");
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toHaveCount(0);

  // Locked layers on other pages remain untouched.
  await page.getByRole("button", { name: "Switch to Page 2", exact: true }).click();
  await expect(page.getByRole("button", { name: "Other Locked", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toHaveCount(1);
});
