import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { expect, type Page } from "@playwright/test";
import { openFiles } from "./menu.ts";

/** A frame whose name is its ID in capitals. Only frames show up in the pictures of My files. */
export function board(name: string, index = 0): Layer {
  return {
    ...newLayer(LayerId.make(name), "Frame", { x: index * 60, y: 0, width: 40, height: 40 }),
    name: name.toUpperCase(),
    fill: "#94a3b8",
  };
}

/** The row of a layer in the layer list. */
export const row = (page: Page, name: string) => page.locator(`[data-row="${name}"]`);

/** The status line of the editor. */
export const status = (page: Page) => page.locator("output.status");

/** The parameters in the address after the "#". */
export const address = (page: Page) =>
  page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.hash.slice(1))));

/** Open a file from disk, which makes a new file in the browser. */
export async function openFromDisk(page: Page, name: string, layers: readonly Layer[]) {
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: name + ".json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name, layers })),
  });
  await expect(page.getByLabel("Document name")).toHaveValue(name);
}

/** The names in My files as a new tab shows them, in alphabetical order. */
export async function fileNames(page: Page): Promise<readonly string[]> {
  const tab = await page.context().newPage();
  await tab.goto("/");
  await openFiles(tab);
  const names = await tab.locator("[data-file-id] .file-title").allTextContents();
  await tab.close();

  return names.toSorted((left, right) => left.localeCompare(right));
}

/** Open a file from My files in this tab. */
export async function openFromLibrary(page: Page, name: string) {
  await openFiles(page);
  await page.getByRole("button", { name: "Open " + name, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Document name")).toHaveValue(name);
}
