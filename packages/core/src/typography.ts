import { Schema } from "effect";

/** Both the editor and the file decoder accept the same decimal syntax. */
export function isTypeMetric(field: "lineHeight" | "letterSpacing", value: string) {
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:px|%)?$/.test(value)) return false;
  const number = Number.parseFloat(value);

  return Number.isFinite(number) && (field === "letterSpacing" || number > 0);
}

/** Canonical family names stored in layers and typography tokens. */
export const webFontFamilies = [
  "Inter Variable",
  "Source Serif 4 Variable",
  "JetBrains Mono Variable",
] as const;

/** CSS families resolved by the host without a bundled face. */
export const genericFontFamilies = ["system-ui", "serif", "sans-serif", "monospace"] as const;

/** Portable font references carry the installed family name, never a machine path or font bytes. */
export const LocalFamily = Schema.String.check(
  Schema.isPattern(/^local:[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()+-]{0,159}$/u),
).pipe(Schema.brand("LocalFamily"));

export const Typography = Schema.Struct({
  family: Schema.Union([
    Schema.Literals([...webFontFamilies, ...genericFontFamilies]),
    LocalFamily,
  ]),
  weight: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
  italic: Schema.optionalKey(Schema.Boolean),
  lineHeight: Schema.String.check(Schema.makeFilter((value) => isTypeMetric("lineHeight", value))),
  letterSpacing: Schema.String.check(
    Schema.makeFilter((value) => isTypeMetric("letterSpacing", value)),
  ),
  align: Schema.Literals(["left", "center", "right", "justify"]),
  transform: Schema.Literals(["none", "uppercase", "lowercase", "capitalize"]),
  decoration: Schema.Literals(["none", "underline", "line-through"]),
  overflow: Schema.Literals(["visible", "clip", "ellipsis", "clamp"]),
  lines: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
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
