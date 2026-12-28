import { expect, test } from "vitest";
import { importColor } from "./import-paint.ts";

const gap = " ".repeat(50_000);

test("reads the fallback color of a token", () => {
  expect(importColor("var(--color-brand, #ff0000 )")).toMatchObject({ color: "#ff0000" });
  expect(
    importColor("color-mix(in srgb, var(--color-brand, #ff0000 ) 50%, transparent)"),
  ).toMatchObject({ color: "#ff0000", opacity: 0.5 });
  expect(
    importColor(
      "color-mix(in display-p3, var(--color-brand, color(display-p3 1 0 0)) 50%, transparent)",
    ),
  ).toMatchObject({ color: "color(display-p3 1 0 0)", opacity: 0.5 });
});

// Each doubling of the spaces used to take eight times as long, so this would never finish.
test("a token color padded with spaces does not stall", () => {
  expect(importColor("var(--color-a," + gap + "x")).toBeUndefined();
  expect(
    importColor("color-mix(in srgb, var(--color-a," + gap + "x) 50%, transparent"),
  ).toBeUndefined();
  expect(importColor("var(--color-a," + gap + "#ff0000" + gap + ")")).toMatchObject({
    color: "#ff0000",
  });
});
