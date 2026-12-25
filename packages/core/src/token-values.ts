import { Effect, Schema } from "effect";
import { ColorToken, NumberVariable, TypographyToken } from "./model.ts";
import { Typography, typographyOf } from "./typography.ts";

const channel = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

const srgb = Schema.Struct({
  colorSpace: Schema.Literal("srgb"),
  components: Schema.Tuple([channel, channel, channel]),
  alpha: Schema.optionalKey(Schema.Literal(1)),
  hex: Schema.optionalKey(ColorToken.fields.value),
});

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

export function encodeColor(hex: string) {
  const components = [1, 3, 5].map(
    (start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255,
  );

  return { colorSpace: "srgb", components, hex };
}

export const decodeColor = Effect.fn("tokens.color")(function* (input: Schema.Json) {
  const { components, hex } = yield* Schema.decodeUnknownEffect(srgb, {
    onExcessProperty: "error",
  })(input).pipe(Effect.mapError(() => "Use an opaque sRGB color."));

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
