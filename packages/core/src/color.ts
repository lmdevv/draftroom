import { Schema } from "effect";

const channel = String.raw`(?:1(?:\.0+)?|0|0?\.\d+)`;

const p3 = new RegExp("^color\\(display-p3 " + [channel, channel, channel].join(" ") + "\\)$");

/** Opaque document paint. Alpha belongs to the fill, stroke, shadow or gradient stop. */
export const Color = Schema.String.check(
  Schema.makeFilter((value) => /^#[0-9a-f]{6}$/i.test(value) || p3.test(value)),
);

/** Keep the string representation used by version-one documents. */
export type Color = typeof Color.Type;

type Channels = readonly [number, number, number];

type Space = "srgb" | "display-p3";

/** Detect the authored space, including P3 colors that also fit in sRGB. */
export function colorSpaceOf(color: Color): Space {
  return color.startsWith("#") ? "srgb" : "display-p3";
}

type ParsedColor = { readonly colorSpace: Space; readonly components: Channels };

/** Read a validated document color as gamma-encoded components in its native space. */
export function parseColor(color: Color): ParsedColor {
  const colorSpace = colorSpaceOf(color);

  if (colorSpace === "srgb") {
    const byte = (i: number) => Number.parseInt(color.slice(i, i + 2), 16) / 255;

    return { colorSpace, components: [byte(1), byte(3), byte(5)] };
  }

  const [, r, g, b] = color.slice(0, -1).split(" ");

  return { colorSpace, components: [Number(r), Number(g), Number(b)] };
}

// Display P3 shares sRGB's transfer curve. The matrices below combine each space's
// linear RGB → XYZ matrix with the other's inverse, both at the D65 white point.
function linear(value: number) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function encode(value: number) {
  return value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
}

function linearSrgb([red, green, blue]: Channels): Channels {
  const r = linear(red),
    g = linear(green),
    b = linear(blue);

  return [
    1.2249401762805598 * r - 0.22494017628055996 * g,
    -0.04205695470968816 * r + 1.042056954709688 * g,
    -0.019637554590334432 * r - 0.07863604555063189 * g + 1.0982736001409663 * b,
  ];
}

/** Normalize computed unit channels to six decimal places for CSS and storage. */
export function displayP3(components: Channels): Color {
  return "color(display-p3 " + components.map((value) => Number(value.toFixed(6))).join(" ") + ")";
}

/** Convert sRGB without changing the coordinates of existing P3 paints. */
export function toDisplayP3(color: Color): Color {
  if (colorSpaceOf(color) === "display-p3") return color;
  const [red, green, blue] = parseColor(color).components;

  const r = linear(red),
    g = linear(green),
    b = linear(blue);

  return displayP3([
    encode(0.8224619687143623 * r + 0.17753803128563775 * g),
    encode(0.03319419885096162 * r + 0.9668058011490384 * g),
    encode(0.017082630721120033 * r + 0.07239744066396347 * g + 0.9105199286149165 * b),
  ]);
}

/** Clip only on explicit conversion to the smaller, eight-bit sRGB representation. */
export function toSrgbHex(color: Color): Color {
  if (colorSpaceOf(color) === "srgb") return color.toLowerCase();

  return (
    "#" +
    linearSrgb(parseColor(color).components)
      .map((value) =>
        Math.round(255 * encode(Math.max(0, Math.min(1, value))))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

/** Test before clipping, allowing for six-place P3 rounding along the sRGB boundary. */
export function isOutOfSrgbGamut(color: Color): boolean {
  if (colorSpaceOf(color) === "srgb") return false;

  return linearSrgb(parseColor(color).components).some(
    (value) => value < -0.000002 || value > 1.000002,
  );
}

/** Attach opacity in the authored space without quantizing the alpha channel. */
export function formatCssColor(color: Color, opacity = 1): string {
  if (opacity === 1) return color;

  if (colorSpaceOf(color) === "display-p3")
    return color.slice(0, -1) + " / " + String(opacity) + ")";
  const rgb = parseColor(color).components.map((value) => Math.round(value * 255));

  return "rgba(" + rgb.join(", ") + ", " + String(opacity) + ")";
}
