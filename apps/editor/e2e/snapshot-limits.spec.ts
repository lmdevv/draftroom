import { expect, test, type Page } from "@playwright/test";
import { webSnapshotClipboardMarker } from "@draftroom/core";

const evil = "https://evil.invalid/";

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

type Style = { readonly [name: string]: string };

type Place = {
  readonly kind: string;
  readonly parent: number;
  readonly style: number;
  readonly rect: readonly [number, number, number, number];
  readonly text?: string;
  readonly lines?: readonly (readonly [number, readonly [number, number, number, number]])[];
  readonly markup?: string;
  readonly tagName?: string;
};

const root = {
  kind: "element",
  tagName: "DIV",
  name: "pasted",
  parent: -1,
  style: 0,
  rect: [0, 0, 400, 400],
} as const;

const wire = (nodes: readonly Place[], styles: readonly Style[] = [{}]) =>
  webSnapshotClipboardMarker +
  "1\n" +
  JSON.stringify({
    version: 1,
    mode: "element",
    viewportWidth: 400,
    contentHeight: 400,
    htmlBackgroundColor: "",
    htmlBackgroundImage: "none",
    omissions: [],
    styles,
    images: [],
    nodes: [root, ...nodes],
  });

const element = (style: number) =>
  ({ kind: "element", tagName: "DIV", parent: 0, style, rect: [0, 0, 90, 90] }) as const;

const svg = (inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="50" height="50">${inner}</svg>`;

const drawing = (markup: string, side = 50) =>
  ({ kind: "svg", parent: 0, style: 0, rect: [0, 0, side, side], markup }) as const;

/** A few lines that a browser would expand to a million shapes. */
const bomb = svg(
  "<defs>" +
    '<g id="a0"><rect width="1" height="1"/></g>' +
    Array.from(
      { length: 6 },
      (_, level) =>
        `<g id="a${String(level + 1)}">${`<use href="#a${String(level)}"/>`.repeat(10)}</g>`,
    ).join("") +
    '</defs><use href="#a6"/>',
);

const mixes = "color-mix(in srgb, ".repeat(100) + "1";

const filters = svg(
  '<filter id="f" x="-9" y="-9" width="99" height="99">' +
    '<feTurbulence baseFrequency=".9" numOctaves="200"/><feMorphology operator="dilate" radius="400"/><feGaussianBlur stdDeviation="400"/>'.repeat(
      300,
    ) +
    '</filter><rect width="24" height="24" filter="url(#f)"/>',
);

const page = (css: string, body: string) =>
  `<!doctype html><style>.a { color: red; } ${css}</style><p class="a">Late</p>${body}`;

const list = (count: number) => "<p>x</p>".repeat(count);

/** Input that kept the browser busy for minutes, or for ever, with the older import. */
const slow = {
  "a drawing that repeats itself": wire([drawing(bomb), element(0)]),
  "filters in a drawing": wire([drawing(filters, 1_600), element(0)]),
  "a drawing with mixed colors": wire([
    drawing(svg(`<rect width="9" height="9" style="fill:${mixes}"/>`)),
    element(0),
  ]),
  "mixed colors in a thousand styles": wire(
    Array.from({ length: 1_000 }, (_, index) => element(index)),
    Array.from({ length: 1_000 }, (_, index) => ({ backgroundColor: mixes + String(index) })),
  ),
  "a text with 60,000 lines": wire([
    {
      kind: "text",
      parent: 0,
      style: 0,
      rect: [0, 0, 100, 20],
      text: "a".repeat(6e4),
      lines: Array.from({ length: 6e4 }, (_, index) => [index, [0, index * 20, 9, 9]] as const),
    },
  ]),
  "copied markup with mixed colors": `<div style="width:90px;height:90px;color:${mixes}">hi</div>`,
  "copied markup with escaped mixed colors": `<div style="width:90px;height:90px;color:${mixes.replaceAll("color", "c\\6flor").replaceAll("(", "&lpar;")}">hi</div>`,
  "an SVG file with mixed colors": svg(`<rect width="9" height="9" style="fill:${mixes}"/>`),
  "a page with mixed colors": page("", `<p style="color:${mixes}">hi</p>`),
  "a page with mixed colors in variables": page(
    ":root { --m0: red;" +
      Array.from(
        { length: 40 },
        (_, index) =>
          `--m${String(index + 1)}: color-mix(in srgb, var(--m${String(index)}), 1 blue);`,
      ).join("") +
      "} p { color: var(--m40); }",
    "",
  ),
  "a page with a drawing that repeats itself": page("", bomb),
  "a page with such a picture": page(
    "",
    `<img src="data:image/svg+xml,${encodeURIComponent(bomb)}">`,
  ),
  "a page with such a background": page(
    `p { background: url("data:image/svg+xml,${encodeURIComponent(bomb)}"); }`,
    "",
  ),
  "a page with nested rules": page("a, b { ".repeat(40) + "color: red" + "}".repeat(40), ""),
  "a page with nested columns": page("div { columns: 2; }", "<div>".repeat(40) + "x"),
  "a page with very low columns": page(
    "div { columns: 2; height: 1px; } b { display: block; height: 90000000px; }",
    "<div><b>x</b></div>",
  ),
  "a page with rules for all pairs": page("q ~ p { color: red; }".repeat(300), list(5_000)),
  "a page with rules for all elements": page("* * { color: red; }".repeat(20_000), list(5_000)),
  "a page that looks inside elements": page("p:has(~ b) { color: red; }".repeat(300), list(5_000)),
  "a page that writes long texts": page(
    `p::before { content: "${"x".repeat(20_000)}"; }`,
    list(5_000),
  ),
  "a page that writes long texts with variables": page(
    `:root { --a0: "xxxxxxxxxx"; ${Array.from({ length: 14 }, (_, index) => `--a${String(index + 1)}: var(--a${String(index)}) var(--a${String(index)});`).join("")} } p::before { content: var(--a14); }`,
    list(5_000),
  ),
  "a page that paints thousands of backgrounds": page(
    `p { width: 1400px; background: url("${png}"); }` +
      Array.from(
        { length: 1_500 },
        (_, index) => `.n${String(index)} { height: ${String(300 + index)}px; }`,
      ).join(""),
    Array.from({ length: 1_500 }, (_, index) => `<p class="n${String(index)}">x</p>`).join(""),
  ),
  "a page with rules that look around every element":
    `<style>${Array.from({ length: 40 }, (_, index) => `:has(:is(p:nth-child(${String(index)}n))) ~ * :not(:has(b)) { color: red }`).join("")}</style>` +
    "<div><p>x</p></div>".repeat(1_200),
  "a page with slow rules for a name with a colon": page(
    Array.from(
      { length: 260 },
      (_, index) => `.a\\:b:has(~ .o${String(index)}) { color: red; }`,
    ).join(""),
    '<p class="a:b">x</p>'.repeat(5_000),
  ),
  "a page with slow rules for a name with a bracket": page(
    Array.from(
      { length: 260 },
      (_, index) => `.w-\\[9px\\]:has(~ .o${String(index)}) { color: red; }`,
    ).join(""),
    '<p class="w-[9px]">x</p>'.repeat(5_000),
  ),
  "thousands of signs for the direction": "a\u202e\u2067".repeat(150_000) + "x",
  "letters that change their direction": "a\u05d0".repeat(100_000),
  "a page with letters that change their direction": page(
    "p { color: red; }",
    `<p>${"a\u05d0".repeat(100_000)}</p><p>x</p>`,
  ),
  "markup with bold letters that change their direction": `<div style="width:900px"><p>${"<b>a</b>\u05d0".repeat(20_000)}</p><ul><li>x</li></ul></div>`,
  "a page with bold letters that change their direction": page(
    "p { color: red; }",
    `<p>${"<b>a</b>\u05d0".repeat(19_000)}</p><p>x</p>`,
  ),
  "a page with 20,000 nested elements": page("", "<div>".repeat(20_000) + "x"),
} as const;

async function pasteInNewDocument(tab: Page, data: string) {
  await tab.goto("/");
  await tab.getByRole("button", { name: "New document", exact: true }).click();
  await expect(tab.locator(".camera [data-id]")).toHaveCount(0);
  const before = await tab.locator("output.status").textContent();

  await tab.evaluate((value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, data);

  return before ?? "";
}

for (const [name, data] of Object.entries(slow))
  test(`an import ends soon: ${name}`, async ({ page: tab }) => {
    const before = await pasteInNewDocument(tab, data);

    // The old import needed at least a minute, so a busy computer does not matter here.
    await expect
      .poll(
        async () =>
          (await tab.locator(".camera [data-id]").count()) > 0 ||
          ![before, "Pasting a large page…"].includes(
            (await tab.locator("output.status").textContent()) ?? "",
          ),
        { timeout: 15_000 },
      )
      .toBe(true);
    await expect(tab.locator("output.status")).toHaveText(
      /Saved locally|Nothing pasted|Nothing was added|No layers changed/,
      { timeout: 5_000 },
    );
  });

test("slow scopes hardly hold up an import", async ({ page: tab }) => {
  const scopes = Array.from(
    { length: 3_000 },
    (_, index) => `@scope (:has(~ .b .o${String(index)})) { .b { color: red; } }`,
  ).join("");

  const timeOf = async (css: string, status: RegExp) => {
    await pasteInNewDocument(tab, page(css, '<p class="b">x</p>'.repeat(3_000)));
    const start = Date.now();
    await expect(tab.locator("output.status")).toHaveText(status, { timeout: 30_000 });
    await expect(tab.locator(".camera [data-id]")).not.toHaveCount(0);

    return Date.now() - start;
  };

  const plain = await timeOf(".b { color: red; }", /Saved locally$/);
  const scoped = await timeOf(scopes, /Saved locally.*omitted slow styles/);

  expect(scoped).toBeLessThan(3 * plain + 1_000);
});

test("refuses markup that is slow to read before it asks for a picture", async ({ page: tab }) => {
  const requests: string[] = [];
  tab.on("request", (request) => requests.push(request.url()));

  await pasteInNewDocument(
    tab,
    `<div style="width:90px;height:90px;color:${mixes}"><img src="${evil}a.png"></div>`,
  );
  await expect(tab.locator("output.status")).toHaveText(
    "These styles would take too long to read. Nothing was added.",
  );
  await expect(tab.locator(".camera [data-id]")).toHaveCount(0);
  expect(requests.filter((url) => url.includes("evil"))).toEqual([]);
});

const square = '<div style="width:9px;height:9px;background:red"></div>';

for (const [name, data] of Object.entries({
  "copied markup": `<div style="width:900px;height:900px">${square.repeat(10_100)}</div>`,
  "an SVG file": svg('<rect width="9" height="9"/>'.repeat(10_100)),
}))
  test(`says when ${name} would add too many layers`, async ({ page: tab }) => {
    await pasteInNewDocument(tab, data);
    await expect(tab.locator("output.status")).toHaveText(
      "This has more than 10,000 layers. Nothing was added. Use a smaller part.",
      { timeout: 15_000 },
    );
    await expect(tab.locator(".camera [data-id]")).toHaveCount(0);
  });

const icon =
  '<svg width="16" height="16" viewBox="0 0 24 24"><path d="M4 4h9v16H4z" fill="#333"/></svg>';

const rows = (count: number) =>
  Array.from({ length: count }, (_, index) => `<div><span>row ${String(index)}</span></div>`).join(
    "",
  );

const cells = Array.from(
  { length: 400 },
  (_, row) => `<tr>${`<td>r${String(row)}</td>`.repeat(6)}</tr>`,
).join("");

/** Pages and drawings that people really copy, with the layers that they become. */
const honest = [
  [
    "3,000 icons",
    `<div style="display:flex;flex-wrap:wrap;width:1000px">${icon.repeat(3_000)}</div>`,
    6_001,
  ],
  [
    "a map with 8,000 shapes",
    `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900">${'<path d="M1 1l9 3 2 8-9-2z" fill="#9c1"/>'.repeat(8_000)}</svg>`,
    8_001,
  ],
  ["a page with 3,500 rows", page("div { height: 20px; background: #eef; }", rows(3_500)), 7_002],
  [
    "a table of 400 rows",
    page("td { border: 1px solid #ccc; padding: 4px; }", `<table>${cells}</table>`),
    4_803,
  ],
] as const;

for (const [name, data, layers] of honest)
  test(`large content arrives as a whole and is saved: ${name}`, async ({ page: tab }) => {
    await pasteInNewDocument(tab, data);
    await expect(tab.locator(".camera [data-id]")).toHaveCount(layers, { timeout: 25_000 });
    await expect(tab.locator("output.status")).toHaveText("Saved locally");
  });

test("a long list keeps the lines between its rows", async ({ page: tab }) => {
  const between = ":not([hidden]) ~ :not([hidden])";

  await pasteInNewDocument(
    tab,
    page(
      [1, 2, 3, 4, 6, 8]
        .map((step) => `.space-y-${String(step)} > ${between} { margin-top: ${String(step)}px; }`)
        .join("") +
        `.divide-y > ${between} { border-top: 1px solid rgb(187, 187, 187); } .space-x-4 > ${between} { margin-left: 16px; }`,
      `<div class="space-y-2 divide-y">${'<div class="space-x-4" style="display:flex"><b>No</b><i>Sent</i></div>'.repeat(2_800)}</div>`,
    ),
  );
  await expect(tab.locator(".camera")).toContainText("Sent", { timeout: 25_000 });
  await expect(tab.locator("output.status")).toHaveText("Saved locally");

  const lines = await tab
    .locator(".camera [data-id]")
    .evaluateAll(
      (layers) =>
        layers.filter((layer) => getComputedStyle(layer).borderTopColor === "rgb(187, 187, 187)")
          .length,
    );

  expect(lines).toBe(2_799);
});

/** Fill the storage of the browser, but leave room for about this many letters. */
const leaveRoom = (tab: Page, room: number) =>
  tab.evaluate((letters) => {
    localStorage.setItem("room", "x".repeat(letters));

    for (let size = 1_000_000; size >= 100; size = Math.floor(size / 2))
      for (let index = 0; index < 10; index += 1)
        try {
          localStorage.setItem(`filler-${String(size)}-${String(index)}`, "x".repeat(size));
        } catch {
          break;
        }

    localStorage.removeItem("room");
  }, room);

const mapMarkup = (count: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900">${'<path d="M1 1l9 3 2 8-9-2z" fill="#9c1"/>'.repeat(count)}</svg>`;

const noRoom =
  "This browser has no room left to save this. Nothing was added. " +
  "Use a smaller part or delete files you no longer need.";

test("a small paste is refused too when the storage is full", async ({ page: tab }) => {
  await tab.goto("/");
  await leaveRoom(tab, 60_000);
  await pasteInNewDocument(tab, mapMarkup(200));
  await expect(tab.locator("output.status")).toHaveText(noRoom);
  await expect(tab.locator(".camera [data-id]")).toHaveCount(0);
});

for (const [name, room, message] of [
  ["only fit alone", 400_000, /b\.svg: This browser has no room left to save this file too\.$/],
  ["do not fit at all", 100_000, `a.svg, b.svg: ${noRoom}`],
] as const)
  test(`names the files of several that ${name}`, async ({ page: tab }) => {
    await tab.goto("/");
    await leaveRoom(tab, room);
    await tab.getByRole("button", { name: "New document", exact: true }).click();
    await tab.getByLabel("Image files", { exact: true }).setInputFiles(
      ["a.svg", "b.svg"].map((file) => ({
        name: file,
        mimeType: "image/svg+xml",
        buffer: Buffer.from(mapMarkup(500)),
      })),
    );
    await expect(tab.locator("output.status")).toHaveText(message);
    await expect(tab.locator(".camera [data-id]")).toHaveCount(room > 200_000 ? 501 : 0);
  });

test("a file that this browser cannot save is refused with its reason", async ({ page: tab }) => {
  await tab.goto("/");
  await tab.getByRole("button", { name: "New document", exact: true }).click();

  const html =
    "<!doctype html><title>Big</title>" +
    rows(4_900).replaceAll(
      "<div>",
      '<div style="height:20px;background:#eef;border:1px solid red">',
    );

  await tab
    .locator('input[type=file][accept*="html"]')
    .first()
    .setInputFiles({ name: "big.html", mimeType: "text/html", buffer: Buffer.from(html) });
  await expect(tab.locator("output.status")).toContainText(
    "This browser has no room left to save this. Nothing was added.",
    { timeout: 15_000 },
  );
  await expect(tab.locator(".camera [data-id]")).toHaveCount(0);
});

test("a page about mixed colors keeps its words", async ({ page: tab }) => {
  await pasteInNewDocument(
    tab,
    page("", `<p>${"Write color-mix(in srgb, first. ".repeat(12)}Last</p>`),
  );
  await expect(tab.locator(".camera")).toContainText("Last");
  await expect(tab.locator("output.status")).toContainText("slow styles");
});

test("columns and mixed colors of an ordinary page stay", async ({ page: tab }) => {
  await pasteInNewDocument(
    tab,
    page(
      "body { width: 600px; } .cols { columns: 2; column-gap: 0; width: 600px; } .cols p { margin: 0; height: 40px; break-inside: avoid; background: color-mix(in srgb, red 50%, blue); } .cols p ~ p { background: rgb(0, 128, 0); } .x:has(b)::before { content: 'Written '; }",
      '<div class="cols"><p>One</p><p>Two</p><p>Three</p><p>Four</p></div><p class="x"><b>bold</b></p>',
    ),
  );
  await expect(tab.locator("output.status")).toHaveText("Saved locally");
  await expect(tab.locator(".camera")).toContainText("Written");

  const boxOf = async (words: string) => {
    const box = await tab.locator(".camera").getByText(words, { exact: true }).last().boundingBox();

    return box ?? { x: 0, y: 0 };
  };

  const [one, two, three] = [await boxOf("One"), await boxOf("Two"), await boxOf("Three")];
  expect(two.y).toBeGreaterThan(one.y);
  expect(three.x).toBeGreaterThan(one.x);
  expect(three.y).toBeCloseTo(one.y, 0);
});

test("several SVG files together stay within the limit", async ({ page: tab }) => {
  await tab.goto("/");
  await tab.getByRole("button", { name: "New document", exact: true }).click();

  const files = ["First.svg", "Second.svg"].map((name) => ({
    name,
    mimeType: "image/svg+xml",
    buffer: Buffer.from(svg('<path d="M0 0H9V9Z"/>'.repeat(5_500))),
  }));

  await tab.getByLabel("Image files", { exact: true }).setInputFiles(files);
  await expect(tab.locator("output.status")).toContainText(
    "Second.svg: These files have more than 10,000 layers together. Add this one on its own.",
    { timeout: 15_000 },
  );
  await expect(tab.locator(".camera [data-id]").first()).toBeAttached();
  expect(await tab.locator('.camera [data-kind="Path"]').count()).toBeLessThanOrEqual(5_500);
});
