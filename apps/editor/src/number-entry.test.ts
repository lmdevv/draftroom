import { describe, expect, it } from "vitest";
import { limitNumber, readNumber, readSizeInput, wrapDegrees } from "./number-entry.ts";

// The expected values were measured in Paper on 2026-12-26.
describe("readNumber", () => {
  const position = { current: 120, unit: "px" } as const;

  it.each([
    ["100", 100],
    ["100+20", 120],
    ["300/3", 100],
    ["(10+20)*4", 120],
    ["2+3*4", 14],
    ["-5 - -8", 3],
    ["50%", 60],
    ["100% + 10", 130],
    ["120px", 120],
    ["10.456", 10.46],
    [" .5 ", 0.5],
    ["-0", 0],
    ["+10", 130],
    ["*2", 240],
    ["/2", 60],
    ["-10", -10],
  ])("reads %j as %d", (text, expected) => {
    expect(readNumber(text, position)).toBe(expected);
  });

  it.each([
    "",
    " ",
    "abc",
    "x*2",
    "2rem",
    "2 3",
    "(1",
    "1)",
    "1+",
    "1/0",
    "45deg",
    "1.5e2",
    "10,5",
    "2^3",
    "()",
  ])("ignores %j", (text) => {
    expect(readNumber(text, position)).toBeUndefined();
  });

  it("limits the result and keeps percentages in percentage fields", () => {
    const opacity = { percentage: true, min: 0, max: 100, decimals: 1 } as const;
    expect(readNumber("150", opacity)).toBe(100);
    expect(readNumber("-5", opacity)).toBe(0);
    expect(readNumber("50%", opacity)).toBe(50);
    expect(readNumber("33.337", opacity)).toBe(33.3);
    expect(readNumber("-50", { min: 0 })).toBe(0);
  });

  it("ignores entries that need a current value when the layers differ", () => {
    expect(["+10", "*2", "50%"].map((text) => readNumber(text))).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(readNumber("10")).toBe(10);
  });

  it("refuses pasted text that is too long or nested too deeply", () => {
    expect(readNumber("1+".repeat(200) + "1")).toBeUndefined();
    expect(readNumber("(".repeat(60) + "1" + ")".repeat(60))).toBeUndefined();
    expect(readNumber("-".repeat(200) + "1")).toBeUndefined();
  });
});

it("wraps rotation and rounds stepped values", () => {
  expect(readNumber("45deg", { unit: "deg" })).toBe(45);
  expect([370, -45, 360, 0].map(wrapDegrees)).toEqual([10, 315, 0, 0]);
  expect(limitNumber(0.1 + 0.2, {})).toBe(0.3);
});

describe("readSizeInput", () => {
  const fixed120 = { kind: "fixed", value: 120 } as const;
  const rel40 = { kind: "relative", percent: 40 } as const;

  it("parses percentages, decimals, >100%, negatives clamped to 0%, and math", () => {
    expect(readSizeInput("50%", fixed120)).toEqual({ kind: "relative", percent: 50 });
    expect(readSizeInput("33.5%", fixed120)).toEqual({ kind: "relative", percent: 33.5 });
    expect(readSizeInput("150%", fixed120)).toEqual({ kind: "relative", percent: 150 });
    expect(readSizeInput("-10%", fixed120)).toEqual({ kind: "relative", percent: 0 });
    expect(readSizeInput("0%", fixed120)).toEqual({ kind: "relative", percent: 0 });
    expect(readSizeInput("25%+25%", fixed120)).toEqual({ kind: "relative", percent: 50 });
    expect(readSizeInput("(20+30)%", fixed120)).toEqual({ kind: "relative", percent: 50 });
    expect(readSizeInput("+10%", rel40)).toEqual({ kind: "relative", percent: 50 });
    expect(readSizeInput("*2", rel40)).toEqual({ kind: "relative", percent: 80 });
    expect(readSizeInput("50%", undefined)).toEqual({ kind: "relative", percent: 50 });
  });

  it("switches back to fixed pixels on plain numbers or px values and rejects invalid input", () => {
    expect(readSizeInput("120", rel40)).toEqual({ kind: "fixed", value: 120 });
    expect(readSizeInput("100+20", rel40)).toEqual({ kind: "fixed", value: 120 });
    expect(readSizeInput("120px", rel40)).toEqual({ kind: "fixed", value: 120 });
    expect(readSizeInput("-5", rel40)).toEqual({ kind: "fixed", value: 1 });
    expect(readSizeInput("+10", fixed120)).toEqual({ kind: "fixed", value: 130 });
    expect(readSizeInput("50%px", fixed120)).toBeUndefined();
    expect(readSizeInput("abc", rel40)).toBeUndefined();
    expect(readSizeInput("", rel40)).toBeUndefined();
  });
});
