import { Struct } from "effect";
import type { GridDefinition, Layer } from "./model.ts";

/** Frame layout configuration across freeform, flex stack and CSS Grid containers. */
export type FrameLayout = NonNullable<Layer["layout"]>;

/** Container direction mode for a frame layer. */
export type LayoutDirection = FrameLayout["direction"];

/** Cross-axis alignment shared by all flex and free layouts. */
export type BasicAlign = "start" | "center" | "end";

/** Text baseline alignment modes valid on block cross axes (flex rows and CSS Grid). */
type BaselineAlign = "baseline" | "last baseline";

/** Cross-axis alignment allowed on flex rows and CSS Grid containers. */
export type RowAlign = BasicAlign | BaselineAlign;

/** Narrow an alignment value to a text baseline mode. */
export function isBaselineAlign(value: RowAlign): value is BaselineAlign {
  return value === "baseline" || value === "last baseline";
}

function defaultGrid(current: FrameLayout): typeof GridDefinition.Type {
  return (
    current.grid ?? {
      columns: "repeat(2, 1fr)",
      rows: "auto",
      rowGap: Math.max(0, current.wrap?.gap ?? current.gap),
      autoFlow: "row",
    }
  );
}

/**
 * Switch a frame's layout direction without losing inactive grid tracks or row baseline alignment.
 *
 * Columns and free frames cannot hold baseline alignment because CSS has no cross-axis text
 * baseline in those modes; they fall back `align` to `"start"` and preserve the chosen baseline
 * dormantly until the direction returns to a row or grid (or `align` is explicitly edited).
 */
export function setLayoutDirection(current: FrameLayout, next: LayoutDirection): FrameLayout {
  if (current.direction === next) return current;

  const activeAlign: RowAlign =
    current.direction === "row" || current.direction === "grid"
      ? current.align
      : (current.baseline ?? current.align);

  if (next === "grid") {
    const base =
      current.direction === "row" || current.direction === "grid"
        ? current
        : Struct.omit(current, ["baseline"]);

    return {
      ...base,
      direction: "grid",
      align: activeAlign,
      grid: defaultGrid(current),
    };
  }

  if (next === "row") {
    const base =
      current.direction === "row" || current.direction === "grid"
        ? current
        : Struct.omit(current, ["baseline"]);

    return { ...base, direction: "row", align: activeAlign };
  }

  if (isBaselineAlign(activeAlign)) {
    return {
      ...current,
      direction: next,
      align: "start",
      baseline: activeAlign,
    };
  }

  const base =
    current.direction === "row" || current.direction === "grid"
      ? current
      : Struct.omit(current, ["baseline"]);

  return { ...base, direction: next, align: activeAlign };
}

/**
 * Apply a cross-axis alignment to a layout, rejecting baseline modes where CSS has none.
 *
 * Explicitly changing alignment in a column clears any dormant baseline saved from a row.
 */
export function setLayoutAlign(current: FrameLayout, next: RowAlign): FrameLayout | undefined {
  if (current.direction === "free") return undefined;

  if (current.direction === "row" || current.direction === "grid") {
    return { ...current, align: next };
  }

  if (isBaselineAlign(next)) return undefined;

  return { ...Struct.omit(current, ["baseline"]), align: next };
}
