import { expect, type Page } from "@playwright/test";
import { differentShare } from "./compare-pixels.ts";
import { savedText } from "./menu.ts";

/** Draw markup with nothing but Chromium, on a page without margins of its own. */
export async function drawInChromium(page: Page, body: string, css = "") {
  await page.setContent(
    `<!doctype html><style>${css}</style><style>body{margin:0;background:#fff}</style><div id="case" style="display:inline-block">${body}</div>`,
  );
  await page.evaluate(() => document.fonts.ready);
}

/** Put markup on the clipboard of the page, as another app does, and paste it. */
async function pasteMarkup(page: Page, type: "text/html" | "text/plain", markup: string) {
  await page.evaluate(
    ([kind, text]) => {
      const data = new DataTransfer();
      data.setData(kind, text);
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, cancelable: true }));
    },
    [type, markup] as const,
  );
}

/** Paste into an empty document and wait until the layers or a message are there, at 100% zoom. */
export async function pasteAlone(
  page: Page,
  markup: string,
  type: "text/html" | "text/plain" = "text/html",
) {
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
  await pasteMarkup(page, type, markup);
  await expect
    .poll(
      async () =>
        (await page.locator(".camera [data-id]").count()) > 0 ||
        /Could not|No supported/.test(await statusOf(page)),
      { timeout: 30_000, intervals: [30] },
    )
    .toBe(true);
  await page.keyboard.press("Digit0");
  await expect(page.locator(".zoom")).toContainText("100%");
}

/** The message under the canvas. */
export async function statusOf(page: Page) {
  return (await page.locator("output.status").allTextContents()).join(" ");
}

/** Number of layers in the saved file. */
export async function layerCount(page: Page) {
  return ((await savedText(page)) ?? "").match(/"parent":/g)?.length ?? 0;
}

/** One word where it is drawn, with the look that a reader notices. */
type Word = {
  readonly text: string;
  readonly x: number;
  readonly middle: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly link: boolean;
  readonly color: string;
};

type Words = {
  readonly width: number;
  readonly height: number;
  readonly words: readonly Word[];
};

/** Every numbered word, such as `abc12`, inside an element, in the order of the document. */
export async function readWords(page: Page, selector: string): Promise<Words> {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope);

    if (root === null) return { width: 0, height: 0, words: [] };
    const outer = root.getBoundingClientRect();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const words = [];

    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const element = node.parentElement;

      if (element === null || !element.checkVisibility({ visibilityProperty: true })) continue;

      if (element.closest("option, script, style, video, object, svg, title") !== null) continue;
      const style = getComputedStyle(element);

      for (const match of (node.textContent ?? "").matchAll(/[a-z]+\d+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const box = range.getBoundingClientRect();

        words.push({
          text: match[0],
          x: box.x - outer.x,
          middle: box.y - outer.y + box.height / 2,
          bold: Number(style.fontWeight) >= 600,
          italic: style.fontStyle === "italic",
          link: element.closest("a[href]") !== null,
          color: style.color,
        });
      }
    }

    return { width: outer.width, height: outer.height, words };
  }, selector);
}

/** The words of each drawn line from left to right. */
function linesOf(words: readonly Word[]): readonly string[] {
  const lines: Word[][] = [];

  for (const word of words.toSorted((a, b) => a.middle - b.middle)) {
    const line = lines.at(-1);
    const first = line?.[0];

    if (line !== undefined && first !== undefined && Math.abs(first.middle - word.middle) < 9)
      line.push(word);
    else lines.push([word]);
  }

  return lines.map((line) =>
    line
      .toSorted((a, b) => a.x - b.x)
      .map(({ text }) => text)
      .join(" "),
  );
}

/** What a reader would notice between the page and the canvas. Places may differ by some pixels. */
export function wordDifferences(want: Words, got: Words, tolerance = 4): readonly string[] {
  const drawn = new Map(got.words.map((word) => [word.text, word]));
  const found: string[] = [];
  const wanted = linesOf(want.words).join(" / ");
  const lines = linesOf(got.words).join(" / ");

  if (wanted !== lines) found.push(`lines: want ${wanted}, got ${lines}`);

  for (const word of want.words) {
    const other = drawn.get(word.text);

    if (other === undefined) {
      found.push("missing " + word.text);
      continue;
    }

    for (const look of ["bold", "italic", "link", "color"] as const)
      if (word[look] !== other[look])
        found.push(
          `${look} of ${word.text}: want ${String(word[look])}, got ${String(other[look])}`,
        );

    if (Math.abs(word.x - other.x) > tolerance || Math.abs(word.middle - other.middle) > tolerance)
      found.push(
        `place of ${word.text}: want ${word.x.toFixed(1)}, ${word.middle.toFixed(1)}, got ${other.x.toFixed(1)}, ${other.middle.toFixed(1)}`,
      );
  }

  if (Math.abs(want.height - got.height) > tolerance)
    found.push(`height: want ${want.height.toFixed(1)}, got ${got.height.toFixed(1)}`);

  return found;
}

/** The layer that a paste into an empty document adds. */
export const canvasRoot = ".camera [data-id]";

/** Text styles that both sides have, so that only the layout is compared. */
export const font = "font:16px/24px Arial,sans-serif;color:#111827";

/** A white box of a given width around the markup of a case. */
export const sheet = (inner: string) =>
  `<div style="width:420px;padding:20px;background:#ffffff;${font}">${inner}</div>`;

/** The editor, and a page beside it for Chromium. */
export async function twoPages(page: Page) {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  const chromium = await page.context().newPage();
  await chromium.setViewportSize({ width: 1484, height: 1066 });
  await page.bringToFront();

  return chromium;
}

/** What a reader notices, and the outer size to half a pixel. */
export async function compared(chromium: Page, page: Page) {
  const want = await readWords(chromium, "#case > *");
  const got = await readWords(page, canvasRoot);
  const found = [...wordDifferences(want, got, 1)];

  if (Math.abs(want.width - got.width) > 0.5)
    found.push(`width: want ${String(want.width)}, got ${String(got.width)}`);

  if (Math.abs(want.height - got.height) > 0.5)
    found.push(`height: want ${String(want.height)}, got ${String(got.height)}`);

  return found;
}

/** Share of the pixels that the canvas draws in another way than Chromium. */
export async function pictureShare(chromium: Page, page: Page) {
  await page.keyboard.press("Shift+Escape");
  await page.mouse.move(1400, 1000);
  const want = await chromium.locator("#case > *").boundingBox();
  const got = await page.locator(canvasRoot).first().boundingBox();

  if (want === null || got === null) return 1;
  const size = { width: Math.round(want.width), height: Math.round(want.height) };

  return differentShare(
    page,
    await chromium.screenshot({ clip: { x: want.x, y: want.y, ...size } }),
    await page.screenshot({ clip: { x: got.x, y: got.y, ...size } }),
  );
}
