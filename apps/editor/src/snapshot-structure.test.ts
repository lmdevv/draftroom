import {
  initialWebSnapshotStyle,
  LayerId,
  webSnapshotClipboardVersion,
  type Layer,
  type WebSnapshotElementNode,
  type WebSnapshotNode,
  type WebSnapshotRect,
  type WebSnapshotStyle,
} from "@draftroom/core";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { convertSnapshotDocument } from "./snapshot-convert.ts";

const letter = 8;

const line = 24;

const styleOf = (style: Partial<WebSnapshotStyle> = {}): WebSnapshotStyle => ({
  ...initialWebSnapshotStyle,
  fontFamily: "Arial",
  lineHeight: String(line) + "px",
  ...style,
});

const rectOf = (x: number, y: number, width: number, height: number): WebSnapshotRect => ({
  x,
  y,
  width,
  height,
});

const words = (text: string, x: number, y: number, style = styleOf()): WebSnapshotNode => ({
  kind: "text",
  text,
  rect: rectOf(x, y + 3, text.length * letter, 18),
  style,
  ...(text.startsWith(" ") && { lead: letter }),
  ...(text.endsWith(" ") && { trail: letter }),
});

const element = (
  tagName: string,
  rect: WebSnapshotRect,
  style: Partial<WebSnapshotStyle>,
  children: readonly WebSnapshotNode[],
  more: Partial<WebSnapshotElementNode> = {},
): WebSnapshotElementNode => ({
  kind: "element",
  tagName,
  rect,
  style: styleOf(style),
  children,
  ...more,
});

const badgeStyle = {
  display: "inline",
  backgroundColor: "rgb(219, 234, 254)",
  paddingLeft: "6px",
  paddingRight: "6px",
  paddingTop: "2px",
  paddingBottom: "2px",
} as const;

const badge = (text: string, x: number, y: number) =>
  element("SPAN", rectOf(x, y + 1, text.length * letter + 12, 22), badgeStyle, [
    words(text, x + 6, y, styleOf(badgeStyle)),
  ]);

const convert = (child: WebSnapshotNode) => {
  let next = 0;

  const { layers } = Effect.runSync(
    convertSnapshotDocument(
      {
        version: webSnapshotClipboardVersion,
        mode: "page",
        title: "Page",
        viewportWidth: 400,
        contentHeight: 400,
        htmlBackgroundColor: "rgba(0, 0, 0, 0)",
        htmlBackgroundImage: "none",
        omissions: [],
        body: element("BODY", rectOf(0, 0, 400, 400), {}, [child]),
      },
      { origin: { x: 0, y: 0 } },
      () => LayerId.make("layer-" + String(++next)),
    ),
  );

  return layers;
};

/** Kinds, layouts and texts of the layers inside the page, by depth. */
function outline(layers: readonly Layer[]): readonly string[] {
  const depths = new Map<string, number>();

  return layers.slice(1).map((layer) => {
    const depth = (depths.get(layer.parent ?? "") ?? -1) + 1;
    depths.set(layer.id, depth);

    return (
      "  ".repeat(depth) +
      (layer.kind === "Text" ? layer.text : [layer.name, layer.layout?.direction ?? ""].join(" "))
    );
  });
}

describe("lines with boxes", () => {
  it("puts a badge in a row with the words around it, at one distance", () => {
    const layers = convert(
      element("P", rectOf(0, 0, 300, line), {}, [
        words("Hello ", 0, 0),
        badge("New", 48, 0),
        words(" there", 84, 0),
      ]),
    );

    expect(outline(layers)).toEqual([
      "Paragraph row",
      "  Hello",
      "  Frame row",
      "    New",
      "  there",
    ]);
    expect(layers[1]?.layout?.gap).toBe(letter);
    expect(layers[3]?.radius).toBe(0);
  });

  it("keeps lines without a box as one text that wraps", () => {
    const text = "and then two more lines";

    const layers = convert(
      element("P", rectOf(0, 0, 100, line * 3), {}, [
        words("A ", 0, 0),
        badge("New", 16, 0),
        {
          kind: "text",
          text,
          rect: rectOf(0, line + 3, 96, line + 18),
          style: styleOf(),
          lines: [
            { start: 0, rect: rectOf(0, line + 3, 64, 18) },
            { start: 9, rect: rectOf(0, line * 2 + 3, 96, 18) },
          ],
        },
      ]),
    );

    expect(outline(layers)).toEqual([
      "Paragraph column",
      "  Line row",
      "    A",
      "    Frame row",
      "      New",
      "  " + text,
    ]);
    expect(layers.at(-1)?.textWrap ?? "wrap").toBe("wrap");
  });

  it("cuts the border and the corners where a badge goes on in the next line", () => {
    const style = {
      ...badgeStyle,
      borderLeftWidth: "1px",
      borderLeftStyle: "solid",
      borderRightWidth: "1px",
      borderRightStyle: "solid",
      borderTopLeftRadius: "4px",
      borderTopRightRadius: "4px",
      borderBottomLeftRadius: "4px",
      borderBottomRightRadius: "4px",
    } as const;

    const first = rectOf(0, 1, 7 + 40, 22);
    const second = rectOf(0, line + 1, 32 + 7, 22);

    const layers = convert(
      element("P", rectOf(0, 0, 60, line * 2), {}, [
        element(
          "SPAN",
          rectOf(0, 1, 47, line + 22),
          style,
          [
            {
              kind: "text",
              text: "First last",
              rect: rectOf(0, 3, 47, line + 18),
              style: styleOf(style),
              lines: [
                { start: 0, rect: rectOf(7, 3, 40, 18) },
                { start: 6, rect: rectOf(0, line + 3, 32, 18) },
              ],
            },
          ],
          { lines: [first, second] },
        ),
      ]),
    );

    const [start, end] = layers.filter(({ name }) => name === "Frame");
    expect(start?.radius).toEqual({ topLeft: 4, topRight: 0, bottomRight: 0, bottomLeft: 4 });
    expect(end?.radius).toEqual({ topLeft: 0, topRight: 4, bottomRight: 4, bottomLeft: 0 });
  });

  it.each(Array.from({ length: 60 }, (_, seed) => seed + 1))(
    "keeps every word in its order, whatever stands in the lines, seed %i",
    (seed) => {
      let state = seed * 7_919;

      const next = (limit: number) => {
        state = (state * 48_271) % 2_147_483_647;

        return state % limit;
      };

      const texts = Array.from(
        { length: 1 + next(24) },
        (_, index) => String(index).padStart(2, "0") + "x".repeat(1 + next(7)),
      );

      let x = 0;
      let y = 0;

      const nodes = texts.map((text) => {
        const boxed = next(2) === 0;
        const width = text.length * letter + (boxed ? 12 : 0);

        if (x + width > 200) {
          x = 0;
          y += line;
        }

        const node = boxed ? badge(text, x, y) : words(text, x, y);
        x += width + letter;

        return node;
      });

      const layers = convert(element("P", rectOf(0, 0, 200, y + line), {}, nodes));

      const shown = layers.flatMap((layer) =>
        layer.kind === "Text" ? Array.from(layer.text.matchAll(/\d\dx+/g), ([word]) => word) : [],
      );

      expect(shown).toEqual(texts);
    },
  );
});

const bullet = (x: number, y: number) =>
  element(
    "SPAN",
    rectOf(x, y + 10, 5, 5),
    { position: "absolute", backgroundColor: "rgb(0, 0, 0)" },
    [],
    { name: "Bullet" },
  );

const item = (text: string, y: number) =>
  element("LI", rectOf(40, y, 260, line), { display: "list-item" }, [
    bullet(24, y),
    words(text, 40, y),
  ]);

describe("lists", () => {
  it("puts each marker in front of its item, and keeps the distance between items", () => {
    const layers = convert(
      element("UL", rectOf(0, 0, 300, line * 2 + 8), { paddingLeft: "40px" }, [
        item("One", 0),
        item("Two", line + 8),
      ]),
    );

    expect(outline(layers)).toEqual([
      "List column",
      "  List item row",
      "    Bullet ",
      "    One",
      "  List item row",
      "    Bullet ",
      "    Two",
    ]);
    expect(layers[1]?.layout?.paddingSides?.left).toBe(24);
    expect(layers[5]?.otherStyles).toEqual({ "margin-top": "8px" });
  });
});

const cell = (
  text: string,
  [x, y, width]: readonly [number, number, number],
  style: Partial<WebSnapshotStyle> = {},
  more: Partial<WebSnapshotElementNode> = {},
) =>
  element(
    "TD",
    rectOf(x, y, width, line),
    { display: "table-cell", ...style },
    [words(text, x, y)],
    more,
  );

const table = (
  style: Partial<WebSnapshotStyle>,
  rows: readonly (readonly WebSnapshotElementNode[])[],
  row: Partial<WebSnapshotStyle> = {},
) =>
  element("TABLE", rectOf(0, 0, 200, line * rows.length), { display: "table", ...style }, [
    element(
      "TBODY",
      rectOf(0, 0, 200, line * rows.length),
      { display: "table-row-group" },
      rows.map((cells, index) =>
        element("TR", rectOf(0, line * index, 200, line), { display: "table-row", ...row }, cells),
      ),
    ),
  ]);

const bordered = (layers: readonly Layer[]) => layers.filter(({ border }) => border !== undefined);

describe("tables", () => {
  it("becomes a grid whose cells know their tracks", () => {
    const layers = convert(
      table({}, [
        [cell("Wide", [0, 0, 200])],
        [cell("Left", [0, line, 80]), cell("Right", [80, line, 120])],
      ]),
    );

    expect(outline(layers)).toEqual([
      "Table grid",
      "  Table cell column",
      "    Wide",
      "  Table cell column",
      "    Left",
      "  Table cell column",
      "    Right",
    ]);
    expect(layers[1]?.layout?.grid?.columns).toBe("minmax(0px, 80fr) minmax(0px, 120fr)");
    expect(layers[2]?.gridCell).toEqual({ column: "1 / span 2", row: "1" });
    expect(layers[6]?.gridCell).toEqual({ column: "2", row: "2" });
  });

  it("gives the line of a row to its cells only where borders collapse", () => {
    const rows = [[cell("One", [0, 0, 200])], [cell("Two", [0, line, 200])]];
    const row = { borderBottomWidth: "1px", borderBottomStyle: "solid" };

    expect(bordered(convert(table({ borderCollapse: "collapse" }, rows, row)))).toHaveLength(2);
    expect(bordered(convert(table({}, rows, row)))).toHaveLength(0);
  });

  it("shows the color of a row behind its cells", () => {
    const layers = convert(
      table(
        {},
        [
          [
            cell("One", [0, 0, 100]),
            cell("Two", [100, 0, 100], { backgroundColor: "rgb(255, 0, 0)" }),
          ],
        ],
        {
          backgroundColor: "rgb(0, 0, 255)",
        },
      ),
    );

    expect(
      layers
        .filter(({ kind }) => kind === "Frame")
        .slice(2)
        .map(({ fill }) => fill),
    ).toEqual(["#0000ff", "#ff0000"]);
  });
});
