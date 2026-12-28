import {
  SafeUrl,
  sliceTextRuns,
  validTextRuns,
  type TextRun,
  type Typography,
  type WebSnapshotElementNode,
  type WebSnapshotNode,
  type WebSnapshotRect,
  type WebSnapshotStyle,
} from "@draftroom/core";
import { round } from "@draftroom/page-snapshot";
import { Schema } from "effect";
import { importColor } from "./import-paint.ts";
import { parseWeight, pixels } from "./snapshot-type.ts";

/** Part of one text on one line. */
type Fragment = {
  readonly text: string;
  readonly rect: WebSnapshotRect;
  readonly style: WebSnapshotStyle;
  readonly href: SafeUrl | undefined;
  /** Width of the space in front of the first letter. */
  readonly lead: number;
};

type Part = {
  readonly text: string;
  readonly style: WebSnapshotStyle;
  readonly href: SafeUrl | undefined;
  /** A line break of the page, which stays one in every style. */
  readonly breaks?: true;
};

/** Text that a layer can hold, with the box of its lines. */
export type TextPiece = {
  readonly text: string;
  readonly runs: readonly TextRun[];
  readonly style: WebSnapshotStyle;
  readonly rect: WebSnapshotRect;
  /** Height of the letters of the first line. */
  readonly letters: number;
  readonly lines: number;
  /** The lines are cut where the page broke them, so the text must not wrap by itself. */
  readonly cut: boolean;
};

export type Paragraph = {
  readonly text: readonly TextPiece[];
  /** Inline elements that draw a box around their part of the text. */
  readonly boxes: readonly WebSnapshotElementNode[];
  /** Pictures, buttons and other boxes that stand in the text. */
  readonly atoms: readonly WebSnapshotNode[];
  /** One text says it all, and it can wrap in the width of its element. */
  readonly whole: boolean;
};

/** The fourth number of a color is zero. The third one is zero in black as well. */
const clear = /^[^,]*(?:,[^,]*){2},\s*0(?:\.0+)?%?\s*\)$|\/\s*0(?:\.0+)?%?\s*\)$/;

const hasColor = (color: string) => color !== "" && color !== "transparent" && !clear.test(color);

const isNone = (value: string | undefined) =>
  value === undefined || value === "" || value === "none";

/** Whether an element draws something besides its text. */
export function drawsBox({ style, backgroundAsset }: WebSnapshotElementNode): boolean {
  return (
    backgroundAsset !== undefined ||
    hasColor(style.backgroundColor) ||
    !isNone(style.backgroundImage) ||
    !isNone(style.boxShadow) ||
    (!isNone(style.outlineStyle) && style.outlineStyle !== "auto") ||
    [
      [style.borderTopWidth, style.borderTopStyle],
      [style.borderRightWidth, style.borderRightStyle],
      [style.borderBottomWidth, style.borderBottomStyle],
      [style.borderLeftWidth, style.borderLeftStyle],
    ].some(([width, kind]) => !isNone(kind) && kind !== "hidden" && (pixels(width ?? "") ?? 0) > 0)
  );
}

/** Elements whose content runs in the lines of the text around them. */
function isInlineBox(node: WebSnapshotElementNode): boolean {
  return (
    node.style.display === "inline" &&
    node.image === undefined &&
    node.externalImage === undefined &&
    node.inputType === undefined &&
    node.inputText === undefined &&
    node.rotation === undefined &&
    node.pseudo === undefined &&
    isNone(node.style.filter) &&
    node.style.opacity === "1" &&
    node.children.every(isInline)
  );
}

/** Whether a node stands in a line of text. */
export function isInline(node: WebSnapshotNode): boolean {
  if (node.kind === "text" || node.kind === "break") return true;

  if (!isNone(node.style.float) || ["absolute", "fixed"].includes(node.style.position))
    return false;

  return (
    node.style.display.startsWith("inline") &&
    (node.kind === "svg" || node.style.display !== "inline" || node.children.every(isInline))
  );
}

/** Two styles that one text layer cannot hold at the same time. */
function differs(a: WebSnapshotStyle, b: WebSnapshotStyle): boolean {
  return (
    a.fontSize !== b.fontSize ||
    a.fontFamily !== b.fontFamily ||
    a.letterSpacing !== b.letterSpacing ||
    a.textTransform !== b.textTransform ||
    a.fontVariantCaps !== b.fontVariantCaps ||
    a.textShadow !== b.textShadow ||
    a.webkitTextStrokeWidth !== b.webkitTextStrokeWidth ||
    a.backgroundClip !== b.backgroundClip
  );
}

const preserves = (style: WebSnapshotStyle) =>
  style.whiteSpace.startsWith("pre") || style.whiteSpace === "break-spaces";

function collapse(text: string, style: WebSnapshotStyle): string {
  if (style.whiteSpace === "pre-line") return text.replace(/[ \t\r\f]+/g, " ");

  return preserves(style) ? text.replaceAll("\r\n", "\n") : text.replace(/[ \t\r\n\f]+/g, " ");
}

type RunStyle = Omit<TextRun, "start" | "end">;

function decorationOf(style: WebSnapshotStyle): Typography["decoration"] {
  if (style.textDecorationLine.includes("underline")) return "underline";

  return style.textDecorationLine.includes("line-through") ? "line-through" : "none";
}

/** What makes a part of a text differ from the text around it. */
function runStyle(
  own: WebSnapshotStyle,
  base: WebSnapshotStyle,
  href: SafeUrl | undefined,
): RunStyle {
  let run: RunStyle = {};
  const weight = parseWeight(own.fontWeight);
  const usual = parseWeight(base.fontWeight);
  const italic = own.fontStyle !== "normal";

  if (weight !== usual) {
    if (weight === 700 && usual === 400) run = { ...run, bold: true };
    else if (weight === 400 && usual >= 700) run = { ...run, bold: false };
    else run = { ...run, weight };
  }

  if (italic !== (base.fontStyle !== "normal")) run = { ...run, italic };

  if (own.webkitTextFillColor !== base.webkitTextFillColor || own.color !== base.color) {
    const color = importColor(
      own.webkitTextFillColor === base.webkitTextFillColor ? own.color : own.webkitTextFillColor,
    );

    if (color !== undefined)
      run = {
        ...run,
        color: color.color,
        ...(color.opacity < 1 && { colorOpacity: color.opacity }),
      };
  }

  const decoration = decorationOf(own);

  if (decoration !== decorationOf(base)) run = { ...run, decoration };

  return href === undefined ? run : { ...run, href };
}

/** A regular expression would search the whole text again for every line. */
function withoutLastSpaces(text: string): string {
  let end = text.length;

  while (text[end - 1] === " ") end -= 1;

  return text.slice(0, end);
}

/** Join parts of a text. Spaces that meet become one, as they do on a page. */
function joinText(parts: readonly Part[], base: WebSnapshotStyle) {
  const keep = preserves(base) && base.whiteSpace !== "pre-line";
  const runs: TextRun[] = [];
  let text = "";

  for (const part of parts) {
    let added = part.breaks === true ? part.text : collapse(part.text, part.style);

    if (!keep && (text.endsWith(" ") || text.endsWith("\n"))) added = added.replace(/^ +/, "");

    if (!keep && added.startsWith("\n")) text = withoutLastSpaces(text);
    const start = text.length;
    text += added;
    const style = runStyle(part.style, base, part.href);

    if (text.length > start && Object.keys(style).length > 0)
      runs.push({ ...style, start, end: text.length });
  }

  const from = keep ? 0 : text.length - text.trimStart().length;
  const to = keep ? text.replace(/\n$/, "").length : text.trimEnd().length;
  const trimmed = text.slice(from, Math.max(from, to));

  const kept = sliceTextRuns(
    runs.flatMap((run) =>
      run.start < text.length ? [{ ...run, end: Math.min(run.end, text.length) }] : [],
    ),
    from,
    from + trimmed.length,
  );

  return { text: trimmed, runs: validTextRuns(trimmed, kept) ? kept : [] };
}

/** Height of a line. A page without one uses the height of the letters. */
export function lineHeightOf(style: WebSnapshotStyle, letters: number): number {
  return pixels(style.lineHeight) ?? letters;
}

type Row = { readonly fragments: Fragment[] };

function rowsOf(fragments: readonly Fragment[]): readonly Row[] {
  const rows: Row[] = [];
  /** Middles of the rows by themselves, as every line looks through them. */
  const middles: number[] = [];

  for (const fragment of fragments) {
    const middle = fragment.rect.y + fragment.rect.height / 2;
    const reach = Math.max(4, fragment.rect.height * 0.45);
    let at = middles.length - 1;

    while (at >= 0 && Math.abs((middles[at] ?? 0) - middle) >= reach) at -= 1;
    const row = rows[at];

    if (row === undefined) {
      rows.push({ fragments: [fragment] });
      middles.push(middle);
    } else row.fragments.push(fragment);
  }

  return rows;
}

const endOf = ({ x, width }: WebSnapshotRect) => x + width;

function bounds(rects: readonly WebSnapshotRect[]): WebSnapshotRect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  for (const { x, y, width, height } of rects) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
  }

  return { x: left, y: top, width: round(right - left), height: round(bottom - top) };
}

/** Box of the lines, which reaches above and below the letters, or beside them in vertical text. */
function lineBox(
  letters: WebSnapshotRect,
  style: WebSnapshotStyle,
  first: number,
): WebSnapshotRect {
  if (style.writingMode !== undefined && style.writingMode !== "horizontal-tb") {
    const beside = Math.max(0, lineHeightOf(style, letters.width) - letters.width);

    return {
      ...letters,
      x: round(letters.x - beside / 2),
      width: round(letters.width + beside),
    };
  }

  const extra = lineHeightOf(style, first) - first;

  return { ...letters, y: round(letters.y - extra / 2), height: round(letters.height + extra) };
}

/** Comparisons of texts with boxes in one paragraph. More would take a noticeable time. */
const mostComparisons = 1_000_000;

/**
 * Pieces of one line that stand next to each other and can share a layer.
 *
 * @param walls - Boxes that end a piece, or nothing when they are too many to look at. Every
 *   fragment is a piece of its own then, which looks the same.
 */
function piecesOfRow(
  { fragments }: Row,
  walls: readonly WebSnapshotRect[] | undefined,
): readonly Fragment[][] {
  const pieces: Fragment[][] = [];

  for (const fragment of fragments.toSorted((a, b) => a.rect.x - b.rect.x)) {
    const piece = pieces.at(-1);
    const before = piece?.at(-1);

    const separate =
      piece === undefined ||
      before === undefined ||
      walls === undefined ||
      differs(before.style, fragment.style) ||
      Math.abs(fragment.rect.x - endOf(before.rect)) > 1.5 ||
      walls.some((wall) => holds(wall, before.rect) !== holds(wall, fragment.rect));

    if (separate) pieces.push([fragment]);
    else piece.push(fragment);
  }

  return pieces;
}

const holds = (box: WebSnapshotRect, rect: WebSnapshotRect) => {
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;

  return x > box.x && x < endOf(box) && y > box.y && y < box.y + box.height;
};

/** The style that most of the letters have. */
function mainStyle(fragments: readonly Fragment[]): WebSnapshotStyle | undefined {
  const counts = new Map<WebSnapshotStyle, number>();

  for (const { style, text } of fragments)
    counts.set(style, (counts.get(style) ?? 0) + text.trim().length);

  return Array.from(counts).toSorted((a, b) => b[1] - a[1])[0]?.[0];
}

function sameEdge(a: WebSnapshotRect, b: WebSnapshotRect, align: string): boolean {
  if (align === "center" || align === "-webkit-center")
    return Math.abs(a.x + a.width / 2 - b.x - b.width / 2) <= 1;

  return align === "right" || align === "end"
    ? Math.abs(endOf(a) - endOf(b)) <= 1
    : Math.abs(a.x - b.x) <= 1;
}

/** Leave the space in front of a text out of its box. */
const afterSpace = (rect: WebSnapshotRect, { lead, style }: Fragment): WebSnapshotRect => ({
  ...rect,
  x: round(rect.x + (style.direction === "rtl" ? 0 : lead)),
  width: round(Math.max(1, rect.width - lead)),
});

/** Cut a text into layers that stand exactly where the page showed them. */
function cutText(
  rows: readonly Row[],
  walls: readonly WebSnapshotRect[] | undefined,
): readonly TextPiece[] {
  const found: { rows: Fragment[][]; rect: WebSnapshotRect; style: WebSnapshotStyle }[] = [];

  for (const row of rows) {
    const pieces = piecesOfRow(row, walls);

    for (const piece of pieces) {
      const style = mainStyle(piece);

      const from = piece.findIndex(({ text }) => text.trim() !== "");
      const start = piece[from];

      if (style === undefined || start === undefined) continue;
      const rect = afterSpace(bounds(piece.slice(from).map((fragment) => fragment.rect)), start);
      const above = found.at(-1);
      const last = above?.rows.at(-1);
      const height = lineHeightOf(style, rect.height);

      // Lines without anything between them stay one text.
      if (
        pieces.length === 1 &&
        above !== undefined &&
        last !== undefined &&
        above.style === style &&
        sameEdge(above.rect, rect, style.textAlign) &&
        Math.abs(rect.y - bounds(last.map((fragment) => fragment.rect)).y - height) <= 1
      ) {
        above.rows.push(piece);
        above.rect = bounds([above.rect, rect]);
        continue;
      }

      // Pieces of a shared line stand at their own start, whatever the text around them does.
      found.push({
        rows: [piece],
        rect,
        style: pieces.length > 1 ? { ...style, textAlign: "start" } : style,
      });
    }
  }

  return found.map(({ rows: lines, rect, style }) => {
    const letters = bounds((lines[0] ?? []).map((fragment) => fragment.rect)).height;

    const parts = lines.flatMap((line, index): readonly Part[] => [
      ...(index > 0 ? [{ text: "\n", style, href: undefined, breaks: true } as const] : []),
      ...line,
    ]);

    const { text, runs } = joinText(parts, style);

    return {
      text,
      runs,
      style,
      rect: lineBox(rect, style, letters),
      letters,
      lines: lines.length,
      cut: true,
    };
  });
}

/**
 * Turn neighbors that stand in lines into text. It stays one text when a layer can show it. Boxes,
 * pictures or other sizes in the text cut it into pieces at their measured places.
 *
 * @param around - Style of the element that holds the text.
 * @param width - Room for the lines, with its start.
 */
export function readParagraph(
  nodes: readonly WebSnapshotNode[],
  around: WebSnapshotStyle,
  room: { readonly x: number; readonly width: number },
): Paragraph {
  const fragments: Fragment[] = [];
  const parts: Part[] = [];
  const boxes: WebSnapshotElementNode[] = [];
  const atoms: WebSnapshotNode[] = [];
  const inline = { padded: false };

  const collect = (list: readonly WebSnapshotNode[], href: SafeUrl | undefined): void => {
    for (const node of list) {
      if (node.kind === "text") {
        const lines = node.lines ?? [{ start: 0, rect: node.rect }];
        parts.push({ text: node.text, style: node.style, href });

        for (const [index, { start, rect }] of lines.entries())
          fragments.push({
            text: node.text.slice(start, lines[index + 1]?.start),
            rect,
            style: node.style,
            href,
            lead: index === 0 ? (node.lead ?? 0) : 0,
          });
        continue;
      }

      if (node.kind === "break") {
        parts.push({ text: "\n", style: node.style, href: undefined, breaks: true });
        continue;
      }

      if (node.kind === "svg" || !isInlineBox(node)) {
        atoms.push(node);
        continue;
      }

      if (drawsBox(node)) boxes.push(node);

      if ((pixels(node.style.paddingLeft) ?? 0) > 0 || (pixels(node.style.paddingRight) ?? 0) > 0)
        inline.padded = true;
      const link = Schema.is(SafeUrl)(node.href) ? node.href : href;
      collect(node.children, link);
    }
  };

  collect(nodes, undefined);
  const filled = fragments.filter(({ text }) => text.trim() !== "");
  const [first] = filled;

  if (first === undefined) return { text: [], boxes, atoms, whole: false };
  const rows = rowsOf(fragments);
  const same = filled.every(({ style }) => !differs(style, first.style));
  const base = filled.every(({ style }) => style === first.style) ? first.style : around;
  const align = around.textAlign;
  const mirrored = around.direction === "rtl";

  const toLeft = mirrored
    ? align === "left" || align === "end"
    : !["right", "end", "center"].includes(align);

  // Floats, columns and first letters move lines away from the edge of the text.
  const flush = rows.every(({ fragments: line }, index) => {
    if (rows.length === 1 || (index === 0 && around.textIndent !== undefined)) return true;
    const box = bounds(line.map(({ rect }) => rect));

    return !toLeft || Math.abs(box.x - room.x) <= 1.5;
  });

  // Margins between parts leave gaps that a text cannot hold.
  const joined = rows.every(({ fragments: line }) => {
    const sorted = line.toSorted((a, b) => a.rect.x - b.rect.x);

    return sorted.every((fragment, index) => {
      const before = sorted[index - 1];

      return before === undefined || fragment.rect.x - endOf(before.rect) <= 1.5;
    });
  });

  const whole =
    same &&
    flush &&
    joined &&
    !inline.padded &&
    !differs(first.style, around) &&
    boxes.length === 0 &&
    atoms.length === 0;

  if (!whole) {
    const walls = boxes.flatMap((box) => box.lines ?? [box.rect]);

    const few = walls.length * fragments.length <= mostComparisons;

    return { text: cutText(rows, few ? walls : undefined), boxes, atoms, whole: false };
  }

  const letters = first.rect.height;
  const box = bounds(filled.map(({ rect }) => rect));

  return {
    text: [
      {
        ...joinText(parts, base),
        style: base,
        rect: lineBox(rows.length === 1 ? afterSpace(box, first) : box, base, letters),
        letters,
        lines: rows.length,
        cut: false,
      },
    ],
    boxes,
    atoms,
    whole: true,
  };
}
