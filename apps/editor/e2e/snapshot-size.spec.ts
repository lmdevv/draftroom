import { expect, test } from "@playwright/test";
import {
  copySnapshot,
  launchSnapshotBrowser,
  pasteInNewDocument,
  type SnapshotBrowser,
} from "./snapshot-browser.ts";
import { startSnapshotFixtureServer } from "./snapshot-extension-fixture.ts";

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

const cases = [
  { name: "1,000 elements", path: "1000", longest: 5_000, whole: true },
  { name: "1,000 elements with 6,000 CSS rules", path: "1000-6000", longest: 8_000, whole: true },
  { name: "10,000 elements", path: "10000", longest: 15_000, whole: false },
] as const;

for (const { name, path, longest, whole } of cases)
  test("copies a page of " + name, async ({ baseURL }) => {
    test.setTimeout(120_000);
    const page = await browser.context.newPage();
    await page.goto(site.baseUrl + "/large/" + path);
    const { text, note, milliseconds } = await copySnapshot(browser, page, "Full page");
    const editor = await browser.context.newPage();
    const from = Date.now();
    await pasteInNewDocument(editor, baseURL ?? "");
    await expect(editor.locator(".camera [data-id]").first()).toBeVisible({ timeout: 60_000 });
    const pasted = Date.now() - from;
    const layers = await editor.locator(".camera [data-id]").count();
    console.log(JSON.stringify({ name, bytes: text.length, milliseconds, pasted, layers, note }));
    expect(milliseconds).toBeLessThan(longest);
    expect(text.length).toBeLessThan(5 * 1024 * 1024);
    expect(text).toContain("Crate 0");

    if (whole) expect(note).not.toContain("Copied the first");
    else {
      expect(note).toMatch(/Copied the first \d+ of \d+ elements/);
      await expect(editor.locator("output.status")).toContainText(
        /first [\d,]+ of [\d,]+ elements/,
      );
    }

    await editor.reload();
    await expect(editor.locator(".camera [data-id]")).toHaveCount(layers, { timeout: 60_000 });
    await page.close();
    await editor.close();
  });
