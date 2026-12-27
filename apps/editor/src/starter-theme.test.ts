import { expect, it } from "vitest";
import {
  ColorTokenId,
  fromSheet,
  isDesign,
  ThemeTokenId,
  themeTokenKinds,
  type DesignFile,
} from "@draftroom/core";
import { applyStarterTheme } from "./starter-theme.ts";

function emptyDesign(): DesignFile {
  return fromSheet({ version: 1, name: "Blank", layers: [] });
}

it("adds tokens covering all 11 Tailwind v4 kinds and skips existing user token names", () => {
  const blank = emptyDesign();
  const initial = applyStarterTheme(blank);

  expect(isDesign(initial.design)).toBe(true);
  expect(initial.design.colorTokens?.length).toBe(6);
  expect(initial.design.typographyTokens?.length).toBe(3);

  const presentKinds = new Set(initial.design.themeTokens?.map((t) => t.kind));

  for (const kind of themeTokenKinds) {
    expect(presentKinds.has(kind)).toBe(true);
  }

  // Applying a second time adds nothing and leaves the document untouched.
  const second = applyStarterTheme(initial.design);
  expect(second.added).toBe(0);
  expect(second.design).toBe(initial.design);

  // Pre-existing user tokens with colliding names (case-insensitive) are preserved, never overwritten.
  const custom: DesignFile = {
    ...blank,
    colorTokens: [{ id: ColorTokenId.make("user-accent"), name: "accent", value: "#ff0055" }],
    themeTokens: [{ id: ThemeTokenId.make("user-md"), kind: "spacing", name: "MD", value: 99 }],
  };

  const merged = applyStarterTheme(custom);
  expect(isDesign(merged.design)).toBe(true);
  expect(merged.design.colorTokens?.find((t) => t.name.toLowerCase() === "accent")).toEqual({
    id: ColorTokenId.make("user-accent"),
    name: "accent",
    value: "#ff0055",
  });
  expect(
    merged.design.themeTokens?.find((t) => t.kind === "spacing" && t.name.toLowerCase() === "md"),
  ).toEqual({
    id: ThemeTokenId.make("user-md"),
    kind: "spacing",
    name: "MD",
    value: 99,
  });
});
