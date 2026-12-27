import { Predicate } from "effect";
import type { Layer } from "./model.ts";
import {
  activeOtherStyles,
  isValidOtherStyle,
  isValidTranslationTransform,
  normalizeOtherStyleProperty,
  normalizeOtherStylesDisabled,
  parseOtherStyleDeclaration,
  splitTopLevel,
  type OtherStyles,
  type OtherStylesDisabled,
} from "./other-styles.ts";
import {
  layerTransformCss,
  parseLayerTransformCss,
  type LayerTransform,
  type ParsedLayerTransform,
} from "./transforms.ts";

/** Valid `align-self` keyword values supported on flow items. */
export const alignSelfValues = [
  "auto",
  "normal",
  "stretch",
  "center",
  "start",
  "end",
  "self-start",
  "self-end",
  "flex-start",
  "flex-end",
  "baseline",
  "first baseline",
  "last baseline",
] as const;

export type AlignSelfValue = (typeof alignSelfValues)[number];

/** Valid `justify-self` keyword values supported on grid items. */
export const justifySelfValues = [...alignSelfValues, "left", "right"] as const;

export type JustifySelfValue = (typeof justifySelfValues)[number];

/**
 * Typed placement and flex/grid item styles extracted once from a layer's active `otherStyles`.
 * Layout, canvas projection, code export, and editing helpers read this structured view rather
 * than scattering raw string parsing across modules.
 */
export type ItemPlacementStyles = {
  readonly marginTop?: string | undefined;
  readonly marginRight?: string | undefined;
  readonly marginBottom?: string | undefined;
  readonly marginLeft?: string | undefined;
  readonly marginInlineStart?: string | undefined;
  readonly marginInlineEnd?: string | undefined;
  readonly marginBlockStart?: string | undefined;
  readonly marginBlockEnd?: string | undefined;
  readonly alignSelf?: AlignSelfValue | undefined;
  readonly justifySelf?: JustifySelfValue | undefined;
  readonly flexGrow?: number | undefined;
  readonly flexShrink?: number | undefined;
  readonly flexBasis?: string | undefined;
  readonly order?: number | undefined;
  readonly zIndex?: number | "auto" | undefined;
  readonly minWidth?: string | undefined;
  readonly maxWidth?: string | undefined;
  readonly minHeight?: string | undefined;
  readonly maxHeight?: string | undefined;
  readonly aspectRatio?: string | undefined;
  readonly translate?: string | undefined;
  readonly transform?: string | undefined;
  readonly clipPath?: string | undefined;
  readonly perspective?: string | undefined;
  readonly isolation?: "auto" | "isolate" | undefined;
};

/** Physical and logical margin longhand property names. */
export const marginProperties: ReadonlySet<string> = new Set([
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-inline-start",
  "margin-inline-end",
  "margin-block-start",
  "margin-block-end",
]);

const flowOnlyProperties: ReadonlySet<string> = new Set([
  ...marginProperties,
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "align-self",
  "justify-self",
  "order",
]);

const flexSizingProperties: ReadonlySet<string> = new Set([
  "flex-grow",
  "flex-shrink",
  "flex-basis",
]);

const responsiveOtherStyleProperties: ReadonlySet<string> = new Set([
  ...marginProperties,
  ...flexSizingProperties,
  "align-self",
  "justify-self",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "aspect-ratio",
]);

/** Placement/item properties handled explicitly by `layerStyle` and `buildLayerPresentation`. */
export const managedItemStyleProperties: ReadonlySet<string> = new Set([
  "align-self",
  "justify-self",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "z-index",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "transform",
]);

function matchLiteral<const T extends readonly string[]>(
  allowed: T,
  value: string | undefined,
): T[number] | undefined {
  if (value === undefined) return undefined;
  const lower = value.toLowerCase();

  return allowed.find((item) => item === lower);
}

function parseFiniteNonNegative(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseInteger(value: string | undefined): number | undefined {
  if (value === undefined || !/^[+-]?\d+$/.test(value)) return undefined;
  const parsed = Number.parseInt(value, 10);

  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function parseZIndex(value: string | undefined): number | "auto" | undefined {
  if (value === undefined) return undefined;

  if (value.toLowerCase() === "auto") return "auto";

  return parseInteger(value);
}

/** Parse a layer's active `otherStyles` into a typed {@link ItemPlacementStyles} record. */
export function parseItemPlacementStyles(
  otherStyles: OtherStyles | undefined,
): ItemPlacementStyles {
  if (otherStyles === undefined) return {};

  const isolation = otherStyles["isolation"]?.toLowerCase();

  return {
    marginTop: otherStyles["margin-top"],
    marginRight: otherStyles["margin-right"],
    marginBottom: otherStyles["margin-bottom"],
    marginLeft: otherStyles["margin-left"],
    marginInlineStart: otherStyles["margin-inline-start"],
    marginInlineEnd: otherStyles["margin-inline-end"],
    marginBlockStart: otherStyles["margin-block-start"],
    marginBlockEnd: otherStyles["margin-block-end"],
    alignSelf: matchLiteral(alignSelfValues, otherStyles["align-self"]),
    justifySelf: matchLiteral(justifySelfValues, otherStyles["justify-self"]),
    flexGrow: parseFiniteNonNegative(otherStyles["flex-grow"]),
    flexShrink: parseFiniteNonNegative(otherStyles["flex-shrink"]),
    flexBasis: otherStyles["flex-basis"],
    order: parseInteger(otherStyles["order"]),
    zIndex: parseZIndex(otherStyles["z-index"]),
    minWidth: otherStyles["min-width"],
    maxWidth: otherStyles["max-width"],
    minHeight: otherStyles["min-height"],
    maxHeight: otherStyles["max-height"],
    aspectRatio: otherStyles["aspect-ratio"],
    translate: otherStyles["translate"],
    transform: otherStyles["transform"],
    clipPath: otherStyles["clip-path"],
    perspective: otherStyles["perspective"],
    isolation: isolation === "auto" || isolation === "isolate" ? isolation : undefined,
  };
}

/** Parse the active placement styles directly from a layer, honoring `otherStylesDisabled`. */
export function layerItemStyles(
  layer: Pick<Layer, "otherStyles" | "otherStylesDisabled">,
): ItemPlacementStyles {
  return parseItemPlacementStyles(activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled));
}

/** Whether explicit flex item sizing (`flex-grow`, `flex-shrink`, or `flex-basis`) is active. */
export function hasFlexItemSizing(styles: ItemPlacementStyles): boolean {
  return (
    styles.flexGrow !== undefined ||
    styles.flexShrink !== undefined ||
    styles.flexBasis !== undefined
  );
}

/** Whether any active `otherStyles` declaration can change a layer's rendered dimensions. */
export function hasSizingOtherStyle(
  layer: Pick<Layer, "otherStyles" | "otherStylesDisabled">,
): boolean {
  const active = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled);

  if (active === undefined) return false;

  for (const property of Object.keys(active)) {
    if (responsiveOtherStyleProperties.has(property)) return true;
  }

  return false;
}

/** Whether any active margin declaration is present on the layer. */
export function hasMarginOtherStyle(
  layer: Pick<Layer, "otherStyles" | "otherStylesDisabled">,
): boolean {
  const active = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled);

  if (active === undefined) return false;

  for (const property of Object.keys(active)) {
    if (marginProperties.has(property)) return true;
  }

  return false;
}

/** CSS flex/grid visual order for a layer (defaults to `0`). */
export function itemOrder(layer: Pick<Layer, "otherStyles" | "otherStylesDisabled">): number {
  return layerItemStyles(layer).order ?? 0;
}

/** Numeric width/height ratio from a CSS `aspect-ratio` value (e.g. `"16 / 9"` -> `1.777...`). */
export function parseAspectRatioValue(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();

  if (trimmed.toLowerCase() === "auto") return undefined;
  const cleaned = trimmed.replace(/^auto\s+/i, "").replace(/\s+auto$/i, "");
  const parts = cleaned.split("/").map((part) => part.trim());

  if (parts.length === 1) {
    const ratio = Number(parts[0]);

    return Number.isFinite(ratio) && ratio > 0 ? ratio : undefined;
  }

  if (parts.length === 2) {
    const numerator = Number(parts[0]);
    const denominator = Number(parts[1]);

    return Number.isFinite(numerator) &&
      Number.isFinite(denominator) &&
      numerator > 0 &&
      denominator > 0
      ? numerator / denominator
      : undefined;
  }

  return undefined;
}

/** Combine a layer's rotation/flip CSS transform with an optional translation-only transform. */
export function mergeLayerTransformCss(
  layer: LayerTransform,
  extraTransform: string | undefined,
): string {
  const base = layerTransformCss(layer);

  if (extraTransform === undefined) return base;

  return base === "rotate(0deg)" ? extraTransform : base + " " + extraTransform;
}

/**
 * Split a CSS `transform` value into orthogonal rotation/flip fields and an optional safe
 * translation-only transform string. Returns `undefined` when any unsupported function
 * (such as non-unit `scale` or `skewX`) is present.
 */
export function splitTransformCss(
  raw: string,
):
  | { readonly orthogonal: ParsedLayerTransform; readonly translate: string | undefined }
  | undefined {
  const trimmed = raw.trim();

  if (trimmed === "" || trimmed.toLowerCase() === "none") {
    return {
      orthogonal: { rotation: 0, flipX: false, flipY: false },
      translate: undefined,
    };
  }

  const tokens = splitTopLevel(trimmed, " ");

  if (tokens === undefined || tokens.length === 0) return undefined;

  const orthogonalTokens: string[] = [];
  const translateTokens: string[] = [];

  for (const token of tokens) {
    if (/^translate(?:3d|x|y|z)?\(/i.test(token)) {
      if (!isValidTranslationTransform(token)) return undefined;
      translateTokens.push(token);
    } else {
      orthogonalTokens.push(token);
    }
  }

  const orthogonal =
    orthogonalTokens.length === 0
      ? { rotation: 0, flipX: false, flipY: false }
      : parseLayerTransformCss(orthogonalTokens.join(" "));

  if (orthogonal === undefined) return undefined;

  return {
    orthogonal,
    translate: translateTokens.length > 0 ? translateTokens.join(" ") : undefined,
  };
}

/** True when a margin value is a literal CSS zero (`0` or `0px`). */
export function isZeroCssLength(value: string): boolean {
  return /^[+-]?0(?:\.0+)?(?:px)?$/i.test(value.trim());
}

/** Shorthand property names expanded into canonical `otherStyles` longhands at boundaries. */
export const otherStyleShorthands: ReadonlyMap<string, readonly string[]> = new Map([
  ["margin", ["margin-top", "margin-right", "margin-bottom", "margin-left"]],
  ["margin-inline", ["margin-inline-start", "margin-inline-end"]],
  ["margin-block", ["margin-block-start", "margin-block-end"]],
  ["flex", ["flex-grow", "flex-shrink", "flex-basis"]],
]);

/** Whether a normalized property name is a supported `otherStyles` shorthand. */
export function isOtherStyleShorthand(property: string): boolean {
  return otherStyleShorthands.has(property);
}

function expandMarginBox(
  tokens: readonly string[],
  omitZeros: boolean,
): readonly (readonly [string, string])[] | undefined {
  let top: string;
  let right: string;
  let bottom: string;
  let left: string;

  if (tokens.length === 1 && tokens[0] !== undefined) {
    top = right = bottom = left = tokens[0];
  } else if (tokens.length === 2 && tokens[0] !== undefined && tokens[1] !== undefined) {
    top = bottom = tokens[0];
    right = left = tokens[1];
  } else if (
    tokens.length === 3 &&
    tokens[0] !== undefined &&
    tokens[1] !== undefined &&
    tokens[2] !== undefined
  ) {
    top = tokens[0];
    right = left = tokens[1];
    bottom = tokens[2];
  } else if (
    tokens.length === 4 &&
    tokens[0] !== undefined &&
    tokens[1] !== undefined &&
    tokens[2] !== undefined &&
    tokens[3] !== undefined
  ) {
    top = tokens[0];
    right = tokens[1];
    bottom = tokens[2];
    left = tokens[3];
  } else {
    return undefined;
  }

  const entries: readonly (readonly [string, string])[] = [
    ["margin-top", top],
    ["margin-right", right],
    ["margin-bottom", bottom],
    ["margin-left", left],
  ];

  if (!entries.every(([prop, val]) => isValidOtherStyle(prop, val))) return undefined;

  return omitZeros ? entries.filter(([, val]) => !isZeroCssLength(val)) : entries;
}

function expandLogicalMargin(
  axis: "inline" | "block",
  tokens: readonly string[],
  omitZeros: boolean,
): readonly (readonly [string, string])[] | undefined {
  if (tokens.length !== 1 && tokens.length !== 2) return undefined;
  const start = tokens[0];
  const end = tokens[1] ?? start;

  if (start === undefined || end === undefined) return undefined;

  const entries: readonly (readonly [string, string])[] = [
    [`margin-${axis}-start`, start],
    [`margin-${axis}-end`, end],
  ];

  if (!entries.every(([prop, val]) => isValidOtherStyle(prop, val))) return undefined;

  return omitZeros ? entries.filter(([, val]) => !isZeroCssLength(val)) : entries;
}

function isFlexFactor(token: string) {
  return isValidOtherStyle("flex-grow", token);
}

function isFlexBasis(token: string) {
  return isValidOtherStyle("flex-basis", token);
}

function expandFlexShorthand(rawText: string): readonly (readonly [string, string])[] | undefined {
  const lower = rawText.trim().toLowerCase();

  if (lower === "none") {
    return [
      ["flex-grow", "0"],
      ["flex-shrink", "0"],
      ["flex-basis", "auto"],
    ];
  }

  if (lower === "auto") {
    return [
      ["flex-grow", "1"],
      ["flex-shrink", "1"],
      ["flex-basis", "auto"],
    ];
  }

  if (lower === "initial") {
    return [
      ["flex-grow", "0"],
      ["flex-shrink", "1"],
      ["flex-basis", "auto"],
    ];
  }

  const tokens = splitTopLevel(rawText.trim(), " ");

  if (tokens === undefined || tokens.length === 0 || tokens.length > 3) return undefined;

  let grow = "1";
  let shrink = "1";
  let basis = "0%";

  if (tokens.length === 1 && tokens[0] !== undefined) {
    if (isFlexFactor(tokens[0])) {
      grow = tokens[0];
      shrink = "1";
      basis = "0%";
    } else if (isFlexBasis(tokens[0])) {
      grow = "1";
      shrink = "1";
      basis = tokens[0];
    } else {
      return undefined;
    }
  } else if (tokens.length === 2 && tokens[0] !== undefined && tokens[1] !== undefined) {
    if (!isFlexFactor(tokens[0])) return undefined;
    grow = tokens[0];

    if (isFlexFactor(tokens[1])) {
      shrink = tokens[1];
      basis = "0%";
    } else if (isFlexBasis(tokens[1])) {
      shrink = "1";
      basis = tokens[1];
    } else {
      return undefined;
    }
  } else if (
    tokens.length === 3 &&
    tokens[0] !== undefined &&
    tokens[1] !== undefined &&
    tokens[2] !== undefined
  ) {
    if (!isFlexFactor(tokens[0]) || !isFlexFactor(tokens[1]) || !isFlexBasis(tokens[2]))
      return undefined;
    grow = tokens[0];
    shrink = tokens[1];
    basis = tokens[2];
  } else {
    return undefined;
  }

  return [
    ["flex-grow", grow],
    ["flex-shrink", shrink],
    ["flex-basis", basis],
  ];
}

/**
 * Expand a supported shorthand (`margin`, `margin-inline`, `margin-block`, `flex`) into
 * validated canonical longhand declarations. Returns `undefined` for non-shorthands or invalid values.
 */
export function expandOtherStyleShorthand(
  rawProperty: string,
  rawValue: string | number,
  options: { readonly omitZeroMargins?: boolean } = {},
): readonly (readonly [string, string])[] | undefined {
  const property = normalizeOtherStyleProperty(rawProperty);

  if (property === undefined || !otherStyleShorthands.has(property)) return undefined;

  const rawText = Predicate.isNumber(rawValue)
    ? Number.isFinite(rawValue)
      ? String(Object.is(rawValue, -0) ? 0 : rawValue) + (property === "flex" ? "" : "px")
      : ""
    : rawValue.trim().replace(/\s+/g, " ");

  if (rawText === "") return undefined;

  if (property === "flex") return expandFlexShorthand(rawText);

  const tokens = splitTopLevel(rawText, " ");

  if (tokens === undefined || tokens.length === 0) return undefined;
  const omitZeros = options.omitZeroMargins === true;

  if (property === "margin") return expandMarginBox(tokens, omitZeros);

  if (property === "margin-inline") return expandLogicalMargin("inline", tokens, omitZeros);

  if (property === "margin-block") return expandLogicalMargin("block", tokens, omitZeros);

  return undefined;
}

function omitProperties(
  layer: Pick<Layer, "otherStyles" | "otherStylesDisabled">,
  drop: ReadonlySet<string>,
):
  | {
      readonly otherStyles?: OtherStyles;
      readonly otherStylesDisabled?: OtherStylesDisabled;
    }
  | undefined {
  if (layer.otherStyles === undefined) return undefined;
  let removed = false;
  const next: Record<string, string> = {};

  for (const [key, value] of Object.entries(layer.otherStyles)) {
    if (drop.has(key)) {
      removed = true;
      continue;
    }

    next[key] = value;
  }

  if (!removed) return undefined;
  const disabled = normalizeOtherStylesDisabled(next, layer.otherStylesDisabled);

  return {
    otherStyles: next,
    ...(layer.otherStylesDisabled !== undefined && {
      otherStylesDisabled: disabled ?? [],
    }),
  };
}

/** Remove flow-only item placement styles (`margin-*`, `flex-*`, `align-self`, `justify-self`, `order`). */
export function stripFlowItemStyles(layer: Pick<Layer, "otherStyles" | "otherStylesDisabled">) {
  return omitProperties(layer, flowOnlyProperties);
}

/**
 * Remove `otherStyles` properties that conflict with an explicit sizing mode change on `axis`
 * (for example clearing `flex-grow`/`flex-shrink`/`flex-basis` when switching the main axis to
 * Fixed, Hug, Fill, or Relative, or clearing `align-self` when setting cross-axis Fill).
 */
export function clearAxisItemStyles(
  layer: Pick<Layer, "otherStyles" | "otherStylesDisabled">,
  parentDirection: "row" | "column" | "grid" | "free" | undefined,
  axis: "width" | "height",
  mode: "fixed" | "hug" | "fill" | "relative",
) {
  if (layer.otherStyles === undefined) return undefined;
  const drop = new Set<string>();

  if (parentDirection === "row" || parentDirection === "column") {
    const main = parentDirection === "row" ? "width" : "height";

    if (axis === main) {
      for (const prop of flexSizingProperties) drop.add(prop);
    } else if (mode === "fill") {
      drop.add("align-self");
    }
  } else if (parentDirection === "grid" && mode === "fill") {
    drop.add(axis === "width" ? "justify-self" : "align-self");
  }

  if (drop.size === 0) return undefined;

  return omitProperties(layer, drop);
}

/** Parse one validated declaration or expand a supported shorthand into canonical pairs. */
export function parseOrExpandOtherStyle(
  rawProperty: string,
  rawValue: string | number,
  options: { readonly omitZeroMargins?: boolean } = {},
): readonly (readonly [string, string])[] | undefined {
  const expanded = expandOtherStyleShorthand(rawProperty, rawValue, options);

  if (expanded !== undefined) return expanded;

  const single = parseOtherStyleDeclaration(rawProperty, rawValue);

  return single === undefined ? undefined : [[single.property, single.value]];
}
