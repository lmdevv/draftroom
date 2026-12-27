import { Schema } from "effect";
import { Color } from "./color.ts";
import type { ParsedCssColor } from "./color-input.ts";
import { paintColor } from "./paint-css.ts";
import { ColorTokenId } from "./token-ids.ts";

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
  colorToken: Schema.optionalKey(ColorTokenId),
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
  color: "#000000",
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

/** Emit CSS `outline` and `outline-offset` declarations without affecting box layout. */
export function outlineCss(outline: Outline | undefined) {
  const line = visibleOutline(outline);

  if (line === undefined) return {};
  const value = String(line.width) + "px " + (line.style ?? "solid") + " " + paintColor(line);
  const offset = line.offset ?? 0;

  return offset === 0
    ? { outline: value }
    : { outline: value, outlineOffset: String(offset) + "px" };
}

/** Parse an outline shorthand token list (e.g. `"2px dashed #e11d48"` or `"none"`). */
export function parseOutlineShorthand(
  raw: string,
  parseColorValue: (value: string) => ParsedCssColor | undefined,
): Outline | null | undefined {
  const trimmed = raw.trim();

  if (trimmed === "" || trimmed.toLowerCase() === "none") return null;

  // Preserve functional color tokens like `rgb(...)` or `color(display-p3 ...)` when splitting.
  const tokens: string[] = [];
  let depth = 0;
  let start = 0;

  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index];

    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && /\s/.test(ch ?? "")) {
      if (index > start) tokens.push(trimmed.slice(start, index));
      start = index + 1;
    }
  }

  if (start < trimmed.length) tokens.push(trimmed.slice(start));

  if (tokens.length === 0 || tokens.length > 3) return undefined;

  let lineWidth: number | undefined;
  let style: Outline["style"];
  let color: ParsedCssColor | undefined;

  for (const token of tokens) {
    const lower = token.toLowerCase();

    if (style === undefined) {
      const matchedStyle = outlineStyles.find((candidate) => candidate === lower);

      if (matchedStyle !== undefined) {
        style = matchedStyle;
        continue;
      }
    }

    if (lineWidth === undefined && /^(?:\d+\.?\d*|\.\d+)px$/i.test(token)) {
      const parsed = Number.parseFloat(token);

      if (Number.isFinite(parsed) && parsed >= 0) {
        lineWidth = parsed;
        continue;
      }
    }

    if (color === undefined) {
      const parsedColor = parseColorValue(token);

      if (parsedColor !== undefined) {
        color = parsedColor;
        continue;
      }
    }

    return undefined;
  }

  if (lineWidth === undefined && style === undefined && color === undefined) return undefined;

  const finalWidth = lineWidth ?? 1;

  if (finalWidth === 0) return null;

  let result: Outline = {
    width: finalWidth,
    color: color?.color ?? "#000000",
    ...(color?.colorToken !== undefined && { colorToken: color.colorToken }),
    enabled: true,
  };

  if (style !== undefined && style !== "solid") result = { ...result, style };

  if (color !== undefined && color.opacity < 1) result = { ...result, opacity: color.opacity };

  return result;
}
