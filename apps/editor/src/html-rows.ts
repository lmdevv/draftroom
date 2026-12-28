import { round, textLines, textRange, upright } from "@draftroom/page-snapshot";
import { flowsInLines, isLifted, isUnseen } from "./html-clean.ts";
import type { Drawing } from "./html-drawing.ts";
import { hasOwnBoxLook } from "./import-inline-flow.ts";
import { startsLine } from "./snapshot-lines.ts";

/** Part of a text on one line. */
type TextLeaf = {
  readonly kind: "text";
  readonly node: Text;
  readonly from: number;
  readonly to: number;
  readonly rect: DOMRect;
};

/** A picture, control or other box that stands in the lines as a whole. */
type BoxLeaf = {
  readonly kind: "box";
  readonly element: HTMLElement | SVGSVGElement;
  readonly rect: DOMRect;
};

type Leaf = TextLeaf | BoxLeaf;

type Row = {
  readonly leaves: Leaf[];
  /** Empty lines in front of this one. */
  readonly blank: number;
  /** Words of both directions share the line, so its parts are not in the order of the text. */
  readonly apart?: boolean;
};

/** One thing on a line, with its edges. */
type Item = {
  readonly node: HTMLElement | SVGSVGElement;
  readonly left: number;
  readonly right: number;
};

const atomTags = new Set(["BUTTON", "IMG", "INPUT", "METER", "PROGRESS", "SELECT", "TEXTAREA"]);

const spaces = /[ \t\r\n\f]+/g;

const pixelsOf = (value: string) => Number.parseFloat(value) || 0;

const px = (value: number) => String(round(value)) + "px";

const keepsLines = (css: CSSStyleDeclaration | undefined) =>
  css !== undefined && /^(?:pre|break-spaces)/.test(css.whiteSpace);

const keepsSpaces = (css: CSSStyleDeclaration | undefined) =>
  keepsLines(css) && css?.whiteSpace !== "pre-line";

const boxedElements = new WeakMap<Element, boolean>();

/** Whether an element is drawn as a box and not as a part of the text around it. */
function isBoxed(element: HTMLElement, drawing: Drawing): boolean {
  const known = boxedElements.get(element);

  if (known !== undefined) return known;
  const css = drawing.css(element);

  const boxed =
    element.hasAttribute("hidden") ||
    element.hasAttribute("data-paper-locked") ||
    element.hasAttribute("data-draftroom-locked") ||
    hasOwnBoxLook(
      element,
      { fontSize: pixelsOf(css?.fontSize ?? "16px"), rootFontSize: 16 },
      { color: css?.color ?? "#000000", opacity: 1 },
    );

  boxedElements.set(element, boxed);

  return boxed;
}

function rangeOf(first: Leaf, last: Leaf): Range {
  const range = textRange();

  if (first.kind === "text") range.setStart(first.node, first.from);
  else range.setStartBefore(first.element);

  if (last.kind === "text") range.setEnd(last.node, last.to);
  else range.setEndAfter(last.element);

  return range;
}

/** Copy a part of the text with every element around it, so links, colors and nested styles stay. */
function copyPart(first: Leaf, last: Leaf, within: Element): Node {
  const range = rangeOf(first, last);
  const { commonAncestorContainer: shared } = range;
  let content: Node = range.cloneContents();
  let around = shared instanceof Element ? shared : shared.parentElement;

  while (around !== null && around !== within) {
    const shell = around.cloneNode(false);
    shell.appendChild(content);
    content = shell;
    around = around.parentElement;
  }

  return content;
}

/** Write the spaces as they are drawn, because a line that never wraps keeps every space. */
function settleSpaces(part: HTMLElement) {
  const walker = part.ownerDocument.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  let open = false;
  let last: Text | undefined;

  while (walker.nextNode() !== null) {
    const { currentNode: node } = walker;

    if (!(node instanceof Text)) continue;
    const collapsed = node.data.replace(spaces, " ");
    node.data = open ? collapsed : collapsed.replace(/^ /, "");

    if (node.data === "") continue;
    open = !node.data.endsWith(" ");
    last = node;
  }

  if (last !== undefined) last.data = last.data.replace(/ $/, "");
}

const mirroredLetters = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

/**
 * Cut the texts of a line where the browser jumps to another place, because a line with boxes and
 * words of both directions does not run from one side to the other.
 */
function apart(leaves: readonly Leaf[], drawing: Drawing): readonly Leaf[] | undefined {
  const mixed =
    leaves.length > 1 &&
    leaves.some(
      (leaf) =>
        leaf.kind === "text" && mirroredLetters.test(leaf.node.data.slice(leaf.from, leaf.to)),
    );

  if (!mixed) return undefined;

  return leaves.flatMap((leaf): readonly Leaf[] => {
    const copy = leaf.kind === "text" ? drawing.text(leaf.node) : undefined;

    if (leaf.kind !== "text" || copy === undefined) return [leaf];
    const parts: TextLeaf[] = [];
    const range = textRange();
    let before: DOMRect | undefined;

    const close = (to: number) => {
      const from = parts.at(-1)?.to ?? leaf.from;
      const shown = leaf.node.data.slice(from, to);
      const lead = shown.length - shown.trimStart().length;

      if (shown.trim() === "") return;
      range.setStart(copy, from + lead);
      range.setEnd(copy, from + shown.trimEnd().length);
      parts.push({
        ...leaf,
        from: from + lead,
        to: from + shown.trimEnd().length,
        rect: range.getBoundingClientRect(),
      });
    };

    for (let at = leaf.from; at < leaf.to; at += 1) {
      range.setStart(copy, at);
      range.setEnd(copy, at + 1);
      const rect = range.getBoundingClientRect();

      if (rect.width === 0) continue;

      const joins =
        before === undefined ||
        Math.abs(rect.left - before.right) < 1 ||
        Math.abs(rect.right - before.left) < 1;

      if (!joins) close(at);
      before = rect;
    }

    close(leaf.to);

    return parts;
  });
}

/** Places where inline content breaks into lines. */
function readRows(nodes: readonly Node[], drawing: Drawing, mirrored: boolean) {
  const rows: Row[] = [];
  const lifted: Node[] = [];
  let breaks = 0;
  let boxed = false;

  const add = (leaf: Leaf) => {
    const row = rows.at(-1);
    const before = row?.leaves.at(-1);
    const lower = before !== undefined && startsLine(before.rect, leaf.rect, mirrored);

    if (row === undefined || breaks > 0 || lower)
      rows.push({
        leaves: [leaf],
        blank: Math.max(0, row === undefined ? breaks : breaks - 1),
      });
    else row.leaves.push(leaf);
    breaks = 0;
  };

  const addText = (node: Text) => {
    const copy = drawing.text(node);
    const css = node.parentElement === null ? undefined : drawing.css(node.parentElement);

    if (copy === undefined || node.data === "") return;
    const lines = textLines(copy, { length: node.data.length, turn: upright, most: Infinity });
    let done = 0;

    const countBreaks = (from: number, to: number) => {
      if (keepsLines(css)) breaks += node.data.slice(from, to).split("\n").length - 1;
    };

    for (const [index, { start, box }] of lines.entries()) {
      const end = lines[index + 1]?.start ?? node.data.length;
      const line = node.data.slice(start, end);
      const outer = keepsSpaces(css) ? /^\n*|\n[^]*$/g : /^[ \t\r\n\f]+|[ \t\r\n\f]+$/g;
      const lead = keepsSpaces(css) ? 0 : (/^[ \t\r\n\f]+/.exec(line)?.[0].length ?? 0);

      const from = start + (keepsSpaces(css) ? (/^\n*/.exec(line)?.[0].length ?? 0) : lead);
      const shown = line.replace(outer, "");

      if (shown === "") continue;
      const to = from + shown.length;
      countBreaks(done, from);
      let rect = box;

      if (from !== start || to !== end) {
        const range = textRange();
        range.setStart(copy, from);
        range.setEnd(copy, to);
        rect = range.getBoundingClientRect();
      }

      add({ kind: "text", node, from, to, rect });
      done = to;
    }

    countBreaks(done, node.data.length);
  };

  const walk = (list: Iterable<Node>) => {
    for (const node of list) {
      if (node instanceof Text) {
        addText(node);
        continue;
      }

      if (!(node instanceof HTMLElement || node instanceof SVGSVGElement)) continue;

      // Layers of their own, which no line knows about.
      if (isLifted(node) || isUnseen(node)) {
        boxed ||= isUnseen(node);
        lifted.push(node);
        continue;
      }

      if (node.localName === "br") {
        breaks += 1;
        continue;
      }

      const css = drawing.css(node);

      const whole =
        node instanceof SVGSVGElement ||
        atomTags.has(node.tagName) ||
        (css !== undefined && css.display !== "inline" && css.display !== "contents");

      const look = node instanceof HTMLElement && isBoxed(node, drawing);
      const rect = drawing.box(node);

      if (whole || (look && node.textContent.trim() === "" && node.childElementCount === 0)) {
        if (rect === undefined || (rect.width === 0 && rect.height === 0)) continue;
        boxed = true;
        add({ kind: "box", element: node, rect });
        continue;
      }

      boxed ||= look;
      walk(node.childNodes);
    }
  };

  walk(nodes);

  for (const [index, row] of rows.entries()) {
    const parts = apart(row.leaves, drawing);

    if (parts !== undefined)
      rows[index] = {
        ...row,
        apart: true,
        leaves: parts.toSorted((a, b) =>
          mirrored ? b.rect.right - a.rect.right : a.rect.left - b.rect.left,
        ),
      };
  }

  // Spaces at the end of a line hang over its edge, also where every space is kept.
  for (const { leaves, apart: mixed } of rows)
    for (let last = leaves.at(-1); last?.kind === "text"; last = leaves.at(-1)) {
      if (mixed === true) break;
      const { node, from, to } = last;
      const kept = node.data.slice(from, to).trimEnd().length;
      const copy = drawing.text(node);

      if (kept === to - from || copy === undefined || (kept === 0 && leaves.length === 1)) break;
      leaves.pop();

      if (kept === 0) continue;
      const range = textRange();
      range.setStart(copy, from);
      range.setEnd(copy, from + kept);
      leaves.push({ ...last, to: from + kept, rect: range.getBoundingClientRect() });
      break;
    }

  return { rows, lifted, boxed, after: Math.max(0, breaks - 1) };
}

/** Text styles that a box inside other inline elements gets from them. */
const inherited = [
  "color",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "text-transform",
] as const;

/** Write down what an element gets from the inline elements that it leaves. */
function keepInherited(
  { style }: HTMLElement | SVGSVGElement,
  source: HTMLElement | SVGSVGElement,
  { drawing, element: paragraph }: Pick<Paragraph, "drawing" | "element">,
) {
  const css = drawing.css(source);

  if (css === undefined || atomTags.has(source.tagName)) return;

  if (source instanceof SVGSVGElement) {
    if (style.color === "") style.color = css.color;

    return;
  }

  for (const property of inherited)
    if (style.getPropertyValue(property) === "")
      style.setProperty(property, css.getPropertyValue(property));

  const family =
    source.parentElement?.closest<HTMLElement>('[style*="font"]')?.style.fontFamily ?? "";

  if (style.fontFamily === "" && family !== "" && paragraph.contains(source))
    style.fontFamily = family;
}

/** Set the distances between things on a line, as one gap where they are all the same. */
function spread(
  line: HTMLElement,
  items: readonly Item[],
  start: number | undefined,
  rtl: boolean,
) {
  const gaps = items.slice(1).map((item, index) => {
    const before = items[index];

    if (before === undefined) return 0;

    return rtl ? before.left - item.right : item.left - before.right;
  });

  const [first = 0] = gaps;
  const even = first > 0 && gaps.every((gap) => Math.abs(gap - first) < 0.2);
  const side = rtl ? "margin-right" : "margin-left";

  line.style.columnGap = even ? px(first) : "0px";

  for (const [index, { node }] of items.entries()) {
    const gap = index === 0 ? (start ?? 0) : even ? 0 : (gaps[index - 1] ?? 0);

    if (Math.abs(gap) > 0.2) node.style.setProperty(side, px(gap));
  }

  line.append(...items.map(({ node }) => node));
}

/** The outermost box around a leaf inside an element, or nothing for plain text. */
function boxAround(leaf: Leaf, within: Element, drawing: Drawing): HTMLElement | undefined {
  let found: HTMLElement | undefined;
  let element = leaf.kind === "text" ? leaf.node.parentElement : leaf.element.parentElement;

  for (; element !== null && element !== within; element = element.parentElement)
    if (isBoxed(element, drawing)) found = element;

  return found;
}

type Paragraph = {
  readonly element: HTMLElement;
  readonly drawing: Drawing;
  readonly boxed: ReadonlyMap<Element, readonly [Leaf, Leaf]>;
  readonly rtl: boolean;
  /** Texts that stand alone, because the words beside them are elsewhere in the text. */
  readonly apart: ReadonlySet<Leaf>;
  readonly wraps: WeakSet<Element>;
};

function textItem(leaves: readonly Leaf[], within: Element, { drawing, rtl }: Paragraph) {
  const [first] = leaves;
  const last = leaves.at(-1);

  if (first?.kind !== "text" || last === undefined) return undefined;
  const doc = first.node.ownerDocument;
  const css = first.node.parentElement === null ? undefined : drawing.css(first.node.parentElement);
  const line = doc.createElement("span");
  line.append(copyPart(first, last, within));

  if (!keepsSpaces(css)) settleSpaces(line);
  line.style.whiteSpace = "pre";
  const item = doc.createElement("span");

  if (rtl) item.style.direction = "rtl";

  item.append(line);

  return {
    node: item,
    left: Math.min(...leaves.map(({ rect }) => rect.left)),
    right: Math.max(...leaves.map(({ rect }) => rect.right)),
  };
}

/** Rebuild one line of an inline element that draws a box around its part of the text. */
function boxItem(
  box: HTMLElement,
  leaves: readonly Leaf[],
  within: Element,
  paragraph: Paragraph,
  room: number | undefined,
): Item | undefined {
  const { drawing, boxed, rtl } = paragraph;
  const css = drawing.css(box);
  const [first] = leaves;

  if (css === undefined || first === undefined) return undefined;
  const middle = first.rect.top + first.rect.height / 2;

  const rect =
    drawing.boxes(box).find(({ top, bottom }) => middle > top && middle < bottom) ??
    drawing.box(box);

  if (rect === undefined) return undefined;
  const top = pixelsOf(css.paddingTop) + pixelsOf(css.borderTopWidth);
  const bottom = pixelsOf(css.paddingBottom) + pixelsOf(css.borderBottomWidth);
  const content = rect.height - top - bottom;
  const items = itemsOf(leaves, box, paragraph, content);
  const [head] = items;
  const node = box.cloneNode(false);

  if (head === undefined || !(node instanceof HTMLElement)) return undefined;
  const { style } = node;
  const ends = boxed.get(box);
  const starts = ends?.[0] === first;
  const stops = ends?.[1] === leaves.at(-1);
  const left = rtl ? stops : starts;
  const right = rtl ? starts : stops;

  for (const [side, kept] of [
    ["left", left],
    ["right", right],
  ] as const) {
    if (kept) continue;
    style.setProperty("border-" + side, "none");
    style.setProperty("border-top-" + side + "-radius", "0px");
    style.setProperty("border-bottom-" + side + "-radius", "0px");
  }

  const edge = (side: "Left" | "Right") =>
    (side === "Left" ? left : right) ? pixelsOf(css[`border${side}Width`]) : 0;

  const line = room ?? (pixelsOf(css.lineHeight) || content);

  // The box of an inline element reaches out of its line without making the line taller.
  style.display = "inline-flex";
  style.alignItems = "baseline";
  style.margin = "0px";
  style.marginTop = px((line - content) / 2 - top);
  style.marginBottom = px((line - content) / 2 - bottom);
  style.lineHeight = px(content);
  style.padding = "0px";
  style.paddingTop = css.paddingTop;
  style.paddingBottom = css.paddingBottom;
  style.paddingLeft = px(
    Math.max(0, Math.min(...items.map((item) => item.left)) - rect.left - edge("Left")),
  );

  style.paddingRight = px(
    Math.max(0, rect.right - Math.max(...items.map((item) => item.right)) - edge("Right")),
  );

  if (box.parentElement !== within) keepInherited(node, box, paragraph);

  if (items.length === 1 && head.node.localName === "span") style.display = "inline-block";
  spread(node, items, undefined, rtl);

  return { node, left: rect.left, right: rect.right };
}

/** Let a box that stands in a line look the same when it stands in a row. */
function settleBox(box: HTMLElement | SVGSVGElement, within: Element, paragraph: Paragraph) {
  if (box.parentElement !== within) keepInherited(box, box, paragraph);

  if (!(box instanceof HTMLElement) || atomTags.has(box.tagName)) return;
  const { drawing, wraps } = paragraph;
  const css = drawing.css(box);
  const width = drawing.box(box)?.width;

  if (css === undefined || width === undefined || keepsLines(css)) return;

  if (isContainer(css.display)) {
    const { rows } = readRows(Array.from(box.childNodes), drawing, css.direction === "rtl");

    if (rows.length <= box.querySelectorAll("br").length + 1) return;
    wraps.add(box);
  } else {
    if (!/^inline-(?:flex|grid)$/.test(css.display) || !wrapsWords(box, drawing)) return;

    // Words directly in such a box are one item, which shrinks with it.
    if (box.childElementCount === 0) wraps.add(box);
  }

  // A row lets words run on. In the paragraph they wrapped at the edge of the line.
  if (!["", "auto"].includes(box.style.width)) return;
  box.style.width = px(width);
  box.style.flexShrink = "0";
}

/**
 * @param room - Height of the letters around, for boxes inside another box. They may reach out of
 *   it, and it does not grow.
 */
function itemsOf(
  leaves: readonly Leaf[],
  within: Element,
  paragraph: Paragraph,
  room?: number,
): readonly Item[] {
  const groups: { readonly box: HTMLElement | undefined; readonly leaves: Leaf[] }[] = [];

  for (const leaf of leaves) {
    const box = boxAround(leaf, within, paragraph.drawing);
    const group = groups.at(-1);

    const joins =
      group !== undefined &&
      group.box === box &&
      (box !== undefined ||
        (!paragraph.apart.has(leaf) &&
          leaf.kind === "text" &&
          group.leaves.at(-1)?.kind === "text"));

    if (joins) group.leaves.push(leaf);
    else groups.push({ box, leaves: [leaf] });
  }

  return groups.flatMap(({ box, leaves: part }): readonly Item[] => {
    const [first] = part;

    if (box !== undefined) {
      const item = boxItem(box, part, within, paragraph, room);

      return item === undefined ? [] : [item];
    }

    if (first?.kind === "box") {
      const { element, rect } = first;
      settleBox(element, within, paragraph);
      element.style.marginLeft = "0px";
      element.style.marginRight = "0px";

      return [{ node: element, left: rect.left, right: rect.right }];
    }

    const item = textItem(part, within, paragraph);

    return item === undefined ? [] : [item];
  });
}

/** Top and bottom of a line, which reaches out of the letters by half of the leading. */
function extent(row: Row, drawing: Drawing) {
  const edges = row.leaves.map((leaf) => {
    if (leaf.kind === "box") {
      const css = drawing.css(leaf.element);

      return {
        top: leaf.rect.top - pixelsOf(css?.marginTop ?? ""),
        bottom: leaf.rect.bottom + pixelsOf(css?.marginBottom ?? ""),
      };
    }

    const { parentElement: parent } = leaf.node;
    const line = pixelsOf((parent === null ? undefined : drawing.css(parent))?.lineHeight ?? "");
    const beside = line === 0 ? 0 : (line - leaf.rect.height) / 2;

    return { top: leaf.rect.top - beside, bottom: leaf.rect.bottom + beside };
  });

  return {
    top: Math.min(...edges.map(({ top }) => top)),
    bottom: Math.max(...edges.map(({ bottom }) => bottom)),
  };
}

/** The edge of the block beside a run of lines, without the margin that keeps them apart. */
function besideRun(node: Node | undefined, step: "before" | "after", drawing: Drawing) {
  for (
    let next = step === "before" ? node?.previousSibling : node?.nextSibling;
    next != null;
    next = step === "before" ? next.previousSibling : next.nextSibling
  ) {
    if (!(next instanceof HTMLElement) || isLifted(next)) continue;
    const css = drawing.css(next);
    const box = drawing.box(next);

    if (css === undefined || box === undefined || css.display === "none") continue;

    return step === "before"
      ? box.bottom + pixelsOf(css.marginBottom)
      : box.top - pixelsOf(css.marginTop);
  }

  return undefined;
}

const alignments: ReadonlyMap<string, string> = new Map([
  ["center", "center"],
  ["-webkit-center", "center"],
  ["left", "left"],
  ["-webkit-left", "left"],
  ["right", "right"],
  ["-webkit-right", "right"],
  ["end", "end"],
]);

/** Side of a line that its content starts from. */
function justifyOf(align: string, rtl: boolean) {
  const side = alignments.get(align) ?? "start";

  if (side === "center") return "center";

  if (side === "left" || side === "right")
    return (side === "right") === rtl ? "flex-start" : "flex-end";

  return side === "end" ? "flex-end" : "flex-start";
}

/** Elements whose own layout holds their content in place. */
const ownLayoutTags = new Set(["LEGEND", "LI", "SUMMARY", "TD", "TH"]);

/** What the rewritten markup tells the importer besides its styles. */
export type RowNotes = {
  /** Blocks that are as wide as the element around them. */
  readonly fills: WeakSet<Element>;
  /** Boxes in a line whose words need more than one line. */
  readonly wraps: WeakSet<Element>;
  readonly split: () => void;
};

/** Whether a flexible box in a line has words that need more than one line. */
const wrapsWords = (box: HTMLElement, drawing: Drawing): boolean => {
  const words = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT);

  while (words.nextNode() !== null) {
    const { currentNode: node } = words;
    const copy = node instanceof Text ? drawing.text(node) : undefined;

    if (
      copy !== undefined &&
      textLines(copy, { length: copy.data.length, turn: upright, most: 2 }).length > 1
    )
      return true;
  }

  return false;
};

const isContainer = (display: string | undefined) =>
  display !== undefined &&
  ["block", "inline-block", "list-item", "table-cell", "table-caption", "flow-root"].includes(
    display,
  );

/** A block without a width is as wide as the block around it, up to the first one with a width. */
export function fillUp(element: HTMLElement, drawing: Drawing, notes: RowNotes): void {
  let block = element;

  for (let parent = block.parentElement; parent !== null; parent = block.parentElement) {
    const blocky = drawing.css(block)?.display;
    const free = block.style.width === "" || block.style.width === "auto";

    if (
      free &&
      isContainer(drawing.css(parent)?.display) &&
      (blocky === "flex" || blocky === "grid" || (isContainer(blocky) && blocky !== "inline-block"))
    )
      notes.fills.add(block);
    block = parent;
  }
}

/**
 * Whether plain icons are the only things beside the words. Such a paragraph stays one text that a
 * person can edit (`arrangeDrawings`), so only other boxes make rows.
 */
function hasOnlyIcons(rows: readonly Row[], within: Element, drawing: Drawing): boolean {
  const leaves = rows.flatMap((row) => row.leaves);

  return (
    leaves.some(({ kind }) => kind === "text") &&
    leaves.some(({ kind }) => kind === "box") &&
    leaves.every(
      (leaf) =>
        (leaf.kind === "text" || leaf.element instanceof SVGSVGElement) &&
        boxAround(leaf, within, drawing) === undefined,
    )
  );
}

/**
 * Turn inline content with boxes in it into rows. Lines without a box stay one text that wraps.
 * Every other line becomes a row of texts and boxes at the distances that Chromium drew.
 */
function splitRun(
  element: HTMLElement,
  nodes: readonly ChildNode[],
  drawing: Drawing,
  notes: RowNotes,
): void {
  const css = drawing.css(element);
  const outer = drawing.box(element);

  if (css === undefined || outer === undefined) return;
  const rtl = css.direction === "rtl";
  const { rows, lifted, boxed } = readRows(nodes, drawing, rtl);

  if (!boxed || rows.length === 0 || hasOnlyIcons(rows, element, drawing)) return;
  fillUp(element, drawing, notes);
  const doc = element.ownerDocument;
  const justify = justifyOf(css.textAlign, rtl);
  const ends = new Map<Element, [Leaf, Leaf]>();

  for (const leaf of rows.flatMap(({ leaves }) => leaves)) {
    let around = leaf.kind === "text" ? leaf.node.parentElement : leaf.element.parentElement;

    for (; around !== null && around !== element; around = around.parentElement) {
      const known = ends.get(around);

      if (known === undefined) ends.set(around, [leaf, leaf]);
      else known[1] = leaf;
    }
  }

  const paragraph: Paragraph = {
    element,
    drawing,
    boxed: ends,
    rtl,
    wraps: notes.wraps,
    apart: new Set(rows.flatMap(({ leaves, apart: mixed }) => (mixed === true ? leaves : []))),
  };

  const inner = {
    left: outer.left + pixelsOf(css.borderLeftWidth) + pixelsOf(css.paddingLeft),
    right: outer.right - pixelsOf(css.borderRightWidth) - pixelsOf(css.paddingRight),
    top: outer.top + pixelsOf(css.borderTopWidth) + pixelsOf(css.paddingTop),
    bottom: outer.bottom - pixelsOf(css.borderBottomWidth) - pixelsOf(css.paddingBottom),
  };

  const hasBox = ({ leaves }: Row) =>
    leaves.some((leaf) => leaf.kind === "box" || boxAround(leaf, element, drawing) !== undefined);

  const strut = pixelsOf(css.lineHeight);
  const edges = new Map<Row, { readonly top: number; readonly bottom: number }>();
  let edge = besideRun(nodes[0], "before", drawing) ?? inner.top;

  // Only the first and the last line touch something with a measured edge.
  for (const [index, row] of rows.entries()) {
    const top = edge + row.blank * strut;
    const low = Math.max(extent(row, drawing).bottom, top + strut);

    const end =
      index === rows.length - 1
        ? (besideRun(nodes.at(-1), "after", drawing) ??
          (["", "auto"].includes(element.style.height) ? inner.bottom : low))
        : low;

    edge = Math.max(end, extent(row, drawing).bottom);
    edges.set(row, { top, bottom: edge });
  }

  const blocks: (HTMLElement | SVGSVGElement)[] = [];
  const single = new Set<Row>();
  const lines: HTMLElement[] = [];

  const push = (block: HTMLElement, blank: number) => {
    if (blank > 0) block.style.marginTop = px(blank * (strut || pixelsOf(css.fontSize) * 1.2));
    notes.fills.add(block);
    blocks.push(block);
  };

  const fillLine = (line: HTMLElement, row: Row) => {
    const boxesOnly = row.leaves.every((leaf) => leaf.kind === "box");
    const own = edges.get(row);
    const { top, bottom } = boxesOnly && own !== undefined ? own : extent(row, drawing);
    const placed = new Map<HTMLElement | SVGSVGElement, number>();

    for (const leaf of row.leaves) {
      if (leaf.kind !== "box") continue;
      const align = drawing.css(leaf.element)?.verticalAlign ?? "baseline";

      const picture =
        leaf.element instanceof SVGSVGElement || leaf.element.textContent.trim() === "";

      if (align !== "baseline" || picture || boxesOnly)
        placed.set(leaf.element, leaf.rect.top - top);
    }

    const items = itemsOf(row.leaves, element, paragraph);
    const [first] = items;
    line.style.display = "flex";
    line.style.alignItems = "baseline";
    line.style.justifyContent = justify;

    // Several lines in a box stand on the last one, as in the text around it.
    if (
      row.leaves.some(
        (leaf) =>
          leaf.kind === "box" &&
          notes.wraps.has(leaf.element) &&
          isContainer(drawing.css(leaf.element)?.display),
      )
    )
      line.style.alignItems = "last baseline";

    if (rtl) line.style.direction = "rtl";

    // The arrow of a summary stands in its first line, but it is a layer beside the words.
    const afterArrow = element.tagName === "SUMMARY" && row === rows[0];

    const indent =
      justify !== "flex-start" || first === undefined || afterArrow
        ? undefined
        : rtl
          ? inner.right - first.right
          : first.left - inner.left;

    spread(line, items, indent, rtl);

    for (const [box, offset] of placed) {
      box.style.alignSelf = "flex-start";
      box.style.marginTop = px(offset);
      box.style.marginBottom = "0px";
    }

    if (boxesOnly) line.style.minHeight = px(bottom - top);
  };

  const whole = element.childNodes.length === nodes.length;
  const [only] = rows;
  const [start] = nodes;
  const anchor = doc.createTextNode("");
  start?.before(anchor);

  // The words on both sides of these are one text.
  for (const node of lifted) if (node.parentNode !== null) node.parentNode.removeChild(node);

  // Boxes already stand in their rows, so only the old text and its elements are left here.
  const place = (blocksAndMore: readonly Node[]) => {
    for (const node of nodes) if (node.parentNode === element) node.remove();
    anchor.replaceWith(...blocksAndMore);
  };

  if (rows.length === 1 && only !== undefined && whole && !ownLayoutTags.has(element.tagName)) {
    const line = doc.createElement("div");
    fillLine(line, only);
    place([...line.childNodes, ...lifted]);

    for (const property of Array.from(line.style))
      if (property !== "display" || !element.style.display.startsWith("inline"))
        element.style.setProperty(property, line.style.getPropertyValue(property));
      else element.style.display = "inline-flex";

    if (element.tagName === "BUTTON") {
      element.style.alignItems = "center";
      element.style.justifyContent = "center";
    }

    return;
  }

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];

    if (row === undefined) continue;

    const [alone] = row.leaves;

    // A single control or picture on a line of a block needs no row around it.
    if (row.leaves.length === 1 && alone?.kind === "box" && justify === "flex-start" && !whole) {
      const { element: box, rect } = alone;
      const { style } = box;
      settleBox(box, element, paragraph);
      const { top, bottom } = edges.get(row) ?? rect;
      const before = rtl ? inner.right - rect.right : rect.left - inner.left;
      style.margin = "0px";

      if (Math.abs(before) > 0.2)
        style.setProperty(rtl ? "margin-right" : "margin-left", px(before));
      style.marginTop = px(rect.top - top + row.blank * strut);
      style.marginBottom = px(Math.max(0, bottom - rect.bottom));
      blocks.push(box);
      single.add(row);
      continue;
    }

    if (hasBox(row)) {
      const line = doc.createElement("div");
      line.setAttribute("layer-name", "Line");
      lines.push(line);
      push(line, row.blank);
      continue;
    }

    let end = index;
    let next = rows[end + 1];

    while (next !== undefined && !hasBox(next)) {
      end += 1;
      next = rows[end + 1];
    }

    const first = row.leaves[0];
    const last = rows[end]?.leaves.at(-1);

    if (first?.kind !== "text" || last === undefined) continue;
    const block = doc.createElement("div");

    const around =
      first.node.parentElement === null ? undefined : drawing.css(first.node.parentElement);

    const text = doc.createElement("span");
    text.append(copyPart(first, last, element));

    if (keepsSpaces(around))
      block.style.whiteSpace = around?.whiteSpace === "pre" ? "pre" : "pre-wrap";
    else if (keepsLines(around)) {
      block.style.whiteSpace = "pre-line";
    }

    if (rtl) block.style.direction = "rtl";
    block.append(...text.childNodes);
    push(block, row.blank);
    index = end;
  }

  let at = 0;

  for (const row of rows) {
    const line = lines[at];

    if (single.has(row) || !hasBox(row) || line === undefined) continue;
    at += 1;
    fillLine(line, row);
  }

  place([...blocks, ...lifted]);

  // The arrow of a summary stands beside all of its lines.
  if (whole && element.tagName === "SUMMARY") {
    const words = doc.createElement("div");
    words.style.display = "flex";
    words.style.flexDirection = "column";
    words.style.alignItems = "stretch";
    words.append(...element.childNodes);
    notes.fills.add(words);
    element.append(words);
  } else if (whole) {
    element.style.display = element.style.display.startsWith("inline") ? "inline-flex" : "flex";
    element.style.flexDirection = "column";
    element.style.alignItems = "stretch";
  }

  if (blocks.length > 1) notes.split();
}

/** Give every paragraph that has boxes between its words rows that the importer can hold. */
export function splitParagraphs(
  elements: readonly HTMLElement[],
  drawing: Drawing,
  notes: RowNotes,
): void {
  for (const element of elements) {
    if (atomTags.has(element.tagName) && element.tagName !== "BUTTON") continue;

    // A shape that Draftroom wrote. Its drawing already has its place.
    if (element.hasAttribute("data-draftroom-kind")) continue;
    const css = drawing.css(element);

    if (css === undefined || !isContainer(css.display) || element.childElementCount === 0) continue;
    const runs: ChildNode[][] = [[]];

    for (const child of element.childNodes) {
      if (flowsInLines(child)) runs.at(-1)?.push(child);
      else runs.push([]);
    }

    for (const run of runs)
      if (run.some((node) => node instanceof Element)) splitRun(element, run, drawing, notes);
  }
}
