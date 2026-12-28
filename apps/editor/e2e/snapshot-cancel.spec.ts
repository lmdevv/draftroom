import { expect, test, type Page } from "@playwright/test";
import {
  copySnapshot,
  launchSnapshotBrowser,
  readClipboard,
  snapshotToast,
  startSnapshot,
  type SnapshotBrowser,
} from "./snapshot-browser.ts";
import { startSnapshotFixtureServer } from "./snapshot-extension-fixture.ts";

let site: { readonly baseUrl: string; readonly close: () => Promise<void> };

let browser: SnapshotBrowser;

let page: Page;

const own = "Text of the person";

const other = () => site.baseUrl + "/pages/table";

const picker = "[data-draftroom-snapshot]";

/** A page that takes the picker a moment to measure. */
const large =
  "<style>div{float:left;width:30px;height:12px;overflow:hidden}</style>" +
  "<div><b>big</b> page <i>x</i></div>".repeat(4_000);

async function open(html: string, contentType = "text/html"): Promise<void> {
  await page.route("**/case", (route) => route.fulfill({ contentType, body: html }));
  await page.goto(site.baseUrl + "/case");
}

test.beforeAll(async () => {
  site = await startSnapshotFixtureServer();
  browser = await launchSnapshotBrowser();
});

test.beforeEach(async () => {
  page = await browser.context.newPage();
  await page.goto(other());
  await page.bringToFront();
  await page.evaluate((text) => navigator.clipboard.writeText(text), own);
});

test.afterEach(() => page.close());

test.afterAll(async () => {
  await browser.close();
  await site.close();
});

async function nothingCopied(): Promise<void> {
  // Longer than the copy would have taken.
  await page.waitForTimeout(2_500);
  expect(await readClipboard(browser, other())).toBe(own);
}

test("Escape during a copy leaves the clipboard alone", async () => {
  await open(large);
  await startSnapshot(browser, page);
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator(picker)).toHaveCount(0);
  await nothingCopied();
  expect(await snapshotToast(page)).toBe("");
});

test("a second click on the button during a copy leaves the clipboard alone", async () => {
  await open(large);
  await startSnapshot(browser, page);
  await page.keyboard.press("Control+Enter");
  await startSnapshot(browser, page);
  await expect(page.locator(picker)).toHaveCount(0);
  await nothingCopied();
  expect(await snapshotToast(page)).toBe("");
});

test("another page in the tab ends a copy", async () => {
  await open(large);
  await startSnapshot(browser, page);
  await page.keyboard.press("Control+Enter");
  await page.goto(other());
  await nothingCopied();
});

test("closing the tab ends a copy", async () => {
  await open(large);
  await startSnapshot(browser, page);
  await page.keyboard.press("Control+Enter");
  await page.close();
  page = await browser.context.newPage();
  await nothingCopied();
});

test("a page that removes the picker gets its clicks back", async () => {
  await open(
    `<button id="b" style="width:300px;height:100px" onclick="document.title='clicked'">x</button>`,
  );
  await startSnapshot(browser, page);
  await expect(page.locator(picker)).toHaveCount(1);
  await page.evaluate((selector) => document.querySelector(selector)?.remove(), picker);
  await page.locator("#b").click();
  expect(await page.title()).toBe("clicked");
  // The next click on the button starts again instead of ending something that is gone.
  await startSnapshot(browser, page);
  await expect(page.locator(picker)).toHaveCount(1);
});

test("a page that removes the picker during a copy ends the copy", async () => {
  await open(large);
  await startSnapshot(browser, page);
  await page.keyboard.press("Control+Enter");
  await page.evaluate((selector) => document.querySelector(selector)?.remove(), picker);
  await nothingCopied();
});

/** Copy the whole page with the keyboard, and time it inside the page. */
async function copyWithKeys(): Promise<{ readonly text: string; readonly milliseconds: number }> {
  const times = await page.evaluateHandle((selector) => {
    const shown: number[] = [];

    // The first one is the picker, and the second one says that the copy is done.
    new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes)
          if (node instanceof Element && node.matches(selector)) shown.push(performance.now());
    }).observe(document, { childList: true, subtree: true });

    return shown;
  }, picker);

  await startSnapshot(browser, page);
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => times.evaluate((shown) => shown.length), { timeout: 40_000 }).toBe(2);
  const milliseconds = await times.evaluate(([first = 0, last = 0]) => last - first);

  return { text: await readClipboard(browser, other()), milliseconds };
}

test("hundreds of thousands of hidden elements do not hold up a copy", async () => {
  test.setTimeout(60_000);
  await open("<p>Words that stay</p><div id=h></div>");
  await page.evaluate(() => {
    const place = document.querySelector("#h");

    if (place !== null)
      place.innerHTML = "<i hidden>a</i>".repeat(300_000) + "<b>".repeat(500) + "deep";
  });
  const { text, milliseconds } = await copyWithKeys();
  expect(text).toContain("Words that stay");
  expect(milliseconds).toBeLessThan(12_000);
});

test("says that a PDF stays on the page", async () => {
  await open('<embed type="application/pdf" src="about:blank" width="400" height="400">');
  expect((await copySnapshot(browser, page, "Full page")).note).toContain("PDF");
});

test("a drawing without a page around it gets no picker", async () => {
  await open(
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="200" height="200"/></svg>',
    "image/svg+xml",
  );
  await startSnapshot(browser, page);
  await expect(page.locator(picker)).toHaveCount(0);
});

test("a data file can be copied as the browser shows it", async () => {
  await open("<r><a>text</a></r>", "application/xml");
  expect((await copyWithKeys()).text).toContain("text");
});
