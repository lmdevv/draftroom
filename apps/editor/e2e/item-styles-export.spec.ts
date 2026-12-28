import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { fromSheet, type Layer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { comparePixels, differentShare } from "./compare-pixels.ts";
import { codeBoardFile } from "./copied-code-boards.ts";
import { copyBoard, expectCanvasParity } from "./copied-code-render.ts";
import { packed, stackItems, stackLayer } from "./overlap-fixture.ts";
import { renderPdfPagePng } from "./pdf-verify.ts";
import { openHtml } from "./placement-fixture.ts";
import { openDesign } from "./theme-tab-fixture.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const red = "background:#ef4444";

const blue = "background:#3b82f6";

const box = (css: string, content = "") =>
  `<div style="width:80px;height:50px;flex-shrink:0;${css}">${content}</div>`;

const row = (css: string, content: string) =>
  `<div style="display:flex;align-items:flex-start;gap:10px;width:260px;height:120px;padding:10px;background:#e0e7ff;${css}">${content}</div>`;

/** Rows whose children overlap, so that only the right order paints the right picture. */
const overlaps = [
  // A z-index of zero lies above a later sibling without one in CSS, but not on the canvas.
  row("", box(`z-index:0;${red}`) + box(`margin-left:-50px;margin-top:10px;${blue}`)),
  row("", box(`z-index:5;${red}`) + box(`margin-left:-50px;margin-top:10px;z-index:2;${blue}`)),
  // A negative z-index stays in front of the parent.
  row("", box(red) + box(`margin-left:-50px;margin-top:10px;z-index:-1;${blue}`)),
  row(
    "",
    box(
      "display:flex;width:200px;height:90px;background:#86efac",
      box(`z-index:-1;margin-left:20px;${blue}`),
    ) + box(`margin-left:-150px;margin-top:20px;${red}`),
  ),
  // A z-index counts among siblings only.
  row(
    "",
    box("display:flex;width:200px;height:90px;background:#86efac", box(`z-index:9;${blue}`)) +
      box(`margin-left:-190px;margin-top:20px;${red}`),
  ),
  row("", box(`order:1;${red}`) + box(`margin-right:-50px;margin-top:10px;${blue}`)),
  row("", box(red) + box(`translate:-60px 12px;${blue}`)),
];

/** Rows whose children get their size or place from placement styles. */
const sizes = [
  row(
    "",
    `<div style="width:80px;aspect-ratio:2 / 1;flex-shrink:0;${red}"></div><div style="height:60px;aspect-ratio:3 / 2;flex-shrink:0;${blue}"></div>`,
  ),
  row("align-items:stretch", `<div style="width:80px;aspect-ratio:2 / 1;${red}"></div>`),
  row("", box(`flex:1 1 0px;${red}`) + box(`flex:2 1 0px;margin:12px 5% 0 1em;${blue}`)),
  // Padding sets a floor under the size, also where the border is on a box of its own.
  row(
    "",
    box(
      "display:flex;flex:2 1 0px;padding:14px;outline:3px solid #0f172a;background:#fde68a",
      box(`width:20px;height:20px;${red}`),
    ) + box(`flex:3 1 0px;${blue}`),
  ),
  row(
    "",
    box(
      "display:flex;flex-basis:10px;padding:14px;border:3px solid #0f172a;background:#fde68a",
      box(`width:20px;height:20px;${red}`),
    ) + box(`max-width:10%;${blue}`),
  ),
  row("perspective:300px", box(`transform:translate3d(10px, 5px, 90px);${red}`) + box(blue)),
  row(
    "perspective:300px;border:4px solid #0f172a",
    box(`transform:translate3d(10px, 5px, 90px);${red}`),
  ),
  row("", box(`transform:rotate(30deg) translate(20px, 10px);${red}`)),
  `<div style="position:relative;width:260px;height:120px;background:#dcfce7">
    <div style="position:absolute;left:10px;top:10px;width:80px;height:50px;margin:5% 0 0 10%;translate:20% 10px;z-index:2;${red}"></div>
    <div style="position:absolute;left:60px;top:30px;width:30px;height:40px;min-width:40%;${blue}"></div>
  </div>`,
];

const boardOf = (rows: readonly string[]) =>
  `<div layer-name="Board" style="position:relative;width:836px;height:${String(Math.ceil(rows.length / 3) * 140 + 10)}px;background:#ffffff">${rows
    .map(
      (html, index) =>
        `<div style="position:absolute;left:${String((index % 3) * 275 + 10)}px;top:${String(Math.floor(index / 3) * 140 + 10)}px;width:260px;height:120px">${html}</div>`,
    )
    .join("")}</div>`;

async function save(page: Page, action: string, path: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();
  await (await pending).saveAs(path);

  return path;
}

const openRows = (rows: readonly string[]) => (page: Page) =>
  openHtml(page, boardOf(rows), "Board");

const openStacks = (page: Page) => openDesign(page, codeBoardFile("OverlapPanels"));

const fixed = { mode: "fixed", min: null, max: null } as const;

const avatars = stackLayer(
  "board",
  { x: 40, y: 40 },
  { ...packed, direction: "row", gap: -14, align: "center" },
  { name: "Avatars", width: 238, height: 68, widthSizing: fixed, heightSizing: fixed },
);

const faces = stackItems("board", 6, { width: 48, height: 48 }).map(
  ({ border: _border, ...item }): Layer => Object.assign(item, { kind: "Ellipse" as const }),
);

const openAvatars = (page: Page) =>
  openDesign(
    page,
    fromSheet({
      version: 1,
      name: "Avatars",
      layers: [avatars, ...faces],
    }),
  );

type Compare = typeof comparePixels;

/** Chromium smooths a circle a little differently in every surface, also where nothing overlaps. */
const compareRound: Compare = async (page, expected, actual) => {
  expect(await differentShare(page, expected, actual)).toBeLessThan(0.0005);
};

for (const [title, name, open, compare] of [
  ["overlaps", "Board", openRows(overlaps), comparePixels],
  ["sizes", "Board", openRows(sizes), comparePixels],
  ["stacks with a gap below zero", "OverlapPanels", openStacks, comparePixels],
  ["overlapping avatars", "Avatars", openAvatars, compareRound],
] as const)
  test(`every export of ${title} looks like the canvas`, async ({
    page,
    browser,
    context,
  }, info) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await open(page);
    const board = page.locator(`.camera [data-name="${name}"]`);
    const id = await board.getAttribute("data-id");

    if (id === null) throw new Error("Missing board");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.mouse.move(2, 2);
    const canvas = await board.screenshot({ path: info.outputPath("canvas.png") });
    const width = canvas.readUInt32BE(16);
    const height = canvas.readUInt32BE(20);

    await button(page, name).click();
    const format = field(page, "Export format");
    await format.selectOption("png");
    await field(page, "Export scale").selectOption("1");
    const png = await save(page, "Download PNG", info.outputPath("board.png"));
    await format.selectOption("svg");
    const svg = await save(page, "Download SVG", info.outputPath("board.svg"));
    const html = await save(page, "Export HTML", info.outputPath("board.html"));
    await format.selectOption("pdf");
    const pdf = await save(page, "Download PDF", info.outputPath("board.pdf"));

    await test.step("PNG", async () => {
      await compare(page, canvas, await readFile(png), width, height);
    });

    const offline = await browser.newPage({
      offline: true,
      javaScriptEnabled: false,
      viewport: { width: 900, height: 600 },
    });

    try {
      await test.step("SVG", async () => {
        await offline.goto(pathToFileURL(svg).href);
        const shot = await offline.locator("svg").first().screenshot();
        await compare(page, canvas, shot, width, height);
      });

      await test.step("HTML", async () => {
        await offline.goto(pathToFileURL(html).href);
        const shot = await offline.locator(`[layer-name="${name}"]`).screenshot();
        await compare(page, canvas, shot, width, height);
      });
    } finally {
      await offline.close();
    }

    await test.step("PDF", async () => {
      const printed = await readFile(renderPdfPagePng(pdf, 1, info.outputPath("board-pdf"), 96));
      expect(await differentShare(page, canvas, printed)).toBeLessThan(0.004);
    });

    await test.step("React and Tailwind", async () => {
      const copied = await copyBoard(page, name);
      await expectCanvasParity({ page, browser, info }, { id, name }, copied);
    });
  });

for (const css of ["margin-left:20px", "z-index:2", "translate:10px 0", "order:1"])
  test(`${css} leaves the shapes of an SVG native`, async ({ page }, info) => {
    await page.goto("/");
    await openHtml(
      page,
      `<div layer-name="Board" style="position:relative;width:300px;height:160px;background:#eeeeff"><div style="position:absolute;left:10px;top:10px;width:80px;height:50px;${red};${css}"></div><div style="position:absolute;left:30px;top:40px;width:200px;height:30px;${blue}"></div></div>`,
      "Board",
    );
    await button(page, "Board").click();
    await field(page, "Export format").selectOption("svg");
    const path = await save(page, "Download SVG", info.outputPath("native.svg"));
    const source = await readFile(path, "utf8");
    expect(source).not.toContain("<foreignObject");
    const isRedFirst = source.search(/#ef4444/i) < source.search(/#3b82f6/i);
    expect(isRedFirst).toBe(css !== "z-index:2");
  });

test("placement styles of the exported layer itself do not change its size", async ({
  page,
  browser,
}, info) => {
  await page.goto("/");
  await openHtml(
    page,
    `<div layer-name="Stage" style="position:relative;width:900px;height:400px;background:#ffffff"><div layer-name="Card" style="position:absolute;left:40px;top:40px;width:500px;height:200px;min-width:90%;margin:30px 0 0 40px;translate:20px 10px;background:#eeeeff"></div></div>`,
    "Stage",
  );
  await expect(page.locator('.camera [data-name="Card"]')).toHaveCSS("width", "810px");

  const pasted = `<div layer-name="Card" style="width:500px;height:200px;min-width:90%;margin:30px 0 0 40px;translate:20px 10px;background:#eeeeff"></div>`;
  await openHtml(page, pasted, "Card");
  await expect(page.locator('.camera [data-name="Card"]')).toHaveCSS("width", "500px");
  await button(page, "Card").click();
  await field(page, "Export format").selectOption("svg");
  const html = await save(page, "Export HTML", info.outputPath("card.html"));
  const view = await browser.newPage({ offline: true, viewport: { width: 900, height: 600 } });

  try {
    await view.goto(pathToFileURL(html).href);
    await expect(view.locator('[layer-name="Card"]')).toHaveCSS("width", "500px");
  } finally {
    await view.close();
  }
});
