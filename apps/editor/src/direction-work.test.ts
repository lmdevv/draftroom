import { LayerId, newLayer } from "@draftroom/core";
import { describe, expect, it } from "vitest";
import { calmDirections, hasSlowDirections } from "./direction-work.ts";

const slow = "a\u05d0".repeat(30_000);

describe("hasSlowDirections", () => {
  it("looks at the texts of all layers together", () => {
    const box = { x: 0, y: 0, width: 10, height: 10 };

    const layerWith = (text: string, index: number) => ({
      ...newLayer(LayerId.make("layer-" + String(index)), "Text", box),
      text,
    });

    expect(hasSlowDirections([layerWith("שלום world", 1)])).toBe(false);
    expect(hasSlowDirections([layerWith("x", 1), layerWith(slow, 2)])).toBe(true);
    expect(hasSlowDirections(Array(40).fill(slow.slice(0, 2_000)).map(layerWith))).toBe(true);
  });
});

describe("calmDirections", () => {
  it.each([
    ["plain words", "Hello world ".repeat(50_000)],
    ["a chat with a sign in every line", "\u200e[12:30] \u2068Ann\u2069: hi\n".repeat(20_000)],
    ["a page in two languages", "שלום world 12 ".repeat(1_000)],
  ])("keeps %s as they are", (_name, text) => {
    expect(calmDirections(text)).toBe(text);
  });

  it("takes out thousands of signs in one line", () => {
    expect(calmDirections("a" + "\u202e\u2067".repeat(30_000) + "b")).toBe("ab");
    expect(calmDirections("\u2067a\u2069".repeat(30_000))).toBe("a".repeat(30_000));
  });

  it("gives up on letters that change their direction all the time", () => {
    expect(calmDirections(slow)).toBeUndefined();
  });

  it("reads millions of letters without a pause", () => {
    const start = performance.now();
    calmDirections("word \u05d0\n".repeat(400_000));
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});
