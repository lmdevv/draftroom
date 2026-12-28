import { Predicate } from "effect";
import { isZeroCssLength, tidyPixels } from "./css-length.ts";
import { itemOrder, parseItemPlacementStyles, type ItemPlacementStyles } from "./item-styles.ts";
import type { FrameLayout } from "./layout.ts";
import type { Layer } from "./model.ts";
import { activeOtherStyles } from "./other-styles.ts";
import { formatPercent } from "./resize.ts";

/**
 * CSS has no negative `gap`. This file is the only place that knows how one is drawn:
 *
 * - In a stack with one line, every visible child in the flow except the first moves over the one
 *   before it with a negative margin. A margin of its own adds to that.
 * - In a stack that wraps, nobody knows which child starts a line. There every child has the margin,
 *   and the frame has the same amount of extra room where the lines start. Each line then starts at
 *   the padding, wraps where it should, and the frame has the right size.
 * - A grid cannot overlap its tracks, so it draws a negative gap as none and keeps the number.
 */

/** A length in pixels, or CSS that resolves to one, such as a variable with a fallback. */
export type GapLength = number | string;

/** How far the children and the lines of a stack move over each other. Zero or less, in pixels. */
type StackOverlap = {
  /** Between the children on a line. */
  readonly along: number;
  /** Between the lines of a stack that wraps. */
  readonly across: number;
};

type Side = "top" | "right" | "left";

type StackLayer = Pick<Layer, "layout" | "otherStyles" | "otherStylesDisabled">;

/** The overlap of a stack, or undefined when nothing in it overlaps through its gap. */
export function stackOverlap(layout: FrameLayout | undefined): StackOverlap | undefined {
  if (layout === undefined || (layout.direction !== "row" && layout.direction !== "column"))
    return undefined;
  const along = Math.min(0, layout.gap);
  const across = layout.wrap?.enabled === true ? Math.min(0, layout.wrap.gap) : 0;

  return along === 0 && across === 0 ? undefined : { along, across };
}

function sidesOf(stack: StackLayer): { readonly along: Side; readonly across: Side } {
  const own = activeOtherStyles(stack.otherStyles, stack.otherStylesDisabled);
  const start = own?.["direction"] === "rtl" ? "right" : "left";

  return stack.layout?.direction === "column"
    ? { along: "top", across: start }
    : { along: start, across: "top" };
}

type OverlapSides = Partial<Readonly<Record<Side, GapLength>>>;

/** Reads the value of a gap, for code that names a variable instead of the number. */
export type ReadGap = (property: "gap" | "lineGap") => GapLength | undefined;

function overlapSides(stack: StackLayer, read: ReadGap | undefined): OverlapSides {
  const overlap = stackOverlap(stack.layout);

  if (overlap === undefined) return {};
  const { along, across } = sidesOf(stack);

  return {
    ...(overlap.along < 0 && { [along]: read?.("gap") ?? overlap.along }),
    ...(overlap.across < 0 && { [across]: read?.("lineGap") ?? overlap.across }),
  };
}

/**
 * A size that is a percentage of the stack around it. The room that a wrapping stack adds for its
 * negative gap makes the area that CSS measures smaller, so the size gets its share of it back.
 *
 * @param read - Writes a variable in place of a number.
 */
export function relativeLength(
  stack: StackLayer | undefined,
  side: "width" | "height",
  percent: number,
  read?: ReadGap,
): string {
  const share = formatPercent(percent);

  if (stack?.layout?.wrap?.enabled !== true) return share;
  const { top, right, left } = overlapSides(stack, read);
  const overlap = side === "width" ? (left ?? right) : top;

  if (overlap === undefined) return share;

  return Predicate.isNumber(overlap)
    ? `calc(${share} + ${String(tidyPixels((percent * -overlap) / 100))}px)`
    : `calc(${share} - ${String(percent / 100)} * ${overlap})`;
}

function roomBeside(padding: GapLength, overlap: GapLength | undefined): GapLength {
  if (overlap === undefined) return padding;

  if (Predicate.isNumber(padding) && Predicate.isNumber(overlap)) return padding - overlap;
  const css = (value: GapLength) => (Predicate.isNumber(value) ? String(value) + "px" : value);

  return `calc(${css(padding)} - ${css(overlap)})`;
}

/**
 * The padding of a frame that wraps and overlaps, with the room for its negative gap. Undefined for
 * every other frame, which draws the padding it has.
 *
 * @param read - Writes a variable in place of a number.
 * @param shared - A variable that sets the padding of all four sides.
 */
export function overlapPadding(
  stack: StackLayer,
  read?: ReadGap,
  shared?: string,
): Readonly<Record<Side | "bottom", GapLength>> | undefined {
  const { layout } = stack;

  if (layout?.wrap?.enabled !== true || stackOverlap(layout) === undefined) return undefined;
  const sides = overlapSides(stack, read);
  const { right, bottom, left } = layout.paddingSides ?? {};

  return {
    top: roomBeside(shared ?? layout.padding, sides.top),
    right: roomBeside(shared ?? right ?? layout.padding, sides.right),
    bottom: shared ?? bottom ?? layout.padding,
    left: roomBeside(shared ?? left ?? layout.padding, sides.left),
  };
}

const flows = (child: Layer) => !child.hidden && child.pins == null;

const firsts = new WeakMap<readonly Layer[], Layer | undefined>();

/** The visible child that a stack lays out first. CSS `order` can put a later one in front. */
function firstInFlow(children: readonly Layer[]): Layer | undefined {
  if (firsts.has(children)) return firsts.get(children);
  let first: Layer | undefined;

  for (const child of children)
    if (flows(child) && (first === undefined || itemOrder(child) < itemOrder(first))) first = child;
  firsts.set(children, first);

  return first;
}

/**
 * Whether a child starts the only line of an overlapping stack, so it has nothing to move over. For
 * any other stack this is false without a look at the siblings.
 *
 * @param siblings - Every child of the stack, this one among them.
 */
export function leadsOverlap(
  stack: StackLayer | undefined,
  child: Layer,
  siblings: readonly Layer[] | undefined,
): boolean {
  return (
    stackOverlap(stack?.layout) !== undefined &&
    stack?.layout?.wrap?.enabled !== true &&
    siblings !== undefined &&
    firstInFlow(siblings)?.id === child.id
  );
}

const marginNames = {
  top: ["marginTop", "marginBlockStart"],
  left: ["marginLeft", "marginInlineStart"],
  right: ["marginRight", "marginInlineStart"],
} as const;

type MarginName = (typeof marginNames)[Side][number];

/** The margins of a child that draw a gap below zero, by CSS property. */
export type OverlapMargins = Partial<Readonly<Record<MarginName, GapLength>>>;

/** Keeps both parts of a sum apart in copied code. Nothing sets it, so its fallback counts. */
const partName = "--draftroom-gap";

function joined(own: string | undefined, amount: GapLength): GapLength {
  if (own === undefined || isZeroCssLength(own)) return amount;

  return `calc(${own} + ${Predicate.isNumber(amount) ? `var(${partName}, ${String(amount)}px)` : amount})`;
}

/**
 * The margins that a child gets from the negative gap of its stack, together with the margins it has
 * already. Undefined when it gets none.
 *
 * @param own - Placement styles of the child.
 * @param leads - The answer of {@link leadsOverlap}.
 * @param read - Writes a variable in place of a number.
 */
export function overlapMargins(
  stack: StackLayer | undefined,
  child: Layer,
  own: ItemPlacementStyles,
  leads: boolean,
  read?: ReadGap,
): OverlapMargins | undefined {
  if (stack === undefined || leads || child.pins != null) return undefined;

  if (stackOverlap(stack.layout) === undefined) return undefined;
  const margins: Partial<Record<MarginName, GapLength>> = {};

  const sides = overlapSides(stack, read);

  for (const side of ["top", "right", "left"] as const) {
    const amount = sides[side];

    if (amount === undefined) continue;
    const set = marginNames[side].filter((name) => own[name] !== undefined);

    // An automatic margin takes all the free space of the line, so there is nothing to add to.
    for (const name of set.length === 0 ? [marginNames[side][0]] : set)
      if (own[name]?.trim().toLowerCase() !== "auto") margins[name] = joined(own[name], amount);
  }

  return margins;
}

/**
 * Whether the drawn margins of its children tell how far a stack overlaps. Without enough children
 * they do not, so copied code states the gap in {@link gapAttribute}.
 */
export function showsOverlap(stack: StackLayer, children: readonly Layer[]): boolean {
  const overlap = stackOverlap(stack.layout);

  if (overlap === undefined) return true;

  const needed = (overlap.along < 0 ? 1 : 0) + (overlap.across < 0 ? 1 : 0);

  return children.some((child) => {
    if (!flows(child)) return false;

    const own = parseItemPlacementStyles(
      activeOtherStyles(child.otherStyles, child.otherStylesDisabled),
    );

    const margins = overlapMargins(stack, child, own, leadsOverlap(stack, child, children));

    return Object.keys(margins ?? {}).length >= needed;
  });
}

const px = (value: number) => String(value) + "px";

/**
 * Gap and padding of an overlapping stack as the layer saves them, in CSS. The drawn styles have
 * margins on the children in place of the gap, so a tool that reads and writes the stack needs
 * these. Undefined for a stack that draws what it saves.
 */
export function savedSpacing({ layout }: StackLayer):
  | {
      readonly gap: string;
      readonly rowGap: string;
      readonly columnGap: string;
      readonly padding: string;
    }
  | undefined {
  if (layout === undefined || stackOverlap(layout) === undefined) return undefined;
  const { padding, paddingSides: sides, wrap } = layout;
  const along = px(layout.gap);
  const across = wrap?.enabled === true ? px(wrap.gap) : along;
  const [rowGap, columnGap] = layout.direction === "row" ? [across, along] : [along, across];

  return {
    gap: rowGap === columnGap ? rowGap : rowGap + " " + columnGap,
    rowGap,
    columnGap,
    padding: sides
      ? [padding, sides.right, sides.bottom, sides.left].map(px).join(" ")
      : px(padding),
  };
}

/** Holds a gap below zero in copied code where no child shows it. */
export const gapAttribute = "data-draftroom-gap";

/** The space between tracks or lines that CSS can draw. */
export const cssGap = (gap: number): number => Math.max(0, gap);
