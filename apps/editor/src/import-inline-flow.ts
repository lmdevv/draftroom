import { resolveCssPixels, type CssLengthContext, type Typography } from "@draftroom/core";
import { inline, referenceSelector } from "./html-tags.ts";
import { importBorder } from "./import-border.ts";
import { importOutline } from "./import-outline.ts";
import { importColor, importShadows } from "./import-paint.ts";
import type { ImportedType } from "./import-type.ts";

/** Default heading font-size multipliers matching Chromium's UA stylesheet. */
const headingMultipliers: ReadonlyMap<string, number> = new Map([
  ["H1", 2],
  ["H2", 1.5],
  ["H3", 1.17],
  ["H4", 1],
  ["H5", 0.83],
  ["H6", 0.67],
]);

/** Monospace phrasing tags in Chromium's UA stylesheet. */
const monospaceTags = new Set(["CODE", "KBD", "SAMP", "PRE"]);

/** Apply Chromium's UA text defaults to unstyled headings, code/kbd, small, del, ins, and mark. */
export function applyUaInlineDefaults(element: HTMLElement, code: boolean): void {
  if (code) return;
  const { tagName, style } = element;

  const headingScale = headingMultipliers.get(tagName);

  if (headingScale !== undefined) {
    if (style.fontWeight === "") style.fontWeight = "bold";

    if (style.fontSize === "" && headingScale !== 1) style.fontSize = String(headingScale) + "em";
  }

  if (monospaceTags.has(tagName) && style.fontFamily === "") style.fontFamily = "monospace";

  if (tagName === "SMALL" && style.fontSize === "") style.fontSize = "smaller";

  if (tagName === "DEL" && style.textDecorationLine === "" && style.textDecoration === "")
    style.textDecorationLine = "line-through";

  if (tagName === "INS" && style.textDecorationLine === "" && style.textDecoration === "")
    style.textDecorationLine = "underline";

  if (tagName === "MARK") {
    if (style.backgroundColor === "" && style.backgroundImage === "")
      style.backgroundColor = "#ffff00";

    if (style.color === "") style.color = "#000000";
  }
}

function hasAnyNonZeroLength(values: readonly string[], ctx: CssLengthContext): boolean {
  return values.some((raw) => {
    const trimmed = raw.trim();

    if (trimmed === "" || trimmed === "0" || trimmed === "0px" || trimmed === "auto") return false;
    const px = resolveCssPixels(trimmed, ctx);

    return px === undefined ? true : px !== 0;
  });
}

function hasNonZeroPadding(style: CSSStyleDeclaration, ctx: CssLengthContext): boolean {
  return hasAnyNonZeroLength(
    [
      style.paddingTop,
      style.paddingRight,
      style.paddingBottom,
      style.paddingLeft,
      style.paddingBlockStart,
      style.paddingBlockEnd,
      style.paddingInlineStart,
      style.paddingInlineEnd,
    ],
    ctx,
  );
}

function hasNonZeroMargin(
  style: CSSStyleDeclaration,
  ctx: CssLengthContext,
  horizontalOnly: boolean,
): boolean {
  const horizontal = [
    style.marginLeft,
    style.marginRight,
    style.marginInlineStart,
    style.marginInlineEnd,
  ];

  const vertical = [
    style.marginTop,
    style.marginBottom,
    style.marginBlockStart,
    style.marginBlockEnd,
  ];

  return hasAnyNonZeroLength(horizontalOnly ? horizontal : [...horizontal, ...vertical], ctx);
}

function hasNonZeroRadius(style: CSSStyleDeclaration, ctx: CssLengthContext): boolean {
  return hasAnyNonZeroLength(
    [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius,
    ],
    ctx,
  );
}

function isExplicitDimension(value: string): boolean {
  const trimmed = value.trim().toLowerCase();

  return trimmed !== "" && trimmed !== "auto" && trimmed !== "none";
}

function hasExplicitDimension(style: CSSStyleDeclaration): boolean {
  return (
    isExplicitDimension(style.width) ||
    isExplicitDimension(style.height) ||
    isExplicitDimension(style.minWidth) ||
    isExplicitDimension(style.maxWidth) ||
    isExplicitDimension(style.minHeight) ||
    isExplicitDimension(style.maxHeight)
  );
}

function isNonEmptyCss(raw: string): boolean {
  const lower = raw.trim().toLowerCase();

  return lower !== "" && lower !== "none" && lower !== "normal" && lower !== "initial";
}

/**
 * Whether an inline HTML element has a visual box or layout of its own (padding, background,
 * border, radius, shadow, size, margin, inline-block/inline-flex, transform, opacity, or nested
 * non-plain content) and therefore must become its own layer instead of flattening into a TextRun.
 */
export function hasInlineBoxLook(
  element: HTMLElement,
  ctx: CssLengthContext,
  currentColor: { readonly color: string; readonly opacity: number },
): boolean {
  const { tagName, style } = element;

  if (tagName === "BR") return false;

  if (tagName === "MARK") {
    const bg = style.backgroundColor.trim().toLowerCase();

    if (bg !== "transparent" && bg !== "none") return true;
  }

  const display = style.display.trim().toLowerCase();

  const boxDisplay =
    display !== "" && display !== "inline" && display !== "contents" && display !== "none";

  if (boxDisplay) return true;

  if (hasNonZeroPadding(style, ctx)) return true;

  const bgColor = importColor(style.backgroundColor);

  if (bgColor !== undefined && bgColor.opacity > 0) return true;

  const bgImage = style.backgroundImage.trim().toLowerCase();

  if (bgImage !== "" && bgImage !== "none" && bgImage !== "initial") return true;

  if (importBorder(style, currentColor).border !== undefined) return true;

  if (importOutline(style, currentColor).outline !== undefined) return true;

  if (hasNonZeroRadius(style, ctx)) return true;

  if (importShadows(style, currentColor).shadows !== undefined) return true;

  if (hasExplicitDimension(style)) return true;

  if (hasNonZeroMargin(style, ctx, !boxDisplay)) return true;

  if (style.opacity !== "" && Number(style.opacity) < 1) return true;

  if (
    isNonEmptyCss(style.transform) ||
    isNonEmptyCss(style.translate) ||
    isNonEmptyCss(style.getPropertyValue("rotate")) ||
    isNonEmptyCss(style.getPropertyValue("scale")) ||
    isNonEmptyCss(style.filter) ||
    isNonEmptyCss(style.backdropFilter) ||
    isNonEmptyCss(style.mixBlendMode) ||
    isNonEmptyCss(style.clipPath) ||
    isNonEmptyCss(style.maskImage)
  )
    return true;

  if (style.position === "absolute") return true;

  if (["hidden", "clip", "scroll", "auto"].includes(style.overflow)) return true;

  if (element.querySelector(referenceSelector) !== null) return true;

  for (const child of element.children) {
    if (!(child instanceof HTMLElement)) return true;

    if (!inline.has(child.tagName)) return true;

    if (
      child.hasAttribute("hidden") ||
      child.style.display === "none" ||
      child.hasAttribute("data-paper-locked") ||
      child.hasAttribute("data-draftroom-locked")
    )
      return true;

    if (hasInlineBoxLook(child, ctx, currentColor)) return true;
  }

  return false;
}

/** Whether a child element in a block container participates in an inline formatting context. */
export function isInlineFlowChild(child: HTMLElement | SVGSVGElement): boolean {
  if (child instanceof SVGSVGElement) {
    const display = child.style.display.trim().toLowerCase();

    return display === "" || display.startsWith("inline");
  }

  const display = child.style.display.trim().toLowerCase();

  if (display !== "") return display.startsWith("inline");

  if (inline.has(child.tagName)) return true;

  return ["IMG", "INPUT", "BUTTON", "SELECT", "TEXTAREA", "PROGRESS", "METER"].includes(
    child.tagName,
  );
}

/** Convert an integer `n >= 1` into Roman numerals (used by `list-style-type: lower-roman`/`upper-roman`). */
export function toRoman(value: number): string {
  if (!Number.isFinite(value) || value < 1 || value > 3999) return String(value);

  const table: readonly (readonly [number, string])[] = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];

  let remaining = Math.floor(value);
  let out = "";

  for (const [num, symbol] of table) {
    while (remaining >= num) {
      out += symbol;
      remaining -= num;
    }
  }

  return out;
}

/** Convert a 1-based list index to alphabetic marker text (`1 -> a`, `27 -> aa`). */
export function toAlpha(value: number): string {
  if (!Number.isFinite(value) || value < 1) return String(value);
  let n = Math.floor(value);
  let out = "";

  while (n > 0) {
    n -= 1;
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }

  return out;
}

/** Compute the rendered text marker for a `<li>` inside `<ul>` or `<ol>`. */
export function listItemMarker(
  listTag: "UL" | "OL",
  styleType: string,
  index: number,
): string | undefined {
  const kind = styleType.trim().toLowerCase() || (listTag === "OL" ? "decimal" : "disc");

  switch (kind) {
    case "none":
      return undefined;
    case "disc":
      return "•";
    case "circle":
      return "◦";
    case "square":
      return "▪";
    case "decimal":
      return String(index) + ".";
    case "lower-alpha":
    case "lower-latin":
      return toAlpha(index) + ".";
    case "upper-alpha":
    case "upper-latin":
      return toAlpha(index).toUpperCase() + ".";
    case "lower-roman":
      return toRoman(index).toLowerCase() + ".";
    case "upper-roman":
      return toRoman(index) + ".";
    default:
      return listTag === "OL" ? String(index) + "." : "•";
  }
}

/** One placed table cell with its resolved 1-based CSS Grid coordinates and spans. */
type PlacedTableCell = {
  readonly element: HTMLElement;
  readonly rowElement: HTMLElement;
  readonly sectionElement: HTMLElement | undefined;
  readonly rowStart: number;
  readonly rowSpan: number;
  readonly colStart: number;
  readonly colSpan: number;
};

/** Parsed structure of an HTML `<table>` ready for native Draftroom Grid conversion. */
export type ParsedTable = {
  readonly caption: HTMLElement | undefined;
  readonly colCount: number;
  readonly colWidths: readonly (string | undefined)[];
  readonly cells: readonly PlacedTableCell[];
};

function positiveSpan(raw: string | null): number {
  if (raw === null) return 1;
  const n = Number.parseInt(raw, 10);

  return Number.isInteger(n) && n > 1 ? Math.min(n, 100) : 1;
}

/** Parse a `<table>` element into ordered rows, column count, optional `<col>` widths, and grid placements. */
export function parseTableStructure(table: HTMLElement): ParsedTable {
  let caption: HTMLElement | undefined;
  const colWidths: (string | undefined)[] = [];
  const headRows: { readonly row: HTMLElement; readonly section: HTMLElement | undefined }[] = [];
  const bodyRows: { readonly row: HTMLElement; readonly section: HTMLElement | undefined }[] = [];
  const footRows: { readonly row: HTMLElement; readonly section: HTMLElement | undefined }[] = [];

  for (const child of Array.from(table.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const tag = child.tagName;

    if (tag === "CAPTION" && caption === undefined) {
      caption = child;
    } else if (tag === "COLGROUP") {
      for (const col of Array.from(child.children)) {
        if (!(col instanceof HTMLElement) || col.tagName !== "COL") continue;
        const span = positiveSpan(col.getAttribute("span"));

        const rawWidth =
          col.style.width !== "" ? col.style.width : (col.getAttribute("width") ?? "");

        const width = rawWidth !== "" ? rawWidth : undefined;

        for (let i = 0; i < span; i += 1) colWidths.push(width);
      }
    } else if (tag === "COL") {
      const span = positiveSpan(child.getAttribute("span"));

      const rawWidth =
        child.style.width !== "" ? child.style.width : (child.getAttribute("width") ?? "");

      const width = rawWidth !== "" ? rawWidth : undefined;

      for (let i = 0; i < span; i += 1) colWidths.push(width);
    } else if (tag === "THEAD") {
      for (const tr of Array.from(child.children)) {
        if (tr instanceof HTMLElement && tr.tagName === "TR")
          headRows.push({ row: tr, section: child });
      }
    } else if (tag === "TBODY") {
      for (const tr of Array.from(child.children)) {
        if (tr instanceof HTMLElement && tr.tagName === "TR")
          bodyRows.push({ row: tr, section: child });
      }
    } else if (tag === "TFOOT") {
      for (const tr of Array.from(child.children)) {
        if (tr instanceof HTMLElement && tr.tagName === "TR")
          footRows.push({ row: tr, section: child });
      }
    } else if (tag === "TR") {
      bodyRows.push({ row: child, section: undefined });
    }
  }

  const allRows = [...headRows, ...bodyRows, ...footRows];
  const occupied = new Set<string>();
  const cells: PlacedTableCell[] = [];
  let maxCol = colWidths.length;

  for (const [rowIndex, { row, section }] of allRows.entries()) {
    const r = rowIndex + 1;
    let col = 1;

    for (const cell of Array.from(row.children)) {
      if (!(cell instanceof HTMLElement) || (cell.tagName !== "TD" && cell.tagName !== "TH"))
        continue;

      while (occupied.has(String(r) + ":" + String(col))) col += 1;

      const colSpan = positiveSpan(cell.getAttribute("colspan"));
      const rowSpan = positiveSpan(cell.getAttribute("rowspan"));

      for (let dr = 0; dr < rowSpan; dr += 1) {
        for (let dc = 0; dc < colSpan; dc += 1) {
          occupied.add(String(r + dr) + ":" + String(col + dc));
        }
      }

      cells.push({
        element: cell,
        rowElement: row,
        sectionElement: section,
        rowStart: r,
        rowSpan,
        colStart: col,
        colSpan,
      });

      maxCol = Math.max(maxCol, col + colSpan - 1);
      col += colSpan;
    }
  }

  return { caption, colCount: maxCol, colWidths, cells };
}

let measureCanvasCtx: CanvasRenderingContext2D | null | undefined;

/** Measure the advance width of a single space character in `type` without causing DOM reflow. */
export function measureSpaceWidth(type: ImportedType): number {
  const fallback = Number((type.fontSize * 0.28).toFixed(2));

  if (typeof document === "undefined") return fallback;

  if (measureCanvasCtx === undefined) {
    const canvas = document.createElement("canvas");
    measureCanvasCtx = canvas.getContext("2d");
  }

  if (measureCanvasCtx === null) return fallback;

  const fontStyle = type.typography.italic === true ? "italic " : "";
  const weight = String(type.typography.weight);
  const size = String(type.fontSize) + "px";
  const family = fontFamilyCss(type.typography.family);
  measureCanvasCtx.font = `${fontStyle}${weight} ${size} ${family}`;
  const measured = measureCanvasCtx.measureText(" ").width;

  return Number.isFinite(measured) && measured > 0 ? Number(measured.toFixed(2)) : fallback;
}

const bundledFontCss: ReadonlyMap<string, string> = new Map([
  ["Inter Variable", '"Inter Variable", Inter, sans-serif'],
  ["JetBrains Mono Variable", '"JetBrains Mono Variable", monospace'],
  ["Source Serif 4 Variable", '"Source Serif 4 Variable", serif'],
  ["Paper Mono", '"Paper Mono", monospace'],
]);

function fontFamilyCss(family: Typography["family"]): string {
  return bundledFontCss.get(family) ?? family;
}

/** One item along a single inline formatting line (either text markup or a box-forming element). */
export type InlineRunItem =
  | {
      readonly kind: "text";
      readonly nodes: readonly ChildNode[];
      readonly leadingSpace: boolean;
      readonly trailingSpace: boolean;
    }
  | {
      readonly kind: "box";
      readonly element: HTMLElement | SVGSVGElement;
      readonly leadingSpace: boolean;
      readonly trailingSpace: boolean;
    };

/**
 * Group a contiguous sequence of inline `ChildNode`s into alternating text spans and box-forming
 * inline elements, preserving whether collapsible space separated adjacent pieces.
 */
export function segmentInlineNodes(
  nodes: readonly ChildNode[],
  isBox: (el: HTMLElement | SVGSVGElement) => boolean,
): readonly InlineRunItem[] {
  const items: InlineRunItem[] = [];
  let pendingText: ChildNode[] = [];
  let pendingSpace = false;

  const flushText = () => {
    if (pendingText.length === 0) return;
    const raw = pendingText.map((n) => n.textContent ?? "").join("");

    if (raw.trim() === "") {
      if (raw.length > 0) pendingSpace = true;
      pendingText = [];

      return;
    }

    const leadingSpace = pendingSpace || /^[ \t\r\n\f]/.test(raw);
    const trailingSpace = /[ \t\r\n\f]$/.test(raw);

    items.push({
      kind: "text",
      nodes: pendingText,
      leadingSpace,
      trailingSpace,
    });

    pendingText = [];
    pendingSpace = trailingSpace;
  };

  for (const node of nodes) {
    if (node instanceof Text) {
      pendingText.push(node);
      continue;
    }

    if (node instanceof SVGSVGElement) {
      flushText();
      items.push({ kind: "box", element: node, leadingSpace: pendingSpace, trailingSpace: false });
      pendingSpace = false;
      continue;
    }

    if (!(node instanceof HTMLElement)) continue;

    if (node.tagName === "BR") {
      pendingText.push(node);
      continue;
    }

    if (isBox(node)) {
      flushText();
      items.push({ kind: "box", element: node, leadingSpace: pendingSpace, trailingSpace: false });
      pendingSpace = false;
    } else {
      pendingText.push(node);
    }
  }

  flushText();

  // Propagate trailing space from a text chunk onto the following box's leadingSpace.
  const settled: InlineRunItem[] = [];

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];

    if (item === undefined) continue;
    const prev = items[index - 1];
    const next = items[index + 1];
    const leadingSpace = index > 0 && (item.leadingSpace || prev?.trailingSpace === true);

    const trailingSpace =
      index + 1 < items.length && (item.trailingSpace || next?.leadingSpace === true);

    settled.push(
      item.kind === "text"
        ? { kind: "text", nodes: item.nodes, leadingSpace, trailingSpace }
        : { kind: "box", element: item.element, leadingSpace, trailingSpace },
    );
  }

  return settled;
}

const safeMeasureStyles = [
  "display",
  "box-sizing",
  "flex-direction",
  "flex-wrap",
  "align-items",
  "justify-content",
  "gap",
  "row-gap",
  "column-gap",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-style",
  "border-right-style",
  "border-bottom-style",
  "border-left-style",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-transform",
  "white-space",
  "vertical-align",
] as const;

function copySafeMeasureStyle(from: CSSStyleDeclaration, to: CSSStyleDeclaration): void {
  for (const prop of safeMeasureStyles) {
    const val = from.getPropertyValue(prop);

    if (val !== "" && !/url\s*\(/i.test(val)) to.setProperty(prop, val);
  }
}

function buildSafeMeasureClone(node: ChildNode, doc: Document): Node | undefined {
  if (node instanceof Text) return doc.createTextNode(node.data);

  if (!(node instanceof HTMLElement)) {
    const standin = doc.createElement("span");
    standin.style.display = "inline-block";
    standin.style.width = "16px";
    standin.style.height = "16px";

    return standin;
  }

  if (node.tagName === "BR") return doc.createElement("br");

  const span = doc.createElement("span");
  copySafeMeasureStyle(node.style, span.style);

  if (["IMG", "INPUT", "SELECT", "TEXTAREA", "PROGRESS", "METER"].includes(node.tagName)) {
    span.style.display = "inline-block";
    const attrW = node.getAttribute("width");
    const attrH = node.getAttribute("height");

    if (span.style.width === "")
      span.style.width = attrW !== null && attrW !== "" ? attrW + "px" : "24px";

    if (span.style.height === "")
      span.style.height = attrH !== null && attrH !== "" ? attrH + "px" : "20px";

    return span;
  }

  for (const child of node.childNodes) {
    const cloned = buildSafeMeasureClone(child, doc);

    if (cloned !== undefined) span.append(cloned);
  }

  return span;
}

/** One visual line produced by splitting wrapped inline prose around inline boxes. */
type MeasuredInlineLine = {
  readonly items: readonly InlineRunItem[];
};

/** Result of measuring whether inline prose wraps onto multiple visual lines. */
export type MeasuredInlineFlow = {
  readonly wrapped: boolean;
  readonly lines: readonly MeasuredInlineLine[];
};

function overlapsVertically(topA: number, bottomA: number, topB: number, bottomB: number): boolean {
  const hA = Math.max(1, bottomA - topA);
  const hB = Math.max(1, bottomB - topB);
  const overlap = Math.min(bottomA, bottomB) - Math.max(topA, topB);

  return overlap >= Math.min(hA, hB) * 0.4;
}

/**
 * Measure whether a sequence of inline nodes wraps onto multiple visual lines inside
 * `availableWidth` in Chromium, and if so, split text runs into visual lines around inline boxes.
 *
 * Uses a strictly inert, script-free, URL-free measurement copy with only layout/typography CSS.
 */
export function measureWrappedInlineLines(
  nodes: readonly ChildNode[],
  availableWidth: number,
  type: ImportedType,
  isBox: (el: HTMLElement | SVGSVGElement) => boolean,
): MeasuredInlineFlow {
  const fallback = () => ({
    wrapped: false,
    lines: [{ items: segmentInlineNodes(nodes, isBox) }],
  });

  if (typeof document === "undefined" || !Number.isFinite(availableWidth) || availableWidth <= 0)
    return fallback();

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  Object.assign(host.style, {
    position: "fixed",
    left: "-20000px",
    top: "0",
    width: String(availableWidth) + "px",
    boxSizing: "border-box",
    overflowWrap: "break-word",
    visibility: "hidden",
    pointerEvents: "none",
    fontFamily: fontFamilyCss(type.typography.family),
    fontSize: String(type.fontSize) + "px",
    fontWeight: String(type.typography.weight),
    fontStyle: type.typography.italic === true ? "italic" : "normal",
    lineHeight: type.typography.lineHeight === "auto" ? "1.25" : type.typography.lineHeight,
    letterSpacing: type.typography.letterSpacing,
  });

  type LinePiece =
    | { readonly kind: "box"; readonly element: HTMLElement | SVGSVGElement }
    | { readonly kind: "text"; readonly node: ChildNode };

  type TokenRef =
    | {
        readonly kind: "box";
        readonly orig: HTMLElement | SVGSVGElement;
        readonly clone: HTMLElement;
      }
    | {
        readonly kind: "text";
        readonly origText: Text;
        readonly cloneText: Text;
        readonly wrapperTag?: string;
        readonly wrapperStyle?: string;
        readonly wrapperHref?: string;
      };

  const tokens: TokenRef[] = [];

  function populate(
    sourceNodes: readonly ChildNode[],
    target: HTMLElement,
    wrapper?: HTMLElement,
  ): void {
    for (const child of sourceNodes) {
      if (child instanceof Text) {
        const cloneText = document.createTextNode(child.data);
        target.append(cloneText);
        const href = wrapper?.tagName === "A" ? wrapper.getAttribute("href") : null;

        tokens.push({
          kind: "text",
          origText: child,
          cloneText,
          ...(wrapper !== undefined && {
            wrapperTag: wrapper.tagName,
            wrapperStyle: wrapper.getAttribute("style") ?? "",
          }),
          ...(href !== null && { wrapperHref: href }),
        });
        continue;
      }

      if (child instanceof SVGSVGElement || (child instanceof HTMLElement && isBox(child))) {
        const cloned = buildSafeMeasureClone(child, document);

        if (cloned instanceof HTMLElement) {
          target.append(cloned);
          tokens.push({ kind: "box", orig: child, clone: cloned });
        }

        continue;
      }

      if (child instanceof HTMLElement) {
        if (child.tagName === "BR") {
          target.append(document.createElement("br"));
          continue;
        }

        const span = document.createElement("span");
        copySafeMeasureStyle(child.style, span.style);
        target.append(span);
        populate(Array.from(child.childNodes), span, child);
      }
    }
  }

  populate(nodes, host);
  document.body.append(host);

  try {
    const lineBuckets: { top: number; bottom: number; readonly pieces: LinePiece[] }[] = [];

    const addPiece = (top: number, bottom: number, piece: LinePiece) => {
      let bucket = lineBuckets.find((line) =>
        overlapsVertically(line.top, line.bottom, top, bottom),
      );

      if (bucket === undefined) {
        bucket = { top, bottom, pieces: [] };
        lineBuckets.push(bucket);
      } else {
        bucket.top = Math.min(bucket.top, top);
        bucket.bottom = Math.max(bucket.bottom, bottom);
      }

      bucket.pieces.push(piece);
    };

    const range = document.createRange();

    for (const token of tokens) {
      if (token.kind === "box") {
        const rect = token.clone.getBoundingClientRect();

        if (rect.width > 0 || rect.height > 0) {
          addPiece(rect.top, rect.bottom, { kind: "box", element: token.orig });
        }

        continue;
      }

      const data = token.cloneText.data;

      if (data.trim() === "") continue;

      range.selectNodeContents(token.cloneText);

      const allRects = Array.from(range.getClientRects()).filter(
        (r) => r.width > 0 && r.height > 0,
      );

      if (allRects.length === 0) continue;

      const wrapText = (chunk: string): ChildNode => {
        if (token.wrapperTag === undefined) return document.createTextNode(chunk);
        const el = document.createElement(token.wrapperTag);

        if (token.wrapperStyle !== undefined && token.wrapperStyle !== "")
          el.setAttribute("style", token.wrapperStyle);

        if (token.wrapperHref !== undefined) el.setAttribute("href", token.wrapperHref);
        el.textContent = chunk;

        return el;
      };

      if (allRects.length === 1 && allRects[0] !== undefined) {
        addPiece(allRects[0].top, allRects[0].bottom, {
          kind: "text",
          node: wrapText(data),
        });
        continue;
      }

      // Split wrapped text node along word boundaries by matching each word's measured line span.
      let pos = 0;
      let currentTop: number | undefined;
      let currentBottom: number | undefined;
      let segmentStart = 0;

      while (pos < data.length) {
        const nextSpace = data.indexOf(" ", pos);
        const wordEnd = nextSpace < 0 ? data.length : nextSpace + 1;
        const probeEnd = nextSpace < 0 ? data.length : Math.max(pos + 1, nextSpace);
        range.setStart(token.cloneText, pos);
        range.setEnd(token.cloneText, probeEnd);
        const wordRect = range.getBoundingClientRect();

        if (wordRect.height > 0) {
          if (
            currentTop !== undefined &&
            currentBottom !== undefined &&
            !overlapsVertically(currentTop, currentBottom, wordRect.top, wordRect.bottom)
          ) {
            const chunk = data.slice(segmentStart, pos);

            if (chunk.trim() !== "")
              addPiece(currentTop, currentBottom, { kind: "text", node: wrapText(chunk) });
            segmentStart = pos;
            currentTop = wordRect.top;
            currentBottom = wordRect.bottom;
          } else if (currentTop === undefined || currentBottom === undefined) {
            currentTop = wordRect.top;
            currentBottom = wordRect.bottom;
          } else {
            currentTop = Math.min(currentTop, wordRect.top);
            currentBottom = Math.max(currentBottom, wordRect.bottom);
          }
        }

        pos = wordEnd;
      }

      if (currentTop !== undefined && currentBottom !== undefined) {
        const tail = data.slice(segmentStart);

        if (tail.trim() !== "")
          addPiece(currentTop, currentBottom, { kind: "text", node: wrapText(tail) });
      }
    }

    if (lineBuckets.length <= 1) return fallback();

    lineBuckets.sort((a, b) => a.top - b.top);

    const lines: MeasuredInlineLine[] = [];

    for (const bucket of lineBuckets) {
      const lineNodes: ChildNode[] = bucket.pieces.map((p) =>
        p.kind === "box" ? p.element : p.node,
      );

      const segmented = segmentInlineNodes(lineNodes, isBox);

      if (segmented.length > 0) lines.push({ items: segmented });
    }

    return { wrapped: lines.length > 1, lines };
  } finally {
    host.remove();
  }
}
