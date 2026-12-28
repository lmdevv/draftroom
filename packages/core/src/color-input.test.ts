import { assert, describe, it } from "@effect/vitest";
import { ColorTokenId, parseTokenColor, readTokenColorReference } from "./index.ts";

const brand = ColorTokenId.make("brand");

const lookup = (id: string) => (id === brand ? { id: brand, color: "#112233" } : undefined);

describe("a color that names a token", () => {
  for (const fallback of [
    "#ff0000",
    "rgb(255, 0, 0)",
    "rgba(255 0 0 / 40%)",
    "color(display-p3 1 0 0)",
    "oklch(62% 0.2 30)",
    " red ",
  ]) {
    it("takes the token's color with the fallback " + fallback, () => {
      const linked = { color: "#112233", colorToken: brand };
      const paint = "var(--color-brand, " + fallback + ")";
      assert.deepStrictEqual(parseTokenColor(paint, lookup), { ...linked, opacity: 1 });
      assert.deepStrictEqual(
        parseTokenColor("color-mix(in srgb, " + paint + " 40%, transparent)", lookup),
        { ...linked, opacity: 0.4 },
      );
      assert.strictEqual(readTokenColorReference(paint)?.fallback, fallback.trim());
    });
  }

  it("needs a known token and matching parentheses", () => {
    for (const value of [
      "var(--color-missing, #ff0000)",
      "var(--color-brand, rgb(1, 2, 3)",
      "var(--color-brand, rgb(1, 2, 3)))",
      "var(--color-brand) red",
      "color-mix(in srgb, var(--color-brand) 140%, transparent)",
    ])
      assert.isUndefined(parseTokenColor(value, lookup), value);
  });

  it("refuses long text at once", () => {
    const long = 100_000;
    const start = performance.now();

    for (const part of [" ", "a", "(", ")", "()", "a(", " , ", "-"]) {
      const text = part.repeat(long);

      for (const value of [
        "var(--color-brand," + text,
        "var(--color-brand" + text + "x",
        "color-mix(in srgb, var(--color-brand," + text + ") 40%, transparent",
        "color-mix(in srgb, var(--color-brand, rgb(" + text + ") 40%, transparent",
      ])
        assert.isUndefined(parseTokenColor(value, lookup));
    }

    assert.isBelow(performance.now() - start, 2_000);
  });
});
