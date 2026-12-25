import type { CSSProperties } from "react";
import { outlineStyles, visibleOutline, type Layer, type Outline } from "@draftroom/core";
import { paintColor } from "./paint-css.ts";

/** Emit CSS `outline` and `outline-offset` declarations without affecting box layout. */
export function outlineCss(outline: Layer["outline"]): CSSProperties {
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
  parseColorValue: (
    value: string,
  ) => { readonly color: string; readonly opacity: number } | undefined,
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

  let width: number | undefined;
  let style: Outline["style"];
  let color: { readonly color: string; readonly opacity: number } | undefined;

  for (const token of tokens) {
    const lower = token.toLowerCase();

    if (style === undefined) {
      const matchedStyle = outlineStyles.find((candidate) => candidate === lower);

      if (matchedStyle !== undefined) {
        style = matchedStyle;
        continue;
      }
    }

    if (width === undefined && /^(?:\d+\.?\d*|\.\d+)px$/i.test(token)) {
      const parsed = Number.parseFloat(token);

      if (Number.isFinite(parsed) && parsed >= 0) {
        width = parsed;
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

  if (width === undefined && style === undefined && color === undefined) return undefined;

  const finalWidth = width ?? 1;

  if (finalWidth === 0) return null;

  let result: Outline = {
    width: finalWidth,
    color: color?.color ?? "#202124",
    enabled: true,
  };

  if (style !== undefined && style !== "solid") result = { ...result, style };

  if (color !== undefined && color.opacity < 1) result = { ...result, opacity: color.opacity };

  return result;
}
