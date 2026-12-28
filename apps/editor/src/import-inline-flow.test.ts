import { describe, expect, it } from "vitest";
import { listItemMarker, toAlpha, toRoman } from "./import-inline-flow.ts";

describe("list marker formatting", () => {
  it("formats unordered and ordered list markers accurately", () => {
    expect(listItemMarker("UL", "", 1)).toBe("•");
    expect(listItemMarker("UL", "circle", 1)).toBe("◦");
    expect(listItemMarker("UL", "square", 1)).toBe("▪");
    expect(listItemMarker("UL", "none", 1)).toBeUndefined();
    expect(listItemMarker("OL", "", 3)).toBe("3.");
    expect(listItemMarker("OL", "lower-alpha", 1)).toBe("a.");
    expect(listItemMarker("OL", "upper-alpha", 27)).toBe("AA.");
    expect(listItemMarker("OL", "lower-roman", 4)).toBe("iv.");
    expect(listItemMarker("OL", "upper-roman", 9)).toBe("IX.");
    expect(listItemMarker("OL", "lower-latin", 2)).toBe("b.");
    expect(listItemMarker("OL", "upper-latin", 26)).toBe("Z.");
    expect(listItemMarker("OL", "unknown", 5)).toBe("5.");
    expect(listItemMarker("UL", "unknown", 5)).toBe("•");
    expect(toAlpha(0)).toBe("0");
    expect(toAlpha(26)).toBe("z");
    expect(toAlpha(27)).toBe("aa");
    expect(toRoman(0)).toBe("0");
    expect(toRoman(14)).toBe("XIV");
    expect(toRoman(1994)).toBe("MCMXCIV");
    expect(toRoman(4000)).toBe("4000");
  });
});
