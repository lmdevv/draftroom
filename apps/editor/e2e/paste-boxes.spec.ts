import { expect, test, type Page } from "@playwright/test";
import { differentShare } from "./compare-pixels.ts";
import { inOrder } from "./mcp-client.ts";
import {
  drawInChromium,
  pasteAlone,
  readWords,
  statusOf,
  wordDifferences,
} from "./paste-fixture.ts";
import { diceOf } from "./placement-cases.ts";
import { compileTailwind4 } from "./tailwind-helper.ts";

const canvasRoot = ".camera [data-id]";

const font = "font:16px/24px Arial,sans-serif;color:#111827";

const sheet = (inner: string) =>
  `<div style="width:420px;padding:20px;background:#ffffff;${font}">${inner}</div>`;

test.describe.configure({ mode: "parallel" });

async function twoPages(page: Page) {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  const chromium = await page.context().newPage();
  await chromium.setViewportSize({ width: 1484, height: 1066 });
  await page.bringToFront();

  return chromium;
}

/** What a reader notices, and the outer size to half a pixel. */
async function compared(chromium: Page, page: Page) {
  const want = await readWords(chromium, "#case > *");
  const got = await readWords(page, canvasRoot);
  const found = [...wordDifferences(want, got, 1)];

  if (Math.abs(want.width - got.width) > 0.5)
    found.push(`width: want ${String(want.width)}, got ${String(got.width)}`);

  if (Math.abs(want.height - got.height) > 0.5)
    found.push(`height: want ${String(want.height)}, got ${String(got.height)}`);

  return found;
}

async function pictureShare(chromium: Page, page: Page) {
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

const cases = [
  { name: "padding outside of a width", html: sheet("<div>one1</div>") },
  {
    name: "sizes of parts",
    html: sheet(
      `<div style="width:200px;height:40px;padding:10px 14px;border:2px solid #0f172a;margin:0 0 9px">two1</div><div style="width:50%;padding:0 12px;background:#dbeafe">half2</div><div style="min-height:60px;max-width:180px;padding:8px;background:#fde68a">limits3</div><div>after4</div>`,
    ),
  },
  {
    name: "a box that counts its padding itself",
    html: `<div style="box-sizing:border-box;width:300px;padding:20px;${font}">own1</div>`,
  },
  {
    name: "headings and paragraphs",
    html: sheet(
      `<h1>title1</h1><p>first2</p><p>second3</p><h2 style="margin-top:0">flat4</h2><p style="margin-bottom:0">tight5</p><h3>small6</h3>`,
    ),
  },
  {
    name: "quote, code, list and figure",
    html: sheet(
      `<p>start1</p><blockquote>quoted2</blockquote><ul><li>item3</li><li>item4<ul><li>deep5</li></ul></li></ul><figure>figure6</figure><dl><dt>term7</dt><dd>meaning8</dd></dl><p>end9</p>`,
    ),
  },
  {
    name: "a row of padded parts",
    html: sheet(
      `<div style="display:flex;gap:10px"><div style="width:80px;padding:5px;background:#dbeafe">left1</div><div style="flex:0 0 90px;padding:5px;background:#fde68a">basis2</div><p>para3</p></div><div>under4</div>`,
    ),
  },
  {
    name: "paragraphs without anything around them",
    html: `<p style="${font}">alone1</p><p style="${font}">alone2</p>`,
  },
] as const;

test("sizes and margins of pasted HTML are the ones that Chromium draws", async ({ page }) => {
  const chromium = await twoPages(page);

  await inOrder(cases, async ({ name, html }) => {
    // Several elements get one frame around them, as they do on the canvas.
    const parts = html.startsWith("<p") ? `<div>${html}</div>` : html;
    await drawInChromium(chromium, parts);

    // Its first and last margins stay inside of the case, and the canvas has nothing around it.
    if (html.startsWith("<p"))
      await chromium.addStyleTag({
        content: "p:first-child{margin-top:0}p:last-child{margin-bottom:0}",
      });
    await pasteAlone(page, html);
    expect.soft(await compared(chromium, page), name).toEqual([]);
  });
});

/** Blocks with sizes, padding, borders and margins that a page sets for some of them only. */
function randomBlocks(
  dice: ReturnType<typeof diceOf>,
  count: number,
  depth: number,
  word: () => string,
): string {
  return Array.from({ length: count }, () => {
    const styles: string[] = [];

    if (dice.chance(0.4)) styles.push(`padding:${String(dice.int(1, 14))}px`);

    if (dice.chance(0.25)) styles.push("border:2px solid #94a3b8");

    if (dice.chance(0.3)) styles.push(`width:${String(dice.int(120, 220))}px`);
    else if (dice.chance(0.2)) styles.push(`max-width:${String(dice.int(120, 220))}px`);

    if (dice.chance(0.2)) styles.push(`min-height:${String(dice.int(30, 70))}px`);

    if (dice.chance(0.2)) styles.push(`margin-${dice.pick(["top", "bottom"])}:7px`);

    if (dice.chance(0.15)) styles.push("box-sizing:border-box");
    const style = styles.length === 0 ? "" : ` style="${styles.join(";")}"`;

    if (depth > 0 && dice.chance(0.35)) {
      const tag = dice.pick(["div", "blockquote", "section"]);

      return `<${tag}${style}>${randomBlocks(dice, dice.int(1, 3), depth - 1, word)}</${tag}>`;
    }

    const tag = dice.pick(["p", "p", "div", "h2", "h3", "h4"]);

    return `<${tag}${style}>${word()}</${tag}>`;
  }).join("");
}

for (const seed of [11, 12, 13])
  test(`random pages keep their boxes and margins, seed ${String(seed)}`, async ({ page }) => {
    const chromium = await twoPages(page);
    const dice = diceOf(seed);

    await inOrder(
      Array.from({ length: 12 }, () => {
        let next = 0;

        return sheet(
          randomBlocks(dice, 4, 2, () => {
            next += 1;

            return "word" + String(next);
          }),
        );
      }),
      async (html) => {
        await drawInChromium(chromium, html);
        await pasteAlone(page, html);
        expect.soft(await compared(chromium, page), html).toEqual([]);
      },
    );
  });

const card = `<div className="w-96 rounded-xl border border-gray-200 bg-white p-6 font-[Arial] shadow-sm"><div className="flex items-center justify-between"><h3 className="text-lg font-semibold text-gray-900">Team plan</h3><span className="rounded-full bg-green-100 px-2 py-1 text-xs font-medium text-green-700">Popular</span></div><p className="mt-2 text-sm text-gray-500">Everything in Starter, with <span className="rounded bg-gray-100 px-1 font-mono text-xs">SSO</span> and audit logs for your whole company.</p><ul className="mt-4 space-y-2 text-sm text-gray-700"><li>Unlimited projects</li><li>Priority support</li></ul><button className="mt-4 w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-md shadow-indigo-500/50 hover:bg-indigo-700">Start trial</button></div>`;

test("a Tailwind card keeps its named colors, corners, shadows and fonts", async ({ page }) => {
  const chromium = await twoPages(page);

  await drawInChromium(
    chromium,
    card.replaceAll("className", "class"),
    await compileTailwind4(card),
  );
  await pasteAlone(page, card, "text/plain");

  expect(await statusOf(page)).toContain("hover:bg-indigo-700");

  const button = page
    .locator(canvasRoot)
    .filter({ hasText: /^Start trial$/ })
    .first();

  await expect(button).toHaveCSS("background-color", /^(?:oklch|color|rgb)\(/);
  expect(await pictureShare(chromium, page)).toBeLessThan(0.03);
});
