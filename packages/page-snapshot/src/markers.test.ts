import { describe, expect, it } from "vitest";
import { counterText } from "./markers.ts";

describe("list numbers", () => {
  it("writes numbers, letters and Roman numerals as a browser does", () => {
    expect(counterText("decimal", 3)).toBe("3");
    expect(counterText("decimal-leading-zero", 3)).toBe("03");
    expect(counterText("lower-alpha", 1)).toBe("a");
    expect(counterText("upper-alpha", 27)).toBe("AA");
    expect(counterText("lower-latin", 2)).toBe("b");
    expect(counterText("upper-latin", 26)).toBe("Z");
    expect(counterText("lower-roman", 4)).toBe("iv");
    expect(counterText("upper-roman", 9)).toBe("IX");
    expect(counterText("upper-roman", 14)).toBe("XIV");
    expect(counterText("upper-roman", 1994)).toBe("MCMXCIV");
    expect(counterText("unknown", 5)).toBe("5");
  });

  it("writes plain numbers where letters and numerals end", () => {
    expect(counterText("lower-alpha", 0)).toBe("0");
    expect(counterText("upper-roman", 0)).toBe("0");
    expect(counterText("upper-roman", 4000)).toBe("4000");
  });
});
