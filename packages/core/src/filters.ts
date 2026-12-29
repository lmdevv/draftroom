import { Schema } from "effect";

/** Supported CSS filter effect kinds in canonical UI order. */
export const filterKinds = [
  "blur",
  "brightness",
  "contrast",
  "grayscale",
  "hue-rotate",
  "invert",
  "saturate",
  "sepia",
] as const;

/** Schema for supported CSS filter kinds. */
export const FilterKind = Schema.Literals(filterKinds);

/** CSS filter effect kind identifier. */
export type FilterKind = typeof FilterKind.Type;

/** Target surface a filter applies to: the layer itself or its backdrop. */
export const filterTargets = ["layer", "backdrop"] as const;

/** Schema for filter target surfaces. */
export const FilterTarget = Schema.Literals(filterTargets);

/** Surface targeted by a filter entry. */
export type FilterTarget = typeof FilterTarget.Type;

/** CSS unit paired with a filter kind. */
export type FilterUnit = "px" | "%" | "deg";

const nonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

const clampedPercent = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

const baseFields = {
  target: FilterTarget,
  visible: Schema.Boolean,
};

/** Gaussian blur filter in CSS pixels (`>= 0`). */
const BlurFilter = Schema.Struct({
  kind: Schema.Literal("blur"),
  ...baseFields,
  value: nonNegative,
  unit: Schema.Literal("px"),
});

/** Linear brightness multiplier in percent (`>= 0`, `100%` is unchanged). */
const BrightnessFilter = Schema.Struct({
  kind: Schema.Literal("brightness"),
  ...baseFields,
  value: nonNegative,
  unit: Schema.Literal("%"),
});

/** Contrast adjustment in percent (`>= 0`, `100%` is unchanged). */
const ContrastFilter = Schema.Struct({
  kind: Schema.Literal("contrast"),
  ...baseFields,
  value: nonNegative,
  unit: Schema.Literal("%"),
});

/** Grayscale conversion in percent (`0%` to `100%`). */
const GrayscaleFilter = Schema.Struct({
  kind: Schema.Literal("grayscale"),
  ...baseFields,
  value: clampedPercent,
  unit: Schema.Literal("%"),
});

/** Hue rotation angle in degrees (any finite angle). */
const HueRotateFilter = Schema.Struct({
  kind: Schema.Literal("hue-rotate"),
  ...baseFields,
  value: Schema.Finite,
  unit: Schema.Literal("deg"),
});

/** Color inversion in percent (`0%` to `100%`). */
const InvertFilter = Schema.Struct({
  kind: Schema.Literal("invert"),
  ...baseFields,
  value: clampedPercent,
  unit: Schema.Literal("%"),
});

/** Color saturation multiplier in percent (`>= 0`, `100%` is unchanged). */
const SaturateFilter = Schema.Struct({
  kind: Schema.Literal("saturate"),
  ...baseFields,
  value: nonNegative,
  unit: Schema.Literal("%"),
});

/** Sepia toning in percent (`0%` to `100%`). */
const SepiaFilter = Schema.Struct({
  kind: Schema.Literal("sepia"),
  ...baseFields,
  value: clampedPercent,
  unit: Schema.Literal("%"),
});

/** Ordered, toggleable layer or backdrop CSS filter entry. */
export const LayerFilter = Schema.Union([
  BlurFilter,
  BrightnessFilter,
  ContrastFilter,
  GrayscaleFilter,
  HueRotateFilter,
  InvertFilter,
  SaturateFilter,
  SepiaFilter,
]);

/** Validated layer or backdrop filter entry. */
export type LayerFilter = typeof LayerFilter.Type;

/** Metadata describing display labels, units, bounds, and defaults per filter kind. */
export type FilterSpec = {
  readonly label: string;
  readonly unit: FilterUnit;
  readonly min: number | undefined;
  readonly max: number | undefined;
  readonly defaultValue: number;
};

/** Display labels, units, numeric bounds, and initial values for every filter kind. */
export const filterSpecs: Readonly<Record<FilterKind, FilterSpec>> = {
  blur: { label: "Blur", unit: "px", min: 0, max: undefined, defaultValue: 4 },
  brightness: { label: "Brightness", unit: "%", min: 0, max: undefined, defaultValue: 150 },
  contrast: { label: "Contrast", unit: "%", min: 0, max: undefined, defaultValue: 150 },
  grayscale: { label: "Grayscale", unit: "%", min: 0, max: 100, defaultValue: 100 },
  "hue-rotate": {
    label: "Hue rotate",
    unit: "deg",
    min: undefined,
    max: undefined,
    defaultValue: 90,
  },
  invert: { label: "Invert", unit: "%", min: 0, max: 100, defaultValue: 100 },
  saturate: { label: "Saturation", unit: "%", min: 0, max: undefined, defaultValue: 150 },
  sepia: { label: "Sepia", unit: "%", min: 0, max: 100, defaultValue: 100 },
};

/** Create a visible filter with its kind's canonical unit and default amount. */
export function defaultFilter(
  kind: FilterKind,
  target: FilterTarget = "layer",
  visible = true,
): LayerFilter {
  switch (kind) {
    case "blur":
      return { kind, target, visible, value: filterSpecs.blur.defaultValue, unit: "px" };
    case "brightness":
      return { kind, target, visible, value: filterSpecs.brightness.defaultValue, unit: "%" };
    case "contrast":
      return { kind, target, visible, value: filterSpecs.contrast.defaultValue, unit: "%" };
    case "grayscale":
      return { kind, target, visible, value: filterSpecs.grayscale.defaultValue, unit: "%" };
    case "hue-rotate":
      return { kind, target, visible, value: filterSpecs["hue-rotate"].defaultValue, unit: "deg" };
    case "invert":
      return { kind, target, visible, value: filterSpecs.invert.defaultValue, unit: "%" };
    case "saturate":
      return { kind, target, visible, value: filterSpecs.saturate.defaultValue, unit: "%" };
    case "sepia":
      return { kind, target, visible, value: filterSpecs.sepia.defaultValue, unit: "%" };
  }

  return kind satisfies never;
}

/** Add the kinds in menu order, so that each new filter brings one the layer does not use yet. */
export function nextFilter(filters: readonly LayerFilter[]): LayerFilter {
  const used = new Set(filters.map((filter) => filter.kind));

  return defaultFilter(filterKinds.find((kind) => !used.has(kind)) ?? "blur");
}

/** Construct a single validated blur filter when value is positive. */
export function blurFilter(
  value: number,
  target: FilterTarget = "layer",
  visible = true,
): LayerFilter {
  return { kind: "blur", target, visible, value, unit: "px" };
}

/** Migrate legacy `blur` and `backdropBlur` numbers into the ordered `filters` array. */
export function migrateLegacyBlur(
  blur: number | undefined,
  backdropBlur: number | undefined,
): readonly LayerFilter[] | undefined {
  const result: LayerFilter[] = [];

  if (blur !== undefined && blur > 0) result.push(blurFilter(blur, "layer", true));

  if (backdropBlur !== undefined && backdropBlur > 0)
    result.push(blurFilter(backdropBlur, "backdrop", true));

  return result.length > 0 ? result : undefined;
}

/** True when at least one visible filter applies to the requested target (or either target). */
export function hasVisibleFilters(
  filters: readonly LayerFilter[] | undefined,
  target?: FilterTarget,
): boolean {
  if (filters === undefined || filters.length === 0) return false;

  return filters.some(
    (entry) => entry.visible && (target === undefined || entry.target === target),
  );
}

/** Conservative pixel reach of all visible layer blurs for viewport culling and paint bounds. */
export function totalLayerBlur(filters: readonly LayerFilter[] | undefined): number {
  if (filters === undefined || filters.length === 0) return 0;
  let total = 0;

  for (const entry of filters) {
    if (entry.visible && entry.target === "layer" && entry.kind === "blur") total += entry.value;
  }

  return total;
}

function formatNumber(value: number): string {
  const normalized = Object.is(value, -0) ? 0 : Number(value.toFixed(4));

  return String(normalized);
}

/** Format visible filters for one target into a CSS `filter` / `backdrop-filter` function chain. */
export function formatFilterCss(
  filters: readonly LayerFilter[] | undefined,
  target: FilterTarget,
): string | undefined {
  if (filters === undefined || filters.length === 0) return undefined;
  const parts: string[] = [];

  for (const entry of filters) {
    if (!entry.visible || entry.target !== target) continue;
    parts.push(entry.kind + "(" + formatNumber(entry.value) + entry.unit + ")");
  }

  return parts.length === 0 ? undefined : parts.join(" ");
}

/** Result of parsing a CSS filter declaration into ordered Draftroom filter entries. */
export type ParsedFilterCss = {
  readonly filters: readonly LayerFilter[];
  readonly unsupported: boolean;
};

type ParseFilterOptions = {
  /** Clamp grayscale/invert/sepia values above 100% per CSS spec instead of rejecting. */
  readonly clamp?: boolean;
};

const numberPattern = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

function cleanNumeric(value: number): number {
  const normalized = Number(value.toFixed(4));

  return Object.is(normalized, -0) ? 0 : normalized;
}

function parseBlurArg(raw: string): { readonly value: number } | "unsupported" | "invalid" {
  const trimmed = raw.trim().toLowerCase();

  if (trimmed === "0") return { value: 0 };
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))([a-z%]+)?$/.exec(trimmed);

  if (match?.[1] === undefined) return "invalid";
  const amount = Number.parseFloat(match[1]);
  const unit = match[2];

  if (!Number.isFinite(amount) || amount < 0) return "invalid";

  if (unit === "px") return { value: cleanNumeric(amount) };

  if (unit === undefined) return "invalid";

  return "unsupported";
}

function parsePercentArg(
  raw: string,
  bounded: boolean,
  clamp: boolean,
): { readonly value: number } | "invalid" {
  const trimmed = raw.trim();

  if (trimmed.endsWith("%")) {
    const numeric = trimmed.slice(0, -1);

    if (!numberPattern.test(numeric)) return "invalid";
    const amount = Number.parseFloat(numeric);

    if (!Number.isFinite(amount) || amount < 0) return "invalid";

    if (bounded && amount > 100) return clamp ? { value: 100 } : "invalid";

    return { value: cleanNumeric(amount) };
  }

  if (!numberPattern.test(trimmed)) return "invalid";
  const factor = Number.parseFloat(trimmed);

  if (!Number.isFinite(factor) || factor < 0) return "invalid";
  const percent = factor * 100;

  if (bounded && percent > 100) return clamp ? { value: 100 } : "invalid";

  return { value: cleanNumeric(percent) };
}

function parseAngleArg(raw: string): { readonly value: number } | "invalid" {
  const trimmed = raw.trim().toLowerCase();

  if (trimmed === "0") return { value: 0 };
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(deg|rad|grad|turn)$/.exec(trimmed);

  if (match?.[1] === undefined || match[2] === undefined) return "invalid";
  const amount = Number.parseFloat(match[1]);

  if (!Number.isFinite(amount)) return "invalid";

  switch (match[2]) {
    case "deg":
      return { value: cleanNumeric(amount) };
    case "rad":
      return { value: cleanNumeric((amount * 180) / Math.PI) };
    case "grad":
      return { value: cleanNumeric(amount * 0.9) };
    case "turn":
      return { value: cleanNumeric(amount * 360) };
    default:
      return "invalid";
  }
}

/**
 * Parse a CSS `filter` or `backdrop-filter` string into ordered `LayerFilter` entries.
 * Returns `undefined` when the declaration is syntactically malformed or contains invalid numbers.
 */
export function parseFilterCss(
  css: string,
  target: FilterTarget,
  options: ParseFilterOptions = {},
): ParsedFilterCss | undefined {
  const trimmed = css.trim();

  if (trimmed === "" || /^(?:none|initial|unset)$/i.test(trimmed))
    return { filters: [], unsupported: false };

  const clamp = options.clamp === true;
  const filters: LayerFilter[] = [];
  let unsupported = false;
  let index = 0;

  while (index < trimmed.length) {
    while (index < trimmed.length && /\s/.test(trimmed.charAt(index))) index += 1;

    if (index >= trimmed.length) break;

    const nameStart = index;

    while (index < trimmed.length && /[A-Za-z0-9_-]/.test(trimmed.charAt(index))) index += 1;
    const name = trimmed.slice(nameStart, index).toLowerCase();

    if (name === "" || trimmed.charAt(index) !== "(") return undefined;
    index += 1;

    let depth = 1;
    const argStart = index;

    while (index < trimmed.length && depth > 0) {
      const ch = trimmed.charAt(index);

      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      index += 1;
    }

    if (depth !== 0) return undefined;
    const arg = trimmed.slice(argStart, index - 1);

    switch (name) {
      case "blur": {
        const parsed = parseBlurArg(arg);

        if (parsed === "invalid") return undefined;

        if (parsed === "unsupported") unsupported = true;
        else filters.push({ kind: "blur", target, visible: true, value: parsed.value, unit: "px" });
        break;
      }

      case "brightness":
      case "contrast":
      case "saturate": {
        const parsed = parsePercentArg(arg, false, clamp);

        if (parsed === "invalid") return undefined;
        filters.push({ kind: name, target, visible: true, value: parsed.value, unit: "%" });
        break;
      }

      case "grayscale":
      case "invert":
      case "sepia": {
        const parsed = parsePercentArg(arg, true, clamp);

        if (parsed === "invalid") return undefined;
        filters.push({ kind: name, target, visible: true, value: parsed.value, unit: "%" });
        break;
      }

      case "hue-rotate": {
        const parsed = parseAngleArg(arg);

        if (parsed === "invalid") return undefined;
        filters.push({
          kind: "hue-rotate",
          target,
          visible: true,
          value: parsed.value,
          unit: "deg",
        });
        break;
      }

      default:
        unsupported = true;
        break;
    }
  }

  return { filters, unsupported };
}
