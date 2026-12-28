import { gapAttribute, lowestGap, resolveCssPixels, splitTopLevel } from "@draftroom/core";
import { resolveVariables } from "./css-variables.ts";
import { variablesAttribute } from "./html-tags.ts";
import { declaredVariables } from "./import-variables.ts";

/**
 * CSS has no negative `gap`, so markup draws one with margins. This reads those margins back, for
 * code that Draftroom wrote (`stack-gap.ts` in the core) and for markup of others that draws the
 * same. The gap then stands in {@link gapAttribute} on the stack, and its children lose the margins.
 */

/** Gaps below zero, in pixels: between the children of a line, and between the lines. */
export type StatedGap = { readonly along: number | undefined; readonly across: number | undefined };

type Item = HTMLElement | SVGElement;

const variablePattern = /^var\(--([\w-]+),\s*(-?[\d.]+)px\)$/;

const sumPattern = /^calc\((.+) \+ (var\(--[\w-]+,\s*-?[\d.]+px\))\)$/;

const partName = "draftroom-gap";

/** The pixels of a length that is the same on every element. */
const fixedPixels = (length: string) =>
  /%|\dem\b/.test(length) ? undefined : resolveCssPixels(length, {});

/** The pixels of a plain length or of the fallback in a variable. */
function pixelsOf(gap: string): number | undefined {
  const fallback = variablePattern.exec(gap)?.[2];
  const size = fallback === undefined ? fixedPixels(gap) : Number(fallback);

  return size === undefined || !Number.isFinite(size) ? undefined : Math.max(lowestGap, size);
}

const belowZero = (gap: string | undefined) => {
  const size = gap === undefined ? undefined : pixelsOf(gap.trim());

  return size !== undefined && size < 0 ? size : undefined;
};

/** The gap below zero that the markup states for the children of an element. */
export function statedGap(element: Element): StatedGap | undefined {
  const [along, across] = (element.getAttribute(gapAttribute) ?? "").split(";").map(belowZero);

  return along === undefined && across === undefined ? undefined : { along, across };
}

function declare(element: Element, change: (variables: Map<string, string>) => void) {
  const variables = new Map(declaredVariables(element));
  change(variables);

  if (variables.size === 0) element.removeAttribute(variablesAttribute);
  else element.setAttribute(variablesAttribute, JSON.stringify([...variables]));
}

type Margin = { readonly name: string; readonly gap: string; readonly own: string | undefined };

/** The margin of an item toward the one before it, split into its own part and the gap. */
function marginOf(item: Item, names: readonly string[]): Margin | "auto" | undefined {
  const declared = declaredVariables(item);

  for (const name of names) {
    const value = item.style.getPropertyValue(name);

    if (value === "") continue;

    if (value === "auto") return "auto";
    const raw = declared.get(name) ?? value;
    const [, own, part] = sumPattern.exec(raw) ?? [];
    const gap = part ?? raw;
    const [, variable, fallback] = variablePattern.exec(gap) ?? [];

    return { name, own, gap: variable === partName ? String(fallback) + "px" : gap };
  }

  return undefined;
}

/** The gap that all these margins have in common, if it is below zero. */
function sharedGap(margins: readonly (Margin | "auto" | undefined)[]): string | undefined {
  const set = margins.filter((margin) => margin !== "auto");
  const [first] = set;

  return first !== undefined &&
    belowZero(first.gap) !== undefined &&
    set.every((margin) => margin?.gap === first.gap)
    ? first.gap
    : undefined;
}

function keepOwnMargin(item: Item, margin: Margin | "auto" | undefined) {
  if (margin === undefined || margin === "auto") return;
  const { name, own } = margin;
  item.style.removeProperty(name);

  if (own !== undefined) {
    const [, value = ""] = resolveVariables(name + ":" + own).style.split(/:(.*)/s);
    item.style.setProperty(name, value);
  }

  declare(item, (variables) => {
    if (own?.includes("var(") === true) variables.set(name, own);
    else variables.delete(name);
  });
}

const isShown = (item: Item) => item.style.display !== "none" && !item.hasAttribute("hidden");

const isInFlow = (item: Item) => !["absolute", "fixed"].includes(item.style.position);

/** The children that a stack lays out, in their drawn order. A text without a box is null. */
function flowOf(stack: HTMLElement): readonly (Item | null)[] {
  const items = Array.from(stack.childNodes).flatMap((node): readonly (Item | null)[] => {
    if (node instanceof HTMLElement || node instanceof SVGElement)
      return isShown(node) && isInFlow(node) ? [node] : [];

    return node instanceof Text && node.data.trim() !== "" ? [null] : [];
  });

  const orderOf = (item: Item | null) => Number(item?.style.order ?? "") || 0;

  return items.toSorted((a, b) => orderOf(a) - orderOf(b));
}

type Axis = {
  /** Margins toward the item before. */
  readonly start: readonly string[];
  /** Margins toward the item after. */
  readonly end: readonly string[];
  readonly padding: string;
  readonly size: "width" | "height";
  readonly gap: "column-gap" | "row-gap";
};

const vertical: Axis = {
  start: ["margin-top", "margin-block-start"],
  end: ["margin-bottom", "margin-block-end"],
  padding: "padding-top",
  size: "height",
  gap: "row-gap",
};

const horizontal = (rtl: boolean): Axis => ({
  start: [rtl ? "margin-right" : "margin-left", "margin-inline-start"],
  end: [rtl ? "margin-left" : "margin-right", "margin-inline-end"],
  padding: rtl ? "padding-right" : "padding-left",
  size: "width",
  gap: "column-gap",
});

const hasNoGap = (stack: HTMLElement, { gap }: Axis) =>
  ["", "normal", "0px"].includes(stack.style.getPropertyValue(gap));

function state(stack: HTMLElement, axes: readonly (readonly [Axis, string | undefined])[]) {
  const stated = axes.map(([, gap]) => {
    const size = belowZero(gap);

    return size === undefined ? "" : String(size) + "px";
  });

  stack.setAttribute(gapAttribute, stated.join(";"));

  declare(stack, (variables) => {
    for (const [{ gap: name }, gap] of axes)
      if (gap?.startsWith("var(") === true) variables.set(name, gap);
  });
}

/** One line: every item but one at the end has the same margin on the side of its neighbor. */
function foldLine(stack: HTMLElement, items: readonly (Item | null)[], axis: Axis) {
  if (items.length < 2 || !hasNoGap(stack, axis)) return;

  for (const [names, others, moved] of [
    [axis.start, axis.end, items.slice(1)],
    [axis.end, axis.start, items.slice(0, -1)],
  ] as const) {
    const margins = moved.map((item) => (item === null ? undefined : marginOf(item, names)));
    const gap = sharedGap(margins);

    if (gap === undefined) continue;

    // Margins on the other side take part in the distance, and then it is not one gap.
    if (
      names === axis.end &&
      items.some((item) => item !== null && marginOf(item, others) !== undefined)
    )
      continue;

    for (const [index, item] of moved.entries())
      if (item !== null) keepOwnMargin(item, margins[index]);
    state(stack, [[axis, gap]]);

    return;
  }
}

const roomySize = /^calc\(([\d.]+)% \+ ([\d.]+)px\)$/;

const variableSize = /^calc\(([\d.]+)% - [\d.]+ \* var\(.+\)\)$/;

/** The percentage that a size has without the share of the room that it got back. */
function percentageOf(item: Item, side: "width" | "height", room: number): string | undefined {
  const value = item.style[side];
  const [, linked] = variableSize.exec(declaredVariables(item).get(side) ?? "") ?? [];

  if (linked !== undefined) return linked + "%";
  const [, percent, extra] = roomySize.exec(value) ?? [];

  return percent !== undefined && Math.abs(Number(extra) - (Number(percent) * room) / 100) < 0.02
    ? percent + "%"
    : undefined;
}

/**
 * Lines that wrap: every item has the margin, and the frame has the same room where lines start.
 * A percentage counts that room, so the item must have got its share of it back.
 */
function foldLines(
  stack: HTMLElement,
  items: readonly (Item | null)[],
  [along, across]: readonly [Axis, Axis],
) {
  if (items.length === 0) return;

  const found = [along, across].map((axis) => {
    const margins = items.map((item) => (item === null ? undefined : marginOf(item, axis.start)));
    const gap = hasNoGap(stack, axis) ? sharedGap(margins) : undefined;
    const room = 0 - (belowZero(gap) ?? 0);
    const padding = fixedPixels(stack.style.getPropertyValue(axis.padding)) ?? 0;

    return { axis, margins, gap, room, padding };
  });

  if (found.every(({ gap }) => gap === undefined)) return;

  if (found.some(({ room, padding }) => padding < room - 0.01)) return;
  const sizes: (() => void)[] = [];

  for (const { axis, room } of found)
    for (const item of items) {
      if (item === null || room === 0 || !item.style[axis.size].includes("%")) continue;
      const percent = percentageOf(item, axis.size, room);

      if (percent === undefined) return;
      sizes.push(() => {
        item.style[axis.size] = percent;
        declare(item, (variables) => variables.delete(axis.size));
      });
    }

  for (const change of sizes) change();

  for (const { axis, margins, gap, room, padding } of found) {
    if (gap === undefined) continue;
    stack.style.setProperty(axis.padding, String(Number((padding - room).toFixed(4))) + "px");

    for (const [index, item] of items.entries())
      if (item !== null) keepOwnMargin(item, margins[index]);
  }

  state(
    stack,
    found.map(({ axis, gap }) => [axis, gap]),
  );

  // The side without room shows whether one variable sets the whole padding.
  declare(stack, (variables) => {
    const listed = splitTopLevel(variables.get("padding") ?? "", " ")?.[2];
    const shared = listed ?? variables.get("padding-bottom");

    for (const name of Array.from(variables.keys()))
      if (name.startsWith("padding")) variables.delete(name);

    if (shared?.startsWith("var(") === true) variables.set("padding", shared);
  });
}

/** Draw the gaps below zero that markup states without margins, on a copy of it. */
export function drawStatedGaps(copies: ReadonlyMap<Node, Node>) {
  for (const from of copies.keys()) {
    if (!(from instanceof HTMLElement)) continue;
    const gap = statedGap(from)?.along;

    if (gap === undefined) continue;

    const [name] =
      ["flex", "inline-flex"].includes(from.style.display) && from.style.flexDirection !== "column"
        ? horizontal(from.style.direction === "rtl").start
        : vertical.start;

    for (const item of flowOf(from).slice(1)) {
      const copy = item === null ? undefined : copies.get(item);

      if (copy instanceof HTMLElement && name !== undefined)
        copy.style.setProperty(name, String(gap) + "px");
    }
  }
}

/** Turn margins that draw a negative gap into that gap, on every stack in the markup. */
export function foldOverlaps(root: ParentNode) {
  for (const stack of root.querySelectorAll<HTMLElement>("*")) {
    if (!(stack instanceof HTMLElement)) continue;
    const { style } = stack;

    if (!["flex", "inline-flex"].includes(style.display)) continue;
    const column = style.flexDirection === "column";

    if (!column && !["", "row"].includes(style.flexDirection)) continue;
    const sides = horizontal(style.direction === "rtl");
    const axes = column ? ([vertical, sides] as const) : ([sides, vertical] as const);
    // A border of its own puts the contents of a layer in a second box.
    const outer = stack.hasAttribute("data-draftroom-contents") ? stack.parentElement : null;
    const stated = stack.getAttribute(gapAttribute) ?? outer?.getAttribute(gapAttribute) ?? null;

    if (stated !== null) {
      const parts = stated.split(";").map((part) => part.trim());
      state(
        stack,
        axes.map((axis, index) => [axis, parts[index]]),
      );
    } else if (style.flexWrap === "wrap") foldLines(stack, flowOf(stack), axes);
    else foldLine(stack, flowOf(stack), axes[0]);
  }
}
