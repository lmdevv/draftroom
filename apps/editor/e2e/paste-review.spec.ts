import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { inOrder } from "./mcp-client.ts";
import {
  canvasRoot,
  compared,
  drawInChromium,
  layerCount,
  pasteAlone,
  sheet,
  statusOf,
  twoPages,
} from "./paste-fixture.ts";
import { codeBoardFile } from "./copied-code-boards.ts";
import { savedFiles, savedText } from "./menu.ts";

test.describe.configure({ mode: "parallel" });

const icon =
  '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 2h12v12H2z" fill="#cc0000"/></svg>';

const link = 'href="https://example.com/a" style="color:#2563eb;';

const chip = "display:inline-block;padding:2px 8px;background:#e2e8f0";

const long =
  "Several longer words1 that certainly need2 more than one line3 inside of this4 narrow box5";

const cases = {
  "a link keeps its address in a box": {
    "a block": `<a ${link}display:block;padding:4px">${icon} open1</a><p>after2</p>`,
    "a row with an icon": `<a ${link}display:flex;gap:6px;align-items:center">${icon}<span>label1</span></a>`,
    "an item of a column": `<div style="display:flex;flex-direction:column;gap:4px"><a ${link}display:flex;gap:6px">${icon}home1</a><a ${link}">plain2</a></div>`,
    "a box in a paragraph": `<p>before1 <a ${link}display:inline-flex;gap:4px;align-items:center">${icon}inside2</a> behind3</p>`,
    "a box in the link": `<ul><li><a ${link}"><span style="${chip}">chip1</span></a></li><li><a ${link}">plain2</a></li></ul>`,
    "a card": `<a ${link}display:block;padding:10px;background:#f1f5f9"><h3>title1</h3><div>text2 <b>bold3</b></div></a>`,
    "blocks in a plain link": `<a ${link}"><div>first1</div><div>second2</div></a>`,
  },
  "a box among words has the styles around it": {
    bold: `<p>a1 <strong><span style="${chip}">bold2</span></strong> b3</p>`,
    "italic and color": `<p>a1 <em style="color:#b91c1c">red2 <span style="${chip}">chip3</span></em> b4</p>`,
    "alone on its line": `<p>a1<br><b><i><span style="${chip}">both2</span></i></b><br>b3</p>`,
    size: `<p>a1 <span style="font-size:22px;font-weight:700"><span style="${chip}">large2</span></span></p>`,
  },
  "a table without a width wraps in its room": {
    "long cells": `<table><tr><td>key1</td><td>${long}</td></tr><tr><td>key6</td><td>short7</td></tr></table>`,
    "short cells": `<table><tr><td>key1</td><td>value2</td></tr></table>`,
    "in a narrow box": `<div style="width:220px;background:#f8fafc"><table style="border-collapse:collapse"><tr><td style="border:1px solid #334155;padding:4px 8px">${long}</td><td style="border:1px solid #334155;padding:4px 8px">side6</td></tr></table></div>`,
  },
  "words beside blocks wrap in lines of their own": {
    "a list item": `<ul><li>${long} <b>bold6</b> end7<ul><li>inner8</li></ul></li><li>next9</li></ul>`,
    "a box": `<div>${long} and <b>bold6</b> end7<p>block8</p>tail9 <i>slanted10</i></div>`,
    "a short summary": `<details open><summary>short1</summary><p>body2</p></details>`,
    "a picture beside blocks": `<div>${icon}<p>block1</p></div>`,
    "a block among words": `<div><strong style="display:block">title1</strong>text2<br>line3</div>`,
  },
  "a box with long text wraps where the browser wraps it": {
    "in a paragraph": `<p>a1 <span style="${chip}">${long.replaceAll(/(\d)/g, "$1$1")}</span> behind6</p>`,
    "a flexible box": `<p><span style="display:inline-flex;padding:4px 8px;background:#fecaca">${long}</span> behind6</p>`,
    alone: `<p><span style="${chip};border-radius:6px">${long}</span></p>`,
    "with a width": `<p><span style="${chip};width:130px">${long}</span> behind6</p>`,
  },
  "blocks of a page keep their distances": {
    "paragraphs in a list": `<p>before1</p><ol><li><p>${long}</p><p>second6</p></li><li>third7</li><li><p>last8</p></li></ol><p>after9</p>`,
    "lists in a list": `<ul><li>one1<ul><li>two2</li><li><p>three3</p></li></ul></li><li style="margin-bottom:20px">four4</li><li>five5</li></ul><p>after6</p>`,
    "words that open": `<details open><summary>title1</summary>body2<p>last3</p></details><p>after4</p>`,
    "a field set": `<p>before1</p><fieldset><legend>legend2</legend><p>inside3</p><p>second4</p></fieldset><p>after5</p>`,
    "closed questions": `<details><summary>first1</summary><p>x</p></details><details><summary>second2</summary><p>x</p></details><p>after3</p>`,
  },
  "a part that a page hides is no break": {
    "beside a box": `<p>a1 <span style="display:none">gone</span> b2 <span style="${chip}">chip3</span></p>`,
    "beside a block": `<div>a1 <span hidden>gone</span> b2<p>block3</p></div>`,
  },
  "empty and named places of a layout": {
    "a spacer": `<div style="display:flex;align-items:center;padding:10px;background:#f1f5f9"><b>logo1</b><div style="flex:1"></div><span>sign2</span></div>`,
    "named areas": `<div style="display:grid;gap:8px;grid-template-columns:90px 1fr;grid-template-areas:'top top' 'side main'"><div style="grid-area:main;background:#dbeafe">main1</div><div style="grid-area:side;background:#fde68a">side2</div><div style="grid-area:top;background:#dcfce7">top3</div></div>`,
  },
} satisfies Readonly<Record<string, Readonly<Record<string, string>>>>;

for (const [title, group] of Object.entries(cases))
  test(title, async ({ page }) => {
    const chromium = await twoPages(page);

    await inOrder(Object.entries(group), async ([name, html]) => {
      const markup = sheet(html);
      await drawInChromium(chromium, markup);
      await pasteAlone(page, markup);
      expect.soft(await compared(chromium, page), name).toEqual([]);
    });
  });

test("a long summary wraps beside its arrow", async ({ page }) => {
  await page.goto("/");
  await pasteAlone(
    page,
    sheet(`<details open><summary>${long} <b>bold6</b></summary><p>body7</p></details>`),
  );
  const summary = page.locator('.camera [data-kind="Text"]').first();
  await expect(summary).toHaveText(long + " bold6");
  await expect(summary).toHaveCSS("height", "48px");
});

test("the width of a field does not count its own padding", async ({ page }) => {
  const chromium = await twoPages(page);
  const markup = sheet('<p><input value="v1" style="width:90px"> <b>after</b></p>');
  await drawInChromium(chromium, markup);
  await pasteAlone(page, markup);
  const drawn = await chromium.locator("input").boundingBox();
  const field = page.locator('.camera [data-kind="Frame"]').filter({ hasText: /^v1$/ }).last();
  expect((await field.boundingBox())?.width).toBeCloseTo(drawn?.width ?? 0, 0);
});

test("the arrow of a summary stands beside its first line", async ({ page }) => {
  await page.goto("/");
  await pasteAlone(
    page,
    sheet(`<details open><summary>${long} <span style="${chip}">chip6</span></summary>x</details>`),
  );

  const arrow = await page.locator('.camera [data-kind="Path"]').first().boundingBox();
  const words = await page.locator('.camera [data-kind="Text"]').first().boundingBox();

  if (arrow === null || words === null) throw new Error("Missing arrow or words");
  expect(words.x - arrow.x - arrow.width).toBeGreaterThan(4);
  expect(Math.abs(arrow.y + arrow.height / 2 - words.y - 12)).toBeLessThan(2);
});

test("code that says the direction of its text keeps it", async ({ page }) => {
  await page.goto("/");
  await pasteAlone(
    page,
    `<p dir="rtl" style={{ margin: 0, width: 300 }}>שלום <span style={{ background: "#e0f2fe", padding: "3px 8px" }}>חדש</span> עולם</p>`,
    "text/plain",
  );

  const lefts = await page
    .locator('.camera [data-kind="Text"]')
    .evaluateAll((nodes) =>
      ["שלום", "חדש", "עולם"].map(
        (text) =>
          nodes.find((node) => node.textContent === text)?.getBoundingClientRect().left ?? 0,
      ),
    );

  expect(lefts).toEqual(lefts.toSorted((a, b) => b - a));
  expect(new Set(lefts).size).toBe(3);
});

const pixel =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='30'%3E%3Crect width='40' height='30' fill='%230a0'/%3E%3C/svg%3E";

test("a picture loads inside of every element around it", async ({ page }) => {
  await page.goto("/");

  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 40;
    canvas.height = 30;
    const context = canvas.getContext("2d");

    if (context === null) throw new Error("Missing canvas");
    context.fillStyle = "#00aa00";
    context.fillRect(0, 0, 40, 30);

    return canvas.toDataURL("image/png");
  });

  await inOrder(["picture", "font", "center", "x-frame"], async (tag) => {
    await pasteAlone(
      page,
      sheet(
        `<${tag}><source srcset="${pixel}"><img alt="Leaf" src="${png}"></${tag}><p>under1</p>`,
      ),
    );
    await expect(page.locator('.camera [data-name="Leaf"]'), tag).toHaveCSS("width", "40px");
    expect(await savedText(page), tag).toContain(png.slice(0, 60));
    expect(await statusOf(page), tag).not.toMatch(/Could not|omitted/);
  });
});

test("a secret never shows, and nothing real gives way to an example", async ({ page }) => {
  await page.goto("/");
  const secret = "hunter2secret";

  const fields = {
    "a shown password": `<input type="text" autocomplete="current-password" value="${secret}">`,
    "a new password": `<input autocomplete="section-a new-password" value="${secret}">`,
    "a field of that name": `<input type="text" name="user_password" value="${secret}">`,
    "a code": `<input type="tel" autocomplete="one-time-code" value="${secret}">`,
  };

  await inOrder(Object.entries(fields), async ([name, html]) => {
    await pasteAlone(page, sheet(html + "<p>beside1</p>"));
    expect(await savedText(page), name).not.toContain(secret);
    await pasteAlone(
      page,
      `<!doctype html><style>p{color:red}</style>${sheet(html + "<p>x1</p>")}`,
    );
    expect(await savedText(page), name + ", saved page").not.toContain(secret);
  });

  await pasteAlone(
    page,
    `<label className="flex p-2">Key<input type={show ? "text" : "password"} defaultValue="${secret}" /></label>`,
    "text/plain",
  );
  expect(await savedText(page)).not.toContain(secret);

  await pasteAlone(page, sheet('<textarea value="wrong">right words</textarea>'));
  expect(await savedText(page)).toContain("right words");
});

test("React names are read without a class in the code", async ({ page }) => {
  await page.goto("/");
  await pasteAlone(
    page,
    '<form><input defaultValue="Ada" /><textarea defaultValue="Notes" /><label htmlFor="a">Name</label></form>',
    "text/plain",
  );
  const text = await savedText(page);
  expect(text).toContain("Ada");
  expect(text).toContain("Notes");
});

test("a block in pasted JSX is as wide as in the page", async ({ page }) => {
  const chromium = await twoPages(page);
  const inner = "background:#e2e8f0;padding:8px";

  const html = `<div style="box-sizing:border-box;width:360px;padding:16px;font:16px/24px Arial;color:#111827"><pre style="margin:0;font:16px/24px Arial;${inner}">code1</pre><div style="${inner}">block2</div></div>`;

  const jsx =
    '<div style={{ boxSizing: "border-box", width: 360, padding: 16, font: "16px/24px Arial", color: "#111827" }}><pre style={{ margin: 0, font: "16px/24px Arial", background: "#e2e8f0", padding: 8 }}>code1</pre><div style={{ background: "#e2e8f0", padding: 8 }}>block2</div></div>';

  await drawInChromium(chromium, html);
  await pasteAlone(page, jsx, "text/plain");
  expect(await compared(chromium, page)).toEqual([]);

  const widths = await page
    .locator(canvasRoot)
    .evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().width)));

  expect(widths.filter((width) => width === 328).length).toBeGreaterThanOrEqual(2);
});

test("what a page shows only after a click is a hidden layer", async ({ page }) => {
  await page.goto("/");

  await inOrder(
    [
      "<dialog><p>secret1</p></dialog>",
      "<div popover>secret1</div>",
      "<details><summary>Question</summary><p>secret1</p></details>",
    ],
    async (html) => {
      await pasteAlone(page, sheet(html + "<p>shown2</p>"));
      expect(await savedText(page), html).toContain("secret1");
      await expect(page.locator(".camera").getByText("shown2")).toBeVisible();
      await expect(page.locator(".camera").getByText("secret1")).toHaveCount(0);

      // A saved page shows the same picture.
      await pasteAlone(
        page,
        "<!doctype html><style>p{margin:0}</style>" + sheet(html + "<p>shown2</p>"),
      );
      await expect(page.locator(".camera").getByText("shown2")).toBeVisible();
      await expect(page.locator(".camera").getByText("secret1")).toHaveCount(0);
    },
  );

  await pasteAlone(page, "<dialog><p>alone1</p></dialog>");
  await expect(page.locator(".camera").getByText("alone1")).toBeVisible();

  await pasteAlone(
    page,
    sheet(
      '<x-card><template shadowrootmode="open"><p>inside1</p></template></x-card><p>shown2</p>',
    ),
  );
  expect(await statusOf(page)).toContain("Some HTML omitted");
});

const avatar = (size: string) =>
  `<span style="display:inline-flex;align-items:center;justify-content:center;${size};border-radius:50%;background:#4f46e5;color:#fff">A</span>`;

test("a percentage rounds the corners of a box", async ({ page }) => {
  await page.goto("/");

  await pasteAlone(
    page,
    sheet(`<div style="display:flex">${avatar("width:32px;height:32px")}</div>`),
  );
  expect(await statusOf(page)).not.toContain("omitted");
  const round = page.locator(".camera [data-id]").filter({ hasText: /^A$/ });
  await expect(round.nth(-2)).toHaveCSS("border-radius", "16px");
  expect(await savedText(page)).toContain('"radius":16');
  await pasteAlone(page, sheet(`<div style="display:flex">${avatar("padding:4px 20px")}</div>`));
  expect(await savedText(page)).toContain('"radius":9999');
});

test("words of closed details stay beside their boxes as hidden layers", async ({ page }) => {
  await page.goto("/");
  await pasteAlone(
    page,
    sheet(
      `<details><summary>title1</summary><kbd style="border:1px solid #999">key2</kbd> words3 <em>slanted4</em> tail5<p>last6</p></details>`,
    ),
  );
  const saved = await savedText(page);

  for (const word of ["title1", "key2", "words3", "slanted4", "tail5", "last6"])
    expect(saved).toContain(word);
  await expect(page.locator(".camera").getByText("tail5")).toHaveCount(0);
});

test("a table of more than a thousand rows keeps the height of its rows", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");

  const rows = Array.from(
    { length: 1_100 },
    (_, index) =>
      `<tr style="height:${index % 2 === 0 ? "30" : "44"}px"><td>row${String(index)}</td></tr>`,
  ).join("");

  await pasteAlone(page, sheet(`<table style="border-spacing:0">${rows}</table>`));
  await expect.poll(() => layerCount(page), { timeout: 20_000 }).toBeGreaterThan(1_100);

  const middles = await page.locator('.camera [data-kind="Text"]').evaluateAll((nodes) =>
    ["row998", "row1000", "row1002"].map((text) => {
      const box = nodes.find((node) => node.textContent === text)?.getBoundingClientRect();

      return box === undefined ? Number.NaN : box.top + box.height / 2;
    }),
  );

  const [first = 0, second = 0, third = 0] = middles;
  expect(second - first).toBeCloseTo(74, 0);
  expect(third - second).toBeCloseTo(74, 0);
});

for (const name of ["BorderPanels", "PartPanels"] as const)
  test(`${name} comes back in place from its own HTML file`, async ({ page }, info) => {
    const file = codeBoardFile(name);
    await page.goto("/");
    await page.getByLabel("Open file").setInputFiles({
      name: "board.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(file)),
    });
    await page.getByRole("button", { name, exact: true }).click();

    /** Left, top, width and height of the first layer with each name, inside of the board. */
    const places = () =>
      page.locator(".camera [data-id][data-name]").evaluateAll((nodes) => {
        const board = nodes[0]?.getBoundingClientRect() ?? new DOMRect();
        const found: Record<string, readonly number[]> = {};

        for (const node of nodes) {
          const { x, y, width, height } = node.getBoundingClientRect();
          found[node.getAttribute("data-name") ?? ""] ??= [x - board.x, y - board.y, width, height];
        }

        return found;
      });

    const before = await places();
    await page.getByLabel("Export format").selectOption("html");
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download HTML", exact: true }).click();
    const path = info.outputPath("board.html");
    await (await pending).saveAs(path);
    await pasteAlone(page, readFileSync(path, "utf8"));
    await expect(page.locator(".camera [data-id][data-name]").first()).toBeVisible();
    const after = await places();

    const moved = Object.entries(before).filter(([layer, place]) =>
      place.some((edge, index) => Math.abs(edge - (after[layer]?.[index] ?? 0)) > 1),
    );

    expect(moved).toEqual([]);

    // A shape comes back as a frame around its drawing.
    const drawings = await page.locator('.camera [data-name="SVG"]').evaluateAll((nodes) =>
      nodes.map((node) => {
        const inner = node.getBoundingClientRect();
        const outer = node.parentElement?.closest("[data-id]")?.getBoundingClientRect();

        return Math.abs(inner.y + inner.height / 2 - ((outer?.y ?? 0) + (outer?.height ?? 0) / 2));
      }),
    );

    expect(drawings.filter((off) => off > 1)).toEqual([]);
  });

const manyRows = (count: number) =>
  sheet(
    Array.from(
      { length: count },
      (_, index) => `<div style="padding:4px;background:#e2e8f0">line${String(index)}</div>`,
    ).join(""),
  );

test("a long paste says so before the editor stops", async ({ page }) => {
  await page.goto("/");
  await pasteAlone(page, sheet("<p>small1</p>"));
  await page.evaluate(() => {
    const status = document.querySelector("output.status");
    const seen: string[] = [];

    if (status === null) throw new Error("Missing status");
    new MutationObserver(() => {
      seen.push(status.textContent);
      document.documentElement.dataset["seen"] = JSON.stringify(seen);
    }).observe(status, { childList: true, characterData: true, subtree: true });
  });
  await pasteAlone(page, manyRows(1_200));
  await expect.poll(() => layerCount(page), { timeout: 20_000 }).toBeGreaterThan(1_200);
  const seen = await page.evaluate(() => document.documentElement.dataset["seen"] ?? "");
  expect(seen).toContain("Pasting a large page…");
  expect(await statusOf(page)).toContain("Saved locally");
});

test("a page that the browser cannot save changes nothing", async ({ page }) => {
  await page.goto("/");
  await pasteAlone(page, sheet("<p>before1</p>"));
  const layers = await layerCount(page);
  const before = await savedFiles(page);

  // Leave less room than the page needs.
  await page.evaluate(() => {
    for (let size = 1_000_000; size >= 10_000; size = Math.floor(size / 2))
      for (let index = 0; index < 20; index += 1)
        try {
          localStorage.setItem(`filler-${String(size)}-${String(index)}`, "x".repeat(size));
        } catch {
          break;
        }

    localStorage.removeItem("filler-125000-0");
  });

  await page.evaluate((html) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", html);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, manyRows(900));
  await expect(page.locator("output.status")).toContainText("no room left to save the content");
  expect(await layerCount(page)).toBe(layers);
  expect(await savedFiles(page)).toEqual(before);

  // Work goes on, and it is still saved.
  await page.getByRole("button", { name: "Rectangle", exact: true }).first().click();
  await page.mouse.move(900, 700);
  await page.mouse.down();
  await page.mouse.move(980, 760);
  await page.mouse.up();
  await expect(page.locator("output.status")).toHaveText("Saved locally");
  expect(await savedFiles(page)).not.toEqual(before);
});
