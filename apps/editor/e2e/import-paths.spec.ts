import type { DesignFile, Layer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Schema } from "effect";
import { enable, invoke, savedDesign } from "./mcp-client.ts";
import { pasteAlone } from "./paste-fixture.ts";
import { copySnapshot, launchSnapshotBrowser, type SnapshotBrowser } from "./snapshot-browser.ts";
import { startSnapshotFixtureServer } from "./snapshot-extension-fixture.ts";

const cell = "border:1px solid #334155;padding:6px 10px";

const badge = "padding:2px 6px;background:#dbeafe;border-radius:4px";

/** One thing each that a page draws in its own way, with every style written out. */
const snippets = [
  {
    name: "text field",
    html: `<input value="ada" style="width:200px;padding:8px 12px;border:1px solid #cbd5e1;border-radius:8px;font:14px/20px Arial">`,
  },
  {
    name: "hint",
    html: `<input placeholder="Search" style="width:200px;padding:8px;border:1px solid #cbd5e1">`,
  },
  { name: "plain field", html: `<input value="ada">` },
  {
    name: "password",
    html: `<input type="password" placeholder="Secret word" value="hunter2" style="width:200px">`,
  },
  {
    name: "text area",
    html: `<textarea style="width:200px;height:60px;padding:8px;border:1px solid #cbd5e1;font:14px/20px Arial">Two
lines</textarea>`,
  },
  {
    name: "list box",
    html: `<select style="width:160px;padding:6px 10px;border:1px solid #cbd5e1;background:#ffffff"><option>One</option><option>Two</option></select>`,
  },
  {
    name: "second choice",
    html: `<select style="width:160px;padding:6px 10px;border:1px solid #cbd5e1;background:#ffffff"><option value="a">One</option><option value="b" selected>Two</option></select>`,
  },
  {
    name: "form with a hidden field",
    html: `<form><input type="hidden" name="token" value="kept-out"><button style="padding:8px 16px;border:0;border-radius:8px;background:#2563eb;color:#ffffff">Send</button></form>`,
  },
  { name: "checkbox", html: `<input type="checkbox" checked>` },
  { name: "empty checkbox", html: `<input type="checkbox">` },
  { name: "radio", html: `<input type="radio" checked>` },
  { name: "slider", html: `<input type="range" value="50">` },
  { name: "progress", html: `<progress value="0.4"></progress>` },
  { name: "meter", html: `<meter value="0.4"></meter>` },
  { name: "color", html: `<input type="color" value="#16a34a">` },
  {
    name: "button",
    html: `<button style="padding:8px 14px;background:#111827;color:#ffffff;border:0;border-radius:6px;font:14px/20px Arial">Save</button>`,
  },
  { name: "plain button", html: `<button>Press</button>` },
  {
    name: "badge in text",
    html: `<p style="margin:0">Hello there <span style="${badge}">New</span> and more</p>`,
  },
  {
    name: "badge on a line",
    html: `<p style="margin:0">Words that fill the first line of it, then <span style="${badge}">New</span> comes and the text goes on for some more lines without a box</p>`,
  },
  { name: "bullets", html: `<ul style="margin:0"><li>One</li><li>Two</li></ul>` },
  {
    name: "nested list",
    html: `<ul style="margin:0"><li>One<ul style="margin:0"><li>Inner</li></ul></li></ul>`,
  },
  { name: "numbers", html: `<ol start="9" style="margin:0"><li>Nine</li><li>Ten</li></ol>` },
  {
    name: "table",
    html: `<table style="width:300px;border-collapse:collapse"><tr><th style="${cell}">Name</th><th style="${cell}">Qty</th></tr><tr><td style="${cell}">Bolt</td><td style="${cell};text-align:right">4</td></tr></table>`,
  },
  {
    name: "spaced table",
    html: `<table cellpadding="4"><tr><td style="background:#fde68a">A1</td><td rowspan="2" style="background:#bbf7d0">Tall</td></tr><tr><td>B1</td></tr></table>`,
  },
  {
    name: "badge over two lines",
    html: `<p style="margin:0">Words in front of a mark, <span style="${badge};border:1px solid #60a5fa">that is so long that it has to go on in the next line</span>, and more words after it</p>`,
  },
  {
    name: "centered badges",
    html: `<p style="margin:0;text-align:center"><span style="${badge}">One</span> <span style="${badge}">Two</span> and a word</p>`,
  },
  {
    name: "linked badge",
    html: `<p style="margin:0">See <a href="https://example.com/" style="${badge};color:#1d4ed8;text-decoration:none">the guide</a> or <a href="https://example.com/more" style="color:#b91c1c">read on</a></p>`,
  },
  {
    name: "badge in an item",
    html: `<ul style="margin:0"><li>First <span style="${badge}">New</span></li><li style="margin-top:8px">Second</li></ul>`,
  },
  {
    name: "button with a picture",
    html: `<button style="padding:8px 14px;background:#111827;color:#ffffff;border:0;border-radius:6px;font:14px/20px Arial"><svg width="12" height="12" viewBox="0 0 12 12" style="vertical-align:-2px"><path d="M1 1h10v10H1z" fill="#f59e0b"/><path d="M3 3h6v6H3z" fill="#ffffff"/></svg> Save</button>`,
  },
  {
    name: "table with a caption",
    html: `<table style="width:300px;border-collapse:collapse;border:2px solid #0f172a"><caption>Stock</caption><thead style="background:#e2e8f0"><tr style="border-bottom:2px solid #0f172a"><th style="padding:4px;text-align:left">Part</th><th style="padding:4px">Left</th></tr></thead><tbody><tr style="border-bottom:1px solid #cbd5e1"><td style="padding:4px">Bolt</td><td style="padding:4px"><span style="${badge}">Low</span></td></tr><tr><td colspan="2" style="padding:4px;text-align:center">Total</td></tr></tbody></table>`,
  },
] as const;

/** Fields whose text or choice a copy of a live page replaces with an example. */
const typed: ReadonlySet<string> = new Set([
  "text field",
  "plain field",
  "text area",
  "color",
  "second choice",
]);

/** A copy of a live page may leave out the mark in these, because it tells what was chosen. */
const marked: ReadonlySet<string> = new Set(["checkbox", "radio"]);

const markup = `<div id="Cases" style="display:flex;flex-direction:column;box-sizing:border-box;width:360px">${snippets
  .map(
    ({ html }) =>
      `<div style="box-sizing:border-box;width:360px;padding:16px;background:#ffffff;color:#111827;font:16px/24px Arial,sans-serif">${html}</div>`,
  )
  .join("")}</div>`;

const resets = "*{box-sizing:border-box}";

/** What one layer draws, with its depth and its place in the snippet. */
type Drawn = {
  readonly depth: number;
  readonly look: string;
  readonly text: string;
  /** Left, middle, width and height. A text has the ones of its letters. */
  readonly box: readonly [number, number, number, number];
};

const sides = ["top", "right", "bottom", "left"] as const;

function bordersOf({ border }: Layer): string {
  if (border === undefined) return "";
  const { sides: own, ...every } = border;

  return sides
    .map((side) => {
      const { width, color } = (side === "top" ? undefined : own?.[side]) ?? every;

      return width === 0 ? "-" : [width, color].join(" ");
    })
    .join(", ");
}

function lookOf(layer: Layer): string {
  const { kind, fill, fillEnabled, radius, typography, fontSize } = layer;
  const paint = kind !== "Text" && fillEnabled !== true ? "-" : JSON.stringify(fill);

  return kind === "Text"
    ? [kind, paint, fontSize.toFixed(1), typography?.weight, typography?.decoration].join(" ")
    : [kind, paint, JSON.stringify(radius), bordersOf(layer)].join(" ");
}

/** The element that holds one layer for each snippet, and the layers in each of them. */
async function readCases(page: Page): Promise<ReadonlyMap<string, readonly Drawn[]>> {
  const design: DesignFile = await savedDesign(page);
  const layers = design.pages.flatMap((item) => item.layers);
  const children = Map.groupBy(layers, ({ parent }) => parent);

  const cases = Array.from(children.values()).find((list) => list.length === snippets.length) ?? [];

  const boxes = new Map(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll(".camera [data-id]"), (element) => {
        const range = document.createRange();
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const first = element.getAttribute("data-kind") === "Text" ? walker.nextNode() : null;
        let last = first;

        for (let next = walker.nextNode(); next !== null; next = walker.nextNode()) last = next;

        if (first !== null) range.setStartBefore(first);

        if (last !== null) range.setEndAfter(last);
        const box = (first === null ? element : range).getBoundingClientRect();

        return [
          element.getAttribute("data-id") ?? "",
          [box.x, box.y + box.height / 2, box.width, box.height] as const,
        ] as const;
      }),
    ),
  );

  return new Map(
    snippets.map(({ name }, index) => {
      const found: Drawn[] = [];
      const outer = cases[index];
      const [left = 0, middle = 0, , tall = 0] = boxes.get(outer?.id ?? "") ?? [];

      const visit = (parent: Layer, depth: number): void => {
        for (const layer of children.get(parent.id) ?? []) {
          const [x, y, width, height] = boxes.get(layer.id) ?? [0, 0, 0, 0];

          found.push({
            depth,
            look: lookOf(layer),
            text: layer.kind === "Text" ? layer.text : "",
            box: [x - left, y - middle + tall / 2, width, height],
          });
          visit(layer, depth + 1);
        }
      };

      if (outer !== undefined) visit(outer, 0);

      return [name, found];
    }),
  );
}

const describe = ({ depth, look, text, box }: Drawn) =>
  "  ".repeat(depth) + [look, JSON.stringify(text), box.map((edge) => edge.toFixed(1))].join(" | ");

/** Everything that a second way in draws in another way than the first one. */
function differences(
  want: ReadonlyMap<string, readonly Drawn[]>,
  got: ReadonlyMap<string, readonly Drawn[]>,
  examples: boolean,
): readonly string[] {
  return snippets.flatMap(({ name }) => {
    const boxOnly = examples && marked.has(name);
    const first = (want.get(name) ?? []).slice(0, boxOnly ? 1 : undefined);
    const second = (got.get(name) ?? []).slice(0, boxOnly ? 1 : undefined);
    const replaced = examples && (typed.has(name) || boxOnly);

    const same =
      first.length > 0 &&
      first.length === second.length &&
      first.every((layer, index) => {
        const other = second[index];

        if (other === undefined || layer.depth !== other.depth) return false;

        if (replaced) return layer.look.split(" ")[0] === other.look.split(" ")[0];

        return (
          layer.look === other.look &&
          layer.text === other.text &&
          layer.box.every((edge, at) => Math.abs(edge - (other.box[at] ?? 0)) <= 1.25)
        );
      });

    return same
      ? []
      : [[name, ...first.map(describe), "  instead of", ...second.map(describe)].join("\n")];
  });
}

/** Write the snippets as a component would, with style objects and React's names. */
function asJsx(page: Page, html: string): Promise<string> {
  return page.evaluate((source) => {
    const names = new Map([
      ["rowspan", "rowSpan"],
      ["colspan", "colSpan"],
      ["cellpadding", "cellPadding"],
      ["value", "defaultValue"],
      ["checked", "defaultChecked"],
      ["viewbox", "viewBox"],
    ]);

    const empty = new Set(["input", "path"]);
    const template = document.createElement("template");
    template.innerHTML = source;

    const write = (node: Node): string => {
      if (!(node instanceof Element)) return "{" + JSON.stringify(node.textContent) + "}";
      const tag = node.localName;

      const attributes = Array.from(node.attributes, ({ name, value }) => {
        const bar = tag === "progress" || tag === "meter";
        const key = bar && name === "value" ? name : (names.get(name.toLowerCase()) ?? name);

        if (name === "checked") return key;

        // React names the choice of a list on the list itself.
        if (name === "selected") return "";

        if (name !== "style") return key + "=" + JSON.stringify(value);

        const styles = value
          .split(";")
          .filter((part) => part.trim() !== "")
          .map((part) => {
            const colon = part.indexOf(":");

            const property = part
              .slice(0, colon)
              .trim()
              .replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

            return property + ": " + JSON.stringify(part.slice(colon + 1).trim());
          });

        return "style={{ " + styles.join(", ") + " }}";
      });

      const chosen = node.querySelector("option[selected]")?.getAttribute("value");

      if (tag === "select" && chosen != null)
        attributes.push("defaultValue=" + JSON.stringify(chosen));

      if (tag === "textarea")
        attributes.push("defaultValue={" + JSON.stringify(node.textContent) + "}");
      const open = [tag, ...attributes].join(" ");

      return empty.has(tag) || tag === "textarea"
        ? "<" + open + " />"
        : "<" + open + ">" + Array.from(node.childNodes, write).join("") + "</" + tag + ">";
    };

    return Array.from(template.content.childNodes, write).join("");
  }, html);
}

const Created = Schema.Struct({
  nodes: Schema.NonEmptyArray(Schema.Struct({ id: Schema.String })),
});

let site: { readonly baseUrl: string; readonly close: () => Promise<void> };

let browser: SnapshotBrowser;

test.beforeAll(async () => {
  site = await startSnapshotFixtureServer();
  browser = await launchSnapshotBrowser();
});

test.afterAll(async () => {
  await browser.close();
  await site.close();
});

test("the same content gives the same layers, whatever way it comes in", async ({ baseURL }) => {
  test.setTimeout(120_000);
  const editor = await browser.context.newPage();
  await editor.setViewportSize({ width: 1484, height: 1066 });
  await editor.goto(baseURL ?? "");
  // Agents and components write box sizes that count the padding. A page has to say that.
  await pasteAlone(editor, `<style>${resets}</style>` + markup);
  const pasted = await readCases(editor);
  const jsx = await asJsx(editor, markup);

  const compare = async (way: string, examples = false) => {
    expect.soft(differences(pasted, await readCases(editor), examples).join("\n\n"), way).toBe("");
  };

  await pasteAlone(editor, jsx, "text/plain");
  await compare("pasted JSX");
  await pasteAlone(editor, `<!doctype html><style>${resets}</style>` + markup);
  await compare("a saved page");
  const page = await browser.context.newPage();
  await page.goto(site.baseUrl + "/pages/article");
  await page.setContent(`<!doctype html><style>${resets}body{margin:0}</style>` + markup);
  const { text } = await copySnapshot(browser, page, "#Cases");
  await page.close();
  await pasteAlone(editor, text, "text/plain");
  await compare("the extension", true);

  const write = async (
    tool: "write_html" | "write_jsx",
    input: { readonly html: string } | { readonly jsx: string },
  ) => {
    await editor.getByRole("button", { name: "New document", exact: true }).click();
    await expect(editor.locator(".camera [data-id]")).toHaveCount(0);
    const { client } = await enable(editor, true);

    try {
      const { nodes } = Schema.decodeUnknownSync(Created)(
        await invoke(client, "create_artboard", {
          name: "Board",
          styles: { width: "360px", height: "3000px" },
        }),
      );

      await invoke(client, tool, {
        targetNodeId: nodes[0].id,
        mode: "insert-children",
        ...input,
      });
      await compare(tool);
    } finally {
      await client.close();
    }
  };

  await write("write_html", { html: markup });
  await write("write_jsx", { jsx });
});
