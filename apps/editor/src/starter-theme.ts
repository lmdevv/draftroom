import { Struct } from "effect";
import {
  ColorTokenId,
  ThemeTokenId,
  type ColorToken,
  type DesignFile,
  type ThemeToken,
} from "@draftroom/core";
import {
  tailwindColors,
  tailwindContainers,
  tailwindLeadings,
  tailwindRadii,
  tailwindTextSizes,
  tailwindTrackings,
  tailwindWeights,
} from "./tailwind-theme.ts";

type StarterTheme = {
  readonly colorTokens: readonly ColorToken[];
  readonly themeTokens: readonly ThemeToken[];
};

const cid = (name: string) => ColorTokenId.make(name);

const tid = (suffix: string) => ThemeTokenId.make(suffix);

const rampTokens = (family: string): readonly ColorToken[] =>
  Array.from(tailwindColors)
    .filter(([name]) => name.startsWith(family + "-"))
    .map(([name, value]) => ({ id: cid(name), name, value }));

const numberTokens = (
  kind: "radius" | "container" | "breakpoint" | "fontWeight" | "fontSize",
  prefix: string,
  values: Iterable<readonly [string, number]>,
): readonly ThemeToken[] =>
  Array.from(values, ([name, value]) => ({ id: tid(prefix + name), kind, name, value }));

const percentTokens = (
  kind: "lineHeight" | "letterSpacing",
  prefix: string,
  values: Iterable<readonly [string, number]>,
): readonly ThemeToken[] =>
  Array.from(values, ([name, value]) => ({
    id: tid(prefix + name),
    kind,
    name,
    value: `${value}%`,
  }));

/** 84 tokens with the default values of Tailwind CSS 4, but with fonts that Draftroom has. */
const starterTheme: StarterTheme = {
  colorTokens: [...rampTokens("gray"), ...rampTokens("blue")],
  themeTokens: [
    ...numberTokens("radius", "radius-", tailwindRadii),
    ...numberTokens("container", "container-", tailwindContainers),
    ...numberTokens("breakpoint", "breakpoint-", [
      ["sm", 640],
      ["md", 768],
      ["lg", 1024],
      ["xl", 1280],
      ["2xl", 1536],
    ]),
    { id: tid("font-sans"), kind: "fontFamily", name: "sans", value: "Inter Variable" },
    { id: tid("font-serif"), kind: "fontFamily", name: "serif", value: "Source Serif 4 Variable" },
    { id: tid("font-mono"), kind: "fontFamily", name: "mono", value: "Paper Mono" },
    ...numberTokens("fontWeight", "font-weight-", tailwindWeights),
    ...numberTokens(
      "fontSize",
      "text-",
      Array.from(tailwindTextSizes, ([name, { size }]) => [name, size] as const),
    ),
    ...percentTokens("lineHeight", "leading-", tailwindLeadings),
    ...percentTokens("letterSpacing", "tracking-", tailwindTrackings),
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
