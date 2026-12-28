import {
  bulletBox,
  readFonts,
  readMarker,
  round,
  type ListNumbers,
} from "@draftroom/page-snapshot";
import { isInlineLevel, isLifted } from "./html-clean.ts";
import type { Drawing } from "./html-drawing.ts";
import { fillUp, type RowNotes } from "./html-rows.ts";
import { parseTableStructure } from "./import-inline-flow.ts";

const sides = ["top", "right", "bottom", "left"] as const;

const pixelsOf = (value: string) => Number.parseFloat(value) || 0;

const px = (value: number) => String(round(value)) + "px";

const isClear = (color: string) => color === "transparent" || /,\s*0\)$/.test(color);

/** Layers have no lines that only look pressed or raised. */
const flat: ReadonlyMap<string, string> = new Map([
  ["inset", "solid"],
  ["outset", "solid"],
  ["groove", "solid"],
  ["ridge", "solid"],
]);

const hasBackground = ({ style }: HTMLElement) =>
  style.backgroundColor !== "" || style.backgroundImage !== "";

const hasBorder = ({ style }: HTMLElement) =>
  sides.some(
    (side) =>
      style.getPropertyValue(`border-${side}-style`) !== "" ||
      style.getPropertyValue(`border-${side}-width`) !== "",
  );

type Rgb = readonly [number, number, number];

/** Change the strongest part of a color by a third and the others with it. */
function relight(color: Rgb, by: number): Rgb {
  const most = Math.max(...color);
  const wanted = Math.min(255, Math.max(0, most + by * 0.33 * 255));
  const part = (value: number) => (most === 0 ? wanted : (value * wanted) / most);

  return [part(color[0]), part(color[1]), part(color[2])];
}

const isNear = (color: Rgb, to: number, reach: number) =>
  color.reduce((sum, part) => sum + (part - to) ** 2, 0) <= 3 * reach ** 2;

/**
 * Color of the lit or the shaded side of a pressed or raised line, as Chromium mixes it. A nearly
 * black line has nothing darker, so both of its sides are lighter.
 */
function shade(color: string, dark: boolean): string {
  const [red = 0, green = 0, blue = 0, alpha = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  const base: Rgb = [red, green, blue];
  const black = isNear(base, 0, 32);
  const lighter = black ? relight(base, 1) : base;
  const lit = isNear(lighter, 255, 20) ? lighter : relight(lighter, 1);
  const mixed = dark ? (black ? lighter : relight(base, -1)) : lit;

  return `rgba(${mixed.map(Math.round).join(", ")}, ${String(alpha)})`;
}

function setBorder(
  style: CSSStyleDeclaration,
  side: (typeof sides)[number],
  { width, line, color }: Pick<Edge, "width" | "line" | "color">,
) {
  const lit = (side === "top" || side === "left") === (line === "outset");
  const shown = line === "inset" || line === "outset" ? shade(color, !lit) : color;
  style.setProperty(`border-${side}-width`, px(width));
  style.setProperty(`border-${side}-style`, width === 0 ? "none" : (flat.get(line) ?? line));
  style.setProperty(`border-${side}-color`, shown);
}

function bakePadding(style: CSSStyleDeclaration, css: CSSStyleDeclaration, more = 0) {
  const values = sides.map((side) => pixelsOf(css.getPropertyValue(`padding-${side}`)) + more);
  style.padding = values.map(px).join(" ");
}

/** What the importer has to know about controls besides their styles. */
export type ControlNotes = {
  readonly sizes: WeakMap<Element, { readonly width: number; readonly height: number }>;
  readonly hints: WeakMap<Element, string>;
  /** Lists for which the browser draws an arrow. */
  readonly arrows: WeakSet<Element>;
};

/**
 * Chromium computes one color for a control without styles and paints another one. These are the
 * painted ones for its light and dark look, by the computed background.
 */
const paintedControls: ReadonlyMap<string, { readonly fill: string; readonly line: string }> =
  new Map([
    ["SELECT rgb(239, 239, 239)", { fill: "rgb(255, 255, 255)", line: "rgb(118, 118, 118)" }],
    ["SELECT rgb(107, 107, 107)", { fill: "rgb(59, 59, 59)", line: "rgb(133, 133, 133)" }],
    ["button rgb(239, 239, 239)", { fill: "rgb(239, 239, 239)", line: "rgb(118, 118, 118)" }],
    ["button rgb(107, 107, 107)", { fill: "rgb(107, 107, 107)", line: "rgb(107, 107, 107)" }],
    [
      "button rgba(239, 239, 239, 0.3)",
      { fill: "rgba(216, 216, 216, 0.44)", line: "rgba(153, 153, 153, 0.46)" },
    ],
    ["button rgba(19, 1, 1, 0.3)", { fill: "rgb(54, 54, 54)", line: "rgb(54, 54, 54)" }],
    [
      "field rgba(239, 239, 239, 0.3)",
      { fill: "rgba(245, 245, 245, 0.68)", line: "rgba(128, 128, 128, 0.37)" },
    ],
    ["field rgba(59, 59, 59, 0.3)", { fill: "rgb(59, 59, 59)", line: "rgb(98, 98, 98)" }],
  ]);

const buttonTypes = new Set(["button", "file", "reset", "submit"]);

const toggles = new Set(["checkbox", "radio"]);

const drawnInputs = new Set(["checkbox", "radio", "range", "color"]);

const controlTags = new Set(["BUTTON", "INPUT", "METER", "PROGRESS", "SELECT", "TEXTAREA"]);

/**
 * Write the look that Chromium gives a control into its own styles. A control without styles gets
 * the thin line that the browser paints instead of the thicker one that it computes.
 */
function bakeControl(
  element: HTMLElement,
  drawing: Drawing,
  notes: ControlNotes,
  fonts: ReturnType<typeof readFonts>,
) {
  const css = drawing.css(element);
  const box = drawing.box(element);

  if (css === undefined || box === undefined) return;
  const { style, tagName } = element;
  const type = element instanceof HTMLInputElement ? element.type : "";
  const drawn = drawnInputs.has(type) || tagName === "PROGRESS" || tagName === "METER";

  const native =
    css.appearance !== "none" &&
    !hasBackground(element) &&
    !hasBorder(element) &&
    style.borderTopLeftRadius === "";

  const look =
    tagName === "SELECT"
      ? "SELECT"
      : tagName === "BUTTON" || buttonTypes.has(type)
        ? "button"
        : "field";

  const paint = native ? paintedControls.get(look + " " + css.backgroundColor) : undefined;

  if (box.width > 0 && box.height > 0)
    notes.sizes.set(element, { width: round(box.width), height: round(box.height) });

  if (drawn) {
    const toggle = toggles.has(type);
    const side = Math.min(box.width, box.height);

    for (const margin of ["margin-top", "margin-right", "margin-bottom", "margin-left"])
      if (style.getPropertyValue(margin) === "")
        style.setProperty(margin, css.getPropertyValue(margin));

    // The browser draws a stretched box as a square in the middle.
    if (toggle && side > 0 && style.width === "" && style.height === "") {
      if (box.width > side + 0.5) style.alignSelf = "center";
      style.width = px(side);
      style.height = px(side);
    }

    // The browser gives these a size, so a stack around them does not stretch them.
    if (style.width === "" && box.width > 0) style.width = px(box.width);

    if (style.height === "" && box.height > 0) style.height = px(box.height);

    if (toggle && style.flexShrink === "") style.flexShrink = "0";

    return;
  }

  const thick = native ? pixelsOf(css.borderTopWidth) - 1 : 0;
  const painted = native && thick > 0;

  for (const property of ["color", "font-size", "font-style", "font-weight", "letter-spacing"])
    style.setProperty(property, css.getPropertyValue(property));

  if (style.textAlign === "") style.textAlign = css.textAlign;

  if (style.fontFamily === "") style.fontFamily = css.fontFamily;

  style.lineHeight = css.lineHeight === "normal" ? px(fonts.metrics(css).height) : css.lineHeight;

  if (style.backgroundColor === "" && !isClear(css.backgroundColor))
    style.backgroundColor = paint?.fill ?? css.backgroundColor;

  for (const side of sides)
    setBorder(style, side, {
      width: painted ? 1 : pixelsOf(css.getPropertyValue(`border-${side}-width`)),
      line: native ? "solid" : css.getPropertyValue(`border-${side}-style`),
      color: paint?.line ?? css.getPropertyValue(`border-${side}-color`),
    });

  bakePadding(style, css, painted ? thick : 0);

  if (painted && style.borderRadius === "" && type !== "file") style.borderRadius = "2px";

  if (tagName === "SELECT" && css.appearance !== "none") {
    notes.arrows.add(element);

    // The browser keeps some room beside the chosen option that no style shows.
    style.paddingLeft = px(pixelsOf(style.paddingLeft) + (painted ? 3 : 4));
    style.paddingRight = px(pixelsOf(style.paddingRight) + (painted ? 3 : 4));
  }

  const hint = drawing.pseudo(element, "::placeholder");

  if (hint !== undefined) notes.hints.set(element, hint);
}

/** Put inline content of a flexible frame into blocks, where its words stay together. */
function wrapInline(element: HTMLElement, notes: RowNotes) {
  let block: HTMLElement | undefined;

  for (const child of Array.from(element.childNodes)) {
    const flows = child instanceof Text || (child instanceof Element && isInlineLevel(child));

    if (!flows || (child instanceof HTMLElement && isLifted(child))) {
      block = undefined;
      continue;
    }

    if (block === undefined) {
      if (child.textContent.trim() === "" && !(child instanceof Element)) {
        child.remove();
        continue;
      }

      block = element.ownerDocument.createElement("div");
      child.before(block);
      notes.fills.add(block);
    }

    block.append(child);
  }
}

type Edge = {
  readonly width: number;
  readonly line: string;
  readonly color: string;
  readonly rank: number;
};

const lineRanks = ["inset", "groove", "outset", "ridge", "dotted", "dashed", "solid", "double"];

/** The line that wins where borders of a table meet: hidden, then the widest, then its style. */
function strongest(edges: readonly Edge[]): Edge | undefined {
  if (edges.some(({ line }) => line === "hidden")) return undefined;

  return edges
    .filter(({ width, line }) => width > 0 && line !== "none")
    .toSorted(
      (a, b) =>
        b.width - a.width ||
        lineRanks.indexOf(b.line) - lineRanks.indexOf(a.line) ||
        b.rank - a.rank,
    )[0];
}

const inheritedStyles = [
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "line-height",
  "text-transform",
] as const;

const verticalPlaces: ReadonlyMap<string, string> = new Map([
  ["middle", "center"],
  ["bottom", "flex-end"],
]);

/** Positions of the lines between tracks, from the cells that start or end there. */
function trackEdges(
  count: number,
  cells: readonly {
    readonly from: number;
    readonly to: number;
    readonly low: number;
    readonly high: number;
  }[],
  spacing: number,
): readonly number[] {
  const sizes = Array.from({ length: count }, () => 0);

  for (const { from, to, low, high } of cells.toSorted((a, b) => a.to - a.from - (b.to - b.from))) {
    const covered = sizes.slice(from, to);
    const open = covered.filter((size) => size === 0).length;

    if (open === 0) continue;

    const rest =
      high - low - spacing * (to - from - 1) - covered.reduce((sum, size) => sum + size, 0);

    for (let index = from; index < to; index += 1)
      if (sizes[index] === 0) sizes[index] = Math.max(0.01, rest / open);
  }

  return sizes;
}

/** Turn a table into a grid with the tracks, lines and alignment that Chromium gave it. */
function bakeTable(table: HTMLElement, drawing: Drawing, notes: RowNotes) {
  const css = drawing.css(table);
  const { cells, caption, colCount } = parseTableStructure(table);

  if (css === undefined || css.display === "none" || cells.length === 0) return;
  const doc = table.ownerDocument;
  fillUp(table, drawing, notes);
  const rowCount = Math.max(...cells.map(({ rowStart, rowSpan }) => rowStart + rowSpan - 1));
  const collapsed = css.borderCollapse === "collapse";
  const [spaceX = 0, spaceY = spaceX] = css.borderSpacing.split(" ").map(pixelsOf);
  const gapX = collapsed ? 0 : spaceX;
  const gapY = collapsed ? 0 : spaceY;

  const places = cells.flatMap((cell) => {
    const box = drawing.box(cell.element);
    const style = drawing.css(cell.element);

    return box === undefined || style === undefined ? [] : [{ ...cell, box, style }];
  });

  const at = new Map<string, (typeof places)[number]>();

  for (const place of places)
    for (let row = 0; row < place.rowSpan; row += 1)
      for (let column = 0; column < place.colSpan; column += 1)
        at.set(`${String(place.rowStart + row)}:${String(place.colStart + column)}`, place);

  const edgeOf = (element: Element, side: (typeof sides)[number], rank: number): Edge => {
    const style = drawing.css(element);

    return {
      width: pixelsOf(style?.getPropertyValue(`border-${side}-width`) ?? ""),
      line: style?.getPropertyValue(`border-${side}-style`) ?? "none",
      color: style?.getPropertyValue(`border-${side}-color`) ?? "",
      rank,
    };
  };

  /** Borders of everything that meets on one side of a cell. */
  const meeting = (
    place: (typeof places)[number],
    side: (typeof sides)[number],
  ): Edge | undefined => {
    const { rowStart, rowSpan, colStart, colSpan, element, rowElement, sectionElement } = place;
    const lastRow = rowStart + rowSpan - 1;
    const lastColumn = colStart + colSpan - 1;

    const beside = {
      top: [rowStart - 1, colStart],
      right: [rowStart, lastColumn + 1],
      bottom: [lastRow + 1, colStart],
      left: [rowStart, colStart - 1],
    } as const;

    const other = at.get(beside[side].join(":"));

    const facing = { left: "right", right: "left", top: "bottom", bottom: "top" } as const;
    const flatSide = side === "left" || side === "right";
    const edges = [edgeOf(element, side, 4)];

    if (!flatSide || other === undefined) {
      edges.push(edgeOf(rowElement, side, 3));

      if (sectionElement !== undefined && (flatSide || other?.sectionElement !== sectionElement))
        edges.push(edgeOf(sectionElement, side, 2));
    }

    if (other === undefined) edges.push(edgeOf(table, side, 1));
    else {
      edges.push(edgeOf(other.element, facing[side], 4));

      if (!flatSide) {
        edges.push(edgeOf(other.rowElement, facing[side], 3));

        if (other.sectionElement !== undefined && other.sectionElement !== sectionElement)
          edges.push(edgeOf(other.sectionElement, facing[side], 2));
      }
    }

    return strongest(edges);
  };

  const columns = trackEdges(
    colCount,
    places.map(({ colStart, colSpan, box }) => ({
      from: colStart - 1,
      to: colStart - 1 + colSpan,
      low: box.left,
      high: box.right,
    })),
    gapX,
  ).slice();

  const rows = trackEdges(
    rowCount,
    places.map(({ rowStart, rowSpan, box }) => ({
      from: rowStart - 1,
      to: rowStart - 1 + rowSpan,
      low: box.top,
      high: box.bottom,
    })),
    gapY,
  ).slice();

  const lines = new Map(
    places.map((place) => {
      const { colStart, rowStart } = place;

      // Each line belongs to one cell, so two of them never lie next to each other.
      return [
        place.element,
        {
          top: rowStart === 1 ? meeting(place, "top") : undefined,
          left: colStart === 1 ? meeting(place, "left") : undefined,
          right: meeting(place, "right"),
          bottom: meeting(place, "bottom"),
        },
      ] as const;
    }),
  );

  if (collapsed) {
    // Chromium centers a line on the edge of the cells, and a layer draws it inside.
    const widest = (pick: (place: (typeof places)[number]) => number | undefined) =>
      Math.max(0, ...places.map((place) => pick(place) ?? 0));

    for (let index = 0; index < colCount; index += 1) {
      const after = widest((place) =>
        place.colStart + place.colSpan - 2 === index
          ? lines.get(place.element)?.right?.width
          : undefined,
      );

      const before = widest((place) =>
        index === 0
          ? lines.get(place.element)?.left?.width
          : place.colStart + place.colSpan - 1 === index
            ? lines.get(place.element)?.right?.width
            : undefined,
      );

      columns[index] = (columns[index] ?? 0) + after / 2 + (index === 0 ? before : -before) / 2;
    }

    for (let index = 0; index < rowCount; index += 1) {
      const after = widest((place) =>
        place.rowStart + place.rowSpan - 2 === index
          ? lines.get(place.element)?.bottom?.width
          : undefined,
      );

      const before = widest((place) =>
        index === 0
          ? lines.get(place.element)?.top?.width
          : place.rowStart + place.rowSpan - 1 === index
            ? lines.get(place.element)?.bottom?.width
            : undefined,
      );

      rows[index] = (rows[index] ?? 0) + after / 2 + (index === 0 ? before : -before) / 2;
    }
  }

  const attribute = table.getAttribute("width")?.trim() ?? "";

  if (table.style.width === "" && /^\d+(?:\.\d+)?%?$/.test(attribute))
    table.style.width = attribute.endsWith("%") ? attribute : attribute + "px";
  const sized = table.style.width !== "" && table.style.width !== "auto";

  const tall = places.some(
    ({ element, rowElement, rowSpan }) =>
      rowSpan > 1 ||
      [element, rowElement].some((item) => item.style.height !== "" || item.hasAttribute("height")),
  );

  for (const place of places) {
    const { element: cell, style: drawn, rowElement, sectionElement } = place;
    const { style } = cell;
    const own = lines.get(cell);

    for (const around of [rowElement, sectionElement]) {
      if (around === undefined) continue;

      for (const property of inheritedStyles)
        if (style.getPropertyValue(property) === "")
          style.setProperty(property, around.style.getPropertyValue(property));
      const { backgroundColor = "" } = drawing.css(around) ?? {};

      if (
        isClear(drawn.backgroundColor) &&
        style.backgroundColor === "" &&
        !isClear(backgroundColor)
      )
        style.backgroundColor = backgroundColor;
    }

    if (style.backgroundColor === "" && !isClear(drawn.backgroundColor))
      style.backgroundColor = drawn.backgroundColor;

    if (cell.tagName === "TH") style.fontWeight = drawn.fontWeight;

    for (const side of sides) {
      const edge = collapsed ? own?.[side] : edgeOf(cell, side, 0);
      setBorder(style, side, edge ?? { width: 0, line: "none", color: "transparent" });
    }

    bakePadding(style, drawn);
    style.textAlign = drawn.textAlign.replace("-webkit-", "");
    wrapInline(cell, notes);

    for (const child of cell.children) {
      if (!(child instanceof HTMLElement) || isLifted(child) || notes.fills.has(child)) continue;
      const wide = drawing.box(child)?.width ?? 0;
      const room = place.box.width - pixelsOf(drawn.paddingLeft) - pixelsOf(drawn.paddingRight);

      if (drawn.textAlign === "-webkit-center" && wide < room - 1) child.style.alignSelf = "center";
      else if (drawn.textAlign === "-webkit-right" && wide < room - 1)
        child.style.alignSelf = "flex-end";
      else if (child.style.width === "" && isBlock(child)) notes.fills.add(child);
    }

    style.display = "flex";
    style.flexDirection = "column";
    style.alignItems = "flex-start";
    style.justifyContent = verticalPlaces.get(drawn.verticalAlign) ?? "flex-start";
    style.width = "";
    style.height = "";
    style.minWidth = "";
    style.gridColumn = `${String(place.colStart)} / span ${String(place.colSpan)}`;
    style.gridRow = `${String(place.rowStart)} / span ${String(place.rowSpan)}`;

    for (const name of ["width", "height"]) cell.removeAttribute(name);
  }

  const ownBorder = sides.map((side) => edgeOf(table, side, 0));

  for (const [index, side] of sides.entries())
    setBorder(
      table.style,
      side,
      collapsed
        ? { width: 0, line: "none", color: "transparent" }
        : (ownBorder[index] ?? { width: 0, line: "none", color: "transparent" }),
    );

  if (table.style.backgroundColor === "" && !isClear(css.backgroundColor))
    table.style.backgroundColor = css.backgroundColor;
  const grid = caption === undefined ? table : doc.createElement("div");
  grid.style.display = "grid";

  grid.style.gridTemplateColumns = columns
    .map((size) => (sized ? `minmax(0px, ${String(round(size))}fr)` : `minmax(${px(size)}, auto)`))
    .join(" ");

  if (tall) grid.style.gridTemplateRows = rows.map((size) => `minmax(${px(size)}, auto)`).join(" ");
  grid.style.columnGap = px(gapX);
  grid.style.rowGap = px(gapY);

  grid.style.padding = sides
    .map((side) => {
      const space = side === "top" || side === "bottom" ? gapY : gapX;

      return px(space + (collapsed ? 0 : pixelsOf(css.getPropertyValue(`padding-${side}`))));
    })
    .join(" ");
  grid.replaceChildren(...places.map(({ element }) => element));

  if (caption === undefined) return;
  grid.setAttribute("layer-name", "Table body");
  table.style.display = "flex";
  table.style.flexDirection = "column";
  table.style.padding = "0px";
  caption.style.textAlign = drawing.css(caption)?.textAlign.replace("-webkit-", "") ?? "center";
  notes.fills.add(caption);
  notes.fills.add(grid);
  table.replaceChildren(...(css.captionSide === "bottom" ? [grid, caption] : [caption, grid]));
}

const isBlock = (element: HTMLElement) => !isInlineLevel(element) && element.tagName !== "TABLE";

const bulletLetters = { disc: "•", circle: "◦", square: "▪" } as const;

/** Give a list the indent and the markers that Chromium draws, as layers next to each item. */
function bakeList(
  list: HTMLElement,
  drawing: Drawing,
  notes: RowNotes,
  fonts: ReturnType<typeof readFonts>,
  numbers: ListNumbers,
) {
  const css = drawing.css(list);

  if (css === undefined || css.display !== "block") return;
  const doc = list.ownerDocument;
  const room = pixelsOf(css.paddingLeft);
  const items: { readonly item: HTMLElement; readonly marker: HTMLElement }[] = [];
  let slot = 0;

  for (const item of Array.from(list.children)) {
    if (!(item instanceof HTMLElement) || item.tagName !== "LI") continue;
    const style = drawing.css(item);
    const marker = style === undefined ? undefined : readMarker(item, style, list, numbers);

    if (style === undefined || marker === undefined) continue;
    const metrics = fonts.metrics(style);
    const color = drawing.pseudo(item, "::marker") ?? style.color;

    if (style.listStylePosition === "inside") {
      const words = doc.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      const text = marker.kind === "bullet" ? bulletLetters[marker.bullet] : marker.text;
      const first = words.nextNode();

      if (first instanceof Text) first.data = text + " " + first.data.trimStart();
      else item.prepend(text);
      continue;
    }

    const mark = doc.createElement("div");

    if (marker.kind === "bullet") {
      const { size, top, before } = bulletBox(metrics);
      const line = pixelsOf(style.lineHeight) || metrics.height;
      mark.setAttribute("layer-name", "Bullet");
      mark.style.width = px(size);
      mark.style.height = px(size);
      mark.style.flexShrink = "0";
      mark.style.alignSelf = "flex-start";
      mark.style.marginTop = px((line - metrics.height) / 2 + top + pixelsOf(style.paddingTop));
      mark.style.marginRight = px(before - size);

      if (marker.bullet === "circle") mark.style.border = "1px solid " + color;
      else mark.style.backgroundColor = color;

      if (marker.bullet !== "square") mark.style.borderRadius = "50%";
      mark.setAttribute(
        "data-draftroom-kind",
        marker.bullet === "square" ? "Rectangle" : "Ellipse",
      );
      slot = Math.max(slot, before);
    } else {
      const space = fonts.width(" ", style);
      const width = Math.ceil(fonts.width(marker.text, style)) + 1;
      mark.setAttribute("layer-name", "List number");
      mark.textContent = marker.text;
      mark.style.textAlign = "right";
      mark.style.color = color;
      mark.style.whiteSpace = "pre";
      mark.style.flexShrink = "0";
      mark.style.marginRight = px(space);
      mark.style.width = px(width);
      slot = Math.max(slot, width + space);
    }

    items.push({ item, marker: mark });
  }

  if (list.style.paddingLeft === "" && room > 0) list.style.paddingLeft = px(room);

  if (items.length === 0) return;
  fillUp(list, drawing, notes);
  const taken = Math.min(room, slot);
  list.style.paddingLeft = px(room - taken);
  list.style.display = "flex";
  list.style.flexDirection = "column";
  list.style.alignItems = "stretch";

  for (const { item, marker } of items) {
    const row = doc.createElement("div");
    const own = pixelsOf(marker.style.width) + pixelsOf(marker.style.marginRight);
    row.setAttribute("layer-name", item.getAttribute("layer-name") ?? "List item");
    row.style.display = "flex";
    row.style.alignItems = "baseline";

    if (Math.abs(taken - own) > 0.2) marker.style.marginLeft = px(taken - own);

    for (const side of ["top", "bottom"]) {
      const margin = item.style.getPropertyValue("margin-" + side);
      row.style.setProperty("margin-" + side, margin);
      item.style.removeProperty("margin-" + side);
    }

    item.before(row);
    item.style.flex = "1 1 0%";
    row.append(marker, item);
  }
}

/** Write what Chromium draws by itself into the styles of controls, lists and tables. */
export function bakeLooks(
  elements: readonly HTMLElement[],
  drawing: Drawing,
  notes: RowNotes & ControlNotes,
): void {
  const fonts = readFonts();
  const numbers: ListNumbers = new WeakMap();

  // Reading comes before writing, and the copy never changes, so one layout answers everything.
  for (const element of elements) {
    if (controlTags.has(element.tagName)) bakeControl(element, drawing, notes, fonts);
    else if (element.tagName === "UL" || element.tagName === "OL")
      bakeList(element, drawing, notes, fonts, numbers);
  }

  for (const element of elements.toReversed())
    if (element.tagName === "TABLE") bakeTable(element, drawing, notes);
}
