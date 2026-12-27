import { Struct } from "effect";
import {
  ColorTokenId,
  ThemeTokenId,
  type ColorToken,
  type DesignFile,
  type ThemeToken,
} from "@draftroom/core";

type StarterTheme = {
  readonly colorTokens: readonly ColorToken[];
  readonly themeTokens: readonly ThemeToken[];
};

const cid = (name: string) => ColorTokenId.make(name);

const tid = (suffix: string) => ThemeTokenId.make(suffix);

/**
 * 84-token starter theme using Tailwind CSS v4 default scale values (MIT License,
 * Copyright (c) Tailwind Labs, Inc.; see THIRD_PARTY_NOTICES.md).
 */
const starterTheme: StarterTheme = {
  colorTokens: [
    // Gray (11)
    { id: cid("gray-50"), name: "gray-50", value: "oklch(0.985 0.002 247.839)" },
    { id: cid("gray-100"), name: "gray-100", value: "oklch(0.967 0.003 264.542)" },
    { id: cid("gray-200"), name: "gray-200", value: "oklch(0.928 0.006 264.531)" },
    { id: cid("gray-300"), name: "gray-300", value: "oklch(0.872 0.01 258.338)" },
    { id: cid("gray-400"), name: "gray-400", value: "oklch(0.707 0.022 261.325)" },
    { id: cid("gray-500"), name: "gray-500", value: "oklch(0.551 0.027 264.364)" },
    { id: cid("gray-600"), name: "gray-600", value: "oklch(0.446 0.03 256.802)" },
    { id: cid("gray-700"), name: "gray-700", value: "oklch(0.373 0.034 259.733)" },
    { id: cid("gray-800"), name: "gray-800", value: "oklch(0.278 0.033 256.848)" },
    { id: cid("gray-900"), name: "gray-900", value: "oklch(0.21 0.034 264.665)" },
    { id: cid("gray-950"), name: "gray-950", value: "oklch(0.13 0.028 261.692)" },
    // Blue (11)
    { id: cid("blue-50"), name: "blue-50", value: "oklch(0.97 0.014 254.604)" },
    { id: cid("blue-100"), name: "blue-100", value: "oklch(0.932 0.032 255.585)" },
    { id: cid("blue-200"), name: "blue-200", value: "oklch(0.882 0.059 254.128)" },
    { id: cid("blue-300"), name: "blue-300", value: "oklch(0.809 0.105 251.813)" },
    { id: cid("blue-400"), name: "blue-400", value: "oklch(0.707 0.165 254.624)" },
    { id: cid("blue-500"), name: "blue-500", value: "oklch(0.623 0.214 259.815)" },
    { id: cid("blue-600"), name: "blue-600", value: "oklch(0.546 0.245 262.881)" },
    { id: cid("blue-700"), name: "blue-700", value: "oklch(0.488 0.243 264.376)" },
    { id: cid("blue-800"), name: "blue-800", value: "oklch(0.424 0.199 265.638)" },
    { id: cid("blue-900"), name: "blue-900", value: "oklch(0.379 0.146 265.522)" },
    { id: cid("blue-950"), name: "blue-950", value: "oklch(0.282 0.091 267.935)" },
  ],
  themeTokens: [
    // Radius (8)
    { id: tid("radius-xs"), kind: "radius", name: "xs", value: 2 },
    { id: tid("radius-sm"), kind: "radius", name: "sm", value: 4 },
    { id: tid("radius-md"), kind: "radius", name: "md", value: 6 },
    { id: tid("radius-lg"), kind: "radius", name: "lg", value: 8 },
    { id: tid("radius-xl"), kind: "radius", name: "xl", value: 12 },
    { id: tid("radius-2xl"), kind: "radius", name: "2xl", value: 16 },
    { id: tid("radius-3xl"), kind: "radius", name: "3xl", value: 24 },
    { id: tid("radius-4xl"), kind: "radius", name: "4xl", value: 32 },
    // Container (13)
    { id: tid("container-3xs"), kind: "container", name: "3xs", value: 256 },
    { id: tid("container-2xs"), kind: "container", name: "2xs", value: 288 },
    { id: tid("container-xs"), kind: "container", name: "xs", value: 320 },
    { id: tid("container-sm"), kind: "container", name: "sm", value: 384 },
    { id: tid("container-md"), kind: "container", name: "md", value: 448 },
    { id: tid("container-lg"), kind: "container", name: "lg", value: 512 },
    { id: tid("container-xl"), kind: "container", name: "xl", value: 576 },
    { id: tid("container-2xl"), kind: "container", name: "2xl", value: 672 },
    { id: tid("container-3xl"), kind: "container", name: "3xl", value: 768 },
    { id: tid("container-4xl"), kind: "container", name: "4xl", value: 896 },
    { id: tid("container-5xl"), kind: "container", name: "5xl", value: 1024 },
    { id: tid("container-6xl"), kind: "container", name: "6xl", value: 1152 },
    { id: tid("container-7xl"), kind: "container", name: "7xl", value: 1280 },
    // Breakpoint (5)
    { id: tid("breakpoint-sm"), kind: "breakpoint", name: "sm", value: 640 },
    { id: tid("breakpoint-md"), kind: "breakpoint", name: "md", value: 768 },
    { id: tid("breakpoint-lg"), kind: "breakpoint", name: "lg", value: 1024 },
    { id: tid("breakpoint-xl"), kind: "breakpoint", name: "xl", value: 1280 },
    { id: tid("breakpoint-2xl"), kind: "breakpoint", name: "2xl", value: 1536 },
    // Font family (3)
    { id: tid("font-sans"), kind: "fontFamily", name: "sans", value: "Inter Variable" },
    { id: tid("font-serif"), kind: "fontFamily", name: "serif", value: "Source Serif 4 Variable" },
    { id: tid("font-mono"), kind: "fontFamily", name: "mono", value: "JetBrains Mono Variable" },
    // Font weight (9)
    { id: tid("font-weight-thin"), kind: "fontWeight", name: "thin", value: 100 },
    { id: tid("font-weight-extralight"), kind: "fontWeight", name: "extralight", value: 200 },
    { id: tid("font-weight-light"), kind: "fontWeight", name: "light", value: 300 },
    { id: tid("font-weight-normal"), kind: "fontWeight", name: "normal", value: 400 },
    { id: tid("font-weight-medium"), kind: "fontWeight", name: "medium", value: 500 },
    { id: tid("font-weight-semibold"), kind: "fontWeight", name: "semibold", value: 600 },
    { id: tid("font-weight-bold"), kind: "fontWeight", name: "bold", value: 700 },
    { id: tid("font-weight-extrabold"), kind: "fontWeight", name: "extrabold", value: 800 },
    { id: tid("font-weight-black"), kind: "fontWeight", name: "black", value: 900 },
    // Font size (13)
    { id: tid("text-xs"), kind: "fontSize", name: "xs", value: 12 },
    { id: tid("text-sm"), kind: "fontSize", name: "sm", value: 14 },
    { id: tid("text-base"), kind: "fontSize", name: "base", value: 16 },
    { id: tid("text-lg"), kind: "fontSize", name: "lg", value: 18 },
    { id: tid("text-xl"), kind: "fontSize", name: "xl", value: 20 },
    { id: tid("text-2xl"), kind: "fontSize", name: "2xl", value: 24 },
    { id: tid("text-3xl"), kind: "fontSize", name: "3xl", value: 30 },
    { id: tid("text-4xl"), kind: "fontSize", name: "4xl", value: 36 },
    { id: tid("text-5xl"), kind: "fontSize", name: "5xl", value: 48 },
    { id: tid("text-6xl"), kind: "fontSize", name: "6xl", value: 60 },
    { id: tid("text-7xl"), kind: "fontSize", name: "7xl", value: 72 },
    { id: tid("text-8xl"), kind: "fontSize", name: "8xl", value: 96 },
    { id: tid("text-9xl"), kind: "fontSize", name: "9xl", value: 128 },
    // Line height (5)
    { id: tid("leading-tight"), kind: "lineHeight", name: "tight", value: "125%" },
    { id: tid("leading-snug"), kind: "lineHeight", name: "snug", value: "137.5%" },
    { id: tid("leading-normal"), kind: "lineHeight", name: "normal", value: "150%" },
    { id: tid("leading-relaxed"), kind: "lineHeight", name: "relaxed", value: "162.5%" },
    { id: tid("leading-loose"), kind: "lineHeight", name: "loose", value: "200%" },
    // Letter spacing (6)
    { id: tid("tracking-tighter"), kind: "letterSpacing", name: "tighter", value: "-5%" },
    { id: tid("tracking-tight"), kind: "letterSpacing", name: "tight", value: "-2.5%" },
    { id: tid("tracking-normal"), kind: "letterSpacing", name: "normal", value: "0%" },
    { id: tid("tracking-wide"), kind: "letterSpacing", name: "wide", value: "2.5%" },
    { id: tid("tracking-wider"), kind: "letterSpacing", name: "wider", value: "5%" },
    { id: tid("tracking-widest"), kind: "letterSpacing", name: "widest", value: "10%" },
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
 * Add missing Tailwind CSS 4 starter tokens (84 total) to `file` without overwriting any existing
 * user token. Tokens whose names already exist (case-insensitively within their kind) are skipped.
 */
export function applyStarterTheme(file: DesignFile): StarterThemeResult {
  const existingColors = file.colorTokens ?? [];
  const usedColorIds = new Set<string>(existingColors.map((t) => t.id));
  const usedColorNames = new Set<string>(existingColors.map((t) => t.name.toLowerCase()));
  const addedColors: ColorToken[] = [];

  for (const token of starterTheme.colorTokens) {
    const key = token.name.toLowerCase();

    if (usedColorNames.has(key)) continue;
    usedColorNames.add(key);
    const id = freshId(token.id, usedColorIds, (raw) => ColorTokenId.make(raw));
    addedColors.push({ id, name: token.name, value: token.value });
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

  const added = addedColors.length + addedTyped.length;

  if (added === 0) return { design: file, added: 0 };

  const nextColors = [...existingColors, ...addedColors];
  const nextTyped = [...existingTyped, ...addedTyped];

  const design: DesignFile = {
    ...Struct.omit(file, ["colorTokens", "themeTokens"]),
    ...(nextColors.length > 0 && { colorTokens: nextColors }),
    ...(nextTyped.length > 0 && { themeTokens: nextTyped }),
  };

  return { design, added };
}
