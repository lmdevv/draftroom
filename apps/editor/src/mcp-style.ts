import { Effect, Predicate, Schema } from "effect";
import { typographyOf, type Layer, type Patch } from "@draftroom/core";
import { expandedCorners, parseRadius } from "./corners.ts";
import { fixedDimensions } from "./sizing.ts";

/** Failure returned when an MCP style payload is empty, unsupported, or violates layer constraints. */
export class InvalidStyle extends Schema.TaggedError<
  InvalidStyle,
  { readonly brand: unique symbol }
>()("InvalidStyle", { property: Schema.String }) {}

type StyleProperty =
  | "width"
  | "height"
  | "left"
  | "top"
  | "fontSize"
  | "opacity"
  | "backgroundColor"
  | "color"
  | "fontWeight";

type StyleValue = string | number;

const styleProperties: ReadonlyMap<string, StyleProperty> = new Map([
  ["width", "width"],
  ["height", "height"],
  ["left", "left"],
  ["top", "top"],
  ["fontSize", "fontSize"],
  ["font-size", "fontSize"],
  ["opacity", "opacity"],
  ["backgroundColor", "backgroundColor"],
  ["background-color", "backgroundColor"],
  ["color", "color"],
  ["fontWeight", "fontWeight"],
  ["font-weight", "fontWeight"],
]);

type Corner = keyof Exclude<Layer["radius"], number>;

const radiusProperties: ReadonlyMap<string, Corner | "all"> = new Map([
  ["borderRadius", "all"],
  ["border-radius", "all"],
  ["borderTopLeftRadius", "topLeft"],
  ["border-top-left-radius", "topLeft"],
  ["borderTopRightRadius", "topRight"],
  ["border-top-right-radius", "topRight"],
  ["borderBottomRightRadius", "bottomRight"],
  ["border-bottom-right-radius", "bottomRight"],
  ["borderBottomLeftRadius", "bottomLeft"],
  ["border-bottom-left-radius", "bottomLeft"],
]);

const pixelPattern = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))px$/i;

const decimalPattern = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

const hexColorPattern = /^#[0-9a-f]{6}$/i;

const weightPattern = /^[1-9]\d*$/;

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function parsePixel(value: StyleValue): number | undefined {
  if (Predicate.isNumber(value)) return Number.isFinite(value) ? normalizeZero(value) : undefined;
  const match = pixelPattern.exec(value.trim());

  if (match?.[1] === undefined) return undefined;
  const parsed = Number.parseFloat(match[1]);

  return Number.isFinite(parsed) ? normalizeZero(parsed) : undefined;
}

function parseOpacity(value: StyleValue): number | undefined {
  let parsed: number;

  if (Predicate.isNumber(value)) {
    parsed = value;
  } else {
    const trimmed = value.trim();

    if (!decimalPattern.test(trimmed)) return undefined;
    parsed = Number.parseFloat(trimmed);
  }

  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return undefined;

  return normalizeZero(parsed);
}

function parseHexColor(value: StyleValue): string | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim();

  if (!hexColorPattern.test(trimmed)) return undefined;

  return trimmed.toLowerCase();
}

function parseFontWeight(value: StyleValue): number | undefined {
  if (Predicate.isNumber(value))
    return Number.isInteger(value) && value >= 1 && value <= 1000 ? value : undefined;
  const trimmed = value.trim().toLowerCase();

  if (trimmed === "normal") return 400;

  if (trimmed === "bold") return 700;

  if (!weightPattern.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);

  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 1000 ? parsed : undefined;
}

function propertyPatch(layer: Layer, key: StyleProperty, value: StyleValue): Patch | undefined {
  if (key === "color" || key === "backgroundColor") {
    if ((key === "color") !== (layer.kind === "Text") || layer.group === true) return undefined;
    const fill = parseHexColor(value);

    if (fill === undefined) return undefined;

    return layer.fillEnabled === false ? { fill, fillEnabled: true } : { fill };
  }

  if (key === "opacity") {
    const opacity = parseOpacity(value);

    return opacity === undefined ? undefined : { opacity };
  }

  if (key === "fontWeight") {
    const weight = parseFontWeight(value);

    if (layer.kind !== "Text" || weight === undefined) return undefined;

    return { bold: weight >= 700, typography: { ...typographyOf(layer), weight } };
  }

  const px = parsePixel(value);

  if (px === undefined) return undefined;

  switch (key) {
    case "width":
      return px > 0 ? fixedDimensions(layer, px, undefined) : undefined;
    case "height":
      return px > 0 ? fixedDimensions(layer, undefined, px) : undefined;
    case "left":
      return { x: px };
    case "top":
      return { y: px };
    case "fontSize":
      return layer.kind === "Text" && px > 0 ? { fontSize: px } : undefined;
  }

  return key satisfies never;
}

/** Reject a whole update if any property is invalid or two names address the same field. */
export function stylePatch(
  layer: Layer,
  styles: Readonly<Record<string, StyleValue>>,
): Effect.Effect<Patch, InvalidStyle> {
  const seen = new Set<StyleProperty>();
  const corners = new Set<Corner | "all">();
  const patch: Patch = {};

  for (const [property, raw] of Object.entries(styles)) {
    const corner = radiusProperties.get(property);

    if (corner !== undefined) {
      const parts = Predicate.isNumber(raw) ? [raw] : raw.trim().split(/\s+/);
      const radius = parseRadius(parts);

      if (
        layer.kind === "Path" ||
        layer.kind === "Ellipse" ||
        layer.kind === "Text" ||
        layer.group === true ||
        corners.has("all") ||
        corners.has(corner) ||
        radius === undefined
      )
        return Effect.fail(new InvalidStyle({ property }));

      if (corner === "all") {
        if (corners.size > 0) return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, { radius });
      } else {
        if (parts.length !== 1 || !Predicate.isNumber(radius))
          return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, {
          radius: { ...expandedCorners(patch.radius ?? layer.radius), [corner]: radius },
        });
      }

      corners.add(corner);
      continue;
    }

    const key = styleProperties.get(property);

    if (key === undefined || seen.has(key)) return Effect.fail(new InvalidStyle({ property }));
    const change = propertyPatch(layer, key, raw);

    if (change === undefined) return Effect.fail(new InvalidStyle({ property }));
    Object.assign(patch, change);
    seen.add(key);
  }

  if (seen.size === 0 && corners.size === 0)
    return Effect.fail(new InvalidStyle({ property: "styles" }));

  return Effect.succeed(patch);
}
