import {
  bulletBox,
  readFonts,
  readMarker,
  round,
  type ListNumbers,
} from "@draftroom/page-snapshot";
import { controlLook, flatLine, shadedLine } from "./control-look.ts";
import { isInlineLevel, isLifted } from "./html-clean.ts";
import type { Drawing } from "./html-drawing.ts";
import { fillUp, type RowNotes } from "./html-rows.ts";
import { parseTableStructure } from "./import-inline-flow.ts";
import {
  layTable,
  tableTracks,
  verticalPlaces,
  type TableLine,
  type TablePart,
} from "./table-grid.ts";

const sides = ["top", "right", "bottom", "left"] as const;

const pixelsOf = (value: string) => Number.parseFloat(value) || 0;

const px = (value: number) => String(round(value)) + "px";

const isClear = (color: string) => color === "transparent" || /,\s*0\)$/.test(color);

const hasBackground = ({ style }: HTMLElement) =>
  style.backgroundColor !== "" || style.backgroundImage !== "";

const hasBorder = ({ style }: HTMLElement) =>
  sides.some(
    (side) =>
      style.getPropertyValue(`border-${side}-style`) !== "" ||
      style.getPropertyValue(`border-${side}-width`) !== "",
  );

const capital = { top: "Top", right: "Right", bottom: "Bottom", left: "Left" } as const;

function setBorder(
  style: CSSStyleDeclaration,
  side: (typeof sides)[number],
  { width, line, color }: TableLine,
) {
  style.setProperty(`border-${side}-width`, px(width));
  style.setProperty(`border-${side}-style`, width === 0 ? "none" : flatLine(line));
  style.setProperty(`border-${side}-color`, shadedLine(color, line, capital[side]));
}

function bakePadding(style: CSSStyleDeclaration, css: CSSStyleDeclaration) {
  const values = sides.map((side) => pixelsOf(css.getPropertyValue(`padding-${side}`)));
  style.padding = values.map(px).join(" ");
}

/** What the importer has to know about controls besides their styles. */
export type ControlNotes = {
  readonly sizes: WeakMap<Element, { readonly width: number; readonly height: number }>;
  readonly hints: WeakMap<Element, string>;
  /** Lists for which the browser draws an arrow. */
  readonly arrows: WeakSet<Element>;
  /** Boxes and sliders that the page draws itself, so nothing of the browser is in them. */
  readonly bare: WeakSet<Element>;
};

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

  if (box.width > 0 && box.height > 0)
    notes.sizes.set(element, { width: round(box.width), height: round(box.height) });

  if (drawn) {
    if (css.appearance === "none") notes.bare.add(element);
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

  for (const property of ["color", "font-size", "font-style", "font-weight", "letter-spacing"])
    style.setProperty(property, css.getPropertyValue(property));

  if (style.textAlign === "") style.textAlign = css.textAlign;

  if (style.fontFamily === "") style.fontFamily = css.fontFamily;

  style.lineHeight = css.lineHeight === "normal" ? px(fonts.metrics(css).height) : css.lineHeight;

  const arrow = tagName === "SELECT" && css.appearance !== "none";

  const kind =
    tagName === "SELECT"
      ? "list"
      : tagName === "BUTTON" || buttonTypes.has(type)
        ? "button"
        : "field";

  const { radius, backgroundColor, ...look } = controlLook(kind, css, { native, arrow });

  if (style.backgroundColor === "" && !isClear(backgroundColor))
    style.backgroundColor = backgroundColor;
  Object.assign(style, look);

  if (radius !== undefined && type !== "file") style.borderRadius = radius;

  if (arrow) notes.arrows.add(element);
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

const noLine: TableLine = { width: 0, line: "none", color: "transparent" };

function linesOf(css: CSSStyleDeclaration | undefined): TablePart {
  const read = (side: (typeof sides)[number]): TableLine =>
    css === undefined
      ? noLine
      : {
          width: pixelsOf(css.getPropertyValue(`border-${side}-width`)),
          line: css.getPropertyValue(`border-${side}-style`),
          color: css.getPropertyValue(`border-${side}-color`),
        };

  return {
    lines: { top: read("top"), right: read("right"), bottom: read("bottom"), left: read("left") },
  };
}

/** Turn a table into a grid with the tracks, lines and alignment that Chromium gave it. */
function bakeTable(table: HTMLElement, drawing: Drawing, notes: RowNotes) {
  const css = drawing.css(table);
  const { cells, caption } = parseTableStructure(table);

  if (css === undefined || css.display === "none" || cells.length === 0) return;
  const doc = table.ownerDocument;
  fillUp(table, drawing, notes);
  const collapsed = css.borderCollapse === "collapse";
  const [spaceX = 0, spaceY = spaceX] = css.borderSpacing.split(" ").map(pixelsOf);
  const gapX = collapsed ? 0 : spaceX;
  const gapY = collapsed ? 0 : spaceY;
  const parts = new Map<Element, TablePart>();

  const partOf = (element: Element) => {
    const known = parts.get(element) ?? linesOf(drawing.css(element));
    parts.set(element, known);

    return known;
  };

  const places = cells.flatMap((cell) => {
    const box = drawing.box(cell.element);
    const style = drawing.css(cell.element);
    const { rowElement, sectionElement } = cell;

    return box === undefined || style === undefined
      ? []
      : [
          {
            ...cell,
            ...linesOf(style),
            box,
            style,
            row: partOf(rowElement),
            group: sectionElement === undefined ? undefined : partOf(sectionElement),
          },
        ];
  });

  if (places.length === 0) return;

  const { columns, rows, lines } = layTable(places, {
    table: partOf(table),
    collapsed,
    gapX,
    gapY,
  });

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
    const own = lines.get(place);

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

    for (const side of sides) setBorder(style, side, own?.[side] ?? noLine);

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

  const around = partOf(table).lines;

  for (const side of sides) setBorder(table.style, side, collapsed ? noLine : around[side]);

  if (table.style.backgroundColor === "" && !isClear(css.backgroundColor))
    table.style.backgroundColor = css.backgroundColor;
  const grid = caption === undefined ? table : doc.createElement("div");
  grid.style.display = "grid";
  grid.style.alignItems = "stretch";

  grid.style.gridTemplateColumns = tableTracks(columns, sized);

  if (tall) grid.style.gridTemplateRows = tableTracks(rows, false);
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

  // The caption stands outside of the box that the table draws.
  for (const property of Array.from(table.style)) {
    if (!/^(?:background|border|box-shadow)/.test(property)) continue;
    grid.style.setProperty(property, table.style.getPropertyValue(property));
    table.style.removeProperty(property);
  }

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

  const items: {
    readonly item: HTMLElement;
    readonly marker: HTMLElement;
    readonly own: number;
  }[] = [];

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
    let own = 0;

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
      own = before;
    } else {
      const space = fonts.width(" ", style);
      const width = fonts.width(marker.text, style);
      mark.setAttribute("layer-name", "List number");
      mark.textContent = marker.text;
      mark.style.color = color;
      mark.style.whiteSpace = "pre";
      mark.style.flexShrink = "0";
      mark.style.marginRight = px(space);
      own = width + space;
    }

    slot = Math.max(slot, own);
    items.push({ item, marker: mark, own });
  }

  if (list.style.paddingLeft === "" && room > 0) list.style.paddingLeft = px(room);

  if (items.length === 0) return;
  fillUp(list, drawing, notes);
  const taken = Math.min(room, slot);
  list.style.paddingLeft = px(room - taken);
  list.style.display = "flex";
  list.style.flexDirection = "column";
  list.style.alignItems = "stretch";

  for (const { item, marker, own } of items) {
    const row = doc.createElement("div");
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
