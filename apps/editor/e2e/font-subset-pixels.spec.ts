import { basename } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  buildNamedTtf,
  readVariableTtf,
  withCharacters,
} from "../../desktop/src/ttc-test-fixture.ts";
import { neededCharacters } from "../src/font-characters.ts";
import { subsetFont } from "../src/font-subset.ts";
import { readE2eBytes, writeE2eText } from "./collab-fixture.ts";
import { inTurn } from "./in-turn.ts";

// The short run takes a fixed list of texts in fonts of this repository. For a long run, set
// DRAFTROOM_SHAPING_FONTS to paths of fonts with colons between them, DRAFTROOM_SHAPING_TEXTS to
// the number of texts for each font and DRAFTROOM_SHAPING_SEED to another number.
const fontPaths = (process.env["DRAFTROOM_SHAPING_FONTS"] ?? "").split(":").filter(Boolean);

const textsPerFont = Number(process.env["DRAFTROOM_SHAPING_TEXTS"] ?? "60");

const seedStart = Number(process.env["DRAFTROOM_SHAPING_SEED"] ?? "11");

const range = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => String.fromCodePoint(first + index));

/** Characters that a person can type, by script. */
const scripts = [
  [...range(0x41, 0x5a), ...range(0x61, 0x7a), ...range(0xc0, 0x24f), ...range(0x1e00, 0x1eff)],
  [...range(0x370, 0x3ff), ...range(0x1f00, 0x1fff)],
  range(0x400, 0x52f),
  range(0x530, 0x58f),
  range(0x5d0, 0x5ea),
  [...range(0x620, 0x64a), ...range(0x660, 0x6d3)],
  range(0x900, 0x97f),
  range(0x980, 0x9fe),
  range(0xa00, 0xa76),
  range(0xa80, 0xaff),
  range(0xb00, 0xb77),
  range(0xb80, 0xbfa),
  range(0xc00, 0xc7f),
  range(0xc80, 0xcf3),
  range(0xd00, 0xd7f),
  range(0xd80, 0xdf4),
  range(0xe00, 0xe5b),
  range(0xe80, 0xedf),
  range(0xf00, 0xfda),
  range(0x1000, 0x109f),
  [...range(0x10a0, 0x10ff), ...range(0x1c90, 0x1cbf)],
  [...range(0x1100, 0x1112), ...range(0x1161, 0x1175), ...range(0x11a8, 0x11c2)],
  range(0x1780, 0x17f9),
  range(0x1800, 0x18aa),
  [...range(0x3001, 0x3020), ...range(0x3041, 0x30ff), ...range(0xff01, 0xff60)],
  range(0x4e00, 0x4f80),
  range(0xac00, 0xad00),
];

const marks = [...range(0x300, 0x36f), ...range(0x5b0, 0x5c7), ...range(0x64b, 0x65f)];

/** Signs that stand between words, most of which have a mirrored partner. */
const signs = Array.from("()[]{}<>«»‹›≤≥⟨⟩⌈⌋❮❯∈∌≪≫„“”‘’–—…·•-/0123456789½⁄°%");

const features = ["liga", "dlig", "smcp", "c2sc", "ss01", "salt", "frac", "sups", "zero", "onum"];

const styles = [
  "text-transform:uppercase",
  "text-transform:lowercase",
  "text-transform:capitalize",
  "font-variant-caps:small-caps",
  "font-variant-caps:all-small-caps",
  "direction:rtl",
  "direction:rtl;unicode-bidi:bidi-override",
  "writing-mode:vertical-rl",
  "writing-mode:vertical-rl;text-orientation:upright",
  "text-emphasis:filled dot",
  "text-emphasis:open sesame",
  "overflow:hidden;text-overflow:ellipsis;width:160px",
  "display:list-item;list-style:decimal inside",
  "letter-spacing:3px",
];

type Row = { readonly text: string; readonly css: string; readonly note: string };

/** Random whole numbers below a limit, the same ones in every run with one seed. */
function randomNumbers(start: number): (limit: number) => number {
  let seed = start;

  return (limit) => {
    seed = (seed * 48_271) % 2_147_483_647;

    return seed % limit;
  };
}

/** The characters of a list that a font has. A small font has one plain table of them. */
function charactersIn(font: Uint8Array, wanted: readonly string[]): readonly string[] {
  const subset = subsetFont(font, wanted.join(""));

  if (subset === undefined) return [];
  const view = new DataView(subset.buffer);
  const records = Array.from({ length: view.getUint16(4, false) }, (_, index) => 12 + index * 16);
  const record = records.find((at) => view.getUint32(at, false) === 0x636d6170) ?? 0;
  const cmap = view.getUint32(record + 8, false);

  return Array.from({ length: view.getUint32(cmap + 24, false) }, (_, index) =>
    String.fromCodePoint(view.getUint32(cmap + 28 + index * 12, false)),
  );
}

function randomRows(font: Uint8Array, count: number, random: (limit: number) => number) {
  const known = scripts.flatMap((script) => {
    const list = charactersIn(font, script);

    return list.length > 3 ? [list] : [];
  });

  const knownMarks = charactersIn(font, marks);
  const pick = <T>(list: readonly T[]): T | undefined => list[random(Math.max(1, list.length))];

  return Array.from({ length: known.length === 0 ? 0 : count }, (): Row => {
    const script = pick(known) ?? [];
    let text = "";

    for (let index = 0; index < 2 + random(7); index += 1) {
      text += pick(script) ?? "";

      while (random(5) === 0) text += pick(knownMarks) ?? "";

      if (random(4) === 0) text += pick(signs) ?? "";

      if (random(6) === 0) text += " ";
    }

    const css = [
      ...(random(2) === 0 ? [pick(styles)] : []),
      ...(random(3) === 0 ? ['font-feature-settings:"' + (pick(features) ?? "liga") + '"'] : []),
      ...(random(4) === 0 ? ["font-weight:" + String(200 + random(8) * 100)] : []),
    ].join(";");

    return { text, css, note: "" };
  });
}

const fontRule = (family: string, font: Uint8Array) =>
  `@font-face{font-family:"${family}";font-weight:200 900;` +
  `src:url("data:font/ttf;base64,${Buffer.from(font).toString("base64")}")}`;

/**
 * Draw each text with the whole font and with its own subset, and count the pixels that differ.
 * `fallback` must look different from the font, which shows that the font really loaded.
 */
async function differentRows(
  page: Page,
  font: Uint8Array,
  rows: readonly Row[],
  fallback: "monospace" | "serif" = "monospace",
) {
  const wrong: string[] = [];
  let compared = 0;
  let whole = 0;
  const batchSize = 20;

  const starts = Array.from(
    { length: Math.ceil(rows.length / batchSize) },
    (_, i) => i * batchSize,
  );

  await inTurn(starts, async (start) => {
    const batch = rows.slice(start, start + batchSize).flatMap((row) => {
      const subset = subsetFont(font, neededCharacters(row.text));

      if (subset === undefined) whole += 1;

      return subset === undefined ? [] : [{ ...row, subset }];
    });

    if (batch.length === 0) return;

    const counts = await page.evaluate(
      async ({ batch: drawn, rules, generic }) => {
        const width = 900;
        const rowHeight = 220;
        const height = rowHeight * drawn.length;

        const paint = async (kind: keyof typeof rules) => {
          const css = document.createElement("style");
          css.textContent = rules[kind];
          const board = document.createElement("div");
          board.append(css);

          for (const [index, row] of drawn.entries()) {
            const line = document.createElement("div");
            const family = kind === "subset" ? "part" + String(index) : kind;
            line.setAttribute(
              "style",
              `position:absolute;left:20px;top:${String(index * rowHeight)}px;height:200px;max-width:860px;` +
                `overflow:hidden;font:60px/90px "${family}",${generic};white-space:nowrap;` +
                `text-rendering:geometricPrecision;${row.css}`,
            );
            line.textContent = row.text;
            board.append(line);
          }

          const body = new XMLSerializer().serializeToString(board);
          const image = new Image();

          image.src =
            "data:image/svg+xml;charset=utf-8," +
            encodeURIComponent(
              `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}"><foreignObject width="100%" height="100%">${body}</foreignObject></svg>`,
            );
          await image.decode();
          const canvas = new OffscreenCanvas(width, height);
          const context = canvas.getContext("2d", { willReadFrequently: true });

          if (context === null) throw new Error("Canvas unavailable");
          context.drawImage(image, 0, 0);

          return context;
        };

        const [first, second, missing] = await Promise.all([
          paint("whole"),
          paint("subset"),
          paint("none"),
        ]);

        const difference = (index: number, one: typeof first, other: typeof first) => {
          const a = one.getImageData(0, index * rowHeight, width, rowHeight).data;
          const b = other.getImageData(0, index * rowHeight, width, rowHeight).data;
          let changed = 0;

          for (let at = 3; at < a.length; at += 4)
            if (Math.abs((a[at] ?? 0) - (b[at] ?? 0)) > 32) changed += 1;

          return changed;
        };

        return drawn.map((_, index) => ({
          changed: difference(index, first, second),
          visible: difference(index, first, missing),
        }));
      },
      {
        batch: batch.map(({ text, css }) => ({ text, css })),
        generic: fallback,
        rules: {
          whole: fontRule("whole", font),
          subset: batch
            .map((row, index) => fontRule("part" + String(index), row.subset))
            .join("\n"),
          none: "",
        },
      },
    );

    compared += counts.length;

    // Without this, two fonts that did not load would look the same.
    expect(counts.some(({ visible }) => visible > 50)).toBe(true);

    for (const [index, { changed }] of counts.entries()) {
      const row = batch[index];

      if (changed > 0 && row !== undefined)
        wrong.push(
          [
            row.note,
            row.text,
            Array.from(row.text, (letter) => letter.codePointAt(0)?.toString(16)).join(" "),
            row.css,
            String(changed) + " pixels",
          ].join(" | "),
        );
    }
  });

  return { wrong, compared, whole };
}

/** Texts whose glyphs come from characters that nobody wrote. */
const knownCases: readonly Row[] = [
  { note: "mirrored signs", text: "בית › מוצרים « ≥ ⟨", css: "direction:rtl" },
  { note: "mirrored brackets", text: "「⦅❮∈⌈", css: "direction:rtl;unicode-bidi:bidi-override" },
  { note: "title case", text: "ǆ ǉ ǌ ǳ ᾳ", css: "text-transform:capitalize" },
  { note: "final sigma", text: "ΟΔΟΣ ΣΑΣ", css: "text-transform:lowercase" },
  { note: "Bengali ya with a dot", text: "\u09af\u09bc", css: "" },
  { note: "old Thai marks", text: "ป่ ป้ ปิ่ กิ่ ปิ ก่ ญุ ฐุ", css: "" },
  {
    note: "accents in any combination",
    text: "a\u0323\u0302 a\u0302\u0323\u0301 e\u0301",
    css: "",
  },
  { note: "vertical signs", text: "「日」。（一）—：", css: "writing-mode:vertical-rl" },
  { note: "marks without a letter", text: " \u0301 \u093f \u0e31", css: "" },
  { note: "emphasis marks", text: "Hafen", css: "text-emphasis:open sesame" },
  { note: "spaces and hyphens", text: "a\u2003b\u2009c\u2011d\u202fe", css: "" },
  { note: "joined Hangul", text: "\u1112\u1161\u11ab\u1100\u1173\u11af", css: "" },
];

/** The fonts of a short run. */
async function repositoryFonts() {
  // No font of this repository has most scripts, so borrowed shapes stand in for their letters.
  const every = withCharacters(await buildNamedTtf("Repo Every"), [
    ...scripts.flat(),
    ...marks,
    ...signs,
    ...range(0x20, 0x7e),
    ...range(0x2000, 0x2bff),
    ...range(0xf700, 0xf71a),
    ...range(0xfb1d, 0xfdff),
    ...range(0xfe10, 0xfefc),
  ]);

  return { every, serif: await readVariableTtf() };
}

test.describe.configure({ mode: "parallel" });

if (fontPaths.length === 0) {
  test("subsets draw texts of many scripts exactly like the whole font", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("about:blank");
    const { every, serif } = await repositoryFonts();
    const random = randomNumbers(seedStart);
    const rows = [...knownCases, ...randomRows(every, textsPerFont, random)];
    const first = await differentRows(page, every, rows);
    const second = await differentRows(page, serif, randomRows(serif, textsPerFont, random));
    expect(first.wrong).toEqual([]);
    expect(second.wrong).toEqual([]);
    // Only text with Arabic needs this font whole, because it has no rules for joining letters.
    expect(first.compared).toBeGreaterThan(rows.length * 0.8);
    expect(second.compared).toBe(textsPerFont);
  });
}

for (const path of fontPaths) {
  test("a subset draws random texts like " + path, async ({ page }, info) => {
    test.setTimeout(900_000);
    await page.goto("about:blank");
    const font = await readE2eBytes(path);
    const random = randomNumbers(seedStart + info.title.length * 7919);

    const { wrong, compared, whole } = await differentRows(
      page,
      font,
      randomRows(font, textsPerFont, random),
      // A monospaced font can itself be the fallback of this computer.
      /mono/iu.test(basename(path)) ? "serif" : "monospace",
    );

    await writeE2eText(
      info.outputPath("result.json"),
      JSON.stringify({ font: basename(path), compared, whole, wrong }),
    );
    expect(wrong).toEqual([]);
  });
}
