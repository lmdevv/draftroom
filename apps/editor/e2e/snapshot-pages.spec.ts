import { mkdir, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  comparePictures,
  copySnapshot,
  launchSnapshotBrowser,
  pasteInNewDocument,
  type SnapshotBrowser,
} from "./snapshot-browser.ts";
import { startSnapshotFixtureServer } from "./snapshot-extension-fixture.ts";

/**
 * Share of the squares with content that may look different, and what the message must name.
 * Controls have the colors of Draftroom and a slider stands in its middle, because its place is a
 * choice. Skewed boxes stay straight and stripes become their first color. "One-line" uses a font that Draftroom does not have.
 */
const cases = [
  { name: "article", limit: 0.01 },
  { name: "dashboard", limit: 0.01 },
  { name: "form", limit: 0.09, loss: "choices in forms" },
  { name: "table", limit: 0.01 },
  { name: "right-to-left", limit: 0.01 },
  { name: "dark", limit: 0.01 },
  { name: "icons", limit: 0.01 },
  { name: "transforms", limit: 0.01 },
  { name: "pictures", limit: 0.01 },
  { name: "zoomed", limit: 0.01 },
  { name: "special", limit: 0.09, loss: "skewed, stretched or 3D transforms" },
  { name: "one-line", limit: 0.15 },
] as const;

test.describe.configure({ mode: "parallel" });

let site: { readonly baseUrl: string; readonly close: () => Promise<void> };

let browser: SnapshotBrowser;

test.beforeAll(async () => {
  site = await startSnapshotFixtureServer();
  browser = await launchSnapshotBrowser();
});

test.afterAll(async () => {
  await browser.close();
  await site.close();
});

for (const { name, limit, ...rest } of cases)
  test(`the ${name} page looks the same after copy and paste`, async ({ baseURL }) => {
    const page = await browser.context.newPage();
    const editor = await browser.context.newPage();
    await editor.setViewportSize({ width: 1700, height: 1500 });
    await page.setViewportSize({ width: 1484, height: 1400 });
    await page.goto(site.baseUrl + "/pages/" + name);
    const original = await page.locator("#root").screenshot();
    const { note, text } = await copySnapshot(browser, page, "#root");
    await pasteInNewDocument(editor, baseURL ?? "");
    const root = editor.locator(".camera [data-id]").first();
    await expect(root).toBeVisible();
    await editor.keyboard.press("Shift+Escape");
    const pasted = await root.screenshot();
    const folder = process.env["DRAFTROOM_SHOTS"];

    if (folder !== undefined) {
      await mkdir(folder, { recursive: true });
      await writeFile(folder + "/" + name + "-original.png", original);
      await writeFile(folder + "/" + name + "-pasted.png", pasted);
      await writeFile(folder + "/" + name + ".txt", note + "\n" + text);
    }

    const distance = await comparePictures(editor, original, pasted);
    console.log(name, JSON.stringify(distance), text.length, note);
    expect(Math.abs(distance.width) + Math.abs(distance.height)).toBeLessThanOrEqual(2);
    expect(distance.different).toBeLessThanOrEqual(limit);

    if ("loss" in rest) expect(note).toContain("Not copied: " + rest.loss);
    else expect(note).not.toContain("Not copied");
    await page.close();
    await editor.close();
  });

test("a line of the page stays one line in a wider font", async ({ baseURL }) => {
  const page = await browser.context.newPage();
  const editor = await browser.context.newPage();
  await page.goto(site.baseUrl + "/pages/one-line");
  await copySnapshot(browser, page, "#root");
  await pasteInNewDocument(editor, baseURL ?? "");
  const texts = editor.locator('.camera [data-kind="Text"]');
  await expect(texts).toHaveCount(6);
  const heights = await texts.evaluateAll((layers) => layers.map((layer) => layer.scrollHeight));
  expect(Math.max(...heights)).toBeLessThanOrEqual(26);
  await page.close();
  await editor.close();
});

test("text stays text that a person can edit", async ({ baseURL }) => {
  const page = await browser.context.newPage();
  const editor = await browser.context.newPage();
  const canvas = editor.locator(".camera");
  const text = (words: string) => canvas.locator('[data-kind="Text"]').filter({ hasText: words });
  await page.goto(site.baseUrl + "/pages/article");
  const copy = await copySnapshot(browser, page, "#root");
  expect(copy.text).not.toContain("abc123secret");
  await pasteInNewDocument(editor, baseURL ?? "");
  await expect(text("A morning walk")).toHaveText("A morning walk along the harbor");
  await expect(text("Written by Mara")).toHaveText("Written by Mara · 6 min read");
  // Bold words, links and line breaks stay inside one text.
  await expect(text("First line of the address")).toContainText("second line after a break.");
  await expect(text("A map with bold labels")).toHaveCount(1);
  await expect(text("timetable.txt")).toHaveText("timetable.txt");
  await expect(canvas.locator('a[href*="/route"]')).toHaveCount(1);
  await text("A morning walk").dblclick();
  const inline = editor.getByLabel("Edit on canvas");
  await inline.fill("An evening walk");
  await inline.press("Escape");
  await expect(text("An evening walk")).toHaveCount(1);
  await page.close();
  await editor.close();
});
