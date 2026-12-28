import {
  GridDefinition,
  GridPlacement,
  type BasicAlign,
  type Layer,
  type RowAlign,
  type WebSnapshotRect,
  type WebSnapshotStyle,
} from "@draftroom/core";
import { round } from "@draftroom/page-snapshot";
import { Option, Schema } from "effect";
import { nonNegativePixels } from "./snapshot-type.ts";

const shares: ReadonlyMap<string, number> = new Map([
  ["center", 0.5],
  ["end", 1],
]);

/** Distance to the start of a room for content that leaves some of the room free. */
export const offsetFor = (place: string, free: number): number => free * (shares.get(place) ?? 0);

type Layout = NonNullable<Layer["layout"]>;

/** A child that takes part in the layout, with the place where the page showed it. */
export type FlowItem = {
  readonly rect: WebSnapshotRect;
  readonly style: WebSnapshotStyle | undefined;
};

export type Arrangement = {
  /** Nothing when the children keep their measured places. */
  readonly layout: Layout | undefined;
  /** Positions of the children in the order in which the layout places them. */
  readonly order: readonly number[];
  /** Children that share the free room. */
  readonly growing: ReadonlySet<number>;
  readonly cells: ReadonlyMap<number, NonNullable<Layer["gridCell"]>>;
  /** Whether the children take up the whole width. */
  readonly snug: boolean;
};

type Placed = { readonly start: number; readonly size: number };

/** Browsers place text and boxes on fractions of a pixel. */
const tolerance = 1.05;

const near = (a: number, b: number) => Math.abs(a - b) <= tolerance;

/** Layout of a frame whose children keep their own places. */
export const freeLayout: Layout = {
  direction: "free",
  align: "start",
  justify: "start",
  gap: 0,
  padding: 0,
};

const isFlex = (display: string) => display === "flex" || display === "inline-flex";

const isGrid = (display: string) => display === "grid" || display === "inline-grid";

function basicAlignment(value: string): BasicAlign {
  if (value === "center") return "center";

  return value === "end" || value === "flex-end" ? "end" : "start";
}

function rowAlignment(value: string): RowAlign {
  if (value === "baseline" || value === "first baseline") return "baseline";

  return value === "last baseline" ? "last baseline" : basicAlignment(value);
}

function lineAlignment(value: string): NonNullable<Layout["wrap"]>["align"] {
  switch (value) {
    case "space-around":
    case "space-between":
    case "space-evenly":
      return value;
    case "normal":
    case "stretch":
    case "":
      return "stretch";
    default:
      return basicAlignment(value);
  }
}

/** Padding of an element in the form that a layout saves. */
export function paddingFields(style: WebSnapshotStyle): Pick<Layout, "padding" | "paddingSides"> {
  const top = nonNegativePixels(style.paddingTop);
  const right = nonNegativePixels(style.paddingRight);
  const bottom = nonNegativePixels(style.paddingBottom);
  const left = nonNegativePixels(style.paddingLeft);

  if (top === right && top === bottom && top === left) return { padding: top };

  return { padding: top, paddingSides: { right, bottom, left } };
}

/** Whether a layout draws the items where the page showed them. */
function reproduces(
  items: readonly Placed[],
  room: Placed,
  justify: Layout["justify"],
  gap: number,
): boolean {
  const total = items.reduce((sum, { size }) => sum + size, 0) + gap * (items.length - 1);
  const free = room.size - total;
  const spread = justify === "space-between" && items.length > 1 ? Math.max(0, free) : 0;
  const step = gap + spread / Math.max(1, items.length - 1);

  let at = room.start + offsetFor(justify, free);

  return items.every(({ start, size }) => {
    const expected = at;
    at += size + step;

    return near(start, expected);
  });
}

type Spacing = { readonly justify: Layout["justify"]; readonly gap: number };

/** Find spacing that a layout can save. The one the page names comes first. */
function findSpacing(items: readonly Placed[], room: Placed, named: Spacing): Spacing | undefined {
  const [first] = items;
  const last = items.at(-1);

  if (first === undefined || last === undefined) return named;

  const gaps = items
    .slice(1)
    .map(({ start }, index) => start - (items[index]?.start ?? 0) - (items[index]?.size ?? 0));

  const smallest = gaps.reduce((least, gap) => Math.min(least, gap), Infinity);

  const mean =
    gaps.length > 0
      ? round(
          (last.start - first.start - items.slice(0, -1).reduce((sum, { size }) => sum + size, 0)) /
            gaps.length,
        )
      : named.gap;

  // Items that only touch overlap by a part of a pixel.
  const even = mean < 0 && mean >= -tolerance ? 0 : mean;

  const wide = smallest > named.gap + tolerance;

  const spread: Spacing = { justify: "space-between", gap: named.gap };

  const candidates: readonly Spacing[] = [
    named,
    ...(wide ? [spread] : []),
    { justify: "start", gap: even },
    { justify: "center", gap: even },
    { justify: "end", gap: even },
    spread,
  ];

  if (smallest < -tolerance && even >= 0) return undefined;

  return candidates.find(({ justify, gap }) => reproduces(items, room, justify, gap));
}

/** Find one alignment that puts every item where it stands across the layout. */
function findAlignment(
  items: readonly Placed[],
  room: Placed,
  named: RowAlign,
): RowAlign | undefined {
  const fits = (align: RowAlign) =>
    items.every(({ start, size }) => {
      const free = room.size - size;

      return near(start, room.start + offsetFor(align, free));
    });

  if (named === "baseline" || named === "last baseline")
    return items.every(({ start }) => start >= room.start - tolerance) ? named : undefined;

  return ([named, "start", "center", "end"] as const).find(fits);
}

function indexesBy(count: number, compare: (a: number, b: number) => number): number[] {
  return Array.from({ length: count }, (_, index) => index).toSorted(compare);
}

const across = ({ x, width }: WebSnapshotRect): Placed => ({ start: x, size: width });

const down = ({ y, height }: WebSnapshotRect): Placed => ({ start: y, size: height });

/** Items that grow must end up as large as the page drew them, or they keep their size. */
function growingItems(
  items: readonly FlowItem[],
  sizes: readonly number[],
  room: number,
  gap: number,
): ReadonlySet<number> {
  const growing = items.flatMap(({ style }, index) =>
    Number(style?.flexGrow ?? 0) > 0 ? [index] : [],
  );

  const grows = new Set(growing);
  const fixed = sizes.reduce((sum, size, index) => sum + (grows.has(index) ? 0 : size), 0);
  const share = (room - fixed - gap * (items.length - 1)) / Math.max(1, growing.length);

  return growing.every((index) => Math.abs((sizes[index] ?? 0) - share) <= 1.5) ? grows : new Set();
}

function arrangeStack(
  style: WebSnapshotStyle,
  items: readonly FlowItem[],
  content: WebSnapshotRect,
): Arrangement | undefined {
  const column = style.flexDirection.startsWith("column");

  const reversed =
    style.flexDirection.endsWith("reverse") !== (!column && style.direction === "rtl");

  const [along, beside] = column ? [down, across] : [across, down];
  const gap = nonNegativePixels(column ? style.rowGap : style.columnGap);
  const lineGap = nonNegativePixels(column ? style.columnGap : style.rowGap);
  const written = basicAlignment(style.justifyContent);

  const named: Spacing = {
    justify:
      style.justifyContent === "space-between"
        ? "space-between"
        : reversed && written !== "center"
          ? written === "start"
            ? "end"
            : "start"
          : written,
    gap,
  };

  const crossNamed = column ? basicAlignment(style.alignItems) : rowAlignment(style.alignItems);
  const room = along(content);
  const crossRoom = beside(content);
  const boxes = items.map(({ rect }) => rect);
  const wraps = style.flexWrap !== "nowrap";

  const lines: number[][] = [];

  const byPlace = indexesBy(items.length, (a, b) => {
    const first = boxes[a];
    const second = boxes[b];

    return first === undefined || second === undefined
      ? 0
      : along(first).start - along(second).start || a - b;
  });

  if (wraps) {
    const crossOrder = byPlace.toSorted((a, b) => {
      const first = boxes[a];
      const second = boxes[b];

      return first === undefined || second === undefined
        ? 0
        : beside(first).start - beside(second).start;
    });

    let end = -Infinity;

    for (const index of crossOrder) {
      const box = boxes[index];

      if (box === undefined) continue;
      const { start, size } = beside(box);

      if (start > end - tolerance) lines.push([]);
      lines.at(-1)?.push(index);
      end = Math.max(end, start + size);
    }

    const places = new Map(byPlace.map((index, place) => [index, place]));

    for (const line of lines) line.sort((a, b) => (places.get(a) ?? 0) - (places.get(b) ?? 0));
  } else lines.push(byPlace);

  const stack = (align: RowAlign, fields: Pick<Layout, "justify" | "gap" | "wrap">): Layout =>
    column
      ? { ...paddingFields(style), ...fields, direction: "column", align: basicAlignment(align) }
      : { ...paddingFields(style), ...fields, direction: "row", align };

  const placedOf = (line: readonly number[], read: typeof along) =>
    line.flatMap((index) => {
      const box = boxes[index];

      return box === undefined ? [] : [read(box)];
    });

  if (lines.length > 1) {
    // Wrapped items flow in reading order. Any other order cannot be saved.
    const order = lines.flat();
    let expected = crossRoom.start;

    for (const [position, line] of lines.entries()) {
      const placed = placedOf(line, along);
      const crossed = placedOf(line, beside);
      const height = crossed.reduce((most, { size }) => Math.max(most, size), -Infinity);
      const top = crossed.reduce((least, { start }) => Math.min(least, start), Infinity);

      const align =
        crossNamed === "baseline" || crossNamed === "last baseline" ? "start" : crossNamed;

      if (
        !near(top, expected) ||
        !reproduces(placed, room, named.justify, gap) ||
        findAlignment(crossed, { start: top, size: height }, align) !== align
      )
        return undefined;
      expected = top + height + lineGap;
      const next = lines[position + 1]?.[0];
      const following = next === undefined ? undefined : boxes[next];
      const used = placed.reduce((sum, { size }) => sum + size, gap * placed.length);

      // The next item must not fit on this line either.
      if (following !== undefined && used + along(following).size <= room.size + 0.5)
        return undefined;
    }

    return {
      layout: stack(crossNamed, {
        justify: named.justify,
        gap,
        wrap: { enabled: true, gap: lineGap, align: "start" },
      }),
      order,
      growing: new Set(),
      cells: new Map(),
      snug: false,
    };
  }

  const [line = []] = lines;
  const placed = placedOf(line, along);
  const spacing = findSpacing(placed, room, named);

  const align = findAlignment(placedOf(line, beside), crossRoom, crossNamed);

  if (spacing === undefined || align === undefined) return undefined;

  // The later one of two items lies on top. Another order would turn that around.
  const inOrder = line.every((index, place) => index > (line[place - 1] ?? -1));

  if (spacing.gap < 0 && !inOrder) return undefined;
  const used = placed.reduce((sum, { size }) => sum + size, spacing.gap * (placed.length - 1));

  const crossUsed = placedOf(line, beside).reduce((most, { size }) => Math.max(most, size), 0);

  return {
    layout: stack(align, {
      ...spacing,
      // A line that is almost full would break when another font is a little wider.
      ...(wraps &&
        used < room.size * 0.92 && {
          wrap: { enabled: true, gap: lineGap, align: lineAlignment(style.alignContent) },
        }),
    }),
    order: line,
    growing: growingItems(
      items,
      boxes.map((box) => along(box).size),
      room.size,
      spacing.gap,
    ),
    cells: new Map(),
    snug: column ? near(crossUsed, crossRoom.size) : near(used, room.size),
  };
}

const withoutLineNames = (tracks: string) =>
  tracks
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Start and size of every track, or nothing when a track has no size in pixels. */
function trackPlaces(
  tracks: string,
  gap: number,
  room: Placed,
  packing: string,
): readonly Placed[] | undefined {
  const sizes = tracks
    .split(" ")
    .map((track) => (track.endsWith("px") ? Number.parseFloat(track) : NaN));

  if (sizes.length === 0 || sizes.some((size) => !Number.isFinite(size))) return undefined;
  const free = room.size - sizes.reduce((sum, size) => sum + size, 0) - gap * (sizes.length - 1);
  const align = packing === "space-between" ? packing : basicAlignment(packing);
  const spread = align === "space-between" && sizes.length > 1 ? Math.max(0, free) : 0;
  const step = gap + spread / Math.max(1, sizes.length - 1);
  let at = room.start + offsetFor(align, free);

  return sizes.map((size) => {
    const start = at;
    at += size + step;

    return { start, size };
  });
}

type Span = { readonly from: number; readonly to: number; readonly fills: boolean };

/** Tracks that an item covers. It has to start with a track, and it may leave room at the end. */
function findSpan(place: Placed, tracks: readonly Placed[]): Span | undefined {
  const from = tracks.findIndex(({ start }) => near(start, place.start));

  if (from === -1) return undefined;

  const to = tracks.findIndex(
    ({ start, size }, index) =>
      index >= from && start + size >= place.start + place.size - tolerance,
  );

  if (to === -1) return undefined;
  const last = tracks[to];

  return {
    from,
    to,
    fills: last !== undefined && near(last.start + last.size, place.start + place.size),
  };
}

function placement(start: string, end: string): string {
  const from = start.trim() || "auto";
  const to = end.trim();

  return to === "" || to === "auto" ? from : from + " / " + to;
}

const measuredCell = ({ from, to }: Span) =>
  String(from + 1) + (to > from ? " / span " + String(to - from + 1) : "");

function arrangeGrid(
  style: WebSnapshotStyle,
  items: readonly FlowItem[],
  content: WebSnapshotRect,
): Arrangement | undefined {
  const mirrored = style.direction === "rtl";
  const written = withoutLineNames(style.gridTemplateColumns) || "none";
  const columns = mirrored ? written.split(" ").toReversed().join(" ") : written;
  const rows = withoutLineNames(style.gridTemplateRows) || "none";
  const rowGap = nonNegativePixels(style.rowGap);
  const columnGap = nonNegativePixels(style.columnGap);

  const packing = mirrored
    ? basicAlignment(style.justifyContent) === "start" && style.justifyContent !== "space-between"
      ? "end"
      : style.justifyContent
    : style.justifyContent;

  const grid = Schema.decodeUnknownOption(GridDefinition)({
    columns,
    rows,
    rowGap,
    autoFlow: style.gridAutoFlow || "row",
    autoColumns: withoutLineNames(style.gridAutoColumns) || "auto",
    autoRows: withoutLineNames(style.gridAutoRows) || "auto",
    packColumns: lineAlignment(packing),
    packRows: lineAlignment(style.alignContent),
  });

  const columnPlaces = trackPlaces(columns, columnGap, across(content), packing);
  const rowPlaces = trackPlaces(rows, rowGap, down(content), style.alignContent);

  if (Option.isNone(grid) || columnPlaces === undefined || rowPlaces === undefined)
    return undefined;
  const align = rowAlignment(style.alignItems);
  const cells = new Map<number, NonNullable<Layer["gridCell"]>>();
  let explicit = mirrored;

  for (const [index, { rect, style: own }] of items.entries()) {
    const column = findSpan(across(rect), columnPlaces);
    const aligned = align === "center" || align === "end";

    const position = rowPlaces.findIndex(({ start, size }) =>
      near(rect.y, start + (size - rect.height) / (align === "center" ? 2 : 1)),
    );

    const rowSpan = !aligned
      ? findSpan(down(rect), rowPlaces)
      : position === -1
        ? undefined
        : { from: position, to: position, fills: false };

    if (column === undefined || rowSpan === undefined) return undefined;

    if (column.from !== index % columnPlaces.length || column.to !== column.from) explicit = true;

    if (rowSpan.from !== Math.floor(index / columnPlaces.length)) explicit = true;
    const columnText = placement(own?.gridColumnStart ?? "auto", own?.gridColumnEnd ?? "auto");
    const rowText = placement(own?.gridRowStart ?? "auto", own?.gridRowEnd ?? "auto");
    const named = columnText !== "auto" || rowText !== "auto";

    cells.set(
      index,
      named &&
        !mirrored &&
        Schema.is(GridPlacement)(columnText) &&
        Schema.is(GridPlacement)(rowText)
        ? { column: columnText, row: rowText }
        : { column: measuredCell(column), row: measuredCell(rowSpan) },
    );
  }

  const placed = items.some(
    ({ style: own }) =>
      own !== undefined &&
      (placement(own.gridColumnStart, own.gridColumnEnd) !== "auto" ||
        placement(own.gridRowStart, own.gridRowEnd) !== "auto"),
  );

  return {
    layout: {
      direction: "grid",
      align,
      justify:
        style.justifyContent === "space-between"
          ? "space-between"
          : basicAlignment(style.justifyContent),
      gap: columnGap,
      ...paddingFields(style),
      grid: grid.value,
    },
    order: items.map((_, index) => index),
    growing: new Set(),
    cells: explicit || placed ? cells : new Map(),
    snug: false,
  };
}

/** A grid often only centers one thing, which a row does as well. */
function arrangeCentered(
  style: WebSnapshotStyle,
  items: readonly FlowItem[],
  content: WebSnapshotRect,
): Arrangement | undefined {
  if (items.length !== 1) return undefined;

  return arrangeStack(
    { ...style, flexDirection: "row", flexWrap: "nowrap", justifyContent: "center" },
    items,
    content,
  );
}

/**
 * Read the layout of an element. It is only kept when it draws every child where the page showed
 * it. Margins, reversed rows, or spacing that Draftroom does not know would move them otherwise.
 */
export function arrange(
  style: WebSnapshotStyle,
  items: readonly FlowItem[],
  content: WebSnapshotRect,
): Arrangement {
  const found = isFlex(style.display)
    ? arrangeStack(style, items, content)
    : isGrid(style.display)
      ? (arrangeGrid(style, items, content) ?? arrangeCentered(style, items, content))
      : undefined;

  return (
    found ?? {
      layout: undefined,
      order: items.map((_, index) => index),
      growing: new Set(),
      cells: new Map(),
      snug: false,
    }
  );
}

/** Whether the page itself arranged the children of an element. */
export const isArranged = (style: WebSnapshotStyle) =>
  isFlex(style.display) || isGrid(style.display);
