import { LayerId, newLayer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";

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
  await button(page, "My files").click();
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
  await button(page, "My files").click();
  await button(page, "Posters").click();
  await button(page, "Open Harbor Print").click();
  await expect(button(page, "Bay")).toHaveCount(0);
  await expect(button(page, "Pier")).toBeVisible();
});

test("a selected artboard stays on the cover through reload, new file and reopening", async ({
  page,
}, info) => {
  await openHarbor(page);
  await button(page, "My files").click();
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
  await button(page, "My files").click();
  await expect(cover).toHaveValue("Pier");
  await page.screenshot({ path: info.outputPath("pier-cover.png") });
  await preview.click();
  await expect(button(page, "Bay")).toBeVisible();
  await page.reload();
  await button(page, "My files").click();
  await expect(cover).toHaveValue("Pier");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a failed working slot write restores the prior directory and file", async ({ page }) => {
  await openHarbor(page);
  await button(page, "My files").click();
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
  await button(page, "My files").click();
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
  await button(page, "My files").click();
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
  await button(page, "My files").click();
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
  await button(page, "My files").click();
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
  await button(other, "Add page").click();
  await expect(other.locator("output.status")).toContainText("Files changed in another tab");
  expect(await saved(page)).toEqual(before);
  await page.reload();
  await button(page, "My files").click();
  await button(page, "Open Harbor Book").click();
  await expect(button(page, "Bay")).toBeVisible();
});
