import { Schema } from "effect";

const unitChannel = String.raw`(?:1(?:\.0+)?|0|0?\.\d+)`;

const hueChannel = String.raw`(?:360(?:\.0+)?|(?:3[0-5]\d|[12]\d\d|[1-9]\d|\d)(?:\.\d+)?)`;

const p3 = new RegExp(
  "^color\\(display-p3 " + [unitChannel, unitChannel, unitChannel].join(" ") + "\\)$",
);

const oklchPattern = new RegExp(
  "^oklch\\(" + [unitChannel, unitChannel, hueChannel].join(" ") + "\\)$",
);

/** Opaque document paint. Alpha belongs to the fill, stroke, shadow or gradient stop. */
export const Color = Schema.String.check(
  Schema.makeFilter(
    (value) => /^#[0-9a-f]{6}$/i.test(value) || p3.test(value) || oklchPattern.test(value),
  ),
);

/** Keep the string representation used by version-one documents, extended with P3 and OKLCH. */
export type Color = typeof Color.Type;

export type Channels = readonly [number, number, number];

export type ColorSpace = "srgb" | "display-p3" | "oklch";

/** Detect the authored space, including P3 and OKLCH colors that also fit in sRGB. */
export function colorSpaceOf(color: Color): ColorSpace {
  if (color.startsWith("#")) return "srgb";

  return color.startsWith("oklch(") ? "oklch" : "display-p3";
}

export type ParsedColor = { readonly colorSpace: ColorSpace; readonly components: Channels };

/** Read a validated document color as components in its native space. */
export function parseColor(color: Color): ParsedColor {
  const colorSpace = colorSpaceOf(color);

  if (colorSpace === "srgb") {
    const byte = (i: number) => Number.parseInt(color.slice(i, i + 2), 16) / 255;

    return { colorSpace, components: [byte(1), byte(3), byte(5)] };
  }

  if (colorSpace === "oklch") {
    const [l, c, h] = color.slice(6, -1).split(" ");

    return { colorSpace, components: [Number(l), Number(c), Number(h)] };
  }

  const [, r, g, b] = color.slice(0, -1).split(" ");

  return { colorSpace, components: [Number(r), Number(g), Number(b)] };
}

// Display P3 shares sRGB's transfer curve. All RGB/XYZ/OKLab matrices follow CSS Color 4 (D65).
function linear(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);

  return sign * (abs <= 0.04045 ? abs / 12.92 : ((abs + 0.055) / 1.055) ** 2.4);
}

function encode(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);

  return sign * (abs <= 0.0031308 ? 12.92 * abs : 1.055 * abs ** (1 / 2.4) - 0.055);
}

function clean(value: number, places: number): number {
  const rounded = Number(value.toFixed(places));

  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeHue(hue: number): number {
  const wrapped = ((hue % 360) + 360) % 360;
  const rounded = clean(wrapped, 6);

  return rounded >= 360 ? 0 : rounded;
}

function linearSrgbToXyzD65([r, g, b]: Channels): Channels {
  return [
    0.4123907992659595 * r + 0.357584339383878 * g + 0.1804807884018343 * b,
    0.21263900587151036 * r + 0.715168678767756 * g + 0.07219231536073371 * b,
    0.01933081871559185 * r + 0.11919477979462599 * g + 0.9505321522496607 * b,
  ];
}

function xyzD65ToLinearSrgb([x, y, z]: Channels): Channels {
  return [
    3.2409699419045213 * x - 1.5373831775700935 * y - 0.4986107602930033 * z,
    -0.9692436362808798 * x + 1.8759675015077206 * y + 0.04155505740717561 * z,
    0.05563007969699361 * x - 0.20397695888897657 * y + 1.0569715142428786 * z,
  ];
}

function linearP3ToXyzD65([r, g, b]: Channels): Channels {
  return [
    0.4865709486482162 * r + 0.26566769316909306 * g + 0.1982172852343625 * b,
    0.2289745640697488 * r + 0.6917385218365064 * g + 0.079286914093745 * b,
    0.04511338185890264 * g + 1.043944368900976 * b,
  ];
}

function xyzD65ToLinearP3([x, y, z]: Channels): Channels {
  return [
    2.493496911941425 * x - 0.9313836179191239 * y - 0.40271078445071684 * z,
    -0.8294889695615747 * x + 1.7626640603183463 * y + 0.023624685841943577 * z,
    0.03584583024378447 * x - 0.07617238926804182 * y + 0.9568845240076872 * z,
  ];
}

function xyzD65ToOklab([x, y, z]: Channels): Channels {
  const l = Math.cbrt(0.819022437996703 * x + 0.3619062600528904 * y - 0.1288737815209879 * z);
  const m = Math.cbrt(0.0329836539323885 * x + 0.9292868615863434 * y + 0.0361446663506424 * z);
  const s = Math.cbrt(0.0481771893596242 * x + 0.2642395317527308 * y + 0.6335478284694309 * z);

  return [
    0.210454268309314 * l + 0.7936177747023054 * m - 0.0040720430116193 * s,
    1.9779985324311684 * l - 2.4285922420485799 * m + 0.450593709617411 * s,
    0.0259040424655478 * l + 0.7827717124575296 * m - 0.8086757549230774 * s,
  ];
}

function oklabToXyzD65([L, a, b]: Channels): Channels {
  const l = (L + 0.3963377773761749 * a + 0.2158037573099136 * b) ** 3;
  const m = (L - 0.1055613458156586 * a - 0.0638541728258133 * b) ** 3;
  const s = (L - 0.0894841775298119 * a - 1.2914855480194092 * b) ** 3;

  return [
    1.2268798758459243 * l - 0.5578149944602171 * m + 0.2813910456659647 * s,
    -0.0405757452148008 * l + 1.112286803280317 * m - 0.0717110580655164 * s,
    -0.0763729366746601 * l - 0.4214933324022432 * m + 1.5869240198367816 * s,
  ];
}

/** Convert OKLCH `[L, C, H]` coordinates into rectangular OKLab `[L, a, b]` coordinates. */
export function oklchChannelsToOklab([L, C, H]: Channels): Channels {
  const rad = (H * Math.PI) / 180;

  return [L, C * Math.cos(rad), C * Math.sin(rad)];
}

/** Convert any document color to full-precision rectangular OKLab `[L, a, b]` coordinates. */
export function colorToOklab(color: Color): Channels {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "oklch") return oklchChannelsToOklab(parsed.components);

  const [c0, c1, c2] = parsed.components;
  const lin: Channels = [linear(c0), linear(c1), linear(c2)];
  const xyz = parsed.colorSpace === "srgb" ? linearSrgbToXyzD65(lin) : linearP3ToXyzD65(lin);

  return xyzD65ToOklab(xyz);
}

/** Convert any document color to full-precision OKLCH `[L, C, H]` coordinates without rounding. */
export function colorToOklchChannels(color: Color): Channels {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "oklch") return parsed.components;

  const [L, a, b] = colorToOklab(color);
  const c = Math.hypot(a, b);
  const chroma = c < 1e-7 ? 0 : c;
  const hue = chroma === 0 ? 0 : ((((Math.atan2(b, a) * 180) / Math.PI) % 360) + 360) % 360;

  return [L, chroma, hue];
}

/** Convert OKLab `[L, a, b]` coordinates to gamma-encoded sRGB `[r, g, b]` clamped to `[0, 1]`. */
export function oklabToSrgbChannels(lab: Channels): Channels {
  const [r, g, b] = xyzD65ToLinearSrgb(oklabToXyzD65(lab));

  return [
    encode(Math.max(0, Math.min(1, r))),
    encode(Math.max(0, Math.min(1, g))),
    encode(Math.max(0, Math.min(1, b))),
  ];
}

/** Convert OKLab `[L, a, b]` coordinates to gamma-encoded Display P3 `[r, g, b]` clamped to `[0, 1]`. */
export function oklabToDisplayP3Channels(lab: Channels): Channels {
  const [r, g, b] = xyzD65ToLinearP3(oklabToXyzD65(lab));

  return [
    encode(Math.max(0, Math.min(1, r))),
    encode(Math.max(0, Math.min(1, g))),
    encode(Math.max(0, Math.min(1, b))),
  ];
}

/** Read any document color as clamped gamma-encoded sRGB `[r, g, b]` in `[0, 1]`. */
export function srgbChannelsOf(color: Color): Channels {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "srgb") return parsed.components;
  const [r, g, b] = linearSrgbOf(color);

  return [
    encode(Math.max(0, Math.min(1, r))),
    encode(Math.max(0, Math.min(1, g))),
    encode(Math.max(0, Math.min(1, b))),
  ];
}

function channelByte(value: number): string {
  return Math.round(Math.max(0, Math.min(1, value)) * 255)
    .toString(16)
    .padStart(2, "0");
}

/** Encode clamped `[0, 1]` sRGB channels as a lowercase six-digit hex color. */
export function srgbHexFromChannels([r, g, b]: Channels): Color {
  return "#" + channelByte(r) + channelByte(g) + channelByte(b);
}

/** Convert OKLab coordinates into canonical bounded OKLCH channels. */
export function oklabToOklch([L, a, b]: Channels): Color {
  const c = Math.hypot(a, b);
  const clampedL = Math.max(0, Math.min(1, L));
  const clampedC = Math.max(0, Math.min(1, c < 1e-7 ? 0 : c));
  const h = clampedC === 0 ? 0 : normalizeHue((Math.atan2(b, a) * 180) / Math.PI);

  return oklch([clampedL, clampedC, h]);
}

const labKappa = 24389 / 27;

const labEpsilon = 216 / 24389;

const d50White: Channels = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

/** Losslessly map CIE Lab (D50) through Bradford D65 into OKLCH without clipping wide gamuts. */
export function cieLabToOklch([L, a, b]: Channels): Color {
  const f1 = (L + 16) / 116;
  const f0 = a / 500 + f1;
  const f2 = f1 - b / 200;

  const x50 = (f0 ** 3 > labEpsilon ? f0 ** 3 : (116 * f0 - 16) / labKappa) * d50White[0];

  const y50 = (L > labKappa * labEpsilon ? ((L + 16) / 116) ** 3 : L / labKappa) * d50White[1];

  const z50 = (f2 ** 3 > labEpsilon ? f2 ** 3 : (116 * f2 - 16) / labKappa) * d50White[2];

  const xyzD65: Channels = [
    0.9554734527042182 * x50 - 0.023098536874261423 * y50 + 0.0632593086610217 * z50,
    -0.028369706963208136 * x50 + 1.0099954580058226 * y50 + 0.021041398966943008 * z50,
    0.012314001688319899 * x50 - 0.020507696433477912 * y50 + 1.3303659366080753 * z50,
  ];

  return oklabToOklch(xyzD65ToOklab(xyzD65));
}

function linearSrgbFromP3([red, green, blue]: Channels): Channels {
  const r = linear(red),
    g = linear(green),
    b = linear(blue);

  return [
    1.2249401762805598 * r - 0.22494017628055996 * g,
    -0.04205695470968816 * r + 1.042056954709688 * g,
    -0.019637554590334432 * r - 0.07863604555063189 * g + 1.0982736001409663 * b,
  ];
}

function linearSrgbOf(color: Color): Channels {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "srgb") {
    const [r, g, b] = parsed.components;

    return [linear(r), linear(g), linear(b)];
  }

  if (parsed.colorSpace === "display-p3") return linearSrgbFromP3(parsed.components);

  return xyzD65ToLinearSrgb(oklabToXyzD65(oklchChannelsToOklab(parsed.components)));
}

function linearP3Of(color: Color): Channels {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "display-p3") {
    const [r, g, b] = parsed.components;

    return [linear(r), linear(g), linear(b)];
  }

  if (parsed.colorSpace === "srgb") {
    const [red, green, blue] = parsed.components;

    const r = linear(red),
      g = linear(green),
      b = linear(blue);

    return [
      0.8224619687143623 * r + 0.17753803128563775 * g,
      0.03319419885096162 * r + 0.9668058011490384 * g,
      0.017082630721120033 * r + 0.07239744066396347 * g + 0.9105199286149165 * b,
    ];
  }

  return xyzD65ToLinearP3(oklabToXyzD65(oklchChannelsToOklab(parsed.components)));
}

/** Normalize computed unit channels to six decimal places for CSS and storage. */
export function displayP3(components: Channels): Color {
  return (
    "color(display-p3 " +
    components.map((value) => String(clean(Math.max(0, Math.min(1, value)), 6))).join(" ") +
    ")"
  );
}

/** Normalize OKLCH channels (L in [0, 1], C in [0, 1], H in [0, 360)) for CSS and storage. */
export function oklch([l, c, h]: Channels): Color {
  const L = clean(Math.max(0, Math.min(1, l)), 6);
  const C = clean(Math.max(0, Math.min(1, c)), 6);
  const H = normalizeHue(h);

  return "oklch(" + [L, C, H].map(String).join(" ") + ")";
}

/** Convert to Display P3 without changing the coordinates of existing P3 paints. */
export function toDisplayP3(color: Color): Color {
  if (colorSpaceOf(color) === "display-p3") return color;
  const [r, g, b] = linearP3Of(color);

  return displayP3([
    encode(Math.max(0, Math.min(1, r))),
    encode(Math.max(0, Math.min(1, g))),
    encode(Math.max(0, Math.min(1, b))),
  ]);
}

/** Convert to OKLCH without changing the coordinates of existing OKLCH paints. */
export function toOklch(color: Color): Color {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "oklch") return color;

  const [c0, c1, c2] = parsed.components;
  const lin: Channels = [linear(c0), linear(c1), linear(c2)];

  const xyz = parsed.colorSpace === "srgb" ? linearSrgbToXyzD65(lin) : linearP3ToXyzD65(lin);

  return oklabToOklch(xyzD65ToOklab(xyz));
}

/** Clip only on explicit conversion to the smaller, eight-bit sRGB representation. */
export function toSrgbHex(color: Color): Color {
  if (colorSpaceOf(color) === "srgb") return color.toLowerCase();

  return (
    "#" +
    linearSrgbOf(color)
      .map((value) =>
        Math.round(255 * encode(Math.max(0, Math.min(1, value))))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

/** Find the sRGB color of the same hue that is nearest in OKLCH lightness and chroma. */
export function fitSrgb(color: Color): Color {
  const wide = toOklch(color);

  if (!isOutOfSrgbGamut(wide)) return toSrgbHex(wide);
  const [lightness, chroma, hue] = parseColor(wide).components;

  // The most colorful in-gamut paint at this lightness, and its distance from the wanted one.
  const nearest = (l: number) => {
    let low = 0;
    let high = chroma;

    for (let step = 0; step < 16; step++) {
      const middle = (low + high) / 2;

      if (isOutOfSrgbGamut(oklch([l, middle, hue]))) high = middle;
      else low = middle;
    }

    return { color: oklch([l, low, hue]), distance: Math.hypot(l - lightness, low - chroma) };
  };

  let start = 0;
  let end = 1;

  // The gamut narrows on both sides of its most colorful point. Very dark hues bulge a little, which
  // can cost up to 0.02 in distance.
  for (let step = 0; step < 24; step++) {
    const third = (end - start) / 3;

    if (nearest(start + third).distance < nearest(end - third).distance) end -= third;
    else start += third;
  }

  return toSrgbHex(nearest((start + end) / 2).color);
}

/** Test before clipping, allowing for six-place rounding along the sRGB boundary. */
export function isOutOfSrgbGamut(color: Color): boolean {
  const space = colorSpaceOf(color);

  if (space === "srgb") return false;
  const epsilon = space === "oklch" ? 0.00001 : 0.000002;

  return linearSrgbOf(color).some((value) => value < -epsilon || value > 1 + epsilon);
}

/** Test whether a color exceeds the Display P3 gamut before clipping. */
export function isOutOfDisplayP3Gamut(color: Color): boolean {
  if (colorSpaceOf(color) !== "oklch") return false;

  return linearP3Of(color).some((value) => value < -0.00001 || value > 1.00001);
}

/** Attach opacity in the authored space without quantizing the alpha channel. */
export function formatCssColor(color: Color, opacity = 1): string {
  if (opacity === 1) return color;
  const space = colorSpaceOf(color);

  if (space === "display-p3" || space === "oklch")
    return color.slice(0, -1) + " / " + String(opacity) + ")";
  const rgb = parseColor(color).components.map((value) => Math.round(value * 255));

  return "rgba(" + rgb.join(", ") + ", " + String(opacity) + ")";
}
