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

/** Target RGB display gamut used by the floating color picker and gamut mappers. */
export type Gamut = "srgb" | "display-p3";

/** Policy for fitting out-of-gamut lightness and chroma when changing OKLCH hue. */
export const HueChangeRule = Schema.Literals(["closest", "chroma", "lightness"]);

export type HueChangeRule = typeof HueChangeRule.Type;

/** Bottom-field display and input notation on the sRGB tab of the floating color picker. */
export const ColorNotation = Schema.Literals(["hex", "rgb", "hsl", "oklch"]);

export type ColorNotation = typeof ColorNotation.Type;

/** Maximum-chroma OKLCH cusp `(l, c)` of a display gamut at a fixed hue. */
export type GamutCusp = { readonly l: number; readonly c: number };

/** Normalized 2D OKHSV picker coordinates `(s, v)` in `[0, 1]`. */
export type OkhsvCoords = { readonly s: number; readonly v: number };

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
  if (colorSpaceOf(color) === "srgb") return color.toLowerCase();

  if (!isOutOfSrgbGamut(color)) return toSrgbHex(color);

  return oklchToSrgbHex(mapOklchToGamut(colorToOklchChannels(color), "srgb", "closest"));
}

/** Read any document color as clamped gamma-encoded Display P3 `[r, g, b]` in `[0, 1]`. */
export function displayP3ChannelsOf(color: Color): Channels {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "display-p3") return parsed.components;
  const [r, g, b] = linearP3Of(color);

  return [
    encode(Math.max(0, Math.min(1, r))),
    encode(Math.max(0, Math.min(1, g))),
    encode(Math.max(0, Math.min(1, b))),
  ];
}

/** Convert gamma-encoded sRGB `[r, g, b]` in `[0, 1]` to HSL `[H (0..360), S (0..100), L (0..100)]`. */
export function srgbChannelsToHsl([r, g, b]: Channels): Channels {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;

  if (delta <= 1e-7) return [0, 0, lightness * 100];

  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / Math.max(1e-7, max + min);

  let hue: number;

  if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) * 60;
  else if (max === g) hue = ((b - r) / delta + 2) * 60;
  else hue = ((r - g) / delta + 4) * 60;

  return [((hue % 360) + 360) % 360, saturation * 100, lightness * 100];
}

/** Convert HSL `[H (deg), S (0..100), L (0..100)]` to gamma-encoded sRGB `[r, g, b]` in `[0, 1]`. */
export function hslToSrgbChannels([h, sPercent, lPercent]: Channels): Channels {
  const hue = ((h % 360) + 360) % 360;
  const s = Math.max(0, Math.min(1, sPercent / 100));
  const l = Math.max(0, Math.min(1, lPercent / 100));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;

  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  return [r + m, g + m, b + m];
}

/** Convert OKLCH `[L, C, H]` directly to clamped six-digit sRGB hex. */
export function oklchToSrgbHex(lch: Channels): Color {
  return srgbHexFromChannels(oklabToSrgbChannels(oklchChannelsToOklab(lch)));
}

/** Convert OKLCH `[L, C, H]` directly to clamped `color(display-p3 r g b)`. */
export function oklchToDisplayP3Color(lch: Channels): Color {
  return displayP3(oklabToDisplayP3Channels(oklchChannelsToOklab(lch)));
}

function oklabToLinearGamut(lab: Channels, gamut: Gamut): Channels {
  const xyz = oklabToXyzD65(lab);

  return gamut === "srgb" ? xyzD65ToLinearSrgb(xyz) : xyzD65ToLinearP3(xyz);
}

function linearInGamut([r, g, b]: Channels, epsilon = 1e-6): boolean {
  return (
    r >= -epsilon &&
    r <= 1 + epsilon &&
    g >= -epsilon &&
    g <= 1 + epsilon &&
    b >= -epsilon &&
    b <= 1 + epsilon
  );
}

/** Test whether OKLCH `[L, C, H]` fits inside the target RGB gamut without clipping. */
export function isOklchInGamut([l, c, h]: Channels, gamut: Gamut): boolean {
  if (l < -1e-6 || l > 1 + 1e-6 || c < -1e-6) return false;

  return linearInGamut(oklabToLinearGamut(oklchChannelsToOklab([l, c, h]), gamut), 1e-5);
}

/** Binary search the largest chroma inside `gamut` at a fixed OKLCH lightness and hue. */
export function maxOklchChroma(lightness: number, hue: number, gamut: Gamut): number {
  const L = Math.max(0, Math.min(1, lightness));

  if (L <= 0 || L >= 1) return 0;
  const rad = (hue * Math.PI) / 180;
  const aUnit = Math.cos(rad);
  const bUnit = Math.sin(rad);
  let low = 0;
  let high = 0.5;

  for (let step = 0; step < 32; step++) {
    const mid = (low + high) / 2;

    if (linearInGamut(oklabToLinearGamut([L, mid * aUnit, mid * bUnit], gamut), 1e-7)) low = mid;
    else high = mid;
  }

  return low;
}

const goldenRatio = (Math.sqrt(5) - 1) / 2;

/** Find the OKLCH cusp `(L, C)` of maximum chroma in `gamut` for a given hue in degrees. */
export function oklchGamutCusp(hue: number, gamut: Gamut): GamutCusp {
  let low = 0;
  let high = 1;
  let x1 = high - goldenRatio * (high - low);
  let x2 = low + goldenRatio * (high - low);
  let f1 = maxOklchChroma(x1, hue, gamut);
  let f2 = maxOklchChroma(x2, hue, gamut);

  for (let step = 0; step < 36; step++) {
    if (f1 < f2) {
      low = x1;
      x1 = x2;
      f1 = f2;
      x2 = low + goldenRatio * (high - low);
      f2 = maxOklchChroma(x2, hue, gamut);
    } else {
      high = x2;
      x2 = x1;
      f2 = f1;
      x1 = high - goldenRatio * (high - low);
      f1 = maxOklchChroma(x1, hue, gamut);
    }
  }

  const l = (low + high) / 2;

  return { l, c: maxOklchChroma(l, hue, gamut) };
}

/**
 * Map OKLCH `[L, C, H]` into `gamut` according to the chosen hue-change rule:
 * - `"closest"`: minimize Euclidean distance in the constant-hue `(L, C)` plane.
 * - `"chroma"`: keep chroma (capped at the cusp) and move lightness minimally toward the cusp.
 * - `"lightness"`: keep lightness and clamp chroma to the gamut boundary.
 * In-gamut inputs are returned unchanged.
 */
export function mapOklchToGamut(
  [lightness, chroma, hue]: Channels,
  gamut: Gamut,
  rule: HueChangeRule,
): Channels {
  const L = Math.max(0, Math.min(1, lightness));
  const C = Math.max(0, chroma);
  const H = normalizeHue(hue);

  // Around pure blue the gamut bends inwards, so a color can fit above the chroma found by the search.
  if (isOklchInGamut([L, C, H], gamut) || C <= maxOklchChroma(L, H, gamut) + 1e-6) return [L, C, H];

  if (rule === "lightness") return [L, Math.min(C, maxOklchChroma(L, H, gamut)), H];

  if (rule === "chroma") {
    const cusp = oklchGamutCusp(H, gamut);

    if (C >= cusp.c) return [cusp.l, cusp.c, H];

    if (L < cusp.l) {
      let low = L;
      let high = cusp.l;

      for (let step = 0; step < 32; step++) {
        const mid = (low + high) / 2;

        if (maxOklchChroma(mid, H, gamut) >= C) high = mid;
        else low = mid;
      }

      return [high, C, H];
    }

    let low = cusp.l;
    let high = L;

    for (let step = 0; step < 32; step++) {
      const mid = (low + high) / 2;

      if (maxOklchChroma(mid, H, gamut) >= C) low = mid;
      else high = mid;
    }

    return [low, C, H];
  }

  let start = 0;
  let end = 1;

  for (let step = 0; step < 32; step++) {
    const third = (end - start) / 3;
    const l1 = start + third;
    const l2 = end - third;
    const d1 = Math.hypot(l1 - L, Math.min(C, maxOklchChroma(l1, H, gamut)) - C);
    const d2 = Math.hypot(l2 - L, Math.min(C, maxOklchChroma(l2, H, gamut)) - C);

    if (d1 < d2) end = l2;
    else start = l1;
  }

  const bestL = (start + end) / 2;

  return [bestL, Math.min(C, maxOklchChroma(bestL, H, gamut)), H];
}

/*
 * OKHSV perceptual color picker space.
 * Based on Björn Ottosson's public description of OKHSV ("Two new color spaces for color picking",
 * 2021, https://bottosson.github.io/posts/colorpicker/, MIT License), generalized from sRGB to any
 * RGB gamut via `oklchGamutCusp`. `okhsvS0` is tuned to 0.54 (from 0.5) so all measured picker
 * samples match within 1/255 per RGB channel while keeping exact gamut containment and exact inverse.
 */
const okhsvK1 = 0.206;

const okhsvK2 = 0.03;

const okhsvK3 = (1 + okhsvK1) / (1 + okhsvK2);

const okhsvS0 = 0.54;

function okhsvToe(x: number): number {
  const clamped = Math.max(0, x);

  return (
    0.5 *
    (okhsvK3 * clamped -
      okhsvK1 +
      Math.sqrt((okhsvK3 * clamped - okhsvK1) ** 2 + 4 * okhsvK2 * okhsvK3 * clamped))
  );
}

function okhsvToeInv(x: number): number {
  const clamped = Math.max(0, x);

  return (clamped * clamped + okhsvK1 * clamped) / (okhsvK3 * (clamped + okhsvK2));
}

/** Map 2D OKHSV picker coordinates `(s, v)` in `[0, 1]` at OKLCH `hue` (deg) into in-gamut OKLCH `[L, C, H]`. */
export function okhsvToOklch(
  hue: number,
  saturation: number,
  value: number,
  gamut: Gamut,
): Channels {
  const H = normalizeHue(hue);
  const s = Math.max(0, Math.min(1, saturation));
  const v = Math.max(0, Math.min(1, value));

  if (v <= 0) return [0, 0, H];

  if (s <= 0) return [Math.min(1, okhsvToeInv(v)), 0, H];

  const cusp = oklchGamutCusp(H, gamut);
  const sMax = cusp.c / cusp.l;
  const tMax = cusp.c / (1 - cusp.l);
  const k = 1 - okhsvS0 / sMax;
  const denom = okhsvS0 + tMax - tMax * k * s;
  const lv = 1 - (s * okhsvS0) / denom;
  const cv = (s * tMax * okhsvS0) / denom;

  const lvt = okhsvToeInv(lv);
  const cvt = (cv * lvt) / lv;

  const lRaw = v * lv;
  const lNew = okhsvToeInv(lRaw);
  const cNew = (v * cv * lNew) / lRaw;

  const rad = (H * Math.PI) / 180;
  const rgbScale = oklabToLinearGamut([lvt, Math.cos(rad) * cvt, Math.sin(rad) * cvt], gamut);
  const peak = Math.max(rgbScale[0], rgbScale[1], rgbScale[2], 1e-12);
  const scaleL = Math.cbrt(1 / peak);

  return [Math.max(0, Math.min(1, lNew * scaleL)), Math.max(0, cNew * scaleL), H];
}

/** Exact inverse of {@link okhsvToOklch}: map OKLCH `[L, C, H]` to 2D picker coordinates `(s, v)` in `[0, 1]`. */
export function oklchToOkhsv([lightness, chroma, hue]: Channels, gamut: Gamut): OkhsvCoords {
  const L = Math.max(0, Math.min(1, lightness));
  const C = Math.max(0, chroma);

  if (L <= 1e-7) return { s: 0, v: 0 };

  if (C <= 1e-7) return { s: 0, v: Math.max(0, Math.min(1, okhsvToe(L))) };

  const H = normalizeHue(hue);
  const cusp = oklchGamutCusp(H, gamut);
  const sMax = cusp.c / cusp.l;
  const tMax = cusp.c / (1 - cusp.l);
  const k = 1 - okhsvS0 / sMax;

  const t = tMax / (C + L * tMax);
  const lv = t * L;
  const cv = t * C;

  const lvt = okhsvToeInv(lv);
  const cvt = (cv * lvt) / lv;
  const rad = (H * Math.PI) / 180;
  const rgbScale = oklabToLinearGamut([lvt, Math.cos(rad) * cvt, Math.sin(rad) * cvt], gamut);
  const peak = Math.max(rgbScale[0], rgbScale[1], rgbScale[2], 1e-12);
  const scaleL = Math.cbrt(1 / peak);

  const lUnscaled = L / scaleL;
  const lToe = okhsvToe(lUnscaled);
  const v = lv > 0 ? lToe / lv : 0;
  const s = ((okhsvS0 + tMax) * cv) / (tMax * okhsvS0 + tMax * k * cv);

  return {
    s: Math.max(0, Math.min(1, s)),
    v: Math.max(0, Math.min(1, v)),
  };
}

/**
 * Fill an RGBA `Uint8ClampedArray` (`width * height * 4` bytes) with the 2D OKHSV plane for `hue`
 * and `gamut` (saturation left-to-right, value bottom-to-top). Precomputes the hue cusp once and
 * each column's top-edge gamut scale once so live hue dragging stays under 2 ms.
 */
export function fillOkhsvImageData(
  hue: number,
  gamut: Gamut,
  width: number,
  height: number,
  target: Uint8ClampedArray,
): void {
  const H = normalizeHue(hue);
  const cusp = oklchGamutCusp(H, gamut);
  const sMax = cusp.c / cusp.l;
  const tMax = cusp.c / (1 - cusp.l);
  const k = 1 - okhsvS0 / sMax;
  const rad = (H * Math.PI) / 180;
  const cosH = Math.cos(rad);
  const sinH = Math.sin(rad);

  const lvs = new Float64Array(width);
  const cvs = new Float64Array(width);
  const scales = new Float64Array(width);
  const xDenom = Math.max(1, width - 1);
  const yDenom = Math.max(1, height - 1);

  for (let x = 0; x < width; x++) {
    const s = x / xDenom;

    if (s <= 0) {
      lvs[x] = 1;
      cvs[x] = 0;
      scales[x] = 1;
    } else {
      const denom = okhsvS0 + tMax - tMax * k * s;
      const lv = 1 - (s * okhsvS0) / denom;
      const cv = (s * tMax * okhsvS0) / denom;
      const lvt = okhsvToeInv(lv);
      const cvt = (cv * lvt) / lv;
      const rgbScale = oklabToLinearGamut([lvt, cosH * cvt, sinH * cvt], gamut);
      const peak = Math.max(rgbScale[0], rgbScale[1], rgbScale[2], 1e-12);
      lvs[x] = lv;
      cvs[x] = cv;
      scales[x] = Math.cbrt(1 / peak);
    }
  }

  for (let y = 0; y < height; y++) {
    const v = 1 - y / yDenom;
    const rowOffset = y * width * 4;

    for (let x = 0; x < width; x++) {
      const offset = rowOffset + x * 4;

      if (v <= 0) {
        target[offset] = 0;
        target[offset + 1] = 0;
        target[offset + 2] = 0;
        target[offset + 3] = 255;
        continue;
      }

      const lv = lvs[x] ?? 1;
      const cv = cvs[x] ?? 0;
      const scaleL = scales[x] ?? 1;
      const lRaw = v * lv;
      const lNew = okhsvToeInv(lRaw);
      const L = Math.max(0, Math.min(1, lNew * scaleL));
      const C = cv === 0 ? 0 : Math.max(0, ((v * cv * lNew) / lRaw) * scaleL);
      const [lr, lg, lb] = oklabToLinearGamut([L, C * cosH, C * sinH], gamut);
      target[offset] = Math.round(encode(Math.max(0, Math.min(1, lr))) * 255);
      target[offset + 1] = Math.round(encode(Math.max(0, Math.min(1, lg))) * 255);
      target[offset + 2] = Math.round(encode(Math.max(0, Math.min(1, lb))) * 255);
      target[offset + 3] = 255;
    }
  }
}

/** OKLCH hue (degrees) of sRGB red (`#ff0000`), placed at the top of the vertical hue slider. */
export const HUE_SLIDER_ORIGIN = 29.233885;

/** Convert a vertical hue slider position `t` in `[0, 1]` (top to bottom) to OKLCH degrees. */
export function hueFromSliderFraction(fraction: number): number {
  const t = Math.max(0, Math.min(1, fraction));

  return normalizeHue(HUE_SLIDER_ORIGIN + t * 360);
}

/** Convert OKLCH degrees to a vertical hue slider position `t` in `[0, 1]` (top to bottom). */
export function sliderFractionFromHue(hue: number): number {
  const delta = (((hue - HUE_SLIDER_ORIGIN) % 360) + 360) % 360;

  return delta / 360;
}

function formatFixed(value: number, places: number): string {
  const cleaned = clean(value, places);

  return places === 0 ? String(Math.round(cleaned)) : cleaned.toFixed(places);
}

/** Format a color in the compact bottom-field notation (optionally with `/ N%` opacity). */
export function formatColorNotation(
  lch: Channels,
  notation: ColorNotation | "p3",
  opacity?: number,
): string {
  const [L, C, H] = lch;
  let base: string;

  switch (notation) {
    case "oklch":
      base =
        String(Math.round(Math.max(0, Math.min(1, L)) * 100)) +
        "% " +
        formatFixed(Math.max(0, C), 3) +
        " " +
        String(Math.round(normalizeHue(H))) +
        "°";
      break;
    case "hsl": {
      const [hh, hs, hl] = srgbChannelsToHsl(oklabToSrgbChannels(oklchChannelsToOklab(lch)));
      base =
        String(Math.round(hh)) +
        "° " +
        String(Math.round(hs)) +
        "% " +
        String(Math.round(hl)) +
        "%";
      break;
    }

    case "rgb": {
      const [r, g, b] = oklabToSrgbChannels(oklchChannelsToOklab(lch)).map((v) =>
        Math.round(Math.max(0, Math.min(1, v)) * 255),
      );

      base = String(r) + " " + String(g) + " " + String(b);
      break;
    }

    case "hex":
      base = oklchToSrgbHex(lch).slice(1).toUpperCase();
      break;
    case "p3": {
      const [r, g, b] = oklabToDisplayP3Channels(oklchChannelsToOklab(lch));
      base = formatFixed(r, 3) + " " + formatFixed(g, 3) + " " + formatFixed(b, 3);
      break;
    }
  }

  return opacity === undefined
    ? base
    : base + " / " + String(Math.round(Math.max(0, Math.min(1, opacity)) * 100)) + "%";
}

/** Format a CSS Color 4 string for the per-row Copy button in the floating color picker. */
export function formatRowCssCopy(
  lch: Channels,
  row: "oklch" | "hsl" | "rgb" | "oklab" | "p3",
  opacity?: number,
): string {
  const alpha =
    opacity !== undefined && opacity < 1
      ? " / " + String(Math.round(Math.max(0, Math.min(1, opacity)) * 100)) + "%"
      : "";

  const lab = oklchChannelsToOklab(lch);

  switch (row) {
    case "oklch":
      return (
        "oklch(" +
        formatFixed(Math.max(0, Math.min(1, lch[0])) * 100, 1) +
        "% " +
        formatFixed(Math.max(0, lch[1]), 3) +
        " " +
        formatFixed(normalizeHue(lch[2]), 1) +
        alpha +
        ")"
      );
    case "oklab":
      return (
        "oklab(" +
        formatFixed(Math.max(0, Math.min(1, lab[0])) * 100, 1) +
        "% " +
        formatFixed(lab[1], 3) +
        " " +
        formatFixed(lab[2], 3) +
        alpha +
        ")"
      );
    case "hsl": {
      const [hh, hs, hl] = srgbChannelsToHsl(oklabToSrgbChannels(lab));

      return (
        "hsl(" +
        formatFixed(hh, 1) +
        " " +
        formatFixed(hs, 1) +
        "% " +
        formatFixed(hl, 1) +
        "%" +
        alpha +
        ")"
      );
    }

    case "rgb": {
      const [r, g, b] = oklabToSrgbChannels(lab).map((v) =>
        Math.round(Math.max(0, Math.min(1, v)) * 255),
      );

      return "rgb(" + String(r) + " " + String(g) + " " + String(b) + alpha + ")";
    }

    case "p3": {
      const [r, g, b] = oklabToDisplayP3Channels(lab);

      return (
        "color(display-p3 " +
        formatFixed(r, 3) +
        " " +
        formatFixed(g, 3) +
        " " +
        formatFixed(b, 3) +
        alpha +
        ")"
      );
    }
  }

  return row satisfies never;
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
