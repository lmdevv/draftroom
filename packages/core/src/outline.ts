import { Schema } from "effect";
import { Color } from "./color.ts";

/** Supported CSS outline styles. */
export const outlineStyles = ["solid", "dashed", "dotted", "double"] as const;

/** Schema for CSS outline styles. */
export const OutlineStyle = Schema.Literals(outlineStyles);

/** Validated CSS outline line style. */
export type OutlineStyle = typeof OutlineStyle.Type;

const width = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

const opacity = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

/** Layer outline rendered outside layout, independent from borders. */
export const Outline = Schema.Struct({
  width,
  style: Schema.optionalKey(OutlineStyle),
  color: Color,
  opacity: Schema.optionalKey(opacity),
  offset: Schema.optionalKey(Schema.Finite),
  enabled: Schema.optionalKey(Schema.Boolean),
});

/** Validated outline style definition on a layer. */
export type Outline = typeof Outline.Type;

/** Default inactive outline used when editing a layer with no outline yet. */
export const defaultOutline: Outline = {
  width: 0,
  style: "solid",
  color: "#202124",
  opacity: 1,
  offset: 0,
};

/** Return the outline only when visible and positive-width. */
export function visibleOutline(outline: Outline | undefined): Outline | undefined {
  if (outline === undefined || outline.enabled === false || outline.width <= 0) return undefined;

  return outline;
}

/** Read a layer's outline with default values when absent. */
export function outlineOf(outline: Outline | undefined): Outline {
  return outline ?? defaultOutline;
}

/** Distance the outline extends past the layer's border box for export/culling bounds. */
export function outlineOutset(outline: Outline | undefined): number {
  const visible = visibleOutline(outline);

  if (visible === undefined) return 0;

  return Math.max(0, visible.width + (visible.offset ?? 0));
}
