import { Effect, Equal, Option, Predicate, Schema } from "effect";
import { displayP3, oklch, parseColor } from "./color.ts";
import { NumberVariable, type ThemeToken, TypographyToken, type ThemeTokenKind } from "./model.ts";
import {
  fontFamilyFor,
  lineHeightFactor,
  plainFamilyName,
  Typography,
  typographyOf,
} from "./typography.ts";

const channel = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

const hue = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 360 }));

const rgbTokenColor = Schema.Struct({
  colorSpace: Schema.Literals(["srgb", "display-p3"]),
  components: Schema.Tuple([channel, channel, channel]),
  alpha: Schema.optionalKey(Schema.Literal(1)),
  hex: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i))),
});

const oklchTokenColor = Schema.Struct({
  colorSpace: Schema.Literal("oklch"),
  components: Schema.Tuple([channel, channel, hue]),
  alpha: Schema.optionalKey(Schema.Literal(1)),
});

const tokenColor = Schema.Union([rgbTokenColor, oklchTokenColor]);

function pixels<S extends Schema.Top>(value: S) {
  return Schema.Struct({ value, unit: Schema.Literal("px") });
}

const dimension = pixels(NumberVariable.fields.value);

const typeStyle = Schema.Struct({
  fontFamily: Typography.fields.family,
  fontWeight: Typography.fields.weight,
  fontSize: pixels(TypographyToken.fields.value.fields.fontSize),
  lineHeight: Schema.Finite.check(Schema.isGreaterThan(0)),
  letterSpacing: pixels(Schema.Finite),
});

/** P3 and OKLCH coordinates have no lossless hex equivalent in the token interchange format. */
export function encodeColor(color: string): typeof tokenColor.Type {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "srgb") return { ...parsed, hex: color };

  return parsed.colorSpace === "oklch"
    ? { colorSpace: "oklch", components: parsed.components }
    : { colorSpace: "display-p3", components: parsed.components };
}

export const decodeColor = Effect.fn("tokens.color")(function* (input: Schema.Json) {
  const decoded = yield* Schema.decodeUnknownEffect(tokenColor, {
    onExcessProperty: "error",
  })(input).pipe(Effect.mapError(() => "Use an opaque sRGB, Display P3 or OKLCH color."));

  if (decoded.colorSpace === "oklch") return oklch(decoded.components);

  const { colorSpace, components, hex } = decoded;

  if (colorSpace === "display-p3") {
    if (hex !== undefined)
      return yield* Effect.fail("Display P3 tokens must omit the sRGB hex field.");

    return displayP3(components);
  }

  const color =
    "#" +
    components
      .map((component) =>
        Math.round(component * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("");

  if (hex !== undefined && hex.toLowerCase() !== color)
    return yield* Effect.fail("The hex value must match the sRGB components.");

  return hex ?? color;
});

export function encodeDimension(value: number) {
  return { unit: "px", value };
}

export const decodeDimension = Effect.fn("tokens.dimension")(function* (input: Schema.Json) {
  const { value } = yield* Schema.decodeUnknownEffect(dimension, { onExcessProperty: "error" })(
    input,
  ).pipe(Effect.mapError(() => "Use a nonnegative pixel dimension."));

  return value;
});

export function encodeTypography({ fontSize, typography }: TypographyToken["value"]) {
  const { lineHeight, letterSpacing } = typography;
  const tracking = Number.parseFloat(letterSpacing);

  return {
    fontFamily: typography.family,
    fontWeight: typography.weight,
    fontSize: encodeDimension(fontSize),
    lineHeight: lineHeightFactor(lineHeight, fontSize),
    letterSpacing: encodeDimension(
      letterSpacing.endsWith("%") ? (tracking / 100) * fontSize : tracking,
    ),
  };
}

export const decodeTypography = Effect.fn("tokens.typography")(function* (input: Schema.Json) {
  const value = yield* Schema.decodeUnknownEffect(typeStyle, { onExcessProperty: "error" })(
    input,
  ).pipe(
    Effect.mapError(
      () => "Use a supported font with numeric weight, unitless line height and pixel sizes.",
    ),
  );

  const result = {
    fontSize: value.fontSize.value,
    typography: {
      ...typographyOf({ bold: false }),
      family: value.fontFamily,
      weight: value.fontWeight,
      lineHeight: String(value.lineHeight),
      letterSpacing: String(value.letterSpacing.value) + "px",
    },
  };

  if (!Schema.is(TypographyToken.fields.value)(result))
    return yield* Effect.fail("Unsupported typography metrics.");

  return result;
});

/** Six decimals hide floating point noise, such as 0.07 × 100, without losing precision. */
function rounded(value: number) {
  return Number(value.toFixed(6));
}

/** A length relative to the font size. The format has no percentage, but tools read `em`. */
function encodeRelative(value: string) {
  return { unit: "em", value: rounded(Number.parseFloat(value) / 100) };
}

/** A value with the type that the design tokens format gives it. */
type StandardValue = { readonly type: string; readonly value: Schema.Json };

/**
 * Encode a typed token with the standard type that keeps its unit.
 *
 * An automatic line height rounds 1.2 times the font size, so other tools get 1.2.
 */
export function encodeThemeValue(token: ThemeToken): StandardValue {
  switch (token.kind) {
    case "opacity":
      return { type: "number", value: rounded(token.value / 100) };
    case "radius":
    case "spacing":
    case "container":
    case "breakpoint":
    case "fontSize":
      return { type: "dimension", value: encodeDimension(token.value) };
    case "fontFamily":
      return { type: "fontFamily", value: plainFamilyName(token.value) };
    case "fontWeight":
      return { type: "fontWeight", value: token.value };

    case "lineHeight": {
      const amount = Number.parseFloat(token.value);

      if (token.value.endsWith("px")) return { type: "dimension", value: encodeDimension(amount) };

      if (token.value === "auto") return { type: "number", value: 1.2 };

      return {
        type: "number",
        value: token.value.endsWith("%") ? rounded(amount / 100) : amount,
      };
    }

    case "letterSpacing":
      return {
        type: "dimension",
        value: token.value.endsWith("%")
          ? encodeRelative(token.value)
          : encodeDimension(Number.parseFloat(token.value)),
      };
  }

  return token satisfies never;
}

/**
 * Apply an edited standard value to the exact style that Draftroom exported next to it.
 *
 * The style keeps what the standard has no field for, and its own unit wherever the two agree.
 */
export const mergeTypography = Effect.fn("tokens.mergeTypography")(function* (
  style: TypographyToken["value"],
  input: Schema.Json,
) {
  if (Equal.equals(encodeTypography(style), input)) return style;
  const { fontSize, typography } = yield* decodeTypography(input);
  const { family, weight, lineHeight, letterSpacing } = typography;
  const stored = encodeTypography({ ...style, fontSize });
  const next = encodeTypography({ fontSize, typography });

  return {
    fontSize,
    typography: {
      ...style.typography,
      family,
      weight,
      ...(stored.lineHeight !== next.lineHeight && { lineHeight }),
      ...(stored.letterSpacing.value !== next.letterSpacing.value && { letterSpacing }),
    },
  };
});

const length = Schema.Struct({ value: Schema.Finite, unit: Schema.Literals(["px", "em"]) });

const decodeLength = Schema.decodeUnknownOption(length, { onExcessProperty: "error" });

const decodeNumber = Schema.decodeUnknownOption(Schema.Finite);

const decodeFamilies = Schema.decodeUnknownOption(
  Schema.Union([Schema.String, Schema.NonEmptyArray(Schema.String)]),
);

/** Weight names from the design tokens format. */
const weightNames: ReadonlyMap<string, number> = new Map([
  ["thin", 100],
  ["hairline", 100],
  ["extra-light", 200],
  ["ultra-light", 200],
  ["light", 300],
  ["normal", 400],
  ["regular", 400],
  ["book", 400],
  ["medium", 500],
  ["semi-bold", 600],
  ["demi-bold", 600],
  ["bold", 700],
  ["extra-bold", 800],
  ["ultra-bold", 800],
  ["black", 900],
  ["heavy", 900],
  ["extra-black", 950],
  ["ultra-black", 950],
]);

/** Read the standard value of a typed token. Only the first font of a list can be used. */
export const decodeThemeValue = Effect.fn("tokens.themeValue")(function* (
  kind: ThemeTokenKind,
  input: Schema.Json,
): Effect.fn.Return<string | number, string> {
  const amount = Option.getOrUndefined(decodeNumber(input));
  const size = Option.getOrUndefined(decodeLength(input));

  switch (kind) {
    case "opacity":
      if (amount !== undefined && amount >= 0 && amount <= 1) return rounded(amount * 100);

      return yield* Effect.fail("Use an opacity from 0 to 1.");
    case "radius":
    case "spacing":
    case "container":
    case "breakpoint":
    case "fontSize":
      return yield* decodeDimension(input);

    case "fontFamily": {
      const families = Option.getOrUndefined(decodeFamilies(input));
      const name = Predicate.isString(families) ? families : families?.[0];
      const family = name === undefined ? undefined : fontFamilyFor(name);

      return family ?? (yield* Effect.fail("Use a font family name."));
    }

    case "fontWeight": {
      const weight = Predicate.isString(input) ? weightNames.get(input.toLowerCase()) : amount;

      return weight ?? (yield* Effect.fail("Use a font weight from 1 to 1000 or its name."));
    }

    case "lineHeight":
      if (amount !== undefined) return String(amount);

      if (size !== undefined) return String(size.value) + (size.unit === "px" ? "px" : "");

      return yield* Effect.fail("Use a line height as a number or in pixels.");
    case "letterSpacing":
      if (size !== undefined)
        return size.unit === "px"
          ? String(size.value) + "px"
          : String(rounded(size.value * 100)) + "%";

      return yield* Effect.fail("Use a letter spacing in px or em.");
  }

  return kind satisfies never;
});
