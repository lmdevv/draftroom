import {
  initialWebSnapshotStyle,
  type WebSnapshotElementNode,
  type WebSnapshotNode,
  type WebSnapshotRect,
  type WebSnapshotStyle,
} from "@draftroom/core";
import { round } from "@draftroom/page-snapshot";
import { Struct } from "effect";
import { drawsBox } from "./snapshot-text.ts";
import { noteOn, roomInside, stackBlocks, type LayoutNotes } from "./snapshot-lines.ts";
import { nonNegativePixels } from "./snapshot-type.ts";
import {
  layTable,
  tableTracks,
  verticalPlaces,
  type TableCell,
  type TableLine,
  type TablePart,
} from "./table-grid.ts";

const rowGroups = new Set(["THEAD", "TBODY", "TFOOT"]);

const sides = { top: "Top", right: "Right", bottom: "Bottom", left: "Left" } as const;

type Cell = TableCell & { readonly node: WebSnapshotElementNode };

const px = (value: number) => String(round(value)) + "px";

const elementsOf = ({ children }: WebSnapshotElementNode) =>
  children.filter((child) => child.kind === "element");

function linesOf({ style }: WebSnapshotElementNode): TablePart {
  const read = (side: (typeof sides)[keyof typeof sides]): TableLine => ({
    width: nonNegativePixels(style[`border${side}Width`]),
    line: style[`border${side}Style`],
    color: style[`border${side}Color`],
  });

  return {
    lines: {
      top: read("Top"),
      right: read("Right"),
      bottom: read("Bottom"),
      left: read("Left"),
    },
  };
}

function borderStyles(
  lines: Partial<Readonly<Record<keyof typeof sides, TableLine | undefined>>>,
): Partial<WebSnapshotStyle> {
  const line = (side: keyof typeof sides) =>
    lines[side] ?? { width: 0, line: "none", color: "rgb(0, 0, 0)" };

  return {
    borderTopWidth: px(line("top").width),
    borderTopStyle: line("top").line,
    borderTopColor: line("top").color,
    borderRightWidth: px(line("right").width),
    borderRightStyle: line("right").line,
    borderRightColor: line("right").color,
    borderBottomWidth: px(line("bottom").width),
    borderBottomStyle: line("bottom").line,
    borderBottomColor: line("bottom").color,
    borderLeftWidth: px(line("left").width),
    borderLeftStyle: line("left").line,
    borderLeftColor: line("left").color,
  };
}

const paints = [
  "backgroundColor",
  "backgroundImage",
  "backgroundSize",
  "backgroundPosition",
  "backgroundRepeat",
] as const;

const isUnpainted = (node: WebSnapshotElementNode) =>
  !drawsBox({ ...node, style: { ...node.style, ...borderStyles({}), boxShadow: "none" } });

/** Positions that several cells share, although the page draws them on fractions of a pixel. */
function distinct(values: readonly number[]): readonly number[] {
  const found: number[] = [];

  for (const value of values.toSorted((a, b) => a - b))
    if (value - (found.at(-1) ?? -Infinity) > 0.75) found.push(value);

  return found;
}

type TableParts = {
  readonly caption: WebSnapshotElementNode | undefined;
  readonly rows: readonly {
    readonly row: WebSnapshotElementNode;
    readonly group: WebSnapshotElementNode | undefined;
  }[];
};

/** Rows and caption of a table, or nothing when something else stands between them. */
function readParts(table: WebSnapshotElementNode): TableParts | undefined {
  const rows: { row: WebSnapshotElementNode; group: WebSnapshotElementNode | undefined }[] = [];
  let caption: WebSnapshotElementNode | undefined;

  const walk = (parent: WebSnapshotElementNode, group?: WebSnapshotElementNode): boolean =>
    parent.children.every((child) => {
      if (child.kind === "text") return child.text.trim() === "";

      if (child.kind !== "element" || child.style.position === "absolute") return false;

      if (child.style.display === "none") return true;

      if (child.tagName === "TR" && child.style.display === "table-row") {
        rows.push({ row: child, group });

        return elementsOf(child).length === child.children.length;
      }

      if (group === undefined && rowGroups.has(child.tagName)) return walk(child, child);

      if (group !== undefined || child.tagName !== "CAPTION" || caption !== undefined) return false;
      caption = child;

      return true;
    });

  return walk(table) && rows.length > 0
    ? { caption, rows: rows.toSorted((a, b) => a.row.rect.y - b.row.rect.y) }
    : undefined;
}

/** Cells with the tracks that they cover, found from the places where the page drew them. */
function readCells({ rows }: TableParts, collapsed: boolean): readonly Cell[] | undefined {
  const known = new Map<WebSnapshotElementNode, TablePart>();

  // Cells of one group share its lines, which tells them apart from the ones of the next group.
  const partOf = (node: WebSnapshotElementNode) => {
    const part = known.get(node) ?? linesOf(node);
    known.set(node, part);

    return part;
  };

  const found = rows.flatMap(({ row, group }, index) =>
    elementsOf(row).map((node) => {
      const { lines } = linesOf(node);
      const half = (side: keyof typeof sides) => (collapsed ? lines[side].width / 2 : 0);
      const { x, y, width, height } = node.rect;

      return {
        node,
        lines,
        row: partOf(row),
        group: group === undefined ? undefined : partOf(group),
        rowStart: index + 1,
        rowSpan: Math.min(node.rowSpan ?? 1, rows.length - index),
        box: {
          left: x + half("left"),
          top: y + half("top"),
          right: x + width - half("right"),
          bottom: y + height - half("bottom"),
        },
      };
    }),
  );

  if (found.length === 0 || found.some(({ node }) => node.style.display !== "table-cell"))
    return undefined;
  const starts = distinct(found.map(({ box }) => box.left));

  const inside = ({ left, right }: Cell["box"]) =>
    starts.filter((start) => start > left + 0.8 && start < right - 0.8).length;

  return found.map((cell) =>
    Object.assign(cell, {
      colStart: Math.max(1, starts.findLastIndex((start) => start <= cell.box.left + 0.8) + 1),
      colSpan: 1 + inside(cell.box),
    }),
  );
}

/** Distance between neighbors, which every table has only once. */
function gapBetween(cells: readonly Cell[], axis: "column" | "row"): number {
  const at = new Map(cells.map((cell) => [[cell.rowStart, cell.colStart].join(":"), cell]));

  const gaps = cells.flatMap((cell) => {
    const { rowStart, rowSpan, colStart, colSpan } = cell;

    const next = at.get(
      (axis === "column" ? [rowStart, colStart + colSpan] : [rowStart + rowSpan, colStart]).join(
        ":",
      ),
    );

    if (next === undefined) return [];

    return [axis === "column" ? next.box.left - cell.box.right : next.box.top - cell.box.bottom];
  });

  const gap = round(Math.max(0, Math.min(...gaps, Infinity)));

  return Number.isFinite(gap) && gap > 0.2 ? gap : 0;
}

type Place = { readonly start: number; readonly size: number };

function placesOf(sizes: readonly number[], start: number, gap: number): readonly Place[] {
  let at = start;

  return sizes.map((size) => {
    const place = { start: at, size };
    at += size + gap;

    return place;
  });
}

const coverOf = (places: readonly Place[], from: number, span: number) => {
  const first = places[from - 1] ?? { start: 0, size: 0 };
  const last = places[from + span - 2] ?? first;

  return { start: round(first.start), size: round(last.start + last.size - first.start) };
};

/** The paint that shows through a cell, because rows and groups have no layer of their own. */
function paintBehind(cell: WebSnapshotElementNode, behind: readonly WebSnapshotElementNode[]) {
  if (!isUnpainted(cell)) return {};
  const painted = behind.find((node) => !isUnpainted(node));

  return painted === undefined || painted.backgroundAsset !== undefined
    ? {}
    : Struct.pick(painted.style, paints);
}

/**
 * Turn a measured table into a grid with its cells as children, by the rules that pasted tables
 * follow. A table that is not made of rows and cells keeps its elements.
 *
 * @param fill - Turns the content of a cell into blocks below each other.
 */
export function gridOfTable(
  table: WebSnapshotElementNode,
  notes: LayoutNotes,
  fill: (cell: WebSnapshotElementNode) => WebSnapshotElementNode,
): WebSnapshotElementNode | undefined {
  if (table.style.display !== "table") return undefined;
  const parts = readParts(table);
  const collapsed = table.style.borderCollapse === "collapse";
  const cells = parts === undefined ? undefined : readCells(parts, collapsed);

  if (parts === undefined || cells === undefined) return undefined;
  const gapX = collapsed ? 0 : gapBetween(cells, "column");
  const gapY = collapsed ? 0 : gapBetween(cells, "row");
  const around = linesOf(table);
  const laid = layTable(cells, { table: around, collapsed, gapX, gapY });

  const outer = (side: "left" | "top") =>
    collapsed
      ? Math.max(0, ...cells.map((cell) => laid.lines.get(cell)?.[side]?.width ?? 0)) / 2
      : 0;

  const left = Math.min(...cells.map(({ box }) => box.left)) - outer("left");
  const top = Math.min(...cells.map(({ box }) => box.top)) - outer("top");
  const columns = placesOf(laid.columns, left, gapX);
  const rows = placesOf(laid.rows, top, gapY);
  const across = coverOf(columns, 1, columns.length);
  const down = coverOf(rows, 1, rows.length);
  const { caption } = parts;

  const line = (side: keyof typeof sides) => (collapsed ? 0 : around.lines[side].width);

  const above = caption !== undefined && caption.rect.y < top;

  const rect: WebSnapshotRect =
    caption === undefined
      ? table.rect
      : {
          ...table.rect,
          y: above ? round(caption.rect.y + caption.rect.height) : table.rect.y,
          height: round(
            above
              ? table.rect.y + table.rect.height - caption.rect.y - caption.rect.height
              : caption.rect.y - table.rect.y,
          ),
        };

  const filled = cells.map((cell) => {
    const { node, rowStart, rowSpan, colStart, colSpan } = cell;
    const column = coverOf(columns, colStart, colSpan);
    const row = coverOf(rows, rowStart, rowSpan);
    const { row: tr, group } = parts.rows[rowStart - 1] ?? {};

    const built = fill({
      ...node,
      rect: { x: column.start, y: row.start, width: column.size, height: row.size },
      style: {
        ...node.style,
        ...paintBehind(
          node,
          [tr, group].filter((part) => part !== undefined),
        ),
        ...borderStyles(laid.lines.get(cell) ?? {}),
        justifyContent: verticalPlaces.get(node.style.verticalAlign ?? "") ?? "flex-start",
        gridColumnStart: String(colStart),
        gridColumnEnd: colSpan > 1 ? `span ${String(colSpan)}` : "auto",
        gridRowStart: String(rowStart),
        gridRowEnd: rowSpan > 1 ? `span ${String(rowSpan)}` : "auto",
      },
    });

    noteOn(notes, built, { fills: true });

    return built;
  });

  // Rows with a height of their own are taller than everything in them.
  const tall =
    cells.some(({ rowSpan }) => rowSpan > 1) ||
    laid.rows.some((size, index) =>
      cells.every((cell, at) => {
        const built = filled[at];

        if (cell.rowStart !== index + 1 || built === undefined) return true;
        const room = roomInside(built);
        const used = built.children.reduce((sum, { rect: own }) => sum + own.height, 0);

        return used < Math.min(room.height, size) - 2;
      }),
    );

  const grid: WebSnapshotElementNode = {
    ...table,
    rect,
    style: {
      ...table.style,
      ...(collapsed && borderStyles({})),
      display: "grid",
      alignItems: "normal",
      justifyContent: "normal",
      gridTemplateColumns: columns.map(({ size }) => px(size)).join(" "),
      gridTemplateRows: rows.map(({ size }) => px(size)).join(" "),
      columnGap: px(gapX),
      rowGap: px(gapY),
      paddingLeft: px(Math.max(0, left - rect.x - line("left"))),
      paddingTop: px(Math.max(0, top - rect.y - line("top"))),
      paddingRight: px(
        Math.max(0, rect.x + rect.width - line("right") - across.start - across.size),
      ),
      paddingBottom: px(
        Math.max(0, rect.y + rect.height - line("bottom") - down.start - down.size),
      ),
    },
    children: filled,
  };

  const tracks = {
    columns: tableTracks(laid.columns, true),
    rows: tall ? tableTracks(laid.rows, false) : "none",
  };

  if (caption === undefined) {
    noteOn(notes, grid, { tracks });

    return grid;
  }

  const body: WebSnapshotElementNode = { ...grid, tagName: "DIV", name: "Table body" };
  noteOn(notes, body, { tracks });
  // The words of a caption need no frame, unlike the parts of the table.
  const words = { ...caption, tagName: "DIV", name: caption.name ?? "Caption" };
  const children: readonly WebSnapshotNode[] = above ? [words, body] : [body, words];
  stackBlocks(children, table.rect, notes);

  return {
    kind: "element",
    tagName: "TABLE",
    ...(table.name !== undefined && { name: table.name }),
    rect: table.rect,
    style: { ...initialWebSnapshotStyle, display: "flex", flexDirection: "column" },
    children,
  };
}
