import { TextRun, validTextRuns } from "./rich-text.ts";
import { Color, toSrgbHex } from "./color.ts";
import { VectorPath } from "./path.ts";
import { GridTracks, GridPlacement, GridAutoTracks } from "./grid.ts";
import { Predicate, Schema, SchemaTransformation, Struct } from "effect";
import { LayerExports } from "./exports.ts";
import { LayerFilter, migrateLegacyBlur } from "./filters.ts";
import { OtherStyles, OtherStylesDisabled } from "./other-styles.ts";
import { Outline } from "./outline.ts";
import { isRasterDataUrl } from "./raster-data.ts";
import { ColorTokenId, tokenId } from "./token-ids.ts";
import { isShaderKind, shaderColorSlotValue, ShaderFill } from "./shaders.ts";
import { textWraps, verticalAligns } from "./text-layout.ts";
import { Typography, typographyOf } from "./typography.ts";

export { ColorTokenId };

export const PageId = Schema.NonEmptyString.pipe(Schema.brand("PageId"));

export type PageId = typeof PageId.Type;

export const LayerId = Schema.NonEmptyString.pipe(Schema.brand("LayerId"));

export type LayerId = typeof LayerId.Type;

const dimension = Schema.Finite.check(Schema.isGreaterThan(0));

const spacing = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * Lowest gap of a stack. A negative one draws children over each other. The bound is the one that
 * the number fields use. It is far past any layer, and keeps sums of gaps exact.
 */
export const lowestGap = -10_000;

const gapLength = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(lowestGap));

const sizingBounds = {
  min: Schema.NullOr(dimension),
  max: Schema.NullOr(dimension),
};

const validSizingBounds = Schema.makeFilter(
  ({ min, max }: { readonly min: number | null; readonly max: number | null }) =>
    min === null || max === null || min <= max,
);

const sizing = Schema.Union([
  Schema.Struct({
    mode: Schema.Literals(["fixed", "hug", "fill"]),
    ...sizingBounds,
  }).check(validSizingBounds),
  Schema.Struct({
    mode: Schema.Literal("relative"),
    percent: spacing,
    ...sizingBounds,
  }).check(validSizingBounds),
]);

/** Sizing rule for one axis of a layer, including optional min/max pixel limits. */
export type LayerSizing = typeof sizing.Type;

/** Supported sizing modes along one axis of a layer. */
export type SizingMode = LayerSizing["mode"];

const tokenName = Schema.NonEmptyString.check(Schema.makeFilter((name) => name === name.trim()));

export const ThemeModeId = tokenId
  .check(Schema.makeFilter((id) => id !== "base" && id !== "inherit"))
  .pipe(Schema.brand("ThemeModeId"));

export type ThemeModeId = typeof ThemeModeId.Type;

export const ThemeMode = Schema.Struct({
  id: ThemeModeId,
  name: tokenName.check(Schema.makeFilter((name) => !/^(base|inherit)$/i.test(name))),
});

export type ThemeMode = typeof ThemeMode.Type;

export type ModeValue<Value> = {
  readonly value: Value;
  readonly overrides?: readonly { readonly modeId: ThemeModeId; readonly value: Value }[];
};

export function tokenValue<Value>(
  token: ModeValue<Value>,
  modeId: ThemeModeId | null | undefined,
): Value {
  return token.overrides?.find((entry) => entry.modeId === modeId)?.value ?? token.value;
}

function values<S extends Schema.Top>(value: S) {
  return {
    value,
    overrides: Schema.optionalKey(Schema.Array(Schema.Struct({ modeId: ThemeModeId, value }))),
  };
}

/** File-scoped solid fill color token with a trimmed nonblank name and sRGB or Display P3 value. */
export const ColorToken = Schema.Struct({
  id: ColorTokenId,
  alias: Schema.optionalKey(ColorTokenId),
  name: tokenName,
  ...values(Color),
});

export type ColorToken = typeof ColorToken.Type;

export const TypographyTokenId = tokenId.pipe(Schema.brand("TypographyTokenId"));

export type TypographyTokenId = typeof TypographyTokenId.Type;

export const TypographyToken = Schema.Struct({
  id: TypographyTokenId,
  alias: Schema.optionalKey(TypographyTokenId),
  name: tokenName,
  ...values(Schema.Struct({ fontSize: dimension, typography: Typography })),
});

export type TypographyToken = typeof TypographyToken.Type;

export const sameTypeStyle = Schema.toEquivalence(TypographyToken.fields.value);

/** Branded identifier for a responsive breakpoint defined on an artboard. */
export const BreakpointId = Schema.NonEmptyString.check(
  Schema.makeFilter((id) => id === id.trim()),
).pipe(Schema.brand("BreakpointId"));

/** Branded string type identifying an artboard breakpoint. */
export type BreakpointId = typeof BreakpointId.Type;

/** Named responsive width variant attached to a top-level artboard frame. */
export const Breakpoint = Schema.Struct({
  id: BreakpointId,
  label: tokenName,
  width: dimension,
});

/** Validated responsive breakpoint definition for a top-level artboard. */
export type Breakpoint = typeof Breakpoint.Type;

const opacity = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

/** Furthest percentage a gradient stop or center can lie from its box. */
export const gradientReach = 1_000_000;

/** Stops and centers can lie outside the box, as when a gradient turns to the short side. */
const gradientPosition = Schema.Finite.check(
  Schema.isBetween({ minimum: -gradientReach, maximum: gradientReach }),
);

/** Explicit CSS color interpolation spaces stored on gradients. Omitted means legacy sRGB. */
export const gradientMixes = ["oklab", "oklch"] as const;

/** Color interpolation space for gradient fills. */
export type GradientMix = (typeof gradientMixes)[number];

const gradientMix = Schema.Literals(gradientMixes);

const radialRadius = Schema.Struct({
  x: spacing,
  y: spacing,
});

/** Explicit horizontal and vertical radial gradient radii as percentages of the layer box. */
export type RadialRadius = typeof radialRadius.Type;

const gradientStop = Schema.Struct({
  position: gradientPosition,
  color: Color,
  opacity,
  hint: Schema.optionalKey(gradientPosition),
  colorToken: Schema.optionalKey(ColorTokenId),
});

/** Single color stop on a gradient, with an optional transition hint before the next stop. */
export type GradientStop = typeof gradientStop.Type;

const gradientStops = Schema.Array(gradientStop).check(
  Schema.makeFilter((stops) => {
    if (stops.length < 2) return false;

    for (let index = 0; index < stops.length; index++) {
      const stop = stops[index];

      if (stop === undefined) return false;
      const previous = stops[index - 1];

      if (previous !== undefined && stop.position < previous.position) return false;

      if (stop.hint !== undefined) {
        const next = stops[index + 1];

        if (next === undefined || stop.hint < stop.position || stop.hint > next.position)
          return false;
      }
    }

    return true;
  }),
);

const radialBase = {
  kind: Schema.Literal("radial"),
  x: gradientPosition,
  y: gradientPosition,
  mix: Schema.optionalKey(gradientMix),
  stops: gradientStops,
};

// A radial gradient uses either legacy farthest-corner `contour` or explicit `radius`, never both.
const gradient = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("linear"),
    angle: Schema.Finite,
    mix: Schema.optionalKey(gradientMix),
    stops: gradientStops,
  }),
  Schema.Struct({
    ...radialBase,
    contour: Schema.Literals(["circle", "ellipse"]),
  }),
  Schema.Struct({
    ...radialBase,
    radius: radialRadius,
  }),
  Schema.Struct({
    kind: Schema.Literal("conic"),
    angle: Schema.Finite,
    x: gradientPosition,
    y: gradientPosition,
    mix: Schema.optionalKey(gradientMix),
    stops: gradientStops,
  }),
]);

const pixelCount = Schema.Int.check(Schema.isGreaterThan(0));

/** Only embedded raster data may reach CSS, downloaded markup or a shared style. */
const rasterSource = Schema.String.check(Schema.makeFilter(isRasterDataUrl));

/** The crop records the painted image rectangle relative to the visible layer. */
export const ImageFill = Schema.Struct({
  kind: Schema.Literal("image"),
  src: rasterSource,
  width: pixelCount,
  height: pixelCount,
  fit: Schema.Literals(["cover", "contain", "fill"]),
  crop: Schema.optionalKey(
    Schema.Struct({ x: Schema.Finite, y: Schema.Finite, width: dimension, height: dimension }),
  ),
});

/** Portable paint containing the original raster, intrinsic size and optional crop. */
export type ImageFill = typeof ImageFill.Type;

/** Union of all supported single-layer paint fills. */
export const Fill = Schema.Union([Color, gradient, ImageFill, ShaderFill]);

/** Single layer paint fill: solid color, gradient, embedded image, or procedural shader. */
export type Fill = typeof Fill.Type;

/** Narrow a layer fill to a procedural shader or texture fill. */
export function isShaderFill(fill: Fill): fill is ShaderFill {
  return !Predicate.isString(fill) && isShaderKind(fill.kind);
}

/** Supported layer and fill compositing blend modes, in inspector menu order. */
export const blendModes = [
  "normal",
  "darken",
  "multiply",
  "color-burn",
  "lighten",
  "screen",
  "plus-lighter",
  "color-dodge",
  "overlay",
  "soft-light",
  "hard-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;

/** Compositing blend mode shared by layer `mix-blend-mode` and per-fill `background-blend-mode`. */
export type BlendMode = (typeof blendModes)[number];

/** One independently visible paint in a front-to-back fill stack. */
export const FillPaint = Schema.Struct({
  fill: Fill,
  fillEnabled: Schema.Boolean,
  fillOpacity: opacity,
  fillBlendMode: Schema.optionalKey(Schema.Literals(blendModes)),
  fillToken: Schema.optionalKey(ColorTokenId),
});

/** A paint with explicit visibility and opacity, including the resolved defaults of older layers. */
export type FillPaint = typeof FillPaint.Type;

// Anchor other paints around the existing fill so moving a row never detaches a color token.
const fillStack = Schema.Struct({ above: Schema.Array(FillPaint), below: Schema.Array(FillPaint) });

export const NumberVariableId = tokenId.pipe(Schema.brand("NumberVariableId"));

export type NumberVariableId = typeof NumberVariableId.Type;

export const NumberVariable = Schema.Struct({
  id: NumberVariableId,
  alias: Schema.optionalKey(NumberVariableId),
  name: tokenName,
  // Only a gap can follow a negative value. See `canDrive`.
  ...values(gapLength),
});

export type NumberVariable = typeof NumberVariable.Type;

/** Branded identifier for typed Tailwind v4 design tokens (non-color kinds). */
export const ThemeTokenId = tokenId.pipe(Schema.brand("ThemeTokenId"));

export type ThemeTokenId = typeof ThemeTokenId.Type;

/** All typed design token kinds stored in `DesignFile.themeTokens` (Color stays in `colorTokens`). */
export const themeTokenKinds = [
  "opacity",
  "radius",
  "spacing",
  "container",
  "breakpoint",
  "fontFamily",
  "fontWeight",
  "fontSize",
  "lineHeight",
  "letterSpacing",
] as const;

export type ThemeTokenKind = (typeof themeTokenKinds)[number];

/** Numeric typed token kinds that a legacy untyped `NumberVariable` can be converted to. */
export const numericThemeTokenKinds = [
  "opacity",
  "radius",
  "spacing",
  "container",
  "breakpoint",
  "fontWeight",
  "fontSize",
] as const;

export type NumericThemeTokenKind = (typeof numericThemeTokenKinds)[number];

/** Tailwind v4 CSS custom property prefix (without leading `--` or trailing `-`) for each kind. */
export const themeTokenCssPrefix: Readonly<Record<ThemeTokenKind, string>> = {
  opacity: "opacity",
  radius: "radius",
  spacing: "spacing",
  container: "container",
  breakpoint: "breakpoint",
  fontFamily: "font",
  fontWeight: "font-weight",
  fontSize: "text",
  lineHeight: "leading",
  letterSpacing: "tracking",
};

/** Owning Effect Schema for each `ThemeTokenKind` value. */
export const themeTokenValueSchemas = {
  opacity: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  radius: spacing,
  spacing,
  container: dimension,
  breakpoint: dimension,
  fontFamily: Typography.fields.family,
  fontWeight: Typography.fields.weight,
  fontSize: dimension,
  lineHeight: Typography.fields.lineHeight,
  letterSpacing: Typography.fields.letterSpacing,
} as const;

function themeTokenVariant<const Kind extends ThemeTokenKind>(kind: Kind) {
  return Schema.Struct({
    id: ThemeTokenId,
    kind: Schema.Literal(kind),
    alias: Schema.optionalKey(ThemeTokenId),
    name: tokenName,
    ...values(themeTokenValueSchemas[kind]),
  });
}

/** Discriminated union of all 10 non-color Tailwind v4 design token kinds. */
export const ThemeToken = Schema.Union([
  themeTokenVariant("opacity"),
  themeTokenVariant("radius"),
  themeTokenVariant("spacing"),
  themeTokenVariant("container"),
  themeTokenVariant("breakpoint"),
  themeTokenVariant("fontFamily"),
  themeTokenVariant("fontWeight"),
  themeTokenVariant("fontSize"),
  themeTokenVariant("lineHeight"),
  themeTokenVariant("letterSpacing"),
]);

export type ThemeToken = typeof ThemeToken.Type;

export type ThemeTokenOf<Kind extends ThemeTokenKind> = Extract<
  ThemeToken,
  { readonly kind: Kind }
>;

export type ThemeTokenValue<Kind extends ThemeTokenKind> = ThemeTokenOf<Kind>["value"];

/** Resolve the active value of any `ThemeToken` for a given theme mode. */
export function themeTokenValue(
  token: ThemeToken,
  modeId: ThemeModeId | null | undefined,
): ThemeToken["value"] {
  const overrides:
    | readonly { readonly modeId: ThemeModeId; readonly value: ThemeToken["value"] }[]
    | undefined = token.overrides;

  return overrides?.find((entry) => entry.modeId === modeId)?.value ?? token.value;
}

/** Update shared metadata (`name`, `alias`) on a `ThemeToken` while preserving its variant type. */
export function mapThemeTokenMeta(
  token: ThemeToken,
  update: (base: {
    readonly id: ThemeTokenId;
    readonly name: string;
    readonly alias?: ThemeTokenId;
  }) => {
    readonly id: ThemeTokenId;
    readonly name: string;
    readonly alias?: ThemeTokenId;
  },
): ThemeToken {
  const common = update({
    id: token.id,
    name: token.name,
    ...(token.alias !== undefined && { alias: token.alias }),
  });

  switch (token.kind) {
    case "opacity":
      return {
        ...common,
        kind: "opacity",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
    case "radius":
      return {
        ...common,
        kind: "radius",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
    case "spacing":
      return {
        ...common,
        kind: "spacing",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
    case "container":
      return {
        ...common,
        kind: "container",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
    case "breakpoint":
      return {
        ...common,
        kind: "breakpoint",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
    case "fontWeight":
      return {
        ...common,
        kind: "fontWeight",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
    case "fontSize":
      return {
        ...common,
        kind: "fontSize",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
    case "fontFamily":
      return {
        ...common,
        kind: "fontFamily",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
    case "lineHeight":
      return {
        ...common,
        kind: "lineHeight",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
    case "letterSpacing":
      return {
        ...common,
        kind: "letterSpacing",
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
      };
  }

  return token satisfies never;
}

/** Remove one theme mode override from a `ThemeToken` while preserving its discriminated type. */
export function removeThemeTokenOverride(token: ThemeToken, modeId: ThemeModeId): ThemeToken {
  if (token.overrides === undefined) return token;

  switch (token.kind) {
    case "opacity": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }

    case "radius": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }

    case "spacing": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }

    case "container": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }

    case "breakpoint": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }

    case "fontWeight": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }

    case "fontSize": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }

    case "fontFamily": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }

    case "lineHeight": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }

    case "letterSpacing": {
      const overrides = token.overrides.filter((entry) => entry.modeId !== modeId);

      if (overrides.length === token.overrides.length) return token;

      return overrides.length > 0 ? { ...token, overrides } : Struct.omit(token, ["overrides"]);
    }
  }

  return token satisfies never;
}

/** Clear all mode overrides on a `ThemeToken` while preserving its discriminated type. */
export function clearThemeTokenOverrides(token: ThemeToken): ThemeToken {
  if (token.overrides === undefined) return token;

  switch (token.kind) {
    case "opacity":
      return Struct.omit(token, ["overrides"]);
    case "radius":
      return Struct.omit(token, ["overrides"]);
    case "spacing":
      return Struct.omit(token, ["overrides"]);
    case "container":
      return Struct.omit(token, ["overrides"]);
    case "breakpoint":
      return Struct.omit(token, ["overrides"]);
    case "fontWeight":
      return Struct.omit(token, ["overrides"]);
    case "fontSize":
      return Struct.omit(token, ["overrides"]);
    case "fontFamily":
      return Struct.omit(token, ["overrides"]);
    case "lineHeight":
      return Struct.omit(token, ["overrides"]);
    case "letterSpacing":
      return Struct.omit(token, ["overrides"]);
  }

  return token satisfies never;
}

/** Convert a 0–100 percentage token value to a 0–1 layer/fill opacity without float drift. */
export function opacityFromPercent(percent: number): number {
  return Math.round(percent * 10000) / 1000000;
}

/** Convert a 0–1 layer/fill opacity to a 0–100 percentage token value without float drift. */
export function percentFromOpacity(alpha: number): number {
  return Math.round(alpha * 1000000) / 10000;
}

const tokenLink = Schema.optionalKey(ThemeTokenId);

const tokenBindings = Schema.Struct({
  opacity: tokenLink,
  fillOpacity: tokenLink,
  radius: tokenLink,
  topLeft: tokenLink,
  topRight: tokenLink,
  bottomRight: tokenLink,
  bottomLeft: tokenLink,
  padding: tokenLink,
  gap: tokenLink,
  lineGap: tokenLink,
  width: tokenLink,
  minWidth: tokenLink,
  maxWidth: tokenLink,
  fontFamily: tokenLink,
  fontWeight: tokenLink,
  fontSize: tokenLink,
  lineHeight: tokenLink,
  letterSpacing: tokenLink,
});

export type TokenBindingProperty = keyof typeof tokenBindings.fields;

/** Typed tokens on one slot of a component instance. */
const SlotTokenBindings = tokenBindings.check(
  Schema.makeFilter((value) => Object.keys(value).length > 0),
);

/** Property of an instance slot that a typed token can drive. */
export type SlotTokenProperty = keyof typeof SlotTokenBindings.fields;

export const tokenBindingProperties: readonly TokenBindingProperty[] = Struct.keys(
  tokenBindings.fields,
);

export const textTokenBindingProperties = [
  "fontFamily",
  "fontWeight",
  "fontSize",
  "lineHeight",
  "letterSpacing",
] as const satisfies readonly TokenBindingProperty[];

export type TextTokenBindingProperty = (typeof textTokenBindingProperties)[number];

/** The typed `ThemeTokenKind` accepted by each bindable layer property. Breakpoint has none. */
export const tokenBindingKind = {
  opacity: "opacity",
  fillOpacity: "opacity",
  radius: "radius",
  topLeft: "radius",
  topRight: "radius",
  bottomRight: "radius",
  bottomLeft: "radius",
  padding: "spacing",
  gap: "spacing",
  lineGap: "spacing",
  width: "container",
  minWidth: "container",
  maxWidth: "container",
  fontFamily: "fontFamily",
  fontWeight: "fontWeight",
  fontSize: "fontSize",
  lineHeight: "lineHeight",
  letterSpacing: "letterSpacing",
} as const satisfies Record<TokenBindingProperty, Exclude<ThemeTokenKind, "breakpoint">>;

const link = Schema.optionalKey(NumberVariableId);

const numberBindings = Schema.Struct({
  gap: link,
  lineGap: link,
  padding: link,
  width: link,
  height: link,
  radius: link,
  topLeft: link,
  topRight: link,
  bottomRight: link,
  bottomLeft: link,
});

export type NumberProperty = keyof typeof numberBindings.fields;

/** Variable links that an instance can override. */
const SlotNumberBindings = numberBindings.check(
  Schema.makeFilter((value) => Object.keys(value).length > 0),
);

/** Pixel property of an instance slot that a variable can drive. */
export type SlotNumberProperty = keyof typeof SlotNumberBindings.fields;

export const numberProperties: readonly NumberProperty[] = Struct.keys(numberBindings.fields);

const corners = Schema.Struct({
  topLeft: spacing,
  topRight: spacing,
  bottomRight: spacing,
  bottomLeft: spacing,
});

const radius = Schema.Union([spacing, corners]);

const guideStyle = {
  visible: Schema.Boolean,
  color: Color,
  opacity,
};

const gridSize = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1));

/** Bound the number of tracks a single guide can project and snap to. */
export const maxGuideCount = 64;

const guideCount = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxGuideCount }));

const layoutGuide = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("grid"),
    size: gridSize,
    ...guideStyle,
  }),
  Schema.Struct({
    kind: Schema.Literals(["columns", "rows"]),
    count: guideCount,
    gap: spacing,
    margin: spacing,
    ...guideStyle,
  }),
]);

/** Visual grid, column, or row layout guide attached to a frame layer. */
export type LayoutGuide = typeof layoutGuide.Type;

/** Painting order for a text layer's stroke relative to its glyph fill. Omitted means below. */
const textStrokeOrders = ["below", "above"] as const;

/** Painting order for a text stroke (`below` writes `paint-order: stroke`, `above` omits it). */
export type TextStrokeOrder = (typeof textStrokeOrders)[number];

const stroke = Schema.Struct({
  width: spacing,
  color: Color,
  colorToken: Schema.optionalKey(ColorTokenId),
  opacity: Schema.optionalKey(opacity),
  enabled: Schema.optionalKey(Schema.Boolean),
  order: Schema.optionalKey(Schema.Literals(textStrokeOrders)),
});

/** Validated text stroke paint settings. */
export type TextStroke = typeof stroke.Type;

export const borderStyles = ["solid", "dashed", "dotted", "double"] as const;

const edge = Schema.Struct({
  width: spacing,
  color: Color,
  colorToken: Schema.optionalKey(ColorTokenId),
  opacity: Schema.optionalKey(opacity),
  style: Schema.optionalKey(Schema.Literals(borderStyles)),
  visible: Schema.optionalKey(Schema.Boolean),
});

export type BorderEdge = typeof edge.Type;

/** With independent sides the main stroke describes the top edge. Legacy uniform borders remain inside. */
const border = Schema.Struct({
  ...edge.fields,
  enabled: Schema.optionalKey(Schema.Boolean),
  placement: Schema.optionalKey(Schema.Literals(["inside", "center", "outside"])),
  sides: Schema.optionalKey(Schema.Struct({ right: edge, bottom: edge, left: edge })),
});

export type Border = typeof border.Type;

const shadow = Schema.Struct({
  inset: Schema.Boolean,
  visible: Schema.Boolean,
  x: Schema.Finite,
  y: Schema.Finite,
  blur: spacing,
  spread: Schema.Finite,
  color: Color,
  colorToken: Schema.optionalKey(ColorTokenId),
  opacity,
});

/** How a layer paints its outer shadows: around its box, or behind its visible pixels. */
const shadowTypes = ["box", "drop"] as const;

/** Absent fields mean normal wrapping, breaks inside long words and top alignment. */
const textLayout = {
  textWrap: Schema.optionalKey(Schema.Literals(textWraps)),
  keepWords: Schema.optionalKey(Schema.Boolean),
  verticalAlign: Schema.optionalKey(Schema.Literals(verticalAligns)),
};

const pin = Schema.Literals(["start", "center", "end", "stretch", "scale"]);

/** Free space before and after a layer, in percent of its parent's inner size. */
const shares = Schema.Struct({ start: Schema.Finite, end: Schema.Finite });

const pins = Schema.Struct({
  horizontal: pin,
  vertical: pin,
  /**
   * What each "scale" pin keeps. The pixel box is only the size it had when last saved. Older files
   * have no shares, so the box in its parent gives them.
   */
  shares: Schema.optionalKey(
    Schema.Struct({
      horizontal: Schema.optionalKey(shares),
      vertical: Schema.optionalKey(shares),
    }),
  ),
});

const packing = Schema.Literals([
  "start",
  "center",
  "end",
  "stretch",
  "space-between",
  "space-around",
  "space-evenly",
]);

const lineLayout = Schema.Struct({
  enabled: Schema.Boolean,
  gap: gapLength,
  align: packing,
});

/**
 * Explicit grid tracks and row spacing. The layout gap is column spacing. A grid draws a negative
 * gap as none, and keeps it for when it is a stack again.
 */
export const GridDefinition = Schema.Struct({
  columns: GridTracks,
  packColumns: Schema.optionalKey(packing),
  packRows: Schema.optionalKey(packing),
  autoColumns: Schema.optionalKey(GridAutoTracks),
  autoRows: Schema.optionalKey(GridAutoTracks),
  rows: GridTracks,
  rowGap: gapLength,
  autoFlow: Schema.Literals(["row", "column", "dense", "row dense", "column dense"]),
});

const basicAlign = Schema.Literals(["start", "center", "end"]);

const baselineAlign = Schema.Literals(["baseline", "last baseline"]);

const rowAlign = Schema.Literals(["start", "center", "end", "baseline", "last baseline"]);

const layoutFields = {
  wrap: Schema.optionalKey(lineLayout),
  gap: gapLength,
  padding: spacing,
  // With independent edges, padding is the top edge. Older layouts use it for all four.
  paddingSides: Schema.optionalKey(
    Schema.Struct({ right: spacing, bottom: spacing, left: spacing }),
  ),
  justify: Schema.Literals(["start", "center", "end", "space-between"]),
};

const dormantLayout = {
  ...layoutFields,
  align: basicAlign,
  baseline: Schema.optionalKey(baselineAlign),
  grid: Schema.optionalKey(GridDefinition),
};

const validDormantBaseline = Schema.makeFilter(
  ({ align, baseline }: { readonly align: string; readonly baseline?: string }) =>
    baseline === undefined || align === "start",
);

// Baseline alignment applies only where CSS has a block cross axis (flex rows and grids).
// Inactive track and baseline settings survive switching directions and back.
const layout = Schema.Union([
  Schema.Struct({
    ...layoutFields,
    direction: Schema.Literal("grid"),
    align: rowAlign,
    grid: GridDefinition,
  }),
  Schema.Struct({
    ...layoutFields,
    direction: Schema.Literal("row"),
    align: rowAlign,
    grid: Schema.optionalKey(GridDefinition),
  }),
  Schema.Struct({
    ...dormantLayout,
    direction: Schema.Literal("column"),
  }).check(validDormantBaseline),
  Schema.Struct({
    ...dormantLayout,
    direction: Schema.Literal("free"),
  }).check(validDormantBaseline),
]);

/** Identity shared by a main frame, its variants and all its instances. */
export const ComponentId = Schema.NonEmptyString.pipe(Schema.brand("ComponentId"));

/** File-scoped component identity. */
export type ComponentId = typeof ComponentId.Type;

/** Stable identity of one alternate frame within a set. */
export const VariantId = Schema.NonEmptyString.pipe(Schema.brand("VariantId"));

/** Renaming an option preserves this identity. */
export type VariantId = typeof VariantId.Type;

/** Stable property key independent of the display name. */
export const ComponentPropId = Schema.NonEmptyString.pipe(Schema.brand("ComponentPropId"));

/** Property identity within a component set. */
export type ComponentPropId = typeof ComponentPropId.Type;

const propertyFields = { id: ComponentPropId, name: tokenName };

const componentProperty = Schema.Union([
  Schema.Struct({ ...propertyFields, kind: Schema.Literal("variant"), defaultValue: tokenName }),
  Schema.Struct({ ...propertyFields, kind: Schema.Literals(["text", "boolean"]), slot: LayerId }),
]);

/** Exposed content and visibility read their defaults from the selected frame. */
export type ComponentProp = typeof componentProperty.Type;

function hasControlChar(value: string) {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;

    if (code < 32 || code === 127) return true;
  }

  return false;
}

/** React keeps these props for itself, so a component never receives them. */
const reactProps = new Set(["key", "ref", "dangerouslysetinnerhtml"]);

/** Every object has these, so code could not tell a filled slot from an empty one. */
const objectMembers = new Set(
  ["prototype", ...Object.getOwnPropertyNames(Object.prototype)].map((name) => name.toLowerCase()),
);

/** Whether a component in code can take a prop with this name. */
export function isUsablePropName(name: string): boolean {
  const lower = name.toLowerCase();

  return !reactProps.has(lower) && !objectMembers.has(lower);
}

/** Non-empty trimmed name of a content slot inside a component (e.g. "children", "header"). */
export const ContentSlotName = tokenName.check(
  Schema.makeFilter((value) => !hasControlChar(value) && isUsablePropName(value)),
);

/** Validated content slot name. */
export type ContentSlotName = typeof ContentSlotName.Type;

/** Validated code export association attached to a main component frame. */
export const ComponentLink = Schema.Struct({
  importPath: Schema.NonEmptyString.check(
    Schema.isMaxLength(256),
    Schema.makeFilter(
      (value) =>
        value === value.trim() &&
        !hasControlChar(value) &&
        !/[\s"'`\\<>]/.test(value) &&
        !/^(?:javascript|data):/i.test(value),
    ),
  ),
  exportName: Schema.NonEmptyString.check(
    Schema.isMaxLength(120),
    Schema.isPattern(/^[A-Z][A-Za-z0-9_$]*$/),
  ),
  isDefault: Schema.optionalKey(Schema.Boolean),
});

/** Code import binding for a main component frame. */
export type ComponentLink = typeof ComponentLink.Type;

const paddingOverride = Schema.Struct({
  padding: spacing,
  paddingSides: Schema.optionalKey(
    Schema.Struct({ right: spacing, bottom: spacing, left: spacing }),
  ),
});

/** Uniform or four-sided pixel padding override on an instance frame slot. */
export type PaddingOverride = typeof paddingOverride.Type;

/** Independent per-property layout overrides so editing one field never freezes the others. */
export const LayoutOverrides = Schema.Struct({
  direction: Schema.optionalKey(Schema.Literals(["free", "row", "column", "grid"])),
  padding: Schema.optionalKey(paddingOverride),
  gap: Schema.optionalKey(gapLength),
  align: Schema.optionalKey(rowAlign),
  justify: Schema.optionalKey(Schema.Literals(["start", "center", "end", "space-between"])),
  wrap: Schema.optionalKey(Schema.NullOr(lineLayout)),
  grid: Schema.optionalKey(Schema.NullOr(GridDefinition)),
}).check(Schema.makeFilter((value) => Object.keys(value).length > 0));

/** Per-property layout overrides stored for an instance frame slot. */
export type LayoutOverrides = typeof LayoutOverrides.Type;

/** Validated per-slot override record attached to a component instance root. */
export const SlotOverridesSchema = Schema.Struct({
  runs: Schema.optionalKey(Schema.Array(TextRun)),
  text: Schema.optionalKey(Schema.String),
  hidden: Schema.optionalKey(Schema.Boolean),
  opacity: Schema.optionalKey(opacity),
  width: Schema.optionalKey(dimension),
  height: Schema.optionalKey(dimension),
  widthSizing: Schema.optionalKey(sizing),
  heightSizing: Schema.optionalKey(sizing),
  /** How far a layer with an own size is from the place that its pins and the main component give it. */
  offsetX: Schema.optionalKey(Schema.Finite),
  offsetY: Schema.optionalKey(Schema.Finite),
  fill: Schema.optionalKey(
    Schema.Struct({
      fill: Fill,
      fillEnabled: Schema.optionalKey(Schema.Boolean),
      fillOpacity: Schema.optionalKey(opacity),
      fillBlendMode: Schema.optionalKey(Schema.Literals(blendModes)),
      fillStack: Schema.optionalKey(fillStack),
      fillToken: Schema.optionalKey(ColorTokenId),
    }),
  ),
  typography: Schema.optionalKey(
    Schema.Struct({
      fontSize: dimension,
      bold: Schema.Boolean,
      typography: Schema.optionalKey(Typography),
      typographyToken: Schema.optionalKey(TypographyTokenId),
      ...textLayout,
    }),
  ),
  exports: Schema.optionalKey(LayerExports),
  border: Schema.optionalKey(Schema.NullOr(border)),
  textStroke: Schema.optionalKey(Schema.NullOr(stroke)),
  radius: Schema.optionalKey(radius),
  outline: Schema.optionalKey(Schema.NullOr(Outline)),
  shadows: Schema.optionalKey(
    Schema.Struct({
      shadows: Schema.Array(shadow),
      shadowType: Schema.optionalKey(Schema.Literals(shadowTypes)),
    }),
  ),
  filters: Schema.optionalKey(Schema.Array(LayerFilter)),
  otherStyles: Schema.optionalKey(
    Schema.Struct({
      otherStyles: OtherStyles,
      otherStylesDisabled: Schema.optionalKey(OtherStylesDisabled),
    }).check(
      Schema.makeFilter(
        ({ otherStyles, otherStylesDisabled }) =>
          otherStylesDisabled === undefined ||
          otherStylesDisabled.every((key) => Object.hasOwn(otherStyles, key)),
      ),
    ),
  ),
  layout: Schema.optionalKey(LayoutOverrides),
  numberBindings: Schema.optionalKey(SlotNumberBindings),
  tokenBindings: Schema.optionalKey(SlotTokenBindings),
}).check(
  Schema.makeFilter(
    ({ text, runs }) => runs === undefined || (text !== undefined && validTextRuns(text, runs)),
  ),
);

/** Only explicit edits mask values inherited from a source slot. */
export type SlotOverrides = typeof SlotOverridesSchema.Type;

const layerFields = {
  componentId: Schema.optionalKey(ComponentId),
  componentProps: Schema.optionalKey(Schema.Array(componentProperty)),
  componentLink: Schema.optionalKey(ComponentLink),
  variantOf: Schema.optionalKey(ComponentId),
  variantId: Schema.optionalKey(VariantId),
  variantProps: Schema.optionalKey(Schema.Record(ComponentPropId, tokenName)),
  slotId: Schema.optionalKey(LayerId),
  contentSlot: Schema.optionalKey(ContentSlotName),
  contentSlotCleared: Schema.optionalKey(Schema.Literal(true)),
  instanceOf: Schema.optionalKey(ComponentId),
  sourceNodeId: Schema.optionalKey(LayerId),
  overrides: Schema.optionalKey(Schema.Record(LayerId, SlotOverridesSchema)),
  widthSizing: Schema.optionalKey(sizing),
  heightSizing: Schema.optionalKey(sizing),
  fillStack: Schema.optionalKey(fillStack),
  fillEnabled: Schema.optionalKey(Schema.Boolean),
  fillOpacity: Schema.optionalKey(opacity),
  fillBlendMode: Schema.optionalKey(Schema.Literals(blendModes)),
  fillToken: Schema.optionalKey(ColorTokenId),
  themeMode: Schema.optionalKey(Schema.NullOr(ThemeModeId)),
  numberBindings: Schema.optionalKey(numberBindings),
  tokenBindings: Schema.optionalKey(tokenBindings),
  border: Schema.optionalKey(border),
  outline: Schema.optionalKey(Outline),
  textStroke: Schema.optionalKey(stroke),
  shadows: Schema.optionalKey(Schema.Array(shadow)),
  shadowType: Schema.optionalKey(Schema.Literals(shadowTypes)),
  filters: Schema.optionalKey(Schema.Array(LayerFilter)),
  exports: Schema.optionalKey(LayerExports),
  otherStyles: Schema.optionalKey(OtherStyles),
  otherStylesDisabled: Schema.optionalKey(OtherStylesDisabled),
  blendMode: Schema.optionalKey(Schema.Literals(blendModes)),
  group: Schema.optionalKey(Schema.Literal(true)),
  pins: Schema.optionalKey(Schema.NullOr(pins)),
  layout: Schema.optionalKey(layout),
  gridCell: Schema.optionalKey(Schema.Struct({ column: GridPlacement, row: GridPlacement })),
  layoutGuides: Schema.optionalKey(Schema.Array(layoutGuide)),
  breakpoints: Schema.optionalKey(Schema.Array(Breakpoint)),
  activeBreakpoint: Schema.optionalKey(BreakpointId),
  overflow: Schema.optionalKey(Schema.Literals(["hidden", "visible", "scroll"])),
  id: LayerId,
  parent: Schema.NullOr(LayerId),
  path: Schema.optionalKey(VectorPath),
  kind: Schema.Literals(["Frame", "Rectangle", "Ellipse", "Text", "Path"]),
  name: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  width: dimension,
  height: dimension,
  rotation: Schema.Finite,
  flipX: Schema.optionalKey(Schema.Boolean),
  flipY: Schema.optionalKey(Schema.Boolean),
  fill: Fill,
  opacity,
  radius,
  // Ellipses use a scalar radius. Keep independent corners dormant until switched back.
  rectangleCorners: Schema.optionalKey(corners),
  text: Schema.String,
  runs: Schema.optionalKey(Schema.Array(TextRun)),
  typography: Schema.optionalKey(Typography),
  typographyToken: Schema.optionalKey(TypographyTokenId),
  ...textLayout,
  fontSize: dimension,
  bold: Schema.Boolean,
  hidden: Schema.Boolean,
  locked: Schema.Boolean,
};

/** Freeform layer coordinates are retained while a parent arranges its children in flow. */
export const Layer = Schema.Struct(layerFields).check(
  Schema.makeFilter(
    ({ kind, text, runs, otherStyles, otherStylesDisabled }) =>
      (runs === undefined || (kind === "Text" && validTextRuns(text, runs))) &&
      (otherStylesDisabled === undefined ||
        (otherStyles !== undefined &&
          otherStylesDisabled.every((key) => Object.hasOwn(otherStyles, key)))),
  ),
);

export type Layer = typeof Layer.Type;

const legacyLayer = Schema.Struct({
  ...layerFields,
  blur: Schema.optionalKey(spacing),
  backdropBlur: Schema.optionalKey(spacing),
}).check(
  Schema.makeFilter(
    ({ kind, text, runs, filters, blur, backdropBlur, otherStyles, otherStylesDisabled }) =>
      (runs === undefined || (kind === "Text" && validTextRuns(text, runs))) &&
      (filters === undefined || (blur === undefined && backdropBlur === undefined)) &&
      (otherStylesDisabled === undefined ||
        (otherStyles !== undefined &&
          otherStylesDisabled.every((key) => Object.hasOwn(otherStyles, key)))),
  ),
);

/** Boundary codec that migrates legacy `blur`/`backdropBlur` fields into `filters` on decode. */
export const MigratedLayer = legacyLayer.pipe(
  Schema.decodeTo(
    Schema.toType(Layer),
    SchemaTransformation.transform({
      decode: (input): Layer => {
        const { blur, backdropBlur, ...rest } = input;

        if (blur === undefined && backdropBlur === undefined) return rest;
        const migrated = migrateLegacyBlur(blur, backdropBlur);

        return migrated === undefined ? rest : { ...rest, filters: migrated };
      },
      encode: (layer) => layer,
    }),
  ),
);

const links = [
  "componentId",
  "componentProps",
  "componentLink",
  "instanceOf",
  "sourceNodeId",
  "overrides",
  "variantId",
  "variantOf",
  "variantProps",
  "slotId",
  "contentSlot",
  "contentSlotCleared",
] as const;

/** Strip component ownership while preserving all resolved visual fields. */
export function ordinaryLayer(layer: Layer): Layer {
  return Struct.omit(layer, links);
}

/** Frames inherit from their parent. Explicit null opts out of any enclosing mode. */
export function layerModes(
  layers: readonly Layer[],
  documentMode?: ThemeModeId,
  available?: ReadonlySet<ThemeModeId>,
) {
  const modes = new Map<LayerId, ThemeModeId | null>();

  for (const layer of layers) {
    const inherited = layer.parent === null ? documentMode : modes.get(layer.parent);
    const override = layer.themeMode;
    const missing = override != null && available !== undefined && !available.has(override);
    modes.set(layer.id, override === undefined || missing ? (inherited ?? null) : override);
  }

  return modes;
}

export function validFillToken(
  layer: Layer,
  tokens: ReadonlyMap<ColorTokenId, ColorToken>,
  mode: ThemeModeId | null,
) {
  if (layer.fillToken === undefined) return true;
  const token = tokens.get(layer.fillToken);

  return (
    layer.group !== true &&
    Predicate.isString(layer.fill) &&
    token !== undefined &&
    tokenValue(token, mode).toLowerCase() === layer.fill.toLowerCase()
  );
}

function validShaderTokensOnFill(
  fill: Fill,
  tokens: ReadonlyMap<ColorTokenId, ColorToken>,
  mode: ThemeModeId | null,
): boolean {
  if (!isShaderFill(fill) || fill.colorTokens === undefined) return true;

  for (const [slot, id] of Object.entries(fill.colorTokens)) {
    const token = tokens.get(id);
    const current = shaderColorSlotValue(fill, slot);

    if (token === undefined || current === undefined) return false;

    if (toSrgbHex(tokenValue(token, mode)).toLowerCase() !== current.slice(0, 7).toLowerCase())
      return false;
  }

  return true;
}

/** Validate any color token bindings inside a layer's shader fills. */
export function validShaderColorTokens(
  layer: Layer,
  tokens: ReadonlyMap<ColorTokenId, ColorToken>,
  mode: ThemeModeId | null,
): boolean {
  if (layer.group === true) return true;

  if (!validShaderTokensOnFill(layer.fill, tokens, mode)) return false;

  if (layer.fillStack !== undefined) {
    for (const row of [...layer.fillStack.above, ...layer.fillStack.below]) {
      if (!validShaderTokensOnFill(row.fill, tokens, mode)) return false;
    }
  }

  return true;
}

/** A variable owns only an active property with a concrete pixel value. */
export function numberValue(layer: Layer, property: NumberProperty): number | undefined {
  if (layer.group === true) return undefined;
  const flow = layer.layout?.direction === "free" ? undefined : layer.layout;

  switch (property) {
    case "gap":
    case "padding":
      return flow?.[property];
    case "lineGap":
      if (flow?.direction === "grid") return flow.grid.rowGap;

      return flow?.wrap?.enabled === true ? flow.wrap.gap : undefined;
    case "width":
    case "height":
      if (layer.pins?.[property === "width" ? "horizontal" : "vertical"] === "scale")
        return undefined;

      return (layer[property === "width" ? "widthSizing" : "heightSizing"]?.mode ?? "fixed") ===
        "fixed"
        ? layer[property]
        : undefined;
    case "topLeft":
    case "topRight":
    case "bottomLeft":
    case "bottomRight":
      return Predicate.isNumber(layer.radius) ? undefined : layer.radius[property];
    case "radius":
      return (layer.kind === "Frame" || layer.kind === "Rectangle") &&
        Predicate.isNumber(layer.radius)
        ? layer.radius
        : undefined;
  }

  return property satisfies never;
}

export function validNumberBinding(
  layer: Layer,
  property: NumberProperty,
  variables: ReadonlyMap<NumberVariableId, NumberVariable>,
  mode: ThemeModeId | null,
) {
  const id = layer.numberBindings?.[property];

  if (id === undefined) return true;
  const variable = variables.get(id);

  if (!variable) return false;

  if (!canDrive(variable, property)) return false;

  return numberValue(layer, property) === tokenValue(variable, mode);
}

/**
 * Whether every value of a variable fits a property. A size is above zero, and only a gap can be
 * below it.
 */
export function canDrive(variable: NumberVariable, property: NumberProperty): boolean {
  if (property === "gap" || property === "lineGap") return true;
  const sizes = property === "width" || property === "height";
  const fits = (value: number) => (sizes ? value > 0 : value >= 0);

  return fits(variable.value) && (variable.overrides ?? []).every(({ value }) => fits(value));
}

/** Read the current layer value corresponding to a typed token binding property, if active. */
export function tokenBindingValue(
  layer: Layer,
  property: TokenBindingProperty,
): ThemeToken["value"] | undefined {
  switch (property) {
    case "opacity":
      return percentFromOpacity(layer.opacity);
    case "fillOpacity":
      return layer.group === true ? undefined : percentFromOpacity(layer.fillOpacity ?? 1);
    case "radius":
    case "topLeft":
    case "topRight":
    case "bottomRight":
    case "bottomLeft":
    case "padding":
    case "gap":
    case "lineGap":
    case "width":
      return numberValue(layer, property);
    case "minWidth":
      return layer.group === true ? undefined : (layer.widthSizing?.min ?? undefined);
    case "maxWidth":
      return layer.group === true ? undefined : (layer.widthSizing?.max ?? undefined);
    case "fontFamily":
      return layer.kind === "Text" ? typographyOf(layer).family : undefined;
    case "fontWeight":
      return layer.kind === "Text" ? typographyOf(layer).weight : undefined;
    case "fontSize":
      return layer.kind === "Text" ? layer.fontSize : undefined;
    case "lineHeight":
      return layer.kind === "Text" ? typographyOf(layer).lineHeight : undefined;
    case "letterSpacing":
      return layer.kind === "Text" ? typographyOf(layer).letterSpacing : undefined;
  }

  return property satisfies never;
}

/** Whether a layer can bind or detach a typed token on `property` (min/max width may start null). */
export function canBindTokenProperty(layer: Layer, property: TokenBindingProperty): boolean {
  if (property === "minWidth" || property === "maxWidth") return layer.group !== true;

  return tokenBindingValue(layer, property) !== undefined;
}

/** A number variable or a type style on the same property wins over a typed token. */
export function hasOlderLink(layer: Layer, property: TokenBindingProperty): boolean {
  return (
    numberProperties.some((key) => key === property && layer.numberBindings?.[key] !== undefined) ||
    (layer.typographyToken !== undefined &&
      textTokenBindingProperties.some((key) => key === property))
  );
}

/** Validate that a single typed token binding on `layer` points to a matching token and value. */
export function validTokenBinding(
  layer: Layer,
  property: TokenBindingProperty,
  tokens: ReadonlyMap<ThemeTokenId, ThemeToken>,
  mode: ThemeModeId | null,
): boolean {
  const id = layer.tokenBindings?.[property];

  if (id === undefined) return true;
  const token = tokens.get(id);

  if (!token || token.kind !== tokenBindingKind[property]) return false;

  if (hasOlderLink(layer, property)) return false;

  const current = tokenBindingValue(layer, property);
  const expected = themeTokenValue(token, mode);

  if (property === "opacity" || property === "fillOpacity") {
    return (
      Predicate.isNumber(current) &&
      Predicate.isNumber(expected) &&
      opacityFromPercent(current) === opacityFromPercent(expected)
    );
  }

  return current === expected;
}

export function typeStyleOf(layer: Layer): TypographyToken["value"] {
  return { fontSize: layer.fontSize, typography: typographyOf(layer) };
}

export function validTypographyToken(
  layer: Layer,
  tokens: ReadonlyMap<TypographyTokenId, TypographyToken>,
  mode: ThemeModeId | null,
) {
  if (layer.typographyToken === undefined) return true;
  const token = tokens.get(layer.typographyToken);

  return (
    layer.kind === "Text" &&
    token !== undefined &&
    sameTypeStyle(typeStyleOf(layer), tokenValue(token, mode))
  );
}

/** Everything in a sheet except its layers. */
export const sheetHeader = Schema.Struct({ version: Schema.Literal(1), name: Schema.String });

const sheet = Schema.Struct({ ...sheetHeader.fields, layers: Schema.Array(Layer) });

export type Sheet = typeof sheet.Type;

/** Only the highest selected editable layer in each branch receives a command. */
export function editableRoots(nodes: readonly Layer[], selected: ReadonlySet<LayerId>) {
  const blocked = new Set<LayerId>();
  const result: Layer[] = [];

  for (const layer of nodes) {
    if (layer.hidden || layer.locked || (layer.parent !== null && blocked.has(layer.parent))) {
      blocked.add(layer.id);
      continue;
    }

    if (selected.has(layer.id)) {
      blocked.add(layer.id);
      result.push(layer);
    }
  }

  return result;
}

/** Validates breakpoint ownership, uniqueness, and active membership on a single layer. */
export function validLayerBreakpoints(layer: Layer): boolean {
  if (layer.breakpoints === undefined && layer.activeBreakpoint === undefined) return true;

  if (layer.parent !== null || layer.kind !== "Frame" || layer.group === true) return false;

  if (layer.breakpoints === undefined) return false;

  const ids = new Set<BreakpointId>();
  const labels = new Set<string>();

  for (const breakpoint of layer.breakpoints) {
    const normalized = breakpoint.label.toLowerCase();

    if (ids.has(breakpoint.id) || labels.has(normalized)) return false;
    ids.add(breakpoint.id);
    labels.add(normalized);
  }

  return layer.activeBreakpoint === undefined || ids.has(layer.activeBreakpoint);
}

/** Lists of layers that hold together. Saving an edit checks the same list again. */
const validTrees = new WeakSet<readonly Layer[]>();

export function validTree({ layers }: Pick<Sheet, "layers">): boolean {
  if (validTrees.has(layers)) return true;
  const valid = checkTree(layers);

  if (valid) validTrees.add(layers);

  return valid;
}

function checkTree(layers: readonly Layer[]): boolean {
  const frames = new Set<LayerId>();
  const ids = new Set<LayerId>();

  for (const layer of layers) {
    if (ids.has(layer.id) || (layer.parent !== null && !frames.has(layer.parent))) return false;

    if (!validLayerBreakpoints(layer)) return false;

    const roles = [layer.componentId, layer.variantOf, layer.instanceOf].filter(
      (id) => id !== undefined,
    );

    if (
      roles.length > 1 ||
      (roles.length > 0 &&
        (layer.kind !== "Frame" || layer.group === true || layer.sourceNodeId !== undefined)) ||
      (layer.variantOf === undefined) !== (layer.variantId === undefined) ||
      (layer.variantProps !== undefined &&
        layer.variantOf === undefined &&
        layer.instanceOf === undefined) ||
      (layer.overrides !== undefined && layer.instanceOf === undefined) ||
      (layer.componentProps !== undefined && layer.componentId === undefined) ||
      (layer.componentLink !== undefined && layer.componentId === undefined) ||
      (layer.contentSlot !== undefined &&
        (layer.kind !== "Frame" ||
          layer.group === true ||
          layer.parent === null ||
          roles.length > 0)) ||
      (layer.contentSlotCleared !== undefined &&
        (layer.contentSlot === undefined || layer.sourceNodeId === undefined))
    )
      return false;

    if ((layer.kind === "Path") !== (layer.path !== undefined)) return false;

    if (layer.themeMode !== undefined && (layer.kind !== "Frame" || layer.group === true))
      return false;

    if (layer.parent === null && layer.pins != null) return false;

    if (
      layer.parent === null &&
      (layer.widthSizing?.mode === "relative" || layer.heightSizing?.mode === "relative")
    )
      return false;

    if (
      layer.kind !== "Text" &&
      (layer.typographyToken !== undefined ||
        layer.typography !== undefined ||
        layer.textStroke !== undefined ||
        layer.textWrap !== undefined ||
        layer.keepWords !== undefined ||
        layer.verticalAlign !== undefined ||
        textTokenBindingProperties.some((prop) => layer.tokenBindings?.[prop] !== undefined))
    )
      return false;

    if (
      layer.group === true &&
      (!Predicate.isString(layer.fill) ||
        layer.fillToken !== undefined ||
        layer.fillBlendMode !== undefined ||
        layer.fillStack !== undefined ||
        tokenBindingProperties.some(
          (prop) => prop !== "opacity" && layer.tokenBindings?.[prop] !== undefined,
        ))
    )
      return false;

    if (
      layer.group === true &&
      ((layer.shadows !== undefined && layer.shadows.length > 0) || layer.shadowType !== undefined)
    )
      return false;

    if (
      !Predicate.isNumber(layer.radius) &&
      (layer.group === true || (layer.kind !== "Frame" && layer.kind !== "Rectangle"))
    )
      return false;
    ids.add(layer.id);

    if (layer.kind === "Frame") frames.add(layer.id);
    else if (
      layer.layout !== undefined ||
      layer.layoutGuides !== undefined ||
      layer.overflow !== undefined ||
      layer.group !== undefined
    )
      return false;
  }

  return true;
}

export const documentSchema = sheet.check(Schema.makeFilter((value) => validTree(value)));

const storedSheet = Schema.Struct({
  version: Schema.Literal(1),
  name: Schema.String,
  layers: Schema.Array(MigratedLayer),
});

/** Boundary schema for reading v1 sheets that may contain legacy `blur`/`backdropBlur` fields. */
export const storedDocumentSchema = storedSheet.check(
  Schema.makeFilter((value) => validTree(value)),
);
