import { resolveCssPixels, type CssLengthContext } from "@draftroom/core";
import { inline, referenceSelector } from "./html-tags.ts";
import { importBorder } from "./import-border.ts";
import { importOutline } from "./import-outline.ts";
import { importColor, importShadows } from "./import-paint.ts";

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

  if (tagName === "ADDRESS" && style.fontStyle === "") style.fontStyle = "italic";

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

function isNonEmptyCss(raw: string): boolean {
  const lower = raw.trim().toLowerCase();

  return lower !== "" && lower !== "none" && lower !== "normal" && lower !== "initial";
}

/**
 * Whether an inline HTML element itself has a visual box or layout (padding, background, border,
 * radius, shadow, size, margin, inline-block/inline-flex, transform or opacity).
 */
export function hasOwnBoxLook(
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

  const clipsToText =
    style.backgroundClip === "text" ||
    style.getPropertyValue("-webkit-background-clip").trim().toLowerCase() === "text";

  if (!clipsToText) {
    const bgColor = importColor(style.backgroundColor);

    if (bgColor !== undefined && bgColor.opacity > 0) return true;

    const bgImage = style.backgroundImage.trim().toLowerCase();

    if (bgImage !== "" && bgImage !== "none" && bgImage !== "initial") return true;
  }

  if (importBorder(style, currentColor).border !== undefined) return true;

  if (importOutline(style, currentColor).outline !== undefined) return true;

  if (hasNonZeroRadius(style, ctx)) return true;

  if (importShadows(style, currentColor).shadows !== undefined) return true;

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

  return ["hidden", "clip", "scroll", "auto"].includes(style.overflow);
}

/**
 * Whether an inline HTML element has a box of its own or holds something that text cannot, and
 * therefore must become its own layer instead of flattening into a TextRun.
 */
export function hasInlineBoxLook(
  element: HTMLElement,
  ctx: CssLengthContext,
  currentColor: { readonly color: string; readonly opacity: number },
): boolean {
  if (hasOwnBoxLook(element, ctx, currentColor)) return true;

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
