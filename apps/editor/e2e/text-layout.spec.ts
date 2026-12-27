import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import {
  LayerId,
  newLayer,
  typographyOf,
  type Layer,
  type Sheet,
  type Typography,
} from "@draftroom/core";
import { comparePixels } from "./compare-pixels.ts";
import { button, enable, invoke } from "./mcp-client.ts";
import { extractPdfText, renderPdfPagePng } from "./pdf-verify.ts";

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const layer = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

const panel = (page: Page) => page.getByRole("region", { name: "Formatting" });

const choice = (page: Page, group: string, name: string) =>
  page.getByRole("group", { name: group, exact: true }).getByRole("button", { name, exact: true });

const board = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 420, height: 300 }),
  name: "Card",
  fill: "#fffaf0",
};

const passage =
  "Slow ferries carry the morning letters between two quiet harbours before breakfast";

const base = newLayer(
  LayerId.make("note"),
  "Text",
  { x: 40, y: 30, width: 250, height: 220 },
  board.id,
);

const type: Typography = { ...typographyOf(base), weight: 400, lineHeight: "1.5" };

const note: Layer = {
  ...base,
  name: "Note",
  text: passage,
  bold: false,
  fontSize: 20,
  fill: "#1c2b33",
  typography: type,
};

async function open(page: Page, layers: readonly Layer[]) {
  const sheet: Sheet = { version: 1, name: "Harbour", layers };
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "harbour.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(layer(page, "Card")).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => true));
}

type Line = { readonly text: string; readonly x: number; readonly y: number };

/** Words of each drawn line, and where the line starts within the artboard. */
function linesIn(page: Page, text: string, artboard: string): Promise<readonly Line[]> {
  return page.evaluate(
    ([textPath, rootPath]) => {
      const node = document.querySelector(textPath);
      const root = document.querySelector(rootPath);

      if (node === null || root === null) throw new Error("Missing text");
      const origin = root.getBoundingClientRect();
      const lines: { text: string; x: number; y: number }[] = [];
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const range = document.createRange();

      while (walker.nextNode()) {
        const { currentNode: run } = walker;
        const content = run.textContent ?? "";

        for (let at = 0; at < content.length; at += 1) {
          range.setStart(run, at);
          range.setEnd(run, at + 1);
          const rect = range.getClientRects()[0];

          if (rect === undefined || rect.width === 0) continue;
          const y = Math.round((rect.top - origin.top) * 10) / 10;
          const line = lines.at(-1);

          if (line?.y === y) line.text += content[at] ?? "";
          else
            lines.push({
              text: content[at] ?? "",
              x: Math.round((rect.left - origin.left) * 10) / 10,
              y,
            });
        }
      }

      return lines.map((line) => ({ x: line.x, y: line.y, text: line.text.trim() }));
    },
    [text, artboard] as const,
  );
}

const canvasLines = (page: Page) => linesIn(page, '[data-name="Note"] .copy', '[data-name="Card"]');

const texts = (lines: readonly Line[]) => lines.map((line) => line.text);

/** Screenshot of the artboard with nothing selected. */
async function stage(page: Page) {
  // Escape closes an open panel, then selects the parent, then clears the selection.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(field(page, "Layer name")).toHaveCount(0, { timeout: 200 });
  }).toPass();
  await page.mouse.move(2, 2);

  return layer(page, "Card").screenshot({ path: test.info().outputPath("canvas.png") });
}

async function save(page: Page, action: string, filename: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();
  const path = test.info().outputPath(filename);
  await (await pending).saveAs(path);

  return path;
}

async function openPanel(page: Page) {
  await button(page, "Note").click();
  await button(page, "Text settings").click();
  await expect(panel(page)).toBeVisible();
}

const wrap = (page: Page) => panel(page).getByLabel("Wrap", { exact: true });

const height = 220;

const lineBox = 30;

/** Difference between the longest and shortest line, in characters. */
function unevenness(lines: readonly Line[]) {
  const lengths = lines.map((line) => line.text.length);

  return Math.max(...lengths) - Math.min(...lengths);
}

const lastWords = (lines: readonly Line[]) => lines.at(-1)?.text.split(" ").length;

/** Settings, the action that sets each one, and what it does to the default lines. */
const settings: readonly {
  readonly name: string;
  readonly act: (page: Page) => Promise<void>;
  readonly check: (page: Page, normal: readonly Line[]) => Promise<void>;
}[] = [
  {
    name: "Wrap None",
    act: async (page) => {
      await wrap(page).selectOption("none");
    },
    check: (page) => expect.poll(async () => texts(await canvasLines(page))).toEqual([passage]),
  },
  {
    name: "Wrap Balance",
    act: async (page) => {
      await wrap(page).selectOption("balance");
    },
    check: async (page, normal) => {
      await expect.poll(async () => texts(await canvasLines(page))).not.toEqual(texts(normal));
      const lines = await canvasLines(page);
      expect(lines).toHaveLength(normal.length);
      expect(unevenness(lines)).toBeLessThan(unevenness(normal));
    },
  },
  {
    name: "Wrap Pretty",
    act: async (page) => {
      await wrap(page).selectOption("pretty");
    },
    check: async (page, normal) => {
      expect(lastWords(normal)).toBe(1);
      await expect.poll(async () => lastWords(await canvasLines(page))).toBeGreaterThan(1);
    },
  },
  {
    name: "Middle",
    act: (page) => choice(page, "Vertical alignment", "Middle").click(),
    check: (page, normal) => {
      const offset = (height - normal.length * lineBox) / 2;

      return expect
        .poll(() => canvasLines(page))
        .toEqual(normal.map(({ text, x, y }) => ({ text, x, y: y + offset })));
    },
  },
  {
    name: "Bottom",
    act: (page) => choice(page, "Vertical alignment", "Bottom").click(),
    check: (page, normal) => {
      const offset = height - normal.length * lineBox;

      return expect
        .poll(() => canvasLines(page))
        .toEqual(normal.map(({ text, x, y }) => ({ text, x, y: y + offset })));
    },
  },
  {
    name: "Uppercase",
    act: (page) => choice(page, "Case", "Uppercase").click(),
    check: (page) =>
      expect(layer(page, "Note").locator(".copy")).toHaveCSS("text-transform", "uppercase"),
  },
  {
    name: "Title case",
    act: (page) => choice(page, "Case", "Title case").click(),
    check: (page) =>
      expect(layer(page, "Note").locator(".copy")).toHaveCSS("text-transform", "capitalize"),
  },
  {
    name: "Align Right",
    act: (page) => choice(page, "Alignment", "Right").click(),
    check: (page, normal) =>
      expect
        .poll(async () => (await canvasLines(page)).at(-1)?.x)
        .toBeGreaterThan((normal.at(-1)?.x ?? 0) + 100),
  },
  {
    name: "Truncation Clamp",
    act: async (page) => {
      await panel(page).getByLabel("Truncation", { exact: true }).selectOption("clamp");
    },
    check: async (page) => {
      await expect(panel(page).getByLabel("Max lines", { exact: true })).toHaveValue("2");
      await expect(layer(page, "Note").locator(".copy")).toHaveCSS("height", "60px");
    },
  },
];

for (const { name, act, check } of settings)
  test(name + " changes the canvas, undoes in one step and survives a reload", async ({ page }) => {
    await open(page, [board, note]);
    const normal = await canvasLines(page);
    const plain = await layer(page, "Card").screenshot();
    await openPanel(page);
    await act(page);
    await check(page, normal);
    await button(page, "Undo").click();
    await expect.poll(() => canvasLines(page)).toEqual(normal);
    await button(page, "Redo").click();
    await check(page, normal);
    const changed = await stage(page);
    expect(changed.equals(plain)).toBe(false);
    await page.reload();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await expect(layer(page, "Card")).toBeVisible();
    await comparePixels(page, changed, await stage(page), 420, 300);
  });

test("Keep words leaves a long word whole, and lone words break only without it", async ({
  page,
}) => {
  const word = "Donaudampfschifffahrtsgesellschaft";
  await open(page, [board, { ...note, width: 180, text: "Tickets: " + word }]);
  expect(texts(await canvasLines(page))).not.toContain(word);
  await openPanel(page);
  await choice(page, "Keep words", "On").click();
  await expect.poll(async () => texts(await canvasLines(page))).toEqual(["Tickets:", word]);
  await choice(page, "Keep words", "Off").click();
  await expect.poll(async () => texts(await canvasLines(page))).not.toContain(word);
});

test("the Formatting panel previews the layer, closes with Escape and returns focus", async ({
  page,
}, info) => {
  await open(page, [board, note]);
  await openPanel(page);
  const preview = panel(page).locator(".formatting-preview .copy");
  await choice(page, "Case", "Uppercase").click();
  await choice(page, "Alignment", "Center").click();
  await wrap(page).selectOption("balance");
  await expect(preview).toHaveCSS("text-transform", "uppercase");
  await expect(preview).toHaveCSS("text-align", "center");
  await expect(preview).toHaveCSS("text-wrap-style", "balance");
  await page.screenshot({ path: info.outputPath("formatting-panel.png") });
  await wrap(page).press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(button(page, "Text settings")).toBeFocused();
  await expect(field(page, "Layer name")).toHaveValue("Note");
});

test("an empty line height is automatic, follows the size and shows its value in grey", async ({
  page,
}, info) => {
  await open(page, [board, note]);
  const copy = layer(page, "Note").locator(".copy");
  await button(page, "Note").click();
  const input = field(page, "Line height");
  await expect(input).toHaveValue("1.5");
  await expect(copy).toHaveCSS("line-height", "30px");
  await input.fill("");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(input).toHaveAttribute("placeholder", "24");
  await expect(copy).toHaveCSS("line-height", "24px");
  await page.screenshot({ path: info.outputPath("automatic-line-height.png") });
  await field(page, "fontSize").fill("32");
  await field(page, "fontSize").press("Enter");
  await expect(input).toHaveAttribute("placeholder", "40");
  await expect(copy).toHaveCSS("line-height", "40px");
  await page.reload();
  await expect(copy).toHaveCSS("line-height", "40px");
  await button(page, "Note").click();
  await expect(input).toHaveValue("");
  await input.fill("44px");
  await input.press("Enter");
  await expect(copy).toHaveCSS("line-height", "44px");
  await button(page, "Undo").click();
  await expect(copy).toHaveCSS("line-height", "40px");
});

test("placeholder text fills the box without running past it, in one undo step", async ({
  page,
}) => {
  await open(page, [board, note]);
  await button(page, "Note").click();
  await button(page, "Fill with placeholder text").click();
  await expect(field(page, "Text content")).not.toHaveValue(passage);
  const lines = await canvasLines(page);
  // Seven 30 px lines fit in 220 px.
  expect(lines).toHaveLength(7);
  await button(page, "Undo").click();
  await expect(field(page, "Text content")).toHaveValue(passage);
});

const mixed: Layer = {
  ...note,
  textWrap: "balance",
  keepWords: true,
  verticalAlign: "bottom",
  typography: { ...type, lineHeight: "auto", transform: "uppercase", align: "center" },
};

test("HTML, PNG, SVG and PDF exports keep every setting, and the HTML opens unchanged", async ({
  page,
  browser,
}, info) => {
  await open(page, [board, mixed]);
  const lines = await canvasLines(page);
  // Compare with the plain layer, so the settings themselves are known to matter.
  expect(lines.at(-1)?.y).toBeGreaterThan(height - 10);
  const canvas = await stage(page);
  const compare = (image: Buffer) => comparePixels(page, canvas, image, 420, 300);
  await button(page, "Card").click();
  const html = await save(page, "Export HTML", "card.html");
  await field(page, "Export scale").selectOption("1");
  await compare(await readFile(await save(page, "Download PNG", "card.png")));
  await field(page, "Export format").selectOption("svg");
  const svg = await save(page, "Download SVG", "card.svg");
  await field(page, "Export format").selectOption("pdf");
  const pdf = await save(page, "Download PDF", "card.pdf");
  expect(extractPdfText(pdf).replaceAll(/\s+/g, " ").toLowerCase()).toContain(
    passage.toLowerCase(),
  );
  const offline = await browser.newPage({ offline: true });

  try {
    await offline.goto(pathToFileURL(html).href);
    await offline.evaluate(() => document.fonts.ready.then(() => true));
    expect(await linesIn(offline, '[layer-name="Note"]', "main")).toEqual(lines);
    await compare(await offline.locator("main").screenshot());
    await offline.goto(pathToFileURL(svg).href);
    await compare(await offline.locator("svg").first().screenshot());
    const printed = await readFile(renderPdfPagePng(pdf, 1, info.outputPath("card-pdf"), 96));
    const drawn = await inkRows(page, canvas);
    const rows = await inkRows(page, printed);
    expect(rows).toHaveLength(drawn.length);

    // Printing converts pixels to points, which rounds each line's position.
    for (const [index, row] of rows.entries())
      expect(Math.abs(row - (drawn[index] ?? 0))).toBeLessThanOrEqual(2);
  } finally {
    await offline.close();
  }

  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(html);
  await expect(layer(page, "Note")).toBeVisible();
  await expect.poll(() => canvasLines(page)).toEqual(lines);
  await openPanel(page);
  await expect(wrap(page)).toHaveValue("balance");
  await expect(choice(page, "Keep words", "On")).toHaveAttribute("aria-pressed", "true");
  await expect(choice(page, "Vertical alignment", "Bottom")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(field(page, "Line height")).toHaveValue("");
});

/** Count bands of dark rows, one per line of text, and where they start. */
async function inkRows(page: Page, image: Buffer) {
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = "data:image/png;base64," + data;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");

    if (!ctx) throw new Error("Missing canvas");
    ctx.drawImage(img, 0, 0);
    const { data: pixels } = ctx.getImageData(0, 0, img.width, img.height);

    const dark = Array.from({ length: img.height }, (_, y) =>
      Array.from({ length: img.width }, (_x, x) => pixels[(y * img.width + x) * 4] ?? 255).some(
        (red) => red < 120,
      ),
    );

    return dark.flatMap((ink, y) => (ink && dark[y - 1] !== true ? [y] : []));
  }, image.toString("base64"));
}

const wrapped = (layout: Partial<Layer>, change: Partial<Typography> = {}): Layer => ({
  ...note,
  ...layout,
  typography: { ...type, ...change },
});

const long = passage + ". " + passage + ". " + passage + ". " + passage + ".";

const broken = "Tickets for the Donaudampfschifffahrtsgesellschaftskapitän\n\nare at the desk ";

const layouts: readonly (readonly [string, Layer])[] = [
  ["defaults", note],
  ["no wrapping, centered", wrapped({ textWrap: "none" }, { align: "center" })],
  [
    "no wrapping, right and bottom",
    wrapped({ textWrap: "none", verticalAlign: "bottom", text: broken }, { align: "right" }),
  ],
  ["pretty, middle", wrapped({ textWrap: "pretty", verticalAlign: "middle" })],
  [
    "balance, centered and bottom",
    wrapped({ textWrap: "balance", verticalAlign: "bottom" }, { align: "center" }),
  ],
  ["justified", wrapped({ text: long.slice(0, 200) }, { align: "justify" })],
  ["whole words", wrapped({ keepWords: true, text: broken, width: 180 })],
  ["broken words", wrapped({ text: broken, width: 180, verticalAlign: "middle" })],
  [
    "automatic line height and title case",
    wrapped(
      { verticalAlign: "bottom" },
      { lineHeight: "auto", transform: "capitalize", letterSpacing: "4%" },
    ),
  ],
  ["text taller than a middle box", wrapped({ text: long, height: 90, verticalAlign: "middle" })],
  ["text taller than a bottom box", wrapped({ text: long, height: 90, verticalAlign: "bottom" })],
  [
    "formatted words, balanced",
    wrapped({
      textWrap: "balance",
      verticalAlign: "middle",
      runs: [{ start: 23, end: 38, weight: 800, italic: true, color: "#b3402a" }],
    }),
  ],
];

async function cropped(
  page: Page,
  image: Buffer,
  area: { x: number; y: number; width: number; height: number },
) {
  const url = await page.evaluate(
    async ({ data, box }) => {
      const img = new Image();
      img.src = "data:image/png;base64," + data;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = box.width;
      canvas.height = box.height;
      canvas.getContext("2d")?.drawImage(img, -box.x, -box.y);

      return canvas.toDataURL("image/png");
    },
    { data: image.toString("base64"), box: area },
  );

  return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
}

/** The selection frame and toolbar lie over the text being edited. */
async function editing(page: Page) {
  await page.addStyleTag({
    content: ".bounds, .selection-overlay, .range-toolbar { opacity: 0 !important }",
  });

  return layer(page, "Card").screenshot({ path: test.info().outputPath("editing.png") });
}

for (const [name, subject] of layouts)
  test("the inline editor draws the canvas pixels: " + name, async ({ page }) => {
    await open(page, [board, subject]);
    const before = await stage(page);
    await button(page, "Note").click();
    await page.keyboard.press("Enter");
    const input = field(page, "Edit on canvas");
    await expect(input).toBeFocused();
    await page.keyboard.press("Control+End");

    const during = await editing(page);

    await comparePixels(page, before, during, 420, 300);
    expect(await input.evaluate((node) => [node.scrollTop, node.scrollLeft])).toEqual([0, 0]);

    // Typing keeps both layouts together too.
    await page.keyboard.type("and more letters");

    const typed = await editing(page);

    await page.keyboard.press("Escape");
    await expect(input).toHaveCount(0);
    await comparePixels(page, typed, await stage(page), 420, 300);
  });

// While editing, truncated text shows in full. The part that the canvas shows must not move.
for (const [name, subject, visible] of [
  ["ellipsis", wrapped({ textWrap: "balance" }, { overflow: "ellipsis" }), [200, 34]],
  [
    "ellipsis at the bottom",
    wrapped({ verticalAlign: "bottom" }, { overflow: "ellipsis" }),
    [200, 300],
  ],
  ["clamp", wrapped({ text: long }, { overflow: "clamp", lines: 3 }), [420, 90]],
  ["clip", wrapped({ text: long, height: 100 }, { overflow: "clip" }), [420, 130]],
] as const)
  test(
    "the inline editor keeps the visible part of truncated text in place: " + name,
    async ({ page }) => {
      await open(page, [board, subject]);
      const before = await stage(page);
      await button(page, "Note").click();
      await page.keyboard.press("Enter");
      await expect(field(page, "Edit on canvas")).toBeFocused();
      await page.keyboard.press("Control+End");
      const during = await editing(page);
      const [width, bottom] = visible;
      const crop = { x: 0, y: 0, width, height: bottom };
      await comparePixels(
        page,
        await cropped(page, before, crop),
        await cropped(page, during, crop),
        width,
        bottom,
      );
    },
  );

test("agents read and update text layout, and copied styles carry it", async ({ page }) => {
  const plain = { ...note, id: LayerId.make("plain"), name: "Plain", y: 262, height: 30 };
  await open(page, [board, note, plain]);
  const { client } = await enable(page, true);

  try {
    await invoke(client, "update_styles", {
      updates: [
        {
          nodeIds: [note.id],
          styles: {
            textWrap: "balance",
            wordBreak: "keep-all",
            verticalAlign: "bottom",
            lineHeight: "normal",
          },
        },
      ],
    });
    await openPanel(page);
    await expect(wrap(page)).toHaveValue("balance");
    await expect(choice(page, "Vertical alignment", "Bottom")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(choice(page, "Keep words", "On")).toHaveAttribute("aria-pressed", "true");
    await expect(field(page, "Line height")).toHaveValue("");
    expect(await invoke(client, "get_computed_styles", { nodeIds: [note.id] })).toMatchObject({
      nodes: [
        {
          styles: {
            textWrap: "balance",
            wordBreak: "keep-all",
            alignContent: "safe end",
            lineHeight: "24px",
          },
        },
      ],
    });
  } finally {
    await client.close();
  }

  await button(page, "Copy styles").click();
  await expect(page.locator("output.status")).toHaveText("Copied styles");
  await button(page, "Plain").click();
  await button(page, "Paste styles").click();
  const copy = layer(page, "Plain").locator(".copy");
  await expect(copy).toHaveCSS("text-wrap-style", "balance");
  await expect(copy).toHaveCSS("word-break", "keep-all");
  await expect(copy).toHaveCSS("line-height", "24px");
  await expect(layer(page, "Plain")).toHaveCSS("align-content", "safe end");
});
