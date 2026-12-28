import { round } from "@draftroom/page-snapshot";

/** Where the content of a cell stands, by its `vertical-align`. */
export const verticalPlaces: ReadonlyMap<string, string> = new Map([
  ["middle", "center"],
  ["bottom", "flex-end"],
]);

const sides = ["top", "right", "bottom", "left"] as const;

type Side = (typeof sides)[number];

/** Border line on one side of a part of a table. */
export type TableLine = { readonly width: number; readonly line: string; readonly color: string };

/** Row or group of rows, which draws lines of its own where borders collapse. */
export type TablePart = { readonly lines: Readonly<Record<Side, TableLine>> };

/** Cell with its tracks, which count from 1, and the box that the browser gave it. */
export type TableCell = TablePart & {
  readonly rowStart: number;
  readonly rowSpan: number;
  readonly colStart: number;
  readonly colSpan: number;
  readonly box: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  readonly row: TablePart;
  readonly group: TablePart | undefined;
};

type TableOptions = {
  readonly table: TablePart;
  readonly collapsed: boolean;
  readonly gapX: number;
  readonly gapY: number;
};

export type LaidTable<Cell> = {
  readonly columns: readonly number[];
  readonly rows: readonly number[];
  /** Lines that each cell draws. Where borders collapse, a line belongs to one cell only. */
  readonly lines: ReadonlyMap<Cell, Readonly<Partial<Record<Side, TableLine | undefined>>>>;
};

const lineRanks = ["inset", "groove", "outset", "ridge", "dotted", "dashed", "solid", "double"];

/**
 * The line that wins where borders of a table meet: hidden, then the widest, then its style, then
 * the one that comes first.
 */
function strongest(lines: readonly TableLine[]): TableLine | undefined {
  if (lines.some(({ line }) => line === "hidden")) return undefined;

  return lines
    .filter(({ width, line }) => width > 0 && line !== "none")
    .toSorted(
      (a, b) => b.width - a.width || lineRanks.indexOf(b.line) - lineRanks.indexOf(a.line),
    )[0];
}

type Stretch = {
  readonly from: number;
  readonly to: number;
  readonly low: number;
  readonly high: number;
};

/** Sizes of the tracks from the cells that cover them. Cells over fewer tracks decide first. */
function trackSizes(stretches: readonly Stretch[], gap: number): number[] {
  const count = Math.max(...stretches.map(({ to }) => to));
  const sizes = Array.from({ length: count }, () => 0);

  for (const { from, to, low, high } of stretches.toSorted(
    (a, b) => a.to - a.from - (b.to - b.from),
  )) {
    const covered = sizes.slice(from, to);
    const open = covered.filter((size) => size === 0).length;

    if (open === 0) continue;
    const taken = covered.reduce((sum, size) => sum + size, gap * (to - from - 1));

    for (let index = from; index < to; index += 1)
      if (sizes[index] === 0) sizes[index] = Math.max(0.01, (high - low - taken) / open);
  }

  return sizes;
}

/** Chromium centers a collapsed line on the edge of the cells, and a layer draws it inside. */
function withLines(
  sizes: readonly number[],
  first: number,
  widthAfter: (track: number) => number,
): readonly number[] {
  return sizes.map((size, index) => {
    const before = index === 0 ? first : -widthAfter(index);

    return size + (widthAfter(index + 1) + before) / 2;
  });
}

const facing = { left: "right", right: "left", top: "bottom", bottom: "top" } as const;

/** Find the tracks of a table, and who draws the line where two cells meet. */
export function layTable<Cell extends TableCell>(
  cells: readonly Cell[],
  { table, collapsed, gapX, gapY }: TableOptions,
): LaidTable<Cell> {
  const at = new Map<string, Cell>();

  for (const cell of cells)
    for (let row = 0; row < cell.rowSpan; row += 1)
      for (let column = 0; column < cell.colSpan; column += 1)
        at.set([cell.rowStart + row, cell.colStart + column].join(":"), cell);

  /** Lines of everything that meets on one side of a cell, from the strongest owner down. */
  const meeting = (cell: Cell, side: Side): TableLine | undefined => {
    const { rowStart, rowSpan, colStart, colSpan, row, group } = cell;

    const beside = {
      top: [rowStart - 1, colStart],
      right: [rowStart, colStart + colSpan],
      bottom: [rowStart + rowSpan, colStart],
      left: [rowStart, colStart - 1],
    } as const;

    const other = at.get(beside[side].join(":"));
    const across = facing[side];
    const level = side === "left" || side === "right";

    const owners: (readonly [TablePart | undefined, Side])[] = [
      [cell, side],
      [other, across],
    ];

    if (!level || other === undefined) owners.push([row, side], [other?.row, across]);

    if ((!level && other?.group !== group) || other === undefined)
      owners.push([group, side], [other?.group, across]);

    if (other === undefined) owners.push([table, side]);

    return strongest(
      owners.flatMap(([part, edge]) => (part === undefined ? [] : [part.lines[edge]])),
    );
  };

  const lines = new Map<Cell, Readonly<Partial<Record<Side, TableLine | undefined>>>>(
    cells.map((cell) => [
      cell,
      collapsed
        ? {
            top: cell.rowStart === 1 ? meeting(cell, "top") : undefined,
            left: cell.colStart === 1 ? meeting(cell, "left") : undefined,
            right: meeting(cell, "right"),
            bottom: meeting(cell, "bottom"),
          }
        : cell.lines,
    ]),
  );

  const widest = (side: Side, touches: (cell: Cell) => boolean) =>
    Math.max(
      0,
      ...cells.map((cell) => (touches(cell) ? (lines.get(cell)?.[side]?.width ?? 0) : 0)),
    );

  const columns = trackSizes(
    cells.map(({ colStart, colSpan, box }) => ({
      from: colStart - 1,
      to: colStart - 1 + colSpan,
      low: box.left,
      high: box.right,
    })),
    gapX,
  );

  const rows = trackSizes(
    cells.map(({ rowStart, rowSpan, box }) => ({
      from: rowStart - 1,
      to: rowStart - 1 + rowSpan,
      low: box.top,
      high: box.bottom,
    })),
    gapY,
  );

  return {
    lines,
    columns: collapsed
      ? withLines(
          columns,
          widest("left", ({ colStart }) => colStart === 1),
          (track) => widest("right", ({ colStart, colSpan }) => colStart + colSpan - 1 === track),
        )
      : columns,
    rows: collapsed
      ? withLines(
          rows,
          widest("top", ({ rowStart }) => rowStart === 1),
          (track) => widest("bottom", ({ rowStart, rowSpan }) => rowStart + rowSpan - 1 === track),
        )
      : rows,
  };
}

/** Tracks that share a given room, or that are at least as large as their content. */
export const tableTracks = (sizes: readonly number[], shared: boolean): string =>
  sizes
    .map((size) =>
      shared ? `minmax(0px, ${String(round(size))}fr)` : `minmax(${String(round(size))}px, auto)`,
    )
    .join(" ");
