import { assert, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  Color,
  colorSpaceOf,
  formatCssColor,
  isOutOfDisplayP3Gamut,
  isOutOfSrgbGamut,
  oklch,
  parseColor,
  toDisplayP3,
  toOklch,
  toSrgbHex,
} from "./color.ts";
import { needsColorEngine, parseCssColor, parseOpaqueCssColor } from "./color-input.ts";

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
