import { Option, Schema } from "effect";
import { Color } from "./color.ts";
import { ColorTokenId } from "./token-ids.ts";

/** Both the editor and the file decoder accept the same decimal syntax. */
export function isTypeMetric(field: "lineHeight" | "letterSpacing", value: string) {
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:px|%)?$/.test(value)) return false;
  const number = Number.parseFloat(value);

  return Number.isFinite(number) && (field === "letterSpacing" || number > 0);
}

/** Automatic line height in CSS: 1.2 times the font size, rounded up to an even pixel. */
export const automaticLineHeightCss = "round(up, 1.2em, 2px)";

/** The same height in pixels for a font size. */
export function automaticLineHeight(fontSize: number): number {
  // Floating point can leave a whole number a hair too high.
  return Math.ceil(Number((fontSize * 0.6).toFixed(6))) * 2;
}

/** Line heights are positive numbers, pixels, percentages or `auto`. */
export function isLineHeight(value: string): boolean {
  return value === "auto" || isTypeMetric("lineHeight", value);
}

/** Resolve a saved line height to a multiple of the font size. */
export function lineHeightFactor(lineHeight: string, fontSize: number): number {
  if (lineHeight === "auto") return automaticLineHeight(fontSize) / fontSize;
  const amount = Number.parseFloat(lineHeight);

  if (lineHeight.endsWith("%")) return amount / 100;

  return lineHeight.endsWith("px") ? amount / fontSize : amount;
}

/** Canonical family names stored in layers and typography tokens. */
export const webFontFamilies = [
  "Inter Variable",
  "Source Serif 4 Variable",
  "JetBrains Mono Variable",
  "Paper Mono",
] as const;

/** CSS families resolved by the host without a bundled face. */
export const genericFontFamilies = ["system-ui", "serif", "sans-serif", "monospace"] as const;

/** Portable font references carry the installed family name, never a machine path or font bytes. */
export const LocalFamily = Schema.String.check(
  Schema.isPattern(/^local:[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()+-]{0,159}$/u),
).pipe(Schema.brand("LocalFamily"));

/** Portable Google Fonts references store only the validated family name, never a URL. */
export const GoogleFamily = Schema.String.check(
  Schema.isPattern(/^google:(?:[A-Za-z0-9]|[A-Za-z0-9][A-Za-z0-9 -]{0,118}[A-Za-z0-9])$/),
).pipe(Schema.brand("GoogleFamily"));

export type GoogleFamily = typeof GoogleFamily.Type;

const checkGoogleFamily = Schema.is(GoogleFamily);

const decodeGoogleFamily = Schema.decodeOption(GoogleFamily);

/** True when a family reference is a validated `google:<Family>` reference. */
export function isGoogleFamily(family: string): family is GoogleFamily {
  return checkGoogleFamily(family);
}

/** Extract the bare family name from a validated `google:<Family>` reference. */
export function googleFamilyName(family: GoogleFamily): string {
  return family.slice(7);
}

/** Construct a validated `GoogleFamily` from a bare family name or `google:` reference. */
export function googleFamilyOf(name: string): GoogleFamily | undefined {
  const trimmed = name.trim();
  const candidate = trimmed.startsWith("google:") ? trimmed : "google:" + trimmed;

  return Option.getOrUndefined(decodeGoogleFamily(candidate));
}

const openTypeTagPattern = /^(?=.{4}$)[A-Za-z0-9]{1,4} *$/;

/** Branded four-character OpenType variation axis tag (e.g. `wdth`, `opsz`, `GRAD`). */
export const FontAxisTag = Schema.String.check(Schema.isPattern(openTypeTagPattern)).pipe(
  Schema.brand("FontAxisTag"),
);

export type FontAxisTag = typeof FontAxisTag.Type;

/** Branded four-character OpenType layout feature tag (e.g. `liga`, `smcp`, `tnum`, `ss01`). */
export const FontFeatureTag = Schema.String.check(Schema.isPattern(openTypeTagPattern)).pipe(
  Schema.brand("FontFeatureTag"),
);

export type FontFeatureTag = typeof FontFeatureTag.Type;

/** Bounds for variable font axis coordinates stored on a layer or typography token. */
export const fontAxisBounds = { min: -10000, max: 10000, maxCount: 32 } as const;

/** Bounds for OpenType feature settings (`0` off, `1` on, or alternate index up to `99`). */
export const fontFeatureBounds = { min: 0, max: 99, maxCount: 64 } as const;

const FontAxisValue = Schema.Finite.check(
  Schema.isBetween({ minimum: fontAxisBounds.min, maximum: fontAxisBounds.max }),
);

const FontFeatureValue = Schema.Int.check(
  Schema.isBetween({ minimum: fontFeatureBounds.min, maximum: fontFeatureBounds.max }),
);

const isAxisTag = Schema.is(FontAxisTag);

const isFeatureTag = Schema.is(FontFeatureTag);

const FontAxisRecord = Schema.Record(FontAxisTag, FontAxisValue);

const FontFeatureRecord = Schema.Record(FontFeatureTag, FontFeatureValue);

/** Variable font axis overrides keyed by branded four-character OpenType axis tag. */
export const FontAxes = Schema.Record(Schema.String, FontAxisValue)
  .check(
    Schema.makeFilter((record) => {
      const keys = Object.keys(record);

      return keys.length <= fontAxisBounds.maxCount && keys.every(isAxisTag);
    }),
  )
  .pipe(Schema.decodeTo(FontAxisRecord));

export type FontAxes = typeof FontAxes.Type;

/** OpenType layout feature overrides keyed by branded four-character feature tag. */
export const FontFeatures = Schema.Record(Schema.String, FontFeatureValue)
  .check(
    Schema.makeFilter((record) => {
      const keys = Object.keys(record);

      return keys.length <= fontFeatureBounds.maxCount && keys.every(isFeatureTag);
    }),
  )
  .pipe(Schema.decodeTo(FontFeatureRecord));

export type FontFeatures = typeof FontFeatures.Type;

/** Supported CSS `text-decoration-style` variants for the Underline panel. */
export const underlineStyles = ["solid", "double", "dotted", "dashed", "wavy"] as const;

/** Bounds for underline thickness and offset in CSS pixels. */
export const underlineBounds = {
  thicknessMin: 0.5,
  thicknessMax: 100,
  offsetMin: -100,
  offsetMax: 100,
} as const;

const underlineOpacity = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

/** Optional underline styling properties rendered alongside `decoration: "underline"`. */
export const TextUnderline = Schema.Struct({
  color: Schema.optionalKey(Color),
  colorToken: Schema.optionalKey(ColorTokenId),
  opacity: Schema.optionalKey(underlineOpacity),
  enabled: Schema.optionalKey(Schema.Boolean),
  colorEnabled: Schema.optionalKey(Schema.Boolean),
  thickness: Schema.optionalKey(
    Schema.Finite.check(
      Schema.isBetween({
        minimum: underlineBounds.thicknessMin,
        maximum: underlineBounds.thicknessMax,
      }),
    ),
  ),
  offset: Schema.optionalKey(
    Schema.Finite.check(
      Schema.isBetween({
        minimum: underlineBounds.offsetMin,
        maximum: underlineBounds.offsetMax,
      }),
    ),
  ),
  style: Schema.optionalKey(Schema.Literals(underlineStyles)),
}).check(
  Schema.makeFilter(({ color, colorToken }) => colorToken === undefined || color !== undefined),
);

export type TextUnderline = typeof TextUnderline.Type;

/** True when the layer's underline decoration is active and not switched off. */
export function isUnderlineVisible(style: {
  readonly decoration: Typography["decoration"];
  readonly underline?: TextUnderline;
}): boolean {
  return style.decoration === "underline" && style.underline?.enabled !== false;
}

/** The decoration that is drawn: a switched-off underline draws none. */
export function visibleDecoration(style: {
  readonly decoration: Typography["decoration"];
  readonly underline?: TextUnderline;
}): Typography["decoration"] {
  return style.decoration === "underline" && !isUnderlineVisible(style) ? "none" : style.decoration;
}

/** Resolve the visible custom underline paint, or undefined when auto or hidden. */
export function visibleUnderlinePaint(
  underline: TextUnderline | undefined,
): { readonly color: Color; readonly opacity: number } | undefined {
  if (underline?.color === undefined || underline.colorEnabled === false) return undefined;

  return { color: underline.color, opacity: underline.opacity ?? 1 };
}

export const Typography = Schema.Struct({
  family: Schema.Union([
    Schema.Literals([...webFontFamilies, ...genericFontFamilies]),
    LocalFamily,
    GoogleFamily,
  ]),
  weight: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
  italic: Schema.optionalKey(Schema.Boolean),
  lineHeight: Schema.String.check(Schema.makeFilter(isLineHeight)),
  letterSpacing: Schema.String.check(
    Schema.makeFilter((value) => isTypeMetric("letterSpacing", value)),
  ),
  align: Schema.Literals(["left", "center", "right", "justify"]),
  transform: Schema.Literals(["none", "uppercase", "lowercase", "capitalize"]),
  decoration: Schema.Literals(["none", "underline", "line-through"]),
  overflow: Schema.Literals(["visible", "clip", "ellipsis", "clamp"]),
  lines: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
  opticalSizing: Schema.optionalKey(Schema.Literals(["auto", "none"])),
  axes: Schema.optionalKey(FontAxes),
  features: Schema.optionalKey(FontFeatures),
  underline: Schema.optionalKey(TextUnderline),
});

export type Typography = typeof Typography.Type;

/** Existing documents used Inter, unitless leading and tracking of -0.04em. */
export function typographyOf(layer: {
  readonly typography?: Typography;
  readonly bold: boolean;
}): Typography {
  return (
    layer.typography ?? {
      family: "Inter Variable",
      weight: layer.bold ? 800 : 400,
      lineHeight: "1.1",
      letterSpacing: "-4%",
      align: "left",
      transform: "none",
      decoration: "none",
      overflow: "visible",
      lines: 2,
    }
  );
}

/** Bundled CSS family names, also used to index the lazy export modules. */
export type WebFamily = (typeof webFontFamilies)[number];

type BundledFont = {
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly stack: string;
  readonly variable: boolean;
  readonly weights?: readonly number[];
};

/** Weight ranges and faces match the stylesheets shipped by Fontsource. */
export const webFonts = {
  "Inter Variable": {
    label: "Inter",
    min: 100,
    max: 900,
    stack: "Inter Variable",
    variable: true,
  },
  "Source Serif 4 Variable": {
    label: "Source Serif 4",
    min: 200,
    max: 900,
    stack: '"Source Serif 4 Variable", serif',
    variable: true,
  },
  "JetBrains Mono Variable": {
    label: "JetBrains Mono",
    min: 100,
    max: 800,
    stack: '"JetBrains Mono Variable", monospace',
    variable: true,
  },
  "Paper Mono": {
    label: "Paper Mono",
    min: 100,
    max: 800,
    stack: '"Paper Mono", monospace',
    variable: false,
    weights: [100, 200, 300, 400, 500, 600, 700, 800] as const,
  },
} satisfies Record<WebFamily, BundledFont>;

/** Match a desired CSS weight to an available static weight per CSS Fonts Level 4 §5.2. */
export function matchFontWeight(
  desired: number,
  available: readonly [number, ...number[]],
): number {
  const sorted = available.toSorted((a, b) => a - b);
  const fallback = sorted[0] ?? available[0];

  if (sorted.includes(desired)) return desired;

  if (desired >= 400 && desired <= 500) {
    const between = sorted.find((w) => w >= desired && w <= 500);

    if (between !== undefined) return between;
    const below = sorted.findLast((w) => w < desired);

    if (below !== undefined) return below;

    return sorted.find((w) => w > 500) ?? fallback;
  }

  if (desired < 400) {
    return sorted.findLast((w) => w <= desired) ?? sorted.find((w) => w > desired) ?? fallback;
  }

  return sorted.find((w) => w >= desired) ?? sorted.findLast((w) => w < desired) ?? fallback;
}

/** Resolve an unquoted CSS name or picker label to the saved family. */
export function webFontFor(name: string) {
  const key = name.trim().toLowerCase();

  return webFontFamilies.find(
    (family) => family.toLowerCase() === key || webFonts[family].label.toLowerCase() === key,
  );
}

const isLocalFamily = Schema.is(LocalFamily);

/** Names for the fonts of the operating system, with the generic family that Draftroom has for them. */
const systemFamilies = new Map<string, Typography["family"]>([
  ["ui-sans-serif", "system-ui"],
  ["ui-rounded", "system-ui"],
  ["-apple-system", "system-ui"],
  ["blinkmacsystemfont", "system-ui"],
  ["ui-serif", "serif"],
  ["ui-monospace", "monospace"],
]);

/** CSS keywords that name no font and have no family in Draftroom. */
const otherFamilyKeywords = new Set([
  "cursive",
  "fantasy",
  "math",
  "emoji",
  "fangsong",
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
]);

/** Resolve a family name from CSS or another design tool. Other names become Google Fonts. */
export function fontFamilyFor(value: string): Typography["family"] | undefined {
  const name = value
    .trim()
    .replace(/^(['"])(.*)\1$/, "$2")
    .trim();

  if (name === "") return undefined;
  const key = name.toLowerCase();
  const generic = genericFontFamilies.find((family) => family === key) ?? systemFamilies.get(key);

  if (generic !== undefined) return generic;

  if (otherFamilyKeywords.has(key)) return undefined;

  return webFontFor(name) ?? (isLocalFamily(name) ? name : googleFamilyOf(name));
}

/** The family name that other tools know, without Draftroom's prefix for its source. */
export function plainFamilyName(family: Typography["family"]): string {
  const web = webFontFor(family);

  return web === undefined ? family.replace(/^(?:local|google):/, "") : webFonts[web].label;
}
