import { expect, it } from "vitest";
import {
  ColorTokenId,
  NumberVariableId,
  PageId,
  ThemeModeId,
  TypographyTokenId,
  type DesignFile,
  type TypographyToken,
} from "@draftroom/core";
import { themeCss } from "./theme-css.ts";

const darkMode = ThemeModeId.make("dark");

const compactMode = ThemeModeId.make("compact");

const baseTypography: TypographyToken["value"] = {
  fontSize: 16,
  typography: {
    family: "Inter Variable",
    weight: 400,
    lineHeight: "1.5",
    letterSpacing: "-2%",
    align: "left",
    transform: "none",
    decoration: "none",
    overflow: "visible",
    lines: 2,
  },
};

function makeDesign(overrides: Partial<DesignFile> = {}): DesignFile {
  const pageId = PageId.make("canvas");

  return {
    version: 2,
    name: "Design System",
    activePageId: pageId,
    pages: [{ id: pageId, name: "Canvas", layers: [] }],
    ...overrides,
  };
}

function parseBlocks(css: string): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const blocks = new Map<string, Map<string, string>>();

  for (const chunk of css.split("\n\n")) {
    const lines = chunk.split("\n");
    const header = lines[0];

    if (header === undefined || !header.endsWith(" {") || lines.at(-1) !== "}")
      throw new Error("Malformed CSS block: " + chunk);

    const selector = header.slice(0, -2);
    const declarations = new Map<string, string>();

    for (const line of lines.slice(1, -1)) {
      const colon = line.indexOf(":");

      if (!line.startsWith("  ") || colon < 0 || !line.endsWith(";"))
        throw new Error("Malformed CSS declaration: " + line);

      declarations.set(line.slice(2, colon), line.slice(colon + 2, -1));
    }

    blocks.set(selector, declarations);
  }

  return blocks;
}

it("returns an empty string when the file has no tokens", () => {
  expect(themeCss(makeDesign())).toBe("");

  expect(
    themeCss(
      makeDesign({
        themeModes: [{ id: darkMode, name: "Dark" }],
        themeMode: darkMode,
      }),
    ),
  ).toBe("");
});

it('emits :root for the active document mode, [data-theme="base"] reset, and complete mode scopes', () => {
  const surface = ColorTokenId.make("surface");
  const accent = ColorTokenId.make("accent");
  const spacing = NumberVariableId.make("gap");
  const radius = NumberVariableId.make("radius");

  const file = makeDesign({
    themeModes: [
      { id: darkMode, name: "Dark" },
      { id: compactMode, name: "Compact" },
    ],
    colorTokens: [
      {
        id: surface,
        name: "Surface",
        value: "#ffffff",
        overrides: [{ modeId: darkMode, value: "#111827" }],
      },
      {
        id: accent,
        name: "Accent",
        value: "#2563eb",
      },
    ],
    numberVariables: [
      {
        id: spacing,
        name: "Gap",
        value: 16,
        overrides: [{ modeId: compactMode, value: 8 }],
      },
      {
        id: radius,
        name: "Radius",
        value: 12,
      },
    ],
  });

  const baseActive = parseBlocks(themeCss(file));
  expect(Array.from(baseActive.keys())).toEqual([
    ":root",
    '[data-theme="base"]',
    '[data-theme="dark"]',
    '[data-theme="compact"]',
  ]);

  expect(baseActive.get(":root")).toEqual(
    new Map([
      ["--color-surface", "#ffffff"],
      ["--color-accent", "#2563eb"],
      ["--number-gap", "16px"],
      ["--number-radius", "12px"],
    ]),
  );

  expect(baseActive.get('[data-theme="base"]')).toEqual(baseActive.get(":root"));

  expect(baseActive.get('[data-theme="dark"]')).toEqual(
    new Map([
      ["--color-surface", "#111827"],
      ["--color-accent", "#2563eb"],
      ["--number-gap", "16px"],
      ["--number-radius", "12px"],
    ]),
  );

  expect(baseActive.get('[data-theme="compact"]')).toEqual(
    new Map([
      ["--color-surface", "#ffffff"],
      ["--color-accent", "#2563eb"],
      ["--number-gap", "8px"],
      ["--number-radius", "12px"],
    ]),
  );

  const darkActive = parseBlocks(themeCss({ ...file, themeMode: darkMode }));
  expect(darkActive.get(":root")).toEqual(darkActive.get('[data-theme="dark"]'));
  expect(darkActive.get('[data-theme="base"]')).toEqual(
    new Map([
      ["--color-surface", "#ffffff"],
      ["--color-accent", "#2563eb"],
      ["--number-gap", "16px"],
      ["--number-radius", "12px"],
    ]),
  );
});

it("emits complete typography variables with overflow defaults, clamp, ellipsis, clip, and no max-height", () => {
  const body = TypographyTokenId.make("body");
  const title = TypographyTokenId.make("title");
  const caption = TypographyTokenId.make("caption");

  const css = themeCss(
    makeDesign({
      themeModes: [
        { id: darkMode, name: "Dark" },
        { id: compactMode, name: "Compact" },
      ],
      themeMode: darkMode,
      typographyTokens: [
        {
          id: body,
          name: "Body",
          value: baseTypography,
          overrides: [
            {
              modeId: darkMode,
              value: {
                fontSize: 18,
                typography: {
                  ...baseTypography.typography,
                  family: "serif",
                  weight: 600,
                  italic: true,
                  letterSpacing: "2px",
                  lineHeight: "24px",
                  align: "center",
                  transform: "uppercase",
                  decoration: "underline",
                  overflow: "clamp",
                  lines: 3,
                },
              },
            },
            {
              modeId: compactMode,
              value: {
                fontSize: 14,
                typography: {
                  ...baseTypography.typography,
                  overflow: "ellipsis",
                },
              },
            },
          ],
        },
        {
          id: title,
          name: "Title",
          value: {
            fontSize: 28,
            typography: {
              ...baseTypography.typography,
              overflow: "clip",
            },
          },
        },
        {
          id: caption,
          name: "Caption",
          value: {
            fontSize: 12,
            typography: {
              ...baseTypography.typography,
              overflow: "clamp",
              lines: 2,
            },
          },
          overrides: [
            {
              modeId: compactMode,
              value: {
                fontSize: 12,
                typography: {
                  ...baseTypography.typography,
                  overflow: "visible",
                },
              },
            },
          ],
        },
      ],
    }),
  );

  expect(css).not.toContain("max-height");
  expect(css).not.toContain("maxHeight");
  expect(css).not.toContain("-webkit-line-clamp");
  expect(css).not.toContain("-webkit-box-orient");

  const blocks = parseBlocks(css);
  const root = blocks.get(":root");
  const base = blocks.get('[data-theme="base"]');
  const compact = blocks.get('[data-theme="compact"]');

  // Active :root reflects darkMode clamp override for body.
  expect(root?.get("--type-body-font-size")).toBe("18px");
  expect(root?.get("--type-body-font-family")).toBe("serif");
  expect(root?.get("--type-body-font-weight")).toBe("600");
  expect(root?.get("--type-body-font-style")).toBe("italic");
  expect(root?.get("--type-body-letter-spacing")).toBe("2px");
  expect(root?.get("--type-body-line-height")).toBe("24px");
  expect(root?.get("--type-body-text-align")).toBe("center");
  expect(root?.get("--type-body-text-transform")).toBe("uppercase");
  expect(root?.get("--type-body-text-decoration")).toBe("underline");
  expect(root?.get("--type-body-overflow")).toBe("hidden");
  expect(root?.get("--type-body-white-space")).toBe("pre-wrap");
  expect(root?.get("--type-body-text-overflow")).toBe("clip");
  expect(root?.get("--type-body-display")).toBe("-webkit-box");
  expect(root?.get("--type-body-line-clamp")).toBe("3");
  expect(root?.get("--type-body-box-orient")).toBe("vertical");

  // [data-theme="base"] explicitly resets every overflow-linked property back to defaults.
  expect(base?.get("--type-body-font-size")).toBe("16px");
  expect(base?.get("--type-body-font-family")).toBe("Inter Variable");
  expect(base?.get("--type-body-font-weight")).toBe("400");
  expect(base?.get("--type-body-font-style")).toBe("normal");
  expect(base?.get("--type-body-letter-spacing")).toBe("-0.02em");
  expect(base?.get("--type-body-line-height")).toBe("1.5");
  expect(base?.get("--type-body-text-align")).toBe("left");
  expect(base?.get("--type-body-text-transform")).toBe("none");
  expect(base?.get("--type-body-text-decoration")).toBe("none");
  expect(base?.get("--type-body-overflow")).toBe("visible");
  expect(base?.get("--type-body-white-space")).toBe("pre-wrap");
  expect(base?.get("--type-body-text-overflow")).toBe("clip");
  expect(base?.get("--type-body-display")).toBe("block");
  expect(base?.get("--type-body-line-clamp")).toBe("none");
  expect(base?.get("--type-body-box-orient")).toBe("horizontal");

  // Compact mode switches body to ellipsis while keeping display/clamp/orient reset.
  expect(compact?.get("--type-body-overflow")).toBe("hidden");
  expect(compact?.get("--type-body-white-space")).toBe("nowrap");
  expect(compact?.get("--type-body-text-overflow")).toBe("ellipsis");
  expect(compact?.get("--type-body-display")).toBe("block");
  expect(compact?.get("--type-body-line-clamp")).toBe("none");
  expect(compact?.get("--type-body-box-orient")).toBe("horizontal");

  // Clip mode sets overflow hidden and leaves remaining text-box defaults intact.
  expect(base?.get("--type-title-overflow")).toBe("hidden");
  expect(base?.get("--type-title-white-space")).toBe("pre-wrap");
  expect(base?.get("--type-title-text-overflow")).toBe("clip");
  expect(base?.get("--type-title-display")).toBe("block");
  expect(base?.get("--type-title-line-clamp")).toBe("none");
  expect(base?.get("--type-title-box-orient")).toBe("horizontal");

  // Fallback typography with base clamp resets cleanly in a mode overriding back to visible.
  expect(root?.get("--type-caption-display")).toBe("-webkit-box");
  expect(root?.get("--type-caption-line-clamp")).toBe("2");
  expect(root?.get("--type-caption-box-orient")).toBe("vertical");
  expect(compact?.get("--type-caption-overflow")).toBe("visible");
  expect(compact?.get("--type-caption-display")).toBe("block");
  expect(compact?.get("--type-caption-line-clamp")).toBe("none");
  expect(compact?.get("--type-caption-box-orient")).toBe("horizontal");
});

it("uses stable IDs for selectors and properties even with CSS punctuation in names", () => {
  const css = themeCss(
    makeDesign({
      name: "Beacon }",
      themeModes: [{ id: darkMode, name: "Moon } body { background: red; /*" }],
      colorTokens: [
        {
          id: ColorTokenId.make("brand-1"),
          name: "Water }",
          value: "#0ea5e9",
          overrides: [{ modeId: darkMode, value: "#38bdf8" }],
        },
      ],
    }),
  );

  expect(css).not.toContain("Water");
  expect(css).not.toContain("background: red");
  expect(css).not.toContain("Beacon");
  expect(parseBlocks(css).get('[data-theme="dark"]')).toEqual(
    new Map([["--color-brand-1", "#38bdf8"]]),
  );
});

it("keeps each alias linked by property in every CSS scope", () => {
  const id = TypographyTokenId.make("label");
  const number = NumberVariableId.make("gap");

  const css = themeCss(
    makeDesign({
      themeModes: [{ id: darkMode, name: "Dark" }],
      numberVariables: [
        { id: number, name: "Gap", value: 20 },
        { id: NumberVariableId.make("rhythm"), name: "Rhythm", value: 20, alias: number },
      ],
      typographyTokens: [
        { id, name: "Label", value: baseTypography },
        {
          id: TypographyTokenId.make("caption"),
          name: "Caption",
          value: baseTypography,
          alias: id,
        },
      ],
    }),
  );

  const blocks = parseBlocks(css);
  expect(blocks.size).toBe(3);

  for (const block of blocks.values()) {
    expect(block.get("--number-rhythm")).toBe("var(--number-gap)");
    expect(block.get("--type-caption-font-size")).toBe("var(--type-label-font-size)");
    expect(block.get("--type-caption-line-clamp")).toBe("var(--type-label-line-clamp)");
  }
});
