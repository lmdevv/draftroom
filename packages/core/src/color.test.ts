import { assert, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  Color,
  colorSpaceOf,
  formatCssColor,
  isOutOfSrgbGamut,
  parseColor,
  toDisplayP3,
  toSrgbHex,
} from "./color.ts";

const byte = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }));

it.prop(
  "round trips every sampled sRGB byte triplet through linear light and P3",
  [byte, byte, byte],
  (components) => {
    const hex = "#" + components.map((v) => v.toString(16).padStart(2, "0")).join("");
    const wide = toDisplayP3(hex);
    assert.isTrue(Schema.is(Color)(wide));
    assert.isFalse(isOutOfSrgbGamut(wide));
    assert.strictEqual(toSrgbHex(wide), hex);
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
});

it("rejects malformed, translucent and out-of-range stored colors", () => {
  const valid = Schema.is(Color);
  assert.isTrue(valid("#abcDEF"));
  assert.isTrue(valid("color(display-p3 1 0.123456 0)"));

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
  ])
    assert.isFalse(valid(invalid), invalid);
});
