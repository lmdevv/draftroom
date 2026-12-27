import { expect, it } from "vitest";
import { ColorTokenId, fromSheet, isDesign, ThemeTokenId, type DesignFile } from "@draftroom/core";
import { applyStarterTheme } from "./starter-theme.ts";

function emptyDesign(): DesignFile {
  return fromSheet({ version: 1, name: "Blank", layers: [] });
}

it("adds the 84 Tailwind CSS 4 starter tokens and skips existing user token names", () => {
  const blank = emptyDesign();
  const initial = applyStarterTheme(blank);

  expect(isDesign(initial.design)).toBe(true);
  expect(initial.added).toBe(84);
  expect(initial.design.colorTokens?.length).toBe(22);
  expect(initial.design.themeTokens?.length).toBe(62);

  const counts = new Map<string, number>();

  for (const token of initial.design.themeTokens ?? []) {
    counts.set(token.kind, (counts.get(token.kind) ?? 0) + 1);
  }

  expect(counts.get("radius")).toBe(8);
  expect(counts.get("container")).toBe(13);
  expect(counts.get("breakpoint")).toBe(5);
  expect(counts.get("fontFamily")).toBe(3);
  expect(
    initial.design.themeTokens?.find((t) => t.kind === "fontFamily" && t.name === "mono")?.value,
  ).toBe("Paper Mono");
  expect(
    initial.design.themeTokens?.find((t) => t.kind === "fontFamily" && t.name === "sans")?.value,
  ).toBe("Inter Variable");
  expect(
    initial.design.themeTokens?.find((t) => t.kind === "fontFamily" && t.name === "serif")?.value,
  ).toBe("Source Serif 4 Variable");
  expect(counts.get("fontWeight")).toBe(9);
  expect(counts.get("fontSize")).toBe(13);
  expect(counts.get("lineHeight")).toBe(5);
  expect(counts.get("letterSpacing")).toBe(6);

  // Applying a second time adds nothing and leaves the document untouched.
  const second = applyStarterTheme(initial.design);
  expect(second.added).toBe(0);
  expect(second.design).toBe(initial.design);

  // Pre-existing user tokens with colliding names (case-insensitive) are preserved, never overwritten.
  const custom: DesignFile = {
    ...blank,
    colorTokens: [{ id: ColorTokenId.make("user-blue"), name: "BLUE-500", value: "#ff0055" }],
    themeTokens: [{ id: ThemeTokenId.make("user-md"), kind: "radius", name: "MD", value: 99 }],
  };

  const merged = applyStarterTheme(custom);
  expect(isDesign(merged.design)).toBe(true);
  expect(merged.added).toBe(82);
  expect(merged.design.colorTokens?.find((t) => t.name.toLowerCase() === "blue-500")).toEqual({
    id: ColorTokenId.make("user-blue"),
    name: "BLUE-500",
    value: "#ff0055",
  });
  expect(
    merged.design.themeTokens?.find((t) => t.kind === "radius" && t.name.toLowerCase() === "md"),
  ).toEqual({
    id: ThemeTokenId.make("user-md"),
    kind: "radius",
    name: "MD",
    value: 99,
  });
});
