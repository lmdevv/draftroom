import { assert, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  Color,
  colorSpaceOf,
  colorToOklchChannels,
  displayP3ChannelsOf,
  fitSrgb,
  formatColorNotation,
  formatCssColor,
  formatRowCssCopy,
  hslToSrgbChannels,
  hueFromSliderFraction,
  isOklchInGamut,
  isOutOfDisplayP3Gamut,
  isOutOfSrgbGamut,
  mapOklchToGamut,
  okhsvToOklch,
  oklch,
  oklchGamutCusp,
  oklchToDisplayP3Color,
  oklchToOkhsv,
  oklchToSrgbHex,
  parseColor,
  sliderFractionFromHue,
  srgbChannelsOf,
  srgbChannelsToHsl,
  toDisplayP3,
  toOklch,
  toSrgbHex,
} from "./color.ts";
import {
  needsColorEngine,
  parseColorNotation,
  parseCssColor,
  parseOpaqueCssColor,
  readColorEdit,
} from "./color-input.ts";

const byte = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }));

it.prop(
  "round trips every sampled sRGB byte triplet through linear light, P3 and OKLCH",
  [byte, byte, byte],
  (components) => {
    const hex = "#" + components.map((v) => v.toString(16).padStart(2, "0")).join("");
    const wide = toDisplayP3(hex);
    assert.isTrue(Schema.is(Color)(wide));
    assert.isFalse(isOutOfSrgbGamut(wide));
    assert.isFalse(isOutOfDisplayP3Gamut(wide));
    assert.strictEqual(toSrgbHex(wide), hex);

    const perceptual = toOklch(hex);
    assert.isTrue(Schema.is(Color)(perceptual));
    assert.strictEqual(colorSpaceOf(perceptual), "oklch");
    assert.isFalse(isOutOfSrgbGamut(perceptual));
    assert.isFalse(isOutOfDisplayP3Gamut(perceptual));
    assert.strictEqual(toSrgbHex(perceptual), hex);
  },
);

it("distinguishes the color space from the gamut of its coordinates", () => {
  assert.strictEqual(colorSpaceOf("#Ff0000"), "srgb");
  const red = toDisplayP3("#ff0000");
  assert.strictEqual(red, "color(display-p3 0.917488 0.200287 0.138561)");
  assert.strictEqual(colorSpaceOf(red), "display-p3");
  assert.isFalse(isOutOfSrgbGamut(red));
  assert.isFalse(isOutOfSrgbGamut("color(display-p3 0.5 0.5 0.5)"));
  const wide = "color(display-p3 1 0 0)";
  assert.deepEqual(parseColor(wide), { colorSpace: "display-p3", components: [1, 0, 0] });
  assert.isTrue(isOutOfSrgbGamut(wide));
  assert.strictEqual(toDisplayP3(wide), wide);
  assert.strictEqual(toSrgbHex(wide), "#ff0000");
  assert.strictEqual(formatCssColor(wide), wide);
  assert.strictEqual(formatCssColor(wide, 0.375), "color(display-p3 1 0 0 / 0.375)");
  assert.strictEqual(formatCssColor("#fF0080", 0.375), "rgba(255, 0, 128, 0.375)");

  const p3RedOklch = toOklch(wide);
  assert.strictEqual(colorSpaceOf(p3RedOklch), "oklch");
  assert.isTrue(isOutOfSrgbGamut(p3RedOklch));
  assert.isFalse(isOutOfDisplayP3Gamut(p3RedOklch));

  const backToP3 = parseColor(toDisplayP3(p3RedOklch)).components;
  assert.isBelow(Math.abs(backToP3[0] - 1), 0.00002);
  assert.isBelow(Math.abs(backToP3[1]), 0.00002);
  assert.isBelow(Math.abs(backToP3[2]), 0.00002);
  assert.strictEqual(formatCssColor(p3RedOklch, 0.5), p3RedOklch.slice(0, -1) + " / 0.5)");

  const beyondP3 = oklch([0.7, 0.37, 145]);
  assert.isTrue(isOutOfSrgbGamut(beyondP3));
  assert.isTrue(isOutOfDisplayP3Gamut(beyondP3));
  assert.deepEqual(parseColor(beyondP3), { colorSpace: "oklch", components: [0.7, 0.37, 145] });
});

it("parses OKLCH, OKLab, LCH, Lab, Display P3, RGB, HSL and named CSS colors without losing gamut", () => {
  assert.deepEqual(parseCssColor("rebeccapurple"), { color: "#663399", opacity: 1 });
  assert.deepEqual(parseCssColor("  Tomato "), { color: "#ff6347", opacity: 1 });
  assert.deepEqual(parseCssColor("transparent"), { color: "#000000", opacity: 0 });
  assert.strictEqual(parseOpaqueCssColor("transparent"), undefined);
  assert.strictEqual(parseOpaqueCssColor("white"), "#ffffff");
  assert.strictEqual(parseOpaqueCssColor("808080", { allowBareHex: true }), "#808080");

  assert.deepEqual(parseCssColor("oklch(70% 0.25 145deg / 50%)"), {
    color: "oklch(0.7 0.25 145)",
    opacity: 0.5,
  });
  assert.deepEqual(parseCssColor("oklch(0.65 50% 0.5turn)"), {
    color: "oklch(0.65 0.2 180)",
    opacity: 1,
  });

  // Wide-gamut CIE LCH and CIE Lab colors survive conversion to OKLCH without sRGB clipping.
  const wideLch = parseCssColor("lch(68 110 140 / 0.75)");
  assert.isDefined(wideLch);
  assert.strictEqual(colorSpaceOf(wideLch.color), "oklch");
  assert.strictEqual(wideLch.opacity, 0.75);
  assert.isTrue(isOutOfSrgbGamut(wideLch.color));

  const wideLab = parseCssColor("lab(55 95 75)");
  assert.isDefined(wideLab);
  assert.strictEqual(colorSpaceOf(wideLab.color), "oklch");
  assert.strictEqual(wideLab.opacity, 1);
  assert.isTrue(isOutOfSrgbGamut(wideLab.color));

  // Known sRGB red in CIE Lab D50: lab(54.2917 80.8125 69.8850) -> #ff0000
  const srgbRedFromLab = parseOpaqueCssColor("lab(54.291734 80.812455 69.88504)");
  assert.isDefined(srgbRedFromLab);
  assert.strictEqual(toSrgbHex(srgbRedFromLab), "#ff0000");

  // OKLab wide color
  const wideOklab = parseOpaqueCssColor("oklab(0.65 -0.22 0.16)");
  assert.isDefined(wideOklab);
  assert.isTrue(isOutOfSrgbGamut(wideOklab));

  // HSL and RGB modern syntax
  assert.deepEqual(parseCssColor("hsl(120deg 100% 50% / 25%)"), {
    color: "#00ff00",
    opacity: 0.25,
  });
  assert.deepEqual(parseCssColor("rgb(255 128 0 / 0.5)"), {
    color: "#ff8000",
    opacity: 0.5,
  });

  for (const invalid of [
    "",
    "notacolor",
    "oklch(1.2 0.2 120)",
    "oklch(0.5 -0.1 120)",
    "oklch(0.5 0.2 120 / 2)",
    "lch(110 50 120)",
    "lch(50 -10 120)",
    "lab(120 0 0)",
    "color(display-p3 2 0 0)",
    "oklch(0.5 0.2 120); color: red",
  ])
    assert.isUndefined(parseCssColor(invalid), invalid);
});

it("accepts loose CSS color text when loose mode is enabled while still rejecting invalid values", () => {
  const loose = { allowBareHex: true, loose: true } as const;

  assert.strictEqual(parseOpaqueCssColor("red;", loose), "#ff0000");
  assert.strictEqual(parseOpaqueCssColor("#0f0;", loose), "#00ff00");
  assert.strictEqual(parseOpaqueCssColor("background: blue;", loose), "#0000ff");
  assert.strictEqual(parseOpaqueCssColor("rgb(1 2 3);", loose), "#010203");
  assert.strictEqual(parseOpaqueCssColor("  '  rgb ( 1  2  3 ) ; '  ", loose), "#010203");

  assert.strictEqual(
    parseOpaqueCssColor('  "  background-color: #0f0 !important; " ', loose),
    "#00ff00",
  );

  assert.strictEqual(parseOpaqueCssColor("`#123456`,", loose), "#123456");
  assert.strictEqual(parseOpaqueCssColor("--accent: '#10b981';", loose), "#10b981");

  assert.deepEqual(parseCssColor("color: rgb(1 2 3 / 50%);", loose), {
    color: "#010203",
    opacity: 0.5,
  });

  assert.deepEqual(
    readColorEdit("  'background: #0f0;'  ", "6346ED / 100%", "hex", { loose: true }),
    {
      color: "#00ff00",
    },
  );

  assert.deepEqual(readColorEdit("'9543E7 / 50%';", "6346ED / 100%", "hex", { loose: true }), {
    color: "#9543e7",
    opacity: 0.5,
  });

  for (const invalid of [
    "",
    ";;;",
    "''",
    "notacolor;",
    "oklch(0.5 0.2 120); color: red",
    "background: red; color: blue;",
    "2px solid red;",
    "rgb(300 0 0);",
  ])
    assert.isUndefined(parseCssColor(invalid, loose), invalid);
});

it("separates colors that only a browser can evaluate from values that are no color", () => {
  for (const value of [
    "Canvas",
    "hwb(120 0% 0%)",
    "rgb(300, 0, 0)",
    "color(srgb 1 0 0)",
    "2px dashed color-mix(in srgb, red, rgb(0 0 255))",
  ])
    assert.isTrue(needsColorEngine(value), value);

  for (const value of [
    "",
    "currentcolor",
    "nope",
    "#12",
    "url(x)",
    "2px solid red",
    "2px dashed oklch(60% 0.15 50)",
    "rgba(0, 0, 0, 0.5) 0px 1px 2px, hsl(0 100% 50%) 0px 1px 2px",
  ])
    assert.isFalse(needsColorEngine(value), value);
});

it("rejects malformed, translucent and out-of-range stored colors", () => {
  const valid = Schema.is(Color);
  assert.isTrue(valid("#abcDEF"));
  assert.isTrue(valid("color(display-p3 1 0.123456 0)"));
  assert.isTrue(valid("oklch(0.627955 0.257683 29.2339)"));
  assert.isTrue(valid("oklch(1 0 0)"));

  for (const invalid of [
    "#abc",
    "#abcdef80",
    "color(srgb 1 0 0)",
    "color(display-p3 0 1)",
    "color(display-p3 0, 1, 0)",
    "color(display-p3 NaN 0 0)",
    "color(display-p3 -0.1 0 0)",
    "color(display-p3 1.000001 0 0)",
    "color(display-p3 1 0 0 / 0.5)",
    "color(display-p3 1 0 0);",
    "oklch(0.5 0.2)",
    "oklch(1.1 0.2 120)",
    "oklch(0.5 -0.1 120)",
    "oklch(0.5 0.2 361)",
    "oklch(0.5 0.2 120 / 0.5)",
    "oklch(0.5 0.2 120);",
  ])
    assert.isFalse(valid(invalid), invalid);
});

function rgbBytes(color: Color): readonly [number, number, number] {
  const [r, g, b] = srgbChannelsOf(color);

  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

it("matches the measured OKHSV picker area samples within 1/255 per RGB channel", () => {
  // Samples in sRGB, hue 29.2:
  // (0.75, 0.75) -> L 55.1 C 0.155 RGB 187 69 56
  // (0.50, 0.50) -> L 44.9 C 0.081 RGB 124 66 58
  // near top right -> L 62.6 C 0.251 RGB 252 20 13
  const cases = [
    { s: 0.75, v: 0.75, expectedRgb: [187, 69, 56] as const, expectedL: 0.551, expectedC: 0.155 },
    { s: 0.5, v: 0.5, expectedRgb: [124, 66, 58] as const, expectedL: 0.449, expectedC: 0.081 },
  ];

  for (const sample of cases) {
    const lch = okhsvToOklch(29.2, sample.s, sample.v, "srgb");
    assert.isTrue(isOklchInGamut(lch, "srgb"));
    const rgb = rgbBytes(oklchToSrgbHex(lch));

    for (let i = 0; i < 3; i++)
      assert.isAtMost(
        Math.abs((rgb[i] ?? 0) - (sample.expectedRgb[i] ?? 0)),
        1,
        `s=${sample.s} v=${sample.v} channel ${i}`,
      );

    assert.closeTo(lch[0], sample.expectedL, 0.003);
    assert.closeTo(lch[1], sample.expectedC, 0.003);

    // Exact analytical round trip back to (s, v).
    const back = oklchToOkhsv(lch, "srgb");
    assert.closeTo(back.s, sample.s, 1e-4);
    assert.closeTo(back.v, sample.v, 1e-4);
  }

  // Near top right (RGB 252 20 13, L 62.6 C 0.251) maps near (1, 1) and round-trips exactly.
  const nearCorner = oklchToOkhsv(colorToOklchChannels("#fc140d"), "srgb");
  assert.isAbove(nearCorner.s, 0.97);
  assert.isAbove(nearCorner.v, 0.97);
  const nearCornerLch = okhsvToOklch(29.2, nearCorner.s, nearCorner.v, "srgb");
  assert.deepEqual(rgbBytes(oklchToSrgbHex(nearCornerLch)), [252, 20, 13]);

  // Corners: bottom is black, top-left is white, top-right is vivid cusp.
  assert.strictEqual(oklchToSrgbHex(okhsvToOklch(29.2, 0.5, 0, "srgb")), "#000000");
  assert.strictEqual(oklchToSrgbHex(okhsvToOklch(29.2, 0, 1, "srgb")), "#ffffff");
  assert.strictEqual(oklchToSrgbHex(okhsvToOklch(29.233885, 1, 1, "srgb")), "#ff0000");

  // Display P3 area at hue 302 reaches outside sRGB near (L 56.9, C 0.304).
  const p3TopRight = okhsvToOklch(302, 0.985, 0.985, "display-p3");
  assert.isTrue(isOklchInGamut(p3TopRight, "display-p3"));
  assert.isFalse(isOklchInGamut(p3TopRight, "srgb"));
  assert.closeTo(p3TopRight[0], 0.569, 0.005);
  assert.closeTo(p3TopRight[1], 0.304, 0.006);

  const p3Cusp = oklchGamutCusp(302, "display-p3");
  assert.isAbove(p3Cusp.c, 0.304);
  assert.strictEqual(toSrgbHex(oklchToDisplayP3Color([p3Cusp.l, p3Cusp.c, 302])), "#9e00ff");

  // Display P3 OKHSV round trip.
  const p3Mid = okhsvToOklch(302, 0.7, 0.8, "display-p3");
  const p3Back = oklchToOkhsv(p3Mid, "display-p3");
  assert.closeTo(p3Back.s, 0.7, 1e-4);
  assert.closeTo(p3Back.v, 0.8, 1e-4);
});

it("matches the three measured hue-change gamut rules and restores original L and C when hue fits", () => {
  // Measured table from Paper's color picker:
  // Start (L, C, H) -> New hue -> [closest, maintain chroma, maintain lightness]
  const samples = [
    {
      start: [0.551, 0.155, 29.3] as const,
      hue: 119,
      closest: [0.556, 0.131] as const,
      chroma: [0.657, 0.155] as const,
      lightness: [0.551, 0.132] as const,
    },
    {
      start: [0.551, 0.155, 29.3] as const,
      hue: 211,
      closest: [0.561, 0.097] as const,
      chroma: [0.836, 0.145] as const,
      lightness: [0.551, 0.095] as const,
    },
    {
      start: [0.573, 0.234, 265.3] as const,
      hue: 117,
      closest: [0.595, 0.137] as const,
      chroma: [0.95, 0.218] as const,
      lightness: [0.573, 0.131] as const,
    },
    {
      start: [0.573, 0.234, 265.3] as const,
      hue: 211,
      closest: [0.595, 0.102] as const,
      chroma: [0.836, 0.145] as const,
      lightness: [0.573, 0.099] as const,
    },
  ];

  for (const s of samples) {
    const closest = mapOklchToGamut([s.start[0], s.start[1], s.hue], "srgb", "closest");
    assert.closeTo(closest[0], s.closest[0], 0.002);
    assert.closeTo(closest[1], s.closest[1], 0.002);
    assert.isTrue(isOklchInGamut(closest, "srgb"));

    const chroma = mapOklchToGamut([s.start[0], s.start[1], s.hue], "srgb", "chroma");
    assert.closeTo(chroma[0], s.chroma[0], 0.003);
    assert.closeTo(chroma[1], s.chroma[1], 0.002);
    assert.isTrue(isOklchInGamut(chroma, "srgb"));

    const lightness = mapOklchToGamut([s.start[0], s.start[1], s.hue], "srgb", "lightness");
    assert.closeTo(lightness[0], s.lightness[0], 0.001);
    assert.closeTo(lightness[1], s.lightness[1], 0.003);
    assert.isTrue(isOklchInGamut(lightness, "srgb"));
  }

  // When target hue fits (around 300 deg), all three rules leave L and C unchanged.
  for (const rule of ["closest", "chroma", "lightness"] as const) {
    const mapped = mapOklchToGamut([0.551, 0.155, 300], "srgb", rule);
    assert.closeTo(mapped[0], 0.551, 1e-6);
    assert.closeTo(mapped[1], 0.155, 1e-6);
  }

  // Typing L=60 on #9543e7 while keeping C and H gives #9d4df0.
  const [, c, h] = colorToOklchChannels("#9543e7");
  assert.strictEqual(oklchToSrgbHex(mapOklchToGamut([0.6, c, h], "srgb", "closest")), "#9d4df0");

  // fitSrgb preserves in-gamut colors and maps out-of-gamut P3 into sRGB.
  assert.strictEqual(fitSrgb("#9543e7"), "#9543e7");
  assert.isFalse(isOutOfSrgbGamut(fitSrgb("color(display-p3 1 0 0)")));
});

it("formats and parses picker notations, HSL, Display P3 channels and hue slider fractions", () => {
  const purple = colorToOklchChannels("#9543e7");
  assert.strictEqual(formatColorNotation(purple, "oklch", 0.5), "57% 0.234 302° / 50%");
  assert.strictEqual(formatColorNotation(purple, "hsl", 0.5), "270° 77% 58% / 50%");
  assert.strictEqual(formatColorNotation(purple, "rgb", 0.5), "149 67 231 / 50%");
  assert.strictEqual(formatColorNotation(purple, "hex", 0.5), "9543E7 / 50%");
  assert.strictEqual(formatColorNotation(purple, "p3", 0.5), "0.544 0.281 0.874 / 50%");
  assert.strictEqual(formatColorNotation(purple, "hex"), "9543E7");

  assert.strictEqual(formatRowCssCopy(purple, "rgb", 0.5), "rgb(149 67 231 / 50%)");
  assert.strictEqual(formatRowCssCopy(purple, "rgb", 1), "rgb(149 67 231)");
  assert.strictEqual(
    formatRowCssCopy(purple, "p3", 0.5),
    "color(display-p3 0.544 0.281 0.874 / 50%)",
  );

  assert.deepEqual(parseColorNotation("9543E7 / 50%", "hex", 1), {
    color: "#9543e7",
    opacity: 0.5,
  });
  assert.deepEqual(parseColorNotation("149 67 231 / 50%", "rgb", 1), {
    color: "#9543e7",
    opacity: 0.5,
  });
  assert.deepEqual(parseColorNotation("270° 77% 58% / 50%", "hsl", 1)?.opacity, 0.5);
  assert.strictEqual(
    parseColorNotation("57% 0.234 302° / 50%", "oklch", 1)?.color,
    "oklch(0.57 0.234 302)",
  );
  assert.deepEqual(parseColorNotation("0.543 0.281 0.873 / 50%", "p3", 1), {
    color: "color(display-p3 0.543 0.281 0.873)",
    opacity: 0.5,
  });
  // Omitting opacity preserves fallbackOpacity.
  assert.deepEqual(parseColorNotation("9543E7", "hex", 0.4), {
    color: "#9543e7",
    opacity: 0.4,
  });

  // Hue slider has sRGB red (~29.2 deg) at top (0) and ~209.2 deg halfway down (0.5).
  assert.closeTo(hueFromSliderFraction(0), 29.233885, 1e-4);
  assert.closeTo(hueFromSliderFraction(0.5), 209.233885, 1e-4);
  assert.closeTo(sliderFractionFromHue(29.233885), 0, 1e-6);
  assert.closeTo(sliderFractionFromHue(209.233885), 0.5, 1e-6);

  // HSL round trip and P3 channel extraction.
  const hsl = srgbChannelsToHsl(srgbChannelsOf("#9543e7"));
  const backRgb = hslToSrgbChannels(hsl);
  assert.closeTo(backRgb[0] * 255, 149, 0.5);
  assert.closeTo(backRgb[1] * 255, 67, 0.5);
  assert.closeTo(backRgb[2] * 255, 231, 0.5);

  const p3Ch = displayP3ChannelsOf("#9543e7");
  assert.closeTo(p3Ch[0], 0.543, 0.002);
  assert.closeTo(p3Ch[1], 0.281, 0.002);
  assert.closeTo(p3Ch[2], 0.873, 0.002);
});

it.prop(
  "keeps every sRGB color when it is fitted into sRGB or Display P3",
  [byte, byte, byte],
  ([r, g, b]) => {
    const color = "#" + [r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("");
    const lch = colorToOklchChannels(color);

    for (const gamut of ["srgb", "display-p3"] as const)
      for (const rule of ["closest", "chroma", "lightness"] as const)
        assert.strictEqual(oklchToSrgbHex(mapOklchToGamut(lch, gamut, rule)), color);
  },
);

it("keeps dark blues, where the sRGB gamut bends inwards", () => {
  for (const color of ["#0007e5", "#0000ff", "#0012c8", "#00109a"])
    assert.strictEqual(
      oklchToSrgbHex(mapOklchToGamut(colorToOklchChannels(color), "srgb", "closest")),
      color,
    );
});

it("reads short hex and hex with opacity without a number sign", () => {
  assert.deepEqual(parseColorNotation("fff", "hex", 0.4), { color: "#ffffff", opacity: 0.4 });
  assert.deepEqual(parseColorNotation("9543E780", "hex", 1), {
    color: "#9543e7",
    opacity: 128 / 255,
  });
  assert.deepEqual(parseColorNotation("f00 / 30%", "hex", 1), { color: "#ff0000", opacity: 0.3 });
  assert.strictEqual(parseOpaqueCssColor("fff", { allowBareHex: true }), "#ffffff");
  assert.isUndefined(parseOpaqueCssColor("fff"));
});

it("reads only the part of an entry that differs from the shown text", () => {
  assert.deepEqual(readColorEdit("9543E7 / 40%", "9543E7 / 50%", "hex"), { opacity: 0.4 });
  assert.deepEqual(readColorEdit("#9543e7/40%", "9543E7 / 50%", "hex"), { opacity: 0.4 });
  assert.deepEqual(readColorEdit("10B981 / 50%", "9543E7 / 50%", "hex"), { color: "#10b981" });
  assert.deepEqual(readColorEdit("10B981", "9543E7 / 50%", "hex"), { color: "#10b981" });
  assert.deepEqual(readColorEdit("10B981 / 20%", "9543E7 / 50%", "hex"), {
    color: "#10b981",
    opacity: 0.2,
  });
  assert.deepEqual(readColorEdit("10b98180", "9543E7 / 50%", "hex"), {
    color: "#10b981",
    opacity: 128 / 255,
  });
  assert.deepEqual(readColorEdit("270° 77% 58% / 5%", "270° 77% 58% / 50%", "hsl"), {
    opacity: 0.05,
  });
  // A mixed part reads as a dash.
  assert.deepEqual(readColorEdit("– / 30%", "– / –", "hex"), { opacity: 0.3 });
  assert.deepEqual(readColorEdit("ff0000 / –", "– / –", "hex"), { color: "#ff0000" });
  assert.deepEqual(readColorEdit(" 9543e7  /  50% ", "9543E7 / 50%", "hex"), {});
  assert.isUndefined(readColorEdit("9543E7 / 400%", "9543E7 / 50%", "hex"));
  assert.isUndefined(readColorEdit("nothing", "9543E7 / 50%", "hex"));
});
