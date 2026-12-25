import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { LayerId, PageId, newLayer, readDesign, type DesignFile } from "@draftroom/core";

const poster = {
  ...newLayer(LayerId.make("poster"), "Frame", { x: 60, y: 60, width: 260, height: 180 }),
  name: "Poster",
};

const accent = {
  ...newLayer(
    LayerId.make("accent"),
    "Rectangle",
    { x: 24, y: 24, width: 96, height: 96 },
    poster.id,
  ),
  name: "Accent",
  fill: "#6346ed",
};

const note = {
  ...newLayer(LayerId.make("note"), "Rectangle", { x: 80, y: 80, width: 160, height: 110 }),
  name: "Note",
  fill: "#f96d4e",
};

const fixture: DesignFile = {
  version: 2,
  name: "Page Fill Fixture",
  activePageId: PageId.make("page-1"),
  pages: [
    { id: PageId.make("page-1"), name: "Page 1", layers: [poster, accent] },
    { id: PageId.make("page-2"), name: "Page 2", layers: [note] },
  ],
};

async function openDesign(page: Page, file: DesignFile = fixture) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "page-fill.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page.getByRole("button", { name: "Poster", exact: true })).toBeVisible();
}

async function savedDesign(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

test("edits page color and opacity per page while keeping legacy files unchanged", async ({
  page,
}, info) => {
  await openDesign(page);

  const stage = page.getByTestId("canvas");
  const hex = page.getByLabel("Page hex", { exact: true });
  const opacity = page.getByLabel("Page opacity", { exact: true });

  // Files without a saved fill keep their existing canvas appearance while showing Paper's EEEEEE default.
  await expect(stage).toHaveCSS("background-color", "rgb(243, 243, 246)");
  await expect(hex).toHaveValue("#eeeeee");
  await expect(opacity).toHaveValue("100");
  await page.screenshot({ path: info.outputPath("page-fill-legacy.png") });

  // Edit Page 1 color and opacity.
  await hex.fill("#1e293b");
  await hex.press("Enter");
  await expect(stage).toHaveCSS("background-color", "rgb(30, 41, 59)");

  await opacity.fill("75");
  await opacity.press("Enter");
  await expect(stage).toHaveCSS("background-color", "rgba(30, 41, 59, 0.75)");
  await page.screenshot({ path: info.outputPath("page-fill-page1.png") });

  // Switch to Page 2: still untouched legacy appearance, then give it a distinct warm fill.
  await page.getByRole("button", { name: "Switch to Page 2", exact: true }).click();
  await expect(stage).toHaveCSS("background-color", "rgb(243, 243, 246)");
  await expect(hex).toHaveValue("#eeeeee");
  await expect(opacity).toHaveValue("100");

  await hex.fill("#fef3c7");
  await hex.press("Enter");
  await expect(stage).toHaveCSS("background-color", "rgb(254, 243, 199)");
  await page.screenshot({ path: info.outputPath("page-fill-page2.png") });

  // Persisted independently per page and survives reload.
  const persisted = await savedDesign(page);
  expect(persisted.pages[0].fill).toEqual({ color: "#1e293b", opacity: 0.75 });
  expect(persisted.pages[1]?.fill).toEqual({ color: "#fef3c7", opacity: 1 });

  await page.reload();
  await expect(stage).toHaveCSS("background-color", "rgb(254, 243, 199)");
  await expect(hex).toHaveValue("#fef3c7");

  // Switching back to Page 1 restores its saved fill and opacity.
  await page.getByRole("button", { name: "Switch to Page 1", exact: true }).click();
  await expect(stage).toHaveCSS("background-color", "rgba(30, 41, 59, 0.75)");
  await expect(hex).toHaveValue("#1e293b");
  await expect(opacity).toHaveValue("75");

  // Selecting a layer hides the empty-selection Page fill controls; deselecting brings them back.
  await page.getByRole("button", { name: "Poster", exact: true }).click();
  await expect(hex).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(hex).toHaveValue("#1e293b");
});
