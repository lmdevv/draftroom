import { describe, expect, it } from "vitest";
import { limitNumber, readNumber, wrapDegrees } from "./number-entry.ts";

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
