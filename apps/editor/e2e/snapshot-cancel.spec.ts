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

test("a page that holds up a copy for too long gets none", async () => {
  await open("<p>Words that stay</p>");
  await startSnapshot(browser, page);

  await page.evaluate(() => {
    window.addEventListener("keyup", () => {
      const end = performance.now() + 10_500;

      while (performance.now() < end);
    });
  });
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => snapshotToast(page), { timeout: 20_000 }).toContain("Nothing copied");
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

/**
 * Fill the page with hidden elements, and time how long the browser takes to look at each once. A
 * busy machine gets fewer, because every copy is given up after the same ten seconds.
 */
const hideThousands = () =>
  page.evaluate(() => {
    const place = document.querySelector("#h");
    const most = 300_000;
    const usual = 500;

    if (place === null) return { count: 0, once: 0 };

    const look = (count: number) => {
      place.innerHTML = "<i hidden>a</i>".repeat(count) + "<b>".repeat(500) + "deep";
      const start = performance.now();
      let hidden = 0;

      for (const element of document.querySelectorAll("*"))
        if (getComputedStyle(element).display === "none") hidden += 1;

      return { count: hidden, once: performance.now() - start };
    };

    const first = look(most);

    return first.once <= usual ? first : look(Math.round((most * usual) / first.once));
  });

test("hundreds of thousands of hidden elements do not hold up a copy", async () => {
  test.setTimeout(60_000);
  const html = "<p>Words that stay</p><div id=h></div>";
  await open(html);
  const small = await copyWithKeys();
  await open(html);
  const { count, once } = await hideThousands();
  expect(count).toBeGreaterThan(10_000);
  const { text, milliseconds } = await copyWithKeys();
  expect(text).toContain("Words that stay");
  // It takes about three times as long as one look at every element.
  expect(milliseconds).toBeLessThan(3 * small.milliseconds + 8 * once + 500);
});

const pdf =
  "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj " +
  "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj trailer<</Root 1 0 R>>";

for (const [place, body, contentType] of [
  ["a tab", pdf, "application/pdf"],
  [
    "a page",
    '<embed type="application/pdf" src="about:blank" width="400" height="400">',
    "text/html",
  ],
] as const)
  test(`says that the PDF in ${place} was not copied`, async () => {
    await open(body, contentType);
    expect((await copySnapshot(browser, page, "Full page")).note).toContain(
      "Not copied: PDF documents",
    );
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

test("the message after a copy can be read", async () => {
  await page.setViewportSize({ width: 1_000, height: 700 });
  await copySnapshot(browser, page, "Full page");
  // A part inside of the dark box, where the first line stands.
  const picture = await page.screenshot({ clip: { x: 780, y: 624, width: 190, height: 20 } });

  const brightest = await page.evaluate(
    async (data) => {
      const image = await createImageBitmap(await (await fetch(data)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      context?.drawImage(image, 0, 0);

      const pixels = context?.getImageData(0, 0, image.width, image.height).data;

      return Array.from(pixels ?? []).reduce(
        (most, value, index) => (index % 4 === 0 ? Math.max(most, value) : most),
        0,
      );
    },
    "data:image/png;base64," + picture.toString("base64"),
  );

  expect(brightest).toBeGreaterThan(200);
});
