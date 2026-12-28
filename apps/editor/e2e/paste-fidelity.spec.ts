import { expect, test, type Page } from "@playwright/test";
import { differentShare } from "./compare-pixels.ts";
import { inOrder } from "./mcp-client.ts";
import { savedText } from "./menu.ts";
import {
  drawInChromium,
  layerCount,
  pasteAlone,
  readWords,
  statusOf,
  wordDifferences,
} from "./paste-fixture.ts";
import { diceOf } from "./placement-cases.ts";
import { compileTailwind4 } from "./tailwind-helper.ts";

const font = "font:16px/24px Arial,sans-serif;color:#111827";

const sheet = (width: number, inner: string, extra = "") =>
  `<div style="width:${String(width)}px;padding:16px;background:#ffffff;${font};${extra}">${inner}</div>`;

const badge = (text: string, extra = "") =>
  `<span style="padding:2px 8px;background:#dbeafe;border-radius:6px;${extra}">${text}</span>`;

const canvasRoot = ".camera [data-id]";

test.describe.configure({ mode: "parallel" });

async function twoPages(page: Page) {
  await page.setViewportSize({ width: 1800, height: 1400 });
  await page.goto("/");
  const chromium = await page.context().newPage();
  await chromium.setViewportSize({ width: 1800, height: 1400 });
  await page.bringToFront();

  return chromium;
}

const unsupported = [
  '<label>pass1 <input type="password"></label>',
  '<a href="https://e.test">buy1 <font color="red">now2</font></a>',
  '<a href="https://e.test" style="padding:4px;background:#eee">buy1 <font>now2</font></a>',
  "<button>down1<wbr>load2</button>",
  "<button>go1<script>1</script></button>",
  '<label>agree1 <input type="hidden" value="0"></label>',
  '<div>hi1 <span style="padding:2px;background:#eee">new2 <my-icon></my-icon></span></div>',
  '<div>hi1 <span style="padding:2px;background:#eee">new2 <my-icon>in3</my-icon></span></div>',
  '<span style="padding:2px">clip1 <video><p>no video</p></video></span>',
  "<p>a1 <span style='background:yellow'>b2<o:p></o:p></span></p>",
  '<label>name1 <input value="Ada"></label>',
] as const;

test("an unknown element inside a label, link, button or badge never loses the rest", async ({
  page,
}) => {
  const chromium = await twoPages(page);

  await inOrder(unsupported, async (markup) => {
    const html = "<div><p>before0</p>" + markup + "</div>";
    await drawInChromium(chromium, html);
    await pasteAlone(page, html);
    const want = (await readWords(chromium, "#case")).words.map(({ text }) => text);
    const got = (await readWords(page, canvasRoot)).words.map(({ text }) => text);
    expect(got, markup).toEqual(want);
  });
});

const wrappers = [
  "a",
  "abbr",
  "b",
  "big",
  "blockquote",
  "button",
  "center",
  "cite",
  "code",
  "custom-card",
  "del",
  "details open",
  "div",
  "em",
  "fieldset",
  "figure",
  "font",
  "form",
  "h2",
  "kbd",
  "label",
  "li",
  "mark",
  "o:p",
  "ol",
  "p",
  "pre",
  "section",
  "small",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "tt",
  "u",
  "ul",
] as const;

const leaves = [
  "",
  "<br>",
  "<wbr>",
  "<hr>",
  "<script>1</script>",
  "<my-icon></my-icon>",
  "<video></video>",
  "<canvas></canvas>",
  "<o:p></o:p>",
  "<!-- note -->",
  '<input type="hidden" value="x">',
  '<input type="password" value="x">',
  '<input type="checkbox">',
  "<input>",
  "<progress></progress>",
  "<select><option>one</option></select>",
  '<svg width="8" height="8"><rect width="8" height="8"/></svg>',
  "<object></object>",
] as const;

const looks = [
  "",
  "",
  "padding:3px",
  "background:#fee",
  "border:1px solid red",
  "display:inline-block",
  "display:flex",
  "display:block",
  "margin-left:4px",
  "font-weight:700",
  "white-space:pre",
] as const;

function randomMarkup(seed: number): string {
  const dice = diceOf(seed);
  let words = 0;

  const word = () => {
    words += 1;

    return "abcdefgh".slice(0, dice.int(2, 6)) + String(words);
  };

  const piece = (depth: number): string => {
    if (depth === 0 || dice.chance(0.35)) return ` ${word()} ${dice.pick(leaves)}`;
    const tag = dice.pick(wrappers);
    const look = dice.pick(looks);
    const inner = Array.from({ length: dice.int(1, 3) }, () => piece(depth - 1)).join("");
    const [name = tag] = tag.split(" ");

    return `<${tag}${look === "" ? "" : ` style="${look}"`}>${inner}</${name}>`;
  };

  return `<div>${Array.from({ length: 4 }, () => piece(5)).join("")}</div>`;
}

for (const seed of [1, 2, 3])
  test(`random nesting keeps every visible word in order, seed ${String(seed)}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const chromium = await twoPages(page);
    const failed: string[] = [];

    await inOrder(
      Array.from({ length: 40 }, (_, index) => randomMarkup(seed * 1000 + index)),
      async (html) => {
        await drawInChromium(chromium, html);
        await pasteAlone(page, html);
        const want = (await readWords(chromium, "#case")).words.map(({ text }) => text).join(" ");
        const got = (await readWords(page, canvasRoot)).words.map(({ text }) => text).join(" ");

        if (want !== got) failed.push(`want ${want}\n got ${got}\n ${html}`);
      },
    );

    expect(failed).toEqual([]);
  });

const deep = [
  ["<div>", "</div>"],
  ['<span style="padding:1px">', "</span>"],
  ["<label>", "</label>"],
  ["<font>", "</font>"],
  ["<b><i>", "</i></b>"],
] as const;

for (const [open, close] of deep)
  test(`${open} nested 1,000 levels deep still imports`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/");
    await pasteAlone(page, "<p>first1</p>" + open.repeat(1000) + "last2" + close.repeat(1000));
    expect((await savedText(page)) ?? "").toContain("last2");
    expect((await savedText(page)) ?? "").toContain("first1");
  });

type Paragraph = { readonly name: string; readonly html: string };

const text = (width: number, inner: string, extra = "") =>
  sheet(width, `<p style="margin:0;${extra}">${inner}</p>`);

const paragraphs: readonly Paragraph[] = [
  {
    name: "line breaks around a badge",
    html: text(320, `first1<br>second2 ${badge("two3")} line4<br><br>fourth5`),
  },
  {
    name: "links and nested styles",
    html: text(
      280,
      `some1 ordinary2 words3 come4 first5 and6 then7 ${badge("beta8")} follows9 with10 <strong>bold11 <em>both12</em></strong> and13 <a href="https://e.test" style="color:#2563eb"><strong>docs14</strong></a> until15 the16 end17`,
    ),
  },
  {
    name: "preformatted lines with a highlighted token",
    html: sheet(
      420,
      `<pre style="margin:0;font:14px/20px monospace">let1 a2\n  let3 <span style="background:#fef08a">b4</span> c5\n\nend6   <span style="color:#b91c1c">x7</span></pre>`,
    ),
  },
  {
    name: "a width that only the parent has",
    html: text(
      300,
      `some1 ordinary2 words3 come4 first5 and6 then7 ${badge("beta8")} follows9 with10 many11 more12 words13 until14 the15 end16 of17 it18`,
    ),
  },
  {
    name: "centered lines",
    html: text(
      260,
      `some1 ordinary2 words3 come4 first5 and6 then7 ${badge("beta8")} follows9 them10 all11`,
      "text-align:center",
    ),
  },
  {
    name: "lines on the right",
    html: text(
      260,
      `some1 ordinary2 words3 come4 first5 and6 then7 ${badge("beta8")} follows9 them10 all11`,
      "text-align:right",
    ),
  },
  {
    name: "a highlight over several lines",
    html: text(
      260,
      `before1 <span style="background:#fef08a">a2 highlighted3 passage4 that5 itself6 is7 longer8 than9 the10 line11</span> after12 it13`,
    ),
  },
  {
    name: "nested boxes",
    html: text(
      420,
      `outer1 <span style="padding:4px 8px;background:#fee2e2">red2 ${badge("blue3")} tail4</span> end5`,
    ),
  },
  {
    name: "a padded inline text keeps the height of its line",
    html: text(
      420,
      `one1 <span style="padding:4px 8px;background:#fee2e2">two2</span> three3<br>four4`,
    ),
  },
];

test("a paragraph around inline boxes is drawn as Chromium draws it", async ({ page }) => {
  const chromium = await twoPages(page);

  await inOrder(paragraphs, async ({ name, html }) => {
    await drawInChromium(chromium, html);
    await pasteAlone(page, html);

    expect
      .soft(
        wordDifferences(await readWords(chromium, "#case > *"), await readWords(page, canvasRoot)),
        name,
      )
      .toEqual([]);
  });
});

test("right-to-left lines keep their side and their order", async ({ page }) => {
  const chromium = await twoPages(page);

  const html = text(
    320,
    `שלום לכל ab1 ${badge("cd2")} הקוראים של הדף ef3 הזה היום ומחר gh4`,
    "direction:rtl",
  );

  await drawInChromium(chromium, html);
  await pasteAlone(page, html);

  expect(
    wordDifferences(await readWords(chromium, "#case > *"), await readWords(page, canvasRoot)),
  ).toEqual([]);
});

function randomParagraph(seed: number): string {
  const dice = diceOf(seed);
  let words = 0;

  const word = () => {
    words += 1;

    return "abcdefgh".slice(0, dice.int(2, 7)) + String(words);
  };

  const run = (count: number) => Array.from({ length: count }, word).join(" ");
  const pre = dice.chance(0.2);
  const breaks = pre ? ["\n", "\n\n", "\n  "] : ["<br>", "<br><br>", "<br>"];

  const piece = (): string => {
    const kind = dice.int(0, 9);

    if (kind <= 2) return run(dice.int(2, 6));

    if (kind === 3) return `<strong>${run(2)}</strong>`;

    if (kind === 4) return `<em>${run(1)} <b>${run(2)}</b></em>`;

    if (kind === 5)
      return `<a href="https://e.test" style="color:#2563eb"><strong>${run(2)}</strong></a>`;

    if (kind === 6) return badge(run(1));

    if (kind === 7)
      return `<code style="background:#eee;padding:1px 4px;display:inline-block;font:inherit">${run(1)}</code>`;

    if (kind === 8) return `<span style="background:#fde68a">${run(3)}</span>`;

    return breaks[dice.int(0, 2)] ?? "";
  };

  const width = dice.pick([220, 320, 460]);
  const align = dice.pick(["", "", "text-align:center", "text-align:right"]);

  const inner =
    run(2) +
    " " +
    Array.from({ length: 7 }, piece).join(" ") +
    ` ${badge(run(1))} ` +
    run(dice.int(2, 9));

  const look = `margin:0;${align};${pre ? "white-space:pre-wrap" : ""}`;

  return dice.chance(0.5)
    ? `<p style="${look};width:${String(width)}px;padding:10px;background:#fff;${font}">${inner}</p>`
    : sheet(width, `<p style="${look}">${inner}</p>`);
}

for (const seed of [1, 2, 3])
  test(`random paragraphs keep words, lines, links and styles, seed ${String(seed)}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const chromium = await twoPages(page);
    const failed: string[] = [];

    await inOrder(
      Array.from({ length: 40 }, (_, index) => randomParagraph(seed * 7919 + index)),
      async (html) => {
        await drawInChromium(chromium, html);
        await pasteAlone(page, html);

        const found = wordDifferences(
          await readWords(chromium, "#case > *"),
          await readWords(page, canvasRoot),
        );

        if (found.length > 0) failed.push([...found.slice(0, 4), html].join("\n"));
      },
    );

    expect(failed).toEqual([]);
  });

test("lines without a box stay one text that wraps again", async ({ page }) => {
  await page.goto("/");

  await pasteAlone(
    page,
    text(300, `${badge("new1")} then2<br>` + "many words follow here ".repeat(20) + "end3"),
  );

  const long = page.locator('.camera [data-kind="Text"]', { hasText: "end3" });
  await expect(long).toHaveCount(1);
  const before = await long.boundingBox();
  await page.getByRole("button", { name: "Frame", exact: true }).first().click();
  const width = page.getByLabel("width", { exact: true });
  await width.fill("600");
  await width.press("Enter");
  await expect
    .poll(async () => (await long.boundingBox())?.height ?? 0)
    .toBeLessThan((before?.height ?? 0) * 0.7);
});

const badgeRow = (index: number) =>
  `<div style="display:flex;flex-direction:column;width:700px"><p style="margin:0;width:300px">Row ${String(index)} has some words that wrap around a <span style="padding:2px 6px;background:#dbeafe">badge ${String(index)}</span> and go on for a while longer</p></div>`;

test("a long page with badges keeps its number of layers small", async ({ page }) => {
  await page.goto("/");

  await pasteAlone(
    page,
    `<div style="width:800px;background:#fff">${Array.from({ length: 50 }, (_, index) => badgeRow(index)).join("")}</div>`,
  );
  // Two frames, a text above and below, and a row of two texts and a badge with its text.
  expect(await layerCount(page)).toBeLessThanOrEqual(1 + 50 * 9);

  await pasteAlone(
    page,
    `<p style="width:400px">${"word ".repeat(20_000)}<span style="padding:2px;background:red">b</span></p>`,
  );
  expect(await layerCount(page)).toBeLessThanOrEqual(8);
});

type Control = {
  readonly name: string;
  readonly html: string;
  /** Largest share of different pixels. Chromium smooths small shapes in its own way. */
  readonly most?: number;
};

const controls: readonly Control[] = [
  { name: "plain field", html: '<input value="Ada">' },
  {
    name: "padded field",
    html: '<input value="Ada" style="padding:8px 12px;border:1px solid #ccc">',
  },
  { name: "even padding", html: '<input value="Ada" style="padding:12px;border:1px solid #ccc">' },
  {
    name: "rounded placeholder",
    html: '<input placeholder="Rounded" style="padding:10px 14px;border:1px solid #cbd5e1;border-radius:8px;width:240px">',
  },
  {
    name: "borderless field",
    html: '<input value="No border" style="border:none;background:#f1f5f9;padding:8px">',
  },
  {
    name: "text area",
    html: '<textarea style="padding:10px;border:1px solid #cbd5e1;border-radius:8px;width:240px;resize:none;font:16px/24px Arial" rows="4">Two\nlines</textarea>',
  },
  { name: "plain button", html: "<button>Press</button>" },
  {
    name: "styled button",
    html: '<button style="padding:8px 14px;background:#111;color:#fff;border:0">Save</button>',
  },
  {
    name: "list with room",
    html: '<select style="padding:8px 12px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;width:200px;appearance:none"><option>One</option></select>',
  },
  { name: "checkbox", html: '<input type="checkbox" checked>', most: 0.25 },
  {
    name: "number",
    html: '<input type="number" value="4" style="padding:6px;border:1px solid #999">',
  },
  { name: "disabled field", html: '<input value="Off" disabled>' },
];

const surfaces = [
  ["light", `background:#ffffff;color:#111827`],
  ["dark", `background:#111827;color:#ffffff`],
  ["dark scheme", `background:#111827;color:#ffffff;color-scheme:dark`],
] as const;

for (const [surface, colors] of surfaces)
  test(`controls look as in Chromium on a ${surface} page`, async ({ page }) => {
    test.setTimeout(120_000);
    const chromium = await twoPages(page);

    await inOrder(controls, async ({ name, html, most = 0.03 }) => {
      const markup = `<div style="display:flex;width:320px;padding:16px;align-items:flex-start;font:16px/24px Arial;${colors}">${html}</div>`;
      await drawInChromium(chromium, markup);
      await pasteAlone(page, markup);
      await page.keyboard.press("Shift+Escape");
      const want = await chromium.locator("#case > div > *").boundingBox();

      const got = await page
        .locator('.camera [data-kind="Frame"] [data-kind="Frame"]')
        .first()
        .boundingBox();

      expect
        .soft(Math.abs((got?.width ?? 0) - (want?.width ?? 0)), name + " width")
        .toBeLessThan(1.5);
      expect
        .soft(Math.abs((got?.height ?? 0) - (want?.height ?? 0)), name + " height")
        .toBeLessThan(1.5);

      if (want === null || got === null || Math.abs(got.height - want.height) >= 1.5) return;
      const clip = { x: 0, y: 0, width: 352, height: Math.round(want.height) + 32 };
      const root = await page.locator(canvasRoot).first().boundingBox();

      const share = await differentShare(
        page,
        await chromium.screenshot({ clip }),
        await page.screenshot({ clip: { ...clip, x: root?.x ?? 0, y: root?.y ?? 0 } }),
      );

      expect.soft(share, name + " picture").toBeLessThan(most);
    });
  });

const tailwind = [
  '<button className="px-3 py-2 text-sm">save1</button>',
  '<button className="rounded-md border border-[#d1d5db] bg-white px-4 py-2 text-sm">cancel1</button>',
  '<ul className="space-y-2 text-sm"><li>first1 feature2</li><li>second3 feature4</li></ul>',
  '<ul className="list-disc pl-5"><li>bullet1</li></ul>',
  '<input className="h-10 w-full rounded-md border border-[#d1d5db] px-3 py-2 text-sm" defaultValue="ada1" />',
  '<table className="w-full text-sm"><thead><tr className="border-b"><th className="px-4 py-2 text-left font-medium">invoice1</th><th className="px-4 py-2 text-right font-medium">amount2</th></tr></thead><tbody><tr className="border-b"><td className="px-4 py-2">inv3</td><td className="px-4 py-2 text-right">due4</td></tr></tbody></table>',
] as const;

test("Tailwind code gets none of the browser defaults that Tailwind removes", async ({ page }) => {
  const chromium = await twoPages(page);

  await inOrder(tailwind, async (markup) => {
    const code = `<div className="flex w-80 flex-col items-start bg-white p-4 font-[Arial] text-[#111827]">${markup}</div>`;
    const html = code.replaceAll("className", "class").replaceAll("defaultValue", "value");
    await drawInChromium(chromium, html, await compileTailwind4(code));
    await pasteAlone(page, code, "text/plain");
    await page.keyboard.press("Shift+Escape");
    const want = await chromium.locator("#case > *").boundingBox();
    const got = await page.locator(canvasRoot).first().boundingBox();
    expect.soft(Math.abs((got?.height ?? 0) - (want?.height ?? 0)), markup).toBeLessThan(3);

    if (got === null || want === null) return;
    const size = { width: Math.round(want.width), height: Math.round(want.height) };

    const share = await differentShare(
      page,
      await chromium.screenshot({ clip: { x: 0, y: 0, ...size } }),
      await page.screenshot({ clip: { x: got.x, y: got.y, ...size } }),
    );

    expect.soft(share, markup).toBeLessThan(0.03);
  });
});

test("a password field shows its hint or a fixed number of dots", async ({ page }) => {
  await page.goto("/");

  const shown = async (attributes: string) => {
    await pasteAlone(page, `<div><p>before</p><input type="password" ${attributes}></div>`);
    const saved = (await savedText(page)) ?? "";
    expect(saved).not.toContain("hunter2");

    return page.locator('.camera [data-kind="Frame"] [data-kind="Frame"]').textContent();
  };

  expect(await shown('value="hunter2"')).toBe("••••••••");
  expect(await shown('value="hunter2-and-much-longer-than-that"')).toBe("••••••••");
  expect(await shown('placeholder="Your password" value="hunter2"')).toBe("Your password");
  expect(await shown("")).toBe("");
  expect(await statusOf(page)).not.toContain("hunter2");
});

const cell = "border:1px solid #334155;padding:6px 10px";

const tables: readonly Paragraph[] = [
  {
    name: "content widths",
    html: `<table style="width:500px;border-collapse:collapse"><tr><td style="${cell}">one1</td><td style="${cell}">a2 long3 description4 that5 needs6 most7 of8 the9 room10</td><td style="${cell}">five11</td></tr></table>`,
  },
  {
    name: "attributes",
    html: `<table border="1" cellpadding="8" cellspacing="0"><tr><th>name1</th><th>qty2</th></tr><tr><td>bolt3</td><td align="right">x4</td></tr></table>`,
  },
  {
    name: "alignment",
    html: `<table style="width:380px"><tr><td style="text-align:right;width:120px">right1</td><td align="center">center2</td><td valign="top">top3</td></tr><tr><td style="height:60px">tall4</td><td>mid5</td><td valign="bottom">x6</td></tr></table>`,
  },
  {
    name: "row borders",
    html: `<table style="border-collapse:collapse;width:300px"><tr style="border-bottom:2px solid #0f172a"><td style="padding:8px">one1</td><td style="padding:8px">two2</td></tr><tr><td style="padding:8px">three3</td><td style="padding:8px">four4</td></tr></table>`,
  },
  {
    name: "no padding",
    html: `<table style="border-spacing:0"><tr><td style="padding:0;background:#fde68a">one1</td><td style="padding:0;background:#bbf7d0">two2</td></tr></table>`,
  },
  {
    name: "cells over rows and columns",
    html: `<table style="border-collapse:collapse;width:380px"><tr><td rowspan="2" style="${cell}">tall1</td><td style="${cell}">b2</td><td style="${cell}"></td></tr><tr><td style="${cell}">d3</td><td style="${cell}">e4 long5 content6 here7</td></tr><tr><td colspan="3" style="${cell}">all8</td></tr></table>`,
  },
  {
    name: "email",
    html: `<table width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;background:#f3f4f6;font:14px/20px Arial,sans-serif"><tr><td align="center" style="padding:24px"><table width="480" cellpadding="0" cellspacing="0" style="width:480px;background:#ffffff"><tr><td style="padding:0"><div style="height:60px;background:#1d4ed8"></div></td></tr><tr><td style="padding:24px"><p style="margin:0 0 12px">hello1 ada2</p><p style="margin:0 0 16px">your3 parcel4 is5 on6 its7 way8</p><table cellpadding="0" cellspacing="0"><tr><td style="background:#1d4ed8;border-radius:6px;padding:10px 18px"><a href="https://e.test" style="color:#ffffff;text-decoration:none">track9 it10</a></td></tr></table></td></tr></table></td></tr></table>`,
  },
];

test("tables keep the widths, borders and alignment that Chromium gives them", async ({ page }) => {
  const chromium = await twoPages(page);

  await inOrder(tables, async ({ name, html }) => {
    const markup = `<div style="background:#ffffff;padding:16px;color:#111827;${font}">${html}</div>`;
    await drawInChromium(chromium, markup);
    await pasteAlone(page, markup);
    await page.keyboard.press("Shift+Escape");

    expect
      .soft(
        wordDifferences(
          await readWords(chromium, "#case > *"),
          await readWords(page, canvasRoot),
          2,
        ),
        name,
      )
      .toEqual([]);

    const want = await chromium.locator("#case > *").boundingBox();
    const got = await page.locator(canvasRoot).first().boundingBox();

    if (got === null || want === null || Math.abs(got.height - want.height) > 2) return;
    const size = { width: Math.floor(want.width), height: Math.floor(want.height) };

    const share = await differentShare(
      page,
      await chromium.screenshot({ clip: { x: 0, y: 0, ...size } }),
      await page.screenshot({ clip: { x: got.x, y: got.y, ...size } }),
    );

    expect.soft(share, name + " picture").toBeLessThan(0.01);
  });
});

const lists: readonly Paragraph[] = [
  {
    name: "nested bullets",
    html: `<ul style="margin:0"><li>one1</li><li>two2<ul><li>inner3<ul><li>deep4</li></ul></li></ul></li></ul>`,
  },
  { name: "letters", html: `<ol style="margin:0" start="9" type="a"><li>i1</li><li>j2</li></ol>` },
  { name: "reversed", html: `<ol reversed style="margin:0"><li>two1</li><li>one2</li></ol>` },
  {
    name: "long item",
    html: `<ul style="margin:0;padding-left:20px"><li>a1 long2 item3 that4 must5 wrap6 over7 more8 than9 one10 line11 here12</li><li>short13</li></ul>`,
  },
  { name: "without room", html: `<ul style="margin:0;padding:0"><li>none1</li></ul>` },
  { name: "without bullets", html: `<ul style="margin:0;list-style:none"><li>none1</li></ul>` },
  {
    name: "roman",
    html: `<ol style="margin:0;list-style:lower-roman"><li>x1</li><li>y2</li></ol>`,
  },
];

test("list items keep their markers and their indent", async ({ page }) => {
  const chromium = await twoPages(page);

  await inOrder(lists, async ({ name, html }) => {
    const markup = sheet(260, html);
    await drawInChromium(chromium, markup);
    await pasteAlone(page, markup);
    await page.keyboard.press("Shift+Escape");

    expect
      .soft(
        wordDifferences(
          await readWords(chromium, "#case > *"),
          await readWords(page, canvasRoot),
          2,
        ),
        name,
      )
      .toEqual([]);

    const want = await chromium.locator("#case > *").boundingBox();
    const got = await page.locator(canvasRoot).first().boundingBox();

    if (got === null || want === null || Math.abs(got.height - want.height) > 2) return;
    const size = { width: Math.floor(want.width), height: Math.floor(want.height) };

    const share = await differentShare(
      page,
      await chromium.screenshot({ clip: { x: 0, y: 0, ...size } }),
      await page.screenshot({ clip: { x: got.x, y: got.y, ...size } }),
    );

    expect.soft(share, name + " picture").toBeLessThan(0.01);
  });
});

test("small leftovers of a page neither stretch nor leave empty frames", async ({ page }) => {
  await page.goto("/");

  await pasteAlone(
    page,
    `<div style="display:flex;flex-direction:column;width:300px"><input type="checkbox"><b>x</b></div>`,
  );

  const box = await page.locator('.camera [data-kind="Frame"] [data-kind="Frame"]').boundingBox();
  expect(box?.width).toBeLessThan(20);

  await pasteAlone(page, `<p>a <span style="background:yellow">b</span><o:p></o:p></p>`);
  await expect(page.locator('.camera [data-kind="Frame"] [data-kind="Frame"]')).toHaveCount(1);
});
