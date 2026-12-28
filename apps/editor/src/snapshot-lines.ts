import {
  initialWebSnapshotStyle,
  type WebSnapshotElementNode,
  type WebSnapshotNode,
  type WebSnapshotRect,
  type WebSnapshotStyle,
  type WebSnapshotTextNode,
} from "@draftroom/core";
import { round } from "@draftroom/page-snapshot";
import { Struct } from "effect";
import { drawsBox, isInline, isInlineBox, lineHeightOf } from "./snapshot-text.ts";
import { nonNegativePixels } from "./snapshot-type.ts";

type Side = "top" | "right" | "bottom" | "left";

/** What a rewritten part of a page tells the converter besides its styles. */
export type LayoutNote = {
  /** Distances to the neighbors in the layout, which can be negative. */
  readonly margins?: Partial<Readonly<Record<Side, number>>>;
  /** The layer keeps to the start of its line, where the margin holds it in place. */
  readonly pinned?: true;
  /** Cell of a table, which is always as large as its tracks. */
  readonly fills?: true;
  /** Tracks of a table that make room when its text changes. */
  readonly tracks?: { readonly columns: string; readonly rows: string };
};

export type LayoutNotes = Map<WebSnapshotNode, LayoutNote>;

const verticalSides = { start: "Top", end: "Bottom" } as const;

const horizontalSides = { start: "Left", end: "Right" } as const;

/** Room for the content of an element, inside its border and its padding. */
export function roomInside({ rect, style }: WebSnapshotElementNode): WebSnapshotRect {
  const taken = (side: "Top" | "Right" | "Bottom" | "Left") =>
    nonNegativePixels(style[`border${side}Width`]) + nonNegativePixels(style[`padding${side}`]);

  const left = taken(horizontalSides.start);
  const top = taken(verticalSides.start);

  return {
    x: round(rect.x + left),
    y: round(rect.y + top),
    width: Math.max(0, round(rect.width - left - taken(horizontalSides.end))),
    height: Math.max(0, round(rect.height - top - taken(verticalSides.end))),
  };
}

const px = (value: number) => String(round(value)) + "px";

const endOf = ({ x, width }: WebSnapshotRect) => x + width;

const bottomOf = ({ y, height }: WebSnapshotRect) => y + height;

function around(rects: readonly WebSnapshotRect[]): WebSnapshotRect {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));

  return {
    x: round(x),
    y: round(y),
    width: round(Math.max(...rects.map(endOf)) - x),
    height: round(Math.max(...rects.map(bottomOf)) - y),
  };
}

type TextLeaf = {
  readonly kind: "text";
  readonly node: WebSnapshotTextNode;
  readonly from: number;
  readonly to: number;
  readonly rect: WebSnapshotRect;
  /** Inline elements with a box of their own, from the outermost one. */
  readonly boxes: readonly WebSnapshotElementNode[];
  readonly link: WebSnapshotElementNode | undefined;
};

type AtomLeaf = {
  readonly kind: "atom";
  readonly node: WebSnapshotNode;
  readonly rect: WebSnapshotRect;
  readonly boxes: readonly WebSnapshotElementNode[];
};

type Leaf = TextLeaf | AtomLeaf;

type Row = { readonly leaves: Leaf[]; readonly breaks: readonly WebSnapshotNode[] };

/** Whether an inline element is more than a style of its text. */
const isBoxed = (node: WebSnapshotElementNode) =>
  drawsBox(node) ||
  nonNegativePixels(node.style.paddingLeft) > 0 ||
  nonNegativePixels(node.style.paddingRight) > 0;

/** Whether a line holds something that a text cannot hold. */
export const hasBoxes = (nodes: readonly WebSnapshotNode[]): boolean =>
  nodes.some(
    (node) =>
      node.kind === "svg" ||
      (node.kind === "element" && (!isInlineBox(node) || isBoxed(node) || hasBoxes(node.children))),
  );

/** Whether something stands on the next line, seen from what comes before it in the text. */
export function startsLine(
  before: WebSnapshotRect,
  rect: WebSnapshotRect,
  mirrored: boolean,
): boolean {
  const lower = rect.y + rect.height / 2 > before.y + before.height / 2 + 2;

  return lower && (mirrored ? endOf(rect) > before.x + 1 : rect.x < endOf(before) - 1);
}

function readRows(nodes: readonly WebSnapshotNode[], mirrored: boolean): readonly Row[] {
  const rows: Row[] = [];
  let breaks: WebSnapshotNode[] = [];

  const add = (leaf: Leaf) => {
    const row = rows.at(-1);
    const before = row?.leaves.at(-1);

    if (row === undefined || before === undefined || breaks.length > 0)
      rows.push({ leaves: [leaf], breaks });
    else if (startsLine(before.rect, leaf.rect, mirrored)) rows.push({ leaves: [leaf], breaks });
    else row.leaves.push(leaf);
    breaks = [];
  };

  const walk = (
    list: readonly WebSnapshotNode[],
    boxes: readonly WebSnapshotElementNode[],
    link: WebSnapshotElementNode | undefined,
  ): void => {
    for (const node of list) {
      if (node.kind === "break") breaks.push(node);
      else if (node.kind === "text") {
        const lines = node.lines ?? [{ start: 0, rect: node.rect }];

        for (const [index, { start, rect }] of lines.entries()) {
          const to = lines[index + 1]?.start ?? node.text.length;

          // Only a text that keeps its spaces shows a line without letters.
          if (node.text.slice(start, to).trim() !== "")
            add({ kind: "text", node, from: start, to, rect, boxes, link });
        }
      } else if (node.kind === "svg" || !isInlineBox(node))
        add({ kind: "atom", node, rect: node.rect, boxes });
      else if (isBoxed(node) && node.children.length === 0)
        add({ kind: "atom", node: { ...node, children: [] }, rect: node.rect, boxes });
      else
        walk(
          node.children,
          isBoxed(node) ? [...boxes, node] : boxes,
          node.href === undefined ? link : node,
        );
    }
  };

  walk(nodes, [], undefined);

  return rows;
}

/** Styles of letters. The other styles of a text belong to the element around it. */
const letterStyles = [
  "color",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "textAlign",
  "textTransform",
  "textDecorationLine",
  "textDecorationColor",
  "textDecorationStyle",
  "textDecorationThickness",
  "textUnderlineOffset",
  "whiteSpace",
  "textWrap",
  "wordBreak",
  "overflowWrap",
  "fontOpticalSizing",
  "fontVariationSettings",
  "fontFeatureSettings",
  "fontVariantLigatures",
  "fontVariantNumeric",
  "fontVariantCaps",
  "webkitTextFillColor",
  "webkitTextStrokeWidth",
  "webkitTextStrokeColor",
  "paintOrder",
  "backgroundClip",
  "direction",
  "writingMode",
  "textOrientation",
  "textIndent",
  "textShadow",
  "wordSpacing",
] as const satisfies readonly (keyof WebSnapshotStyle)[];

const lettersOnly = (style: WebSnapshotStyle): WebSnapshotStyle => ({
  ...initialWebSnapshotStyle,
  ...Struct.pick(style, letterStyles),
});

type Lines = {
  readonly notes: LayoutNotes;
  /** First and last thing inside each inline element that draws a box. */
  readonly ends: ReadonlyMap<WebSnapshotElementNode, readonly [Leaf, Leaf]>;
  /** One style object for texts that share one, because a text compares them. */
  readonly styles: Map<WebSnapshotStyle, WebSnapshotStyle>;
};

/** Box of the letters on a line without the spaces around them, as high as the line. */
function letterBox({ node, from, to, rect }: TextLeaf, line: number): WebSnapshotRect {
  const lead = from === 0 ? (node.lead ?? 0) : 0;
  const trail = to === node.text.length ? (node.trail ?? 0) : 0;
  const mirrored = node.style.direction === "rtl";

  return {
    x: round(rect.x + (mirrored ? trail : lead)),
    y: round(rect.y - (line - rect.height) / 2),
    width: Math.max(1, round(rect.width - lead - trail)),
    height: round(line),
  };
}

/** The parts of the text that some lines show, with the links and breaks between them. */
function sliceText(
  leaves: readonly TextLeaf[],
  breaks: ReadonlyMap<TextLeaf, readonly WebSnapshotNode[]>,
  styleFor: (style: WebSnapshotStyle) => WebSnapshotStyle,
): readonly WebSnapshotNode[] {
  const groups: [TextLeaf, ...TextLeaf[]][] = [];

  for (const leaf of leaves) {
    const group = groups.at(-1);

    if (group?.[0].node === leaf.node) group.push(leaf);
    else groups.push([leaf]);
  }

  const partOf = (group: (typeof groups)[number]): readonly WebSnapshotNode[] => {
    const [first] = group;
    const last = group.at(-1) ?? first;
    const { node, link, from } = first;

    const text: WebSnapshotTextNode = {
      kind: "text",
      text: node.text.slice(from, last.to),
      rect: around(group.map(({ rect }) => rect)),
      style: styleFor(node.style),
      ...(group.length > 1 && {
        lines: group.map((leaf) => ({ start: leaf.from - from, rect: leaf.rect })),
      }),
      ...(from === 0 && node.lead !== undefined && { lead: node.lead }),
    };

    const linked: WebSnapshotNode =
      link?.href === undefined
        ? text
        : {
            kind: "element",
            tagName: "A",
            href: link.href,
            rect: text.rect,
            style: { ...lettersOnly(node.style), display: "inline" },
            children: [text],
          };

    return (breaks.get(first) ?? []).concat(linked);
  };

  return groups.flatMap(partOf);
}

/** Text of its own for a part of a line, or for lines without anything else in them. */
function textBlock(
  leaves: readonly TextLeaf[],
  { styles }: Pick<Lines, "styles">,
  options: {
    readonly line?: number;
    readonly room?: WebSnapshotRect;
    readonly align?: string;
    readonly breaks?: ReadonlyMap<TextLeaf, readonly WebSnapshotNode[]>;
  } = {},
): WebSnapshotElementNode | undefined {
  const [first] = leaves;

  if (first === undefined) return undefined;
  const { line, room, align, breaks = new Map<TextLeaf, readonly WebSnapshotNode[]>() } = options;

  const styleFor = (style: WebSnapshotStyle) => {
    if (line === undefined) return style;
    const known = styles.get(style) ?? { ...style, lineHeight: px(line) };
    styles.set(style, known);

    return known;
  };

  const box = around(
    leaves.map((leaf) => letterBox(leaf, line ?? lineHeightOf(leaf.node.style, leaf.rect.height))),
  );

  return {
    kind: "element",
    tagName: "SPAN",
    rect: room === undefined ? box : { ...box, x: room.x, width: room.width },
    style: {
      ...lettersOnly(styleFor(first.node.style)),
      ...(align !== undefined && { textAlign: align }),
    },
    children: sliceText(leaves, breaks, styleFor),
  };
}

const isPlaced = ({ verticalAlign = "baseline" }: WebSnapshotStyle) => verticalAlign !== "baseline";

const hasLetters = (node: WebSnapshotNode): boolean =>
  node.kind === "text"
    ? node.text.trim() !== ""
    : node.kind === "element" && node.children.some(hasLetters);

/** One line of an inline element that draws a box around its part of the text. */
function boxItem(
  box: WebSnapshotElementNode,
  leaves: readonly Leaf[],
  depth: number,
  lines: Lines,
): WebSnapshotElementNode | undefined {
  const [first] = leaves;

  if (first === undefined) return undefined;
  const { lines: parts, ...rest } = box;
  const middle = first.rect.y + first.rect.height / 2;

  const rect = parts?.find((part) => middle > part.y && middle < bottomOf(part)) ?? box.rect;
  const { style } = box;
  const top = nonNegativePixels(style.paddingTop) + nonNegativePixels(style.borderTopWidth);

  const bottom =
    nonNegativePixels(style.paddingBottom) + nonNegativePixels(style.borderBottomWidth);

  const content = Math.max(1, round(rect.height - top - bottom));
  const items = itemsOf(leaves, depth, lines, content);

  if (items.length === 0) return undefined;
  const ends = lines.ends.get(box);
  const starts = ends?.[0] === first;
  const stops = ends?.[1] === leaves.at(-1);
  const mirrored = style.direction === "rtl";
  const left = mirrored ? stops : starts;
  const right = mirrored ? starts : stops;
  const borderLeft = left ? nonNegativePixels(style.borderLeftWidth) : 0;
  const borderRight = right ? nonNegativePixels(style.borderRightWidth) : 0;
  const { gap, edges } = spread(items);
  const inside = around(items.map((item) => item.rect));

  for (const [node, margin] of edges) noteOn(lines.notes, node, { margins: { left: margin } });

  const node: WebSnapshotElementNode = {
    ...rest,
    rect,
    style: {
      ...style,
      display: "flex",
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "baseline",
      justifyContent: "normal",
      columnGap: px(gap),
      textAlign: "start",
      paddingLeft: px(Math.max(0, inside.x - rect.x - borderLeft)),
      paddingRight: px(Math.max(0, endOf(rect) - endOf(inside) - borderRight)),
      ...(!left && {
        borderLeftWidth: "0px",
        borderLeftStyle: "none",
        borderTopLeftRadius: "0px",
        borderBottomLeftRadius: "0px",
      }),
      ...(!right && {
        borderRightWidth: "0px",
        borderRightStyle: "none",
        borderTopRightRadius: "0px",
        borderBottomRightRadius: "0px",
      }),
    },
    children: items,
  };

  // The box of an inline element reaches out of its line without making the line taller.
  const reach = (lineHeightOf(style, content) - content) / 2;

  noteOn(lines.notes, node, { margins: { top: reach - top, bottom: reach - bottom } });

  return node;
}

/** Add to what is known about a node. */
export function noteOn(notes: LayoutNotes, node: WebSnapshotNode, note: LayoutNote): void {
  const known = notes.get(node);

  notes.set(node, {
    ...known,
    ...note,
    ...(note.margins !== undefined && { margins: { ...known?.margins, ...note.margins } }),
  });
}

/** Distances between things on a line, as one gap where they are all the same. */
function spread(items: readonly WebSnapshotNode[]) {
  const gaps = items.slice(1).map((item, index) => {
    const before = items[index];

    return before === undefined ? 0 : round(item.rect.x - endOf(before.rect));
  });

  const [first = 0] = gaps;
  const even = first > 0 && gaps.every((gap) => Math.abs(gap - first) < 0.2);

  const edges = new Map<WebSnapshotNode, number>();

  if (!even)
    for (const [index, item] of items.slice(1).entries()) {
      const gap = gaps[index] ?? 0;

      if (Math.abs(gap) > 0.2) edges.set(item, gap);
    }

  return { gap: even ? first : 0, edges };
}

/** Texts and boxes of a line. A box holds everything that stands in it. */
function itemsOf(
  leaves: readonly Leaf[],
  depth: number,
  lines: Lines,
  line?: number,
): readonly WebSnapshotNode[] {
  const groups: { readonly box: WebSnapshotElementNode | undefined; readonly leaves: Leaf[] }[] =
    [];

  for (const leaf of leaves) {
    const box = leaf.boxes[depth];
    const group = groups.at(-1);
    const before = group?.leaves.at(-1);

    const joins =
      group !== undefined &&
      group.box === box &&
      (box !== undefined ||
        (leaf.kind === "text" &&
          before?.kind === "text" &&
          Math.abs(leaf.rect.x - endOf(before.rect)) <= 1.5 &&
          leaf.node.style.fontSize === before.node.style.fontSize &&
          leaf.node.style.fontFamily === before.node.style.fontFamily &&
          leaf.node.style.verticalAlign === before.node.style.verticalAlign));

    if (joins) group.leaves.push(leaf);
    else groups.push({ box, leaves: [leaf] });
  }

  return groups
    .flatMap(({ box, leaves: part }): readonly WebSnapshotNode[] => {
      const [first] = part;

      if (box !== undefined) return [boxItem(box, part, depth + 1, lines)].filter(isPresent);

      if (first?.kind === "atom") return [first.node];
      const texts = part.filter((leaf) => leaf.kind === "text");

      return [
        textBlock(texts, lines, { align: "start", ...(line !== undefined && { line }) }),
      ].filter(isPresent);
    })
    .toSorted((a, b) => a.rect.x - b.rect.x);
}

const isPresent = <T>(value: T | undefined): value is T => value !== undefined;

const justifications: ReadonlyMap<string, string> = new Map([
  ["center", "center"],
  ["-webkit-center", "center"],
  ["right", "flex-end"],
  ["-webkit-right", "flex-end"],
]);

/** Side from which a line fills, seen on the page and not in the direction of its text. */
function justifyOf({ textAlign, direction }: WebSnapshotStyle): string {
  const named = justifications.get(textAlign);

  if (named !== undefined) return named;
  const mirrored = direction === "rtl";

  if (textAlign === "left" || textAlign === "-webkit-left") return "flex-start";

  return (textAlign === "end") === mirrored ? "flex-start" : "flex-end";
}

/** Top and bottom of what stands on a line. */
const extentOf = ({ leaves }: Row): WebSnapshotRect =>
  around(
    leaves.map((leaf) =>
      leaf.kind === "atom"
        ? leaf.rect
        : letterBox(leaf, lineHeightOf(leaf.node.style, leaf.rect.height)),
    ),
  );

const hasBox = ({ leaves }: Row) =>
  leaves.some(({ kind, boxes }) => kind === "atom" || boxes.length > 0);

export type LineRun = {
  /** Rows of texts and boxes, and texts that wrap, from top to bottom. */
  readonly blocks: readonly WebSnapshotNode[];
  /** Styles and content for the element itself when the run is a single line. */
  readonly single:
    | { readonly style: Partial<WebSnapshotStyle>; readonly items: readonly WebSnapshotNode[] }
    | undefined;
};

/**
 * Turn inline content with boxes in it into rows, the way pasted markup is cut. Lines without a box
 * stay one text that wraps. Every other line becomes a row of texts and boxes.
 *
 * @param room - Room for the lines. Its top and bottom are the edges of the content beside them.
 * @param form - A single line can become the element itself, or a row in it.
 */
export function splitLines(
  nodes: readonly WebSnapshotNode[],
  style: WebSnapshotStyle,
  room: WebSnapshotRect,
  notes: LayoutNotes,
  form: "element" | "rows" = "element",
): LineRun {
  const rows = readRows(nodes, style.direction === "rtl");
  const ends = new Map<WebSnapshotElementNode, [Leaf, Leaf]>();

  for (const leaf of rows.flatMap(({ leaves }) => leaves))
    for (const box of leaf.boxes) {
      const known = ends.get(box);

      if (known === undefined) ends.set(box, [leaf, leaf]);
      else known[1] = leaf;
    }

  const lines: Lines = { notes, ends, styles: new Map() };
  const justify = justifyOf(style);

  const rowOf = (row: Row, box: WebSnapshotRect) => {
    const items = itemsOf(row.leaves, 0, lines);
    const { gap, edges } = spread(items);
    const [first] = items;

    if (justify === "flex-start" && first !== undefined && Math.abs(first.rect.x - box.x) > 0.2)
      edges.set(first, round(first.rect.x - box.x));

    for (const [node, left] of edges) noteOn(notes, node, { margins: { left } });
    const words = row.leaves.some(({ kind }) => kind === "text");

    for (const item of items) {
      const atom = row.leaves.some(({ kind, node }) => kind === "atom" && node === item);
      const own = item.kind === "element" ? item.children.find(hasLetters) : undefined;

      const placed = atom
        ? !words || own === undefined || isPlaced(item.style)
        : isPlaced(item.style) || (own !== undefined && isPlaced(own.style));

      if (placed)
        noteOn(notes, item, {
          pinned: true,
          margins: { top: round(item.rect.y - box.y), bottom: 0 },
        });
    }

    return {
      items,
      style: {
        display: "flex",
        flexDirection: "row",
        flexWrap: "nowrap",
        alignItems: words ? "baseline" : "flex-start",
        justifyContent: justify,
        columnGap: px(gap),
      },
    };
  };

  const [only] = rows;

  if (rows.length === 1 && only !== undefined && form === "element")
    return { blocks: [], single: hasBox(only) ? rowOf(only, room) : undefined };

  const blocks: WebSnapshotNode[] = [];
  const strut = nonNegativePixels(style.lineHeight);
  let edge = room.y;

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];

    if (row === undefined) continue;

    if (hasBox(row)) {
      const extent = extentOf(row);
      const boxesOnly = row.leaves.every(({ kind }) => kind === "atom");
      const top = boxesOnly ? Math.min(edge, extent.y) : extent.y;

      const bottom = !boxesOnly
        ? bottomOf(extent)
        : index === rows.length - 1
          ? Math.max(bottomOf(extent), bottomOf(room))
          : Math.max(bottomOf(extent), top + strut);

      const rect = { ...room, y: round(top), height: round(bottom - top) };
      const { items, style: own } = rowOf(row, rect);

      blocks.push({
        kind: "element",
        tagName: "DIV",
        name: "Line",
        rect,
        style: { ...initialWebSnapshotStyle, ...own },
        children: items,
      });
      edge = bottom;
      continue;
    }

    const texts: TextLeaf[] = [];
    const breaks = new Map<TextLeaf, readonly WebSnapshotNode[]>();

    for (let next: Row | undefined = row; next !== undefined && !hasBox(next); next = rows[index]) {
      const part = next.leaves.filter((leaf) => leaf.kind === "text");
      const [first] = part;

      if (first !== undefined && texts.length > 0) breaks.set(first, next.breaks);
      texts.push(...part);
      index += 1;
    }

    index -= 1;
    const block = textBlock(texts, lines, { room, align: style.textAlign, breaks });

    if (block === undefined) continue;
    blocks.push(block);
    edge = bottomOf(block.rect);
  }

  return { blocks, single: undefined };
}

/** Place blocks below each other, with the distances that the page shows between them. */
export function stackBlocks(
  blocks: readonly WebSnapshotNode[],
  room: WebSnapshotRect,
  notes: LayoutNotes,
  first: "measured" | "aligned" = "measured",
): void {
  let at = room.y;

  for (const [index, block] of blocks.entries()) {
    const above = round(block.rect.y - at);
    const left = round(block.rect.x - room.x);

    // Letters stand on whole pixels, so their line can be drawn a little beside its place.
    const top = Math.abs(above) <= 1 || (index === 0 && first === "aligned") ? 0 : above;
    at = (index === 0 && first === "aligned" ? block.rect.y : at + top) + block.rect.height;

    if (top !== 0 || Math.abs(left) > 1)
      noteOn(notes, block, {
        margins: { ...(top !== 0 && { top }), ...(Math.abs(left) > 1 && { left }) },
      });
  }
}

/** One text for inline content that has nothing but letters. */
export function wordsBlock(
  nodes: readonly WebSnapshotNode[],
  style: WebSnapshotStyle,
  room: WebSnapshotRect,
): WebSnapshotElementNode | undefined {
  const rows = readRows(nodes, style.direction === "rtl");

  if (rows.length === 0) return undefined;
  const extent = around(rows.map(extentOf));

  return {
    kind: "element",
    tagName: "SPAN",
    rect: { ...extent, x: room.x, width: room.width },
    style: lettersOnly(style),
    children: nodes.filter((node) => isInline(node)),
  };
}
