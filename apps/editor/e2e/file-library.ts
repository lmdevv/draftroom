import { LayerId, newLayer, type Layer } from "@draftroom/core";
import type { CollabServer } from "@draftroom/server";
import { expect, type Page } from "@playwright/test";
import { Redacted } from "effect";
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

/** Wait until the server has every change of this tab. */
export const synced = (page: Page) =>
  expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

/** Leave the open room. */
export async function leave(page: Page) {
  await page.getByTestId("share-button").click();
  await page.getByTestId("leave-room-button").click();
  await expect(page.getByTestId("share-dialog")).toHaveCount(0);
}

/** Join a room through the Share dialog. */
export async function join(page: Page, url: string) {
  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  await dialog.getByRole("tab", { name: "Open shared link" }).click();
  await dialog.getByLabel("Room or invitation link").fill(url);
  await page.keyboard.press("Enter");
  await synced(page);
  await expect(dialog).toHaveCount(0);
}

/** Open a room with its link, as a new visit. */
export async function openLink(page: Page, url: string) {
  await page.goto("about:blank");
  await page.goto(url);
  await synced(page);
}

/** Share the open file, and return the link to its room. */
export async function shareFile(page: Page, server: CollabServer): Promise<string> {
  if (server.adminToken === null) throw new Error("Expected the server admin credential");
  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  await dialog.getByLabel("Collaboration server").fill(server.url);
  const credential = dialog.getByLabel("Server admin credential");
  await expect(credential.or(dialog.getByText("Signed in on this server"))).toBeVisible();

  // Only the first room on a server needs it.
  if (await credential.isVisible()) await credential.fill(Redacted.value(server.adminToken));
  await dialog.getByTestId("confirm-upload-share").click();
  await expect(dialog.getByTestId("leave-room-button")).toBeVisible({ timeout: 10_000 });
  await dialog.getByRole("button", { name: "Close" }).click();
  await synced(page);
  await expect.poll(async () => (await address(page)).room).not.toBe(undefined);

  return page.url();
}
