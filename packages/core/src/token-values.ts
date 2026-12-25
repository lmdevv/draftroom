import { Effect, Schema } from "effect";
import { displayP3, oklch, parseColor } from "./color.ts";
import { NumberVariable, TypographyToken } from "./model.ts";
import { Typography, typographyOf } from "./typography.ts";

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
  const leading = Number.parseFloat(lineHeight);
  const tracking = Number.parseFloat(letterSpacing);

  return {
    fontFamily: typography.family,
    fontWeight: typography.weight,
    fontSize: encodeDimension(fontSize),
    lineHeight: lineHeight.endsWith("%")
      ? leading / 100
      : lineHeight.endsWith("px")
        ? leading / fontSize
        : leading,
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
