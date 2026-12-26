import { expect, it } from "vitest";
import { fillerSentence, fillerText } from "./filler-text.ts";

it("fills a box as far as whole words allow", () => {
  for (let limit = 8; limit < 4000; limit += 37) {
    const text = fillerText((passage) => passage.length <= limit);
    expect(text.length).toBeLessThanOrEqual(limit);
    expect(text.length).toBeGreaterThan(limit - 16);
    expect(text.endsWith(".")).toBe(true);
    expect(text).not.toContain(",.");
  }
});

it("keeps one word when the box is too small for any", () => {
  expect(fillerText(() => false)).toBe("Small.");
  expect(fillerSentence).toBe("Small boats leave before the light reaches the water.");
});
