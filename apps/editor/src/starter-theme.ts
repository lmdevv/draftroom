import { Struct } from "effect";
import {
  ColorTokenId,
  ThemeModeId,
  ThemeTokenId,
  TypographyTokenId,
  type ColorToken,
  type DesignFile,
  type ThemeMode,
  type ThemeToken,
  type TypographyToken,
} from "@draftroom/core";

type StarterTheme = {
  readonly themeModes: readonly ThemeMode[];
  readonly colorTokens: readonly ColorToken[];
  readonly themeTokens: readonly ThemeToken[];
  readonly typographyTokens: readonly TypographyToken[];
};

const night = ThemeModeId.make("starter-night");

function color(id: string, name: string, value: string, dark: string): ColorToken {
  return {
    id: ColorTokenId.make("starter-" + id),
    name,
    value,
    overrides: [{ modeId: night, value: dark }],
  };
}

function type(
  id: string,
  name: string,
  fontSize: number,
  weight: number,
  lineHeight: string,
): TypographyToken {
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
  };
}

const tid = (suffix: string) => ThemeTokenId.make("starter-" + suffix);

/** Starter design token set covering all 11 Tailwind v4 token kinds, composite type styles, and Night mode. */
const starterTheme: StarterTheme = {
  themeModes: [{ id: night, name: "Night" }],
  colorTokens: [
    color("page", "Page", "#faf7f0", "#171a18"),
    color("panel", "Panel", "#ffffff", "#222723"),
    color("ink", "Ink", "#1f2723", "#eef2ec"),
    color("quiet", "Quiet ink", "#66706a", "#a3ada6"),
    color("line", "Line", "#e2ddd1", "#363d38"),
    color("accent", "Accent", "#1f7a5a", "#6fd0a8"),
  ],
  themeTokens: [
    // Opacity (--opacity-*)
    { id: tid("opacity-subtle"), kind: "opacity", name: "subtle", value: 10 },
    { id: tid("opacity-muted"), kind: "opacity", name: "muted", value: 50 },
    { id: tid("opacity-strong"), kind: "opacity", name: "strong", value: 80 },
    { id: tid("opacity-full"), kind: "opacity", name: "full", value: 100 },
    // Radius (--radius-*)
    { id: tid("radius-sm"), kind: "radius", name: "sm", value: 4 },
    { id: tid("radius-md"), kind: "radius", name: "md", value: 8 },
    { id: tid("radius-lg"), kind: "radius", name: "lg", value: 12 },
    { id: tid("radius-xl"), kind: "radius", name: "xl", value: 16 },
    { id: tid("radius-full"), kind: "radius", name: "full", value: 9999 },
    // Spacing (--spacing-*)
    { id: tid("spacing-xs"), kind: "spacing", name: "xs", value: 4 },
    { id: tid("spacing-sm"), kind: "spacing", name: "sm", value: 8 },
    { id: tid("spacing-md"), kind: "spacing", name: "md", value: 16 },
    { id: tid("spacing-lg"), kind: "spacing", name: "lg", value: 24 },
    { id: tid("spacing-xl"), kind: "spacing", name: "xl", value: 32 },
    // Container (--container-*)
    { id: tid("container-sm"), kind: "container", name: "sm", value: 384 },
    { id: tid("container-md"), kind: "container", name: "md", value: 448 },
    { id: tid("container-lg"), kind: "container", name: "lg", value: 512 },
    { id: tid("container-xl"), kind: "container", name: "xl", value: 576 },
    { id: tid("container-2xl"), kind: "container", name: "2xl", value: 672 },
    // Breakpoint (--breakpoint-*)
    { id: tid("breakpoint-sm"), kind: "breakpoint", name: "sm", value: 640 },
    { id: tid("breakpoint-md"), kind: "breakpoint", name: "md", value: 768 },
    { id: tid("breakpoint-lg"), kind: "breakpoint", name: "lg", value: 1024 },
    { id: tid("breakpoint-xl"), kind: "breakpoint", name: "xl", value: 1280 },
    { id: tid("breakpoint-2xl"), kind: "breakpoint", name: "2xl", value: 1536 },
    // Font family (--font-*)
    { id: tid("font-sans"), kind: "fontFamily", name: "sans", value: "Inter Variable" },
    { id: tid("font-serif"), kind: "fontFamily", name: "serif", value: "Source Serif 4 Variable" },
    { id: tid("font-mono"), kind: "fontFamily", name: "mono", value: "JetBrains Mono Variable" },
    // Font weight (--font-weight-*)
    { id: tid("weight-normal"), kind: "fontWeight", name: "normal", value: 400 },
    { id: tid("weight-medium"), kind: "fontWeight", name: "medium", value: 500 },
    { id: tid("weight-semibold"), kind: "fontWeight", name: "semibold", value: 600 },
    { id: tid("weight-bold"), kind: "fontWeight", name: "bold", value: 700 },
    // Font size (--text-*)
    { id: tid("text-xs"), kind: "fontSize", name: "xs", value: 12 },
    { id: tid("text-sm"), kind: "fontSize", name: "sm", value: 14 },
    { id: tid("text-base"), kind: "fontSize", name: "base", value: 16 },
    { id: tid("text-lg"), kind: "fontSize", name: "lg", value: 18 },
    { id: tid("text-xl"), kind: "fontSize", name: "xl", value: 20 },
    { id: tid("text-2xl"), kind: "fontSize", name: "2xl", value: 24 },
    { id: tid("text-3xl"), kind: "fontSize", name: "3xl", value: 30 },
    // Line height (--leading-*)
    { id: tid("leading-tight"), kind: "lineHeight", name: "tight", value: "1.25" },
    { id: tid("leading-snug"), kind: "lineHeight", name: "snug", value: "1.375" },
    { id: tid("leading-normal"), kind: "lineHeight", name: "normal", value: "1.5" },
    { id: tid("leading-relaxed"), kind: "lineHeight", name: "relaxed", value: "1.625" },
    // Letter spacing (--tracking-*)
    { id: tid("tracking-tighter"), kind: "letterSpacing", name: "tighter", value: "-5%" },
    { id: tid("tracking-tight"), kind: "letterSpacing", name: "tight", value: "-2.5%" },
    { id: tid("tracking-normal"), kind: "letterSpacing", name: "normal", value: "0%" },
    { id: tid("tracking-wide"), kind: "letterSpacing", name: "wide", value: "2.5%" },
    { id: tid("tracking-wider"), kind: "letterSpacing", name: "wider", value: "5%" },
  ],
  typographyTokens: [
    type("title", "Title", 32, 700, "1.15"),
    type("body", "Body", 16, 400, "1.5"),
    type("note", "Note", 12, 500, "1.4"),
  ],
};

function freshId<Id extends string>(
  preferred: Id,
  used: Set<string>,
  make: (raw: string) => Id,
): Id {
  if (!used.has(preferred)) {
    used.add(preferred);

    return preferred;
  }

  let suffix = 2;

  while (used.has(preferred + "-" + String(suffix))) suffix += 1;
  const allocated = make(preferred + "-" + String(suffix));
  used.add(allocated);

  return allocated;
}

/** Result of merging the starter theme into a design file. */
export type StarterThemeResult = {
  readonly design: DesignFile;
  readonly added: number;
};

/**
 * Add missing starter tokens and modes to `file` without overwriting any existing user token.
 * Tokens whose names already exist (case-insensitively within their kind) are skipped.
 */
export function applyStarterTheme(file: DesignFile): StarterThemeResult {
  const existingModes = file.themeModes ?? [];
  const usedModeIds = new Set<string>(existingModes.map((mode) => mode.id));

  const modeByName = new Map(existingModes.map((mode) => [mode.name.toLowerCase(), mode.id]));
  const modeMap = new Map<ThemeModeId, ThemeModeId>();
  const addedModes: ThemeMode[] = [];

  for (const mode of starterTheme.themeModes) {
    const matched = modeByName.get(mode.name.toLowerCase());

    if (matched !== undefined) {
      modeMap.set(mode.id, matched);
    } else {
      const id = freshId(mode.id, usedModeIds, (raw) => ThemeModeId.make(raw));
      modeMap.set(mode.id, id);
      modeByName.set(mode.name.toLowerCase(), id);
      addedModes.push({ id, name: mode.name });
    }
  }

  const existingColors = file.colorTokens ?? [];
  const usedColorIds = new Set<string>(existingColors.map((t) => t.id));
  const usedColorNames = new Set<string>(existingColors.map((t) => t.name.toLowerCase()));
  const addedColors: ColorToken[] = [];

  for (const token of starterTheme.colorTokens) {
    const key = token.name.toLowerCase();

    if (usedColorNames.has(key)) continue;
    usedColorNames.add(key);
    const id = freshId(token.id, usedColorIds, (raw) => ColorTokenId.make(raw));

    const overrides = token.overrides?.map((entry) => ({
      modeId: modeMap.get(entry.modeId) ?? entry.modeId,
      value: entry.value,
    }));

    addedColors.push({
      id,
      name: token.name,
      value: token.value,
      ...(overrides !== undefined && overrides.length > 0 && { overrides }),
    });
  }

  const existingTypes = file.typographyTokens ?? [];
  const usedTypeIds = new Set<string>(existingTypes.map((t) => t.id));
  const usedTypeNames = new Set<string>(existingTypes.map((t) => t.name.toLowerCase()));
  const addedTypes: TypographyToken[] = [];

  for (const token of starterTheme.typographyTokens) {
    const key = token.name.toLowerCase();

    if (usedTypeNames.has(key)) continue;
    usedTypeNames.add(key);
    const id = freshId(token.id, usedTypeIds, (raw) => TypographyTokenId.make(raw));
    addedTypes.push({ id, name: token.name, value: token.value });
  }

  const existingTyped = file.themeTokens ?? [];
  const usedTypedIds = new Set<string>(existingTyped.map((t) => t.id));
  const usedTypedNames = new Map<string, Set<string>>();

  for (const token of existingTyped) {
    let names = usedTypedNames.get(token.kind);

    if (names === undefined) {
      names = new Set<string>();
      usedTypedNames.set(token.kind, names);
    }

    names.add(token.name.toLowerCase());
  }

  const addedTyped: ThemeToken[] = [];

  for (const token of starterTheme.themeTokens) {
    let names = usedTypedNames.get(token.kind);

    if (names === undefined) {
      names = new Set<string>();
      usedTypedNames.set(token.kind, names);
    }

    const key = token.name.toLowerCase();

    if (names.has(key)) continue;
    names.add(key);
    const id = freshId(token.id, usedTypedIds, (raw) => ThemeTokenId.make(raw));
    addedTyped.push({ ...token, id });
  }

  const added = addedColors.length + addedTyped.length + addedTypes.length;

  if (added === 0 && addedModes.length === 0) return { design: file, added: 0 };

  const nextModes = [...existingModes, ...addedModes];
  const nextColors = [...existingColors, ...addedColors];
  const nextTypes = [...existingTypes, ...addedTypes];
  const nextTyped = [...existingTyped, ...addedTyped];

  const design: DesignFile = {
    ...Struct.omit(file, ["themeModes", "colorTokens", "typographyTokens", "themeTokens"]),
    ...(nextModes.length > 0 && { themeModes: nextModes }),
    ...(nextColors.length > 0 && { colorTokens: nextColors }),
    ...(nextTypes.length > 0 && { typographyTokens: nextTypes }),
    ...(nextTyped.length > 0 && { themeTokens: nextTyped }),
  };

  return { design, added };
}
