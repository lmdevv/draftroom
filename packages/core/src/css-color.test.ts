import { assert, describe, it } from "@effect/vitest";
import { needsColorEngine, parseCssColor } from "./css-color.ts";

describe("CSS colors", () => {
  it("reads every syntax whose value is independent of the browser", () => {
    const cases = [
      ["#1A2b3C", "#1a2b3c", 1],
      ["#abc", "#aabbcc", 1],
      ["#0008", "#000000", 136 / 255],
      ["rgb(1, 2, 3)", "#010203", 1],
      ["rgb(1 2 3 / 50%)", "#010203", 0.5],
      ["RebeccaPurple", "#663399", 1],
      ["yellowgreen", "#9acd32", 1],
      ["transparent", "#000000", 0],
      ["color(display-p3 0.1 1 0 / 0.25)", "color(display-p3 0.1 1 0)", 0.25],
    ] as const;

    for (const [value, color, opacity] of cases)
      assert.deepStrictEqual(parseCssColor(value), { color, opacity }, value);
  });

  it("separates colors for a browser from values that are no color", () => {
    for (const value of ["hsl(0 100% 50%)", "rgb(300,0,0)", "oklch(60% 0.15 50)", "Canvas"]) {
      assert.isUndefined(parseCssColor(value), value);
      assert.isTrue(needsColorEngine(value), value);
    }

    assert.isTrue(needsColorEngine("2px dashed color-mix(in srgb, red, blue)"));

    for (const value of ["", "currentcolor", "nope", "#12", "2px solid red", "url(x)"])
      assert.isFalse(needsColorEngine(value), value);

    assert.isFalse(needsColorEngine("color(display-p3 2 0 0)"));
  });
});
