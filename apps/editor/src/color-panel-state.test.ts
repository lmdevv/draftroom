import { assert, it } from "vitest";
import { colorToOklchChannels, isOutOfSrgbGamut } from "@draftroom/core";
import {
  areaPoint,
  gamutFor,
  hueAt,
  hueHeight,
  withAreaPoint,
  withHue,
  withLch,
  workingColor,
  workingFor,
  writeExact,
  type ColorOutput,
} from "./color-panel-state.ts";

const srgb: ColorOutput = { gamut: "srgb", notation: "hex", hexOnly: false };

const p3: ColorOutput = { gamut: "display-p3", notation: "hex", hexOnly: false };

it("saves the closest sRGB color and keeps the typed numbers", () => {
  const start = workingColor("#9543e7");
  const typed = withLch(start, [0.71, start.lch[1], start.lch[2]], srgb);
  assert.strictEqual(typed.paint, "#b374ff");
  assert.strictEqual(typed.lch[0], 0.71);
  assert.strictEqual(typed.lch[1], start.lch[1]);
  const [, , hue] = typed.lch;
  const away = withHue(typed, 120, "closest", srgb);
  assert.notStrictEqual(away.lch[1], typed.lch[1]);
  assert.deepEqual(withHue(away, hue, "closest", srgb), typed);
});

it("saves OKLCH inside the gamut of the open tab", () => {
  const start = workingColor("#9543e7");
  const bright = [0.71, 0.3, start.lch[2]] as const;
  assert.isFalse(isOutOfSrgbGamut(withLch(start, bright, { ...srgb, notation: "oklch" }).paint));
  assert.isTrue(isOutOfSrgbGamut(withLch(start, bright, { ...p3, notation: "oklch" }).paint));
  assert.match(withLch(start, bright, p3).paint, /^color\(display-p3 /);
  assert.match(withLch(start, bright, { ...srgb, hexOnly: true }).paint, /^#/);
});

it("starts afresh for a paint that came from elsewhere, and keeps the hue of a gray", () => {
  const typed = withLch(workingColor("#9543e7"), [0.71, 0.3, 200], srgb);
  assert.strictEqual(workingFor(typed, typed.paint.toUpperCase()), typed);
  assert.deepEqual(workingFor(typed, "#10b981"), workingColor("#10b981"));
  assert.strictEqual(workingFor(typed, "#808080").lch[2], 200);
});

it("keeps the marker at the picked spot, also where many spots are one color", () => {
  const black = withAreaPoint(workingColor("#9543e7"), { s: 0.7, v: 0 }, srgb);
  assert.strictEqual(black.paint, "#000000");
  assert.deepEqual(areaPoint(black, "srgb"), { s: 0.7, v: 0 });
  assert.strictEqual(withAreaPoint(black, { s: 0.7, v: 0.5 }, srgb).lch[2], black.lch[2]);
});

it("keeps a written color that fits, and fits one that does not", () => {
  const wide = "color(display-p3 1 0 0)";
  assert.strictEqual(writeExact(wide, p3), wide);
  assert.match(writeExact(wide, srgb), /^#ff/);
  assert.match(writeExact("#10b981", { ...srgb, notation: "oklch" }), /^oklch\(/);
  assert.strictEqual(gamutFor(wide, true), "display-p3");
  assert.strictEqual(gamutFor(wide, false), "srgb");
});

it("ends the hue slider before its top color returns", () => {
  for (const fraction of [0, 0.2, 0.5, 0.99]) {
    assert.closeTo(hueHeight(hueAt(fraction)), fraction, 1e-6);
  }

  assert.isAbove(hueHeight(hueAt(1)), 0.99);
  assert.isAbove(hueHeight(hueAt(2)), 0.99);
  assert.strictEqual(hueHeight(hueAt(-1)), 0);
  assert.closeTo(hueAt(0), colorToOklchChannels("#ff0000")[2], 1e-3);
});
