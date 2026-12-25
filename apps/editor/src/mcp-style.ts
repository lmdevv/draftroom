import { Effect, Predicate, Schema } from "effect";
import {
  blurFilter,
  Color,
  outlineOf,
  outlineStyles,
  parseFilterCss,
  parseLayerTransformCss,
  typographyOf,
  type FilterTarget,
  type Layer,
  type LayerFilter,
  type Outline,
  type Patch,
} from "@draftroom/core";
import { expandedCorners, parseRadius } from "./corners.ts";
import { importColor } from "./import-paint.ts";
import { parseOutlineShorthand } from "./outline.ts";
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
  | "fontWeight"
  | "transform";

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
  ["transform", "transform"],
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

type OutlineProperty =
  | "outline"
  | "outlineWidth"
  | "outlineStyle"
  | "outlineColor"
  | "outlineOffset";

const outlineProperties: ReadonlyMap<string, OutlineProperty> = new Map([
  ["outline", "outline"],
  ["outlineWidth", "outlineWidth"],
  ["outline-width", "outlineWidth"],
  ["outlineStyle", "outlineStyle"],
  ["outline-style", "outlineStyle"],
  ["outlineColor", "outlineColor"],
  ["outline-color", "outlineColor"],
  ["outlineOffset", "outlineOffset"],
  ["outline-offset", "outlineOffset"],
]);

type FilterInput = { readonly target: FilterTarget; readonly legacyBlur: boolean };

const filterProperties: ReadonlyMap<string, FilterInput> = new Map([
  ["filter", { target: "layer", legacyBlur: false }],
  ["backdropFilter", { target: "backdrop", legacyBlur: false }],
  ["backdrop-filter", { target: "backdrop", legacyBlur: false }],
  ["WebkitBackdropFilter", { target: "backdrop", legacyBlur: false }],
  ["-webkit-backdrop-filter", { target: "backdrop", legacyBlur: false }],
  ["blur", { target: "layer", legacyBlur: true }],
  ["backdropBlur", { target: "backdrop", legacyBlur: true }],
]);

const pixelPattern = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))px$/i;

const decimalPattern = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

const isColor = Schema.is(Color);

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

function parsePaint(value: StyleValue): string | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim();

  if (!isColor(trimmed)) return undefined;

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
    const fill = parsePaint(value);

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

  if (key === "transform") {
    if (Predicate.isNumber(value)) return undefined;
    const parsed = parseLayerTransformCss(value);

    return parsed === undefined
      ? undefined
      : { rotation: parsed.rotation, flipX: parsed.flipX, flipY: parsed.flipY };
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

function parseFilterUpdate(
  raw: StyleValue,
  input: FilterInput,
): readonly LayerFilter[] | undefined {
  if (input.legacyBlur) {
    const px = parsePixel(raw);

    if (px === undefined || px < 0) return undefined;

    return px > 0 ? [blurFilter(px, input.target, true)] : [];
  }

  if (Predicate.isNumber(raw)) return undefined;
  const parsed = parseFilterCss(raw, input.target);

  if (parsed === undefined || parsed.unsupported) return undefined;

  return parsed.filters;
}

/** Reject a whole update if any property is invalid or two names address the same field. */
export function stylePatch(
  layer: Layer,
  styles: Readonly<Record<string, StyleValue>>,
): Effect.Effect<Patch, InvalidStyle> {
  const seen = new Set<StyleProperty>();
  const corners = new Set<Corner | "all">();
  const filterTargetsSeen = new Set<FilterTarget>();
  const outlinePropsSeen = new Set<OutlineProperty>();
  const patch: Patch = {};

  for (const [property, raw] of Object.entries(styles)) {
    const outlineProp = outlineProperties.get(property);

    if (outlineProp !== undefined) {
      if (layer.group === true || outlinePropsSeen.has(outlineProp))
        return Effect.fail(new InvalidStyle({ property }));
      const current = patch.outline ?? outlineOf(layer.outline);

      if (outlineProp === "outline") {
        if (Predicate.isNumber(raw)) return Effect.fail(new InvalidStyle({ property }));
        const parsed = parseOutlineShorthand(raw, importColor);

        if (parsed === undefined) return Effect.fail(new InvalidStyle({ property }));

        let next: Outline = parsed ?? { ...current, width: 0, enabled: false };

        if (parsed !== null && current.offset !== undefined && current.offset !== 0)
          next = { ...next, offset: current.offset };

        Object.assign(patch, { outline: next });
      } else if (outlineProp === "outlineWidth") {
        const px = parsePixel(raw);

        if (px === undefined || px < 0) return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, { outline: { ...current, width: px, enabled: px > 0 } });
      } else if (outlineProp === "outlineStyle") {
        if (Predicate.isNumber(raw)) return Effect.fail(new InvalidStyle({ property }));
        const lower = raw.trim().toLowerCase();

        if (lower === "none") {
          Object.assign(patch, { outline: { ...current, enabled: false } });
        } else {
          const matched = outlineStyles.find((candidate) => candidate === lower);

          if (matched === undefined) return Effect.fail(new InvalidStyle({ property }));
          Object.assign(patch, { outline: { ...current, style: matched } });
        }
      } else if (outlineProp === "outlineColor") {
        if (Predicate.isNumber(raw)) return Effect.fail(new InvalidStyle({ property }));
        const parsed = importColor(raw);

        if (parsed === undefined) return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, {
          outline: { ...current, color: parsed.color, opacity: parsed.opacity },
        });
      } else {
        const px = parsePixel(raw);

        if (px === undefined) return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, { outline: { ...current, offset: px } });
      }

      outlinePropsSeen.add(outlineProp);
      continue;
    }

    const filterInput = filterProperties.get(property);

    if (filterInput !== undefined) {
      if (layer.group === true || filterTargetsSeen.has(filterInput.target))
        return Effect.fail(new InvalidStyle({ property }));
      const parsed = parseFilterUpdate(raw, filterInput);

      if (parsed === undefined) return Effect.fail(new InvalidStyle({ property }));
      const existing = patch.filters ?? layer.filters ?? [];
      const preserved = existing.filter((entry) => entry.target !== filterInput.target);
      Object.assign(patch, { filters: [...preserved, ...parsed] });
      filterTargetsSeen.add(filterInput.target);
      continue;
    }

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

  if (
    seen.size === 0 &&
    corners.size === 0 &&
    filterTargetsSeen.size === 0 &&
    outlinePropsSeen.size === 0
  )
    return Effect.fail(new InvalidStyle({ property: "styles" }));

  return Effect.succeed(patch);
}
