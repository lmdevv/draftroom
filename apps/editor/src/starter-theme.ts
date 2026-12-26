import {
  ColorTokenId,
  NumberVariableId,
  ThemeModeId,
  TypographyTokenId,
  type DesignFile,
} from "@draftroom/core";

type Theme = Pick<
  DesignFile,
  "themeModes" | "colorTokens" | "numberVariables" | "typographyTokens"
>;

const night = ThemeModeId.make("starter-night");

function color(id: string, name: string, value: string, dark: string) {
  return {
    id: ColorTokenId.make("starter-" + id),
    name,
    value,
    overrides: [{ modeId: night, value: dark }],
  };
}

function space(id: string, name: string, value: number) {
  return { id: NumberVariableId.make("starter-" + id), name, value };
}

function type(id: string, name: string, fontSize: number, weight: number, lineHeight: string) {
  return {
    id: TypographyTokenId.make("starter-" + id),
    name,
    value: {
      fontSize,
      typography: {
        family: "Inter Variable",
        weight,
        lineHeight,
        letterSpacing: weight > 500 ? "-2%" : "0%",
        align: "left",
        transform: "none",
        decoration: "none",
        overflow: "visible",
        lines: 2,
      },
    },
  } as const;
}

/** A small set of tokens to begin with: a warm page, dark ink, one green accent and a night mode. */
export const starterTheme: Theme = {
  themeModes: [{ id: night, name: "Night" }],
  colorTokens: [
    color("page", "Page", "#faf7f0", "#171a18"),
    color("panel", "Panel", "#ffffff", "#222723"),
    color("ink", "Ink", "#1f2723", "#eef2ec"),
    color("quiet", "Quiet ink", "#66706a", "#a3ada6"),
    color("line", "Line", "#e2ddd1", "#363d38"),
    color("accent", "Accent", "#1f7a5a", "#6fd0a8"),
  ],
  numberVariables: [
    space("tight", "Tight space", 8),
    space("room", "Room", 16),
    space("wide", "Wide space", 32),
    space("corner", "Corner", 12),
  ],
  typographyTokens: [
    type("title", "Title", 32, 700, "1.15"),
    type("body", "Body", 16, 400, "1.5"),
    type("note", "Note", 12, 500, "1.4"),
  ],
};
