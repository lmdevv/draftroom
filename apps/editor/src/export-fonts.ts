import {
  matchFontWeight,
  webFontFor,
  webFonts,
  type Layer,
  type Typography,
  type WebFamily,
} from "@draftroom/core";

const fontUrlPattern = /url\(\s*(['"]?)([^)'"]+?)\1\s*\)/g;

/** Check the package stylesheet against its inlined assets before exporting offline. */
export function embedFont(css: string, license: string, assets: ReadonlyMap<string, string>) {
  const used = new Set<string>();

  const inlined = css.trim().replace(fontUrlPattern, (match, quote: string, target: string) => {
    const dataUrl = assets.get(target);

    if (dataUrl === undefined || !dataUrl.startsWith("data:")) {
      throw new Error(`Missing inlined font asset for ${match}`);
    }

    used.add(target);

    return `url(${quote}${dataUrl}${quote})`;
  });

  if (used.size !== assets.size) {
    throw new Error(
      `Expected ${String(assets.size)} font URLs in stylesheet, replaced ${String(used.size)}`,
    );
  }

  return { css: inlined, license: `/*\n${license.trim().replaceAll("*/", "* /")}\n*/` };
}

/** Lazy module loader returning one inlined font face and its license header. */
export type FaceLoader = () => Promise<{
  readonly font: { readonly css: string; readonly license: string };
}>;

const variableLoaders = {
  "Inter Variable": {
    normal: () => import("./inter-normal.ts"),
    italic: () => import("./inter-italic.ts"),
  },
  "Source Serif 4 Variable": {
    normal: () => import("./source-serif-4-normal.ts"),
    italic: () => import("./source-serif-4-italic.ts"),
  },
  "JetBrains Mono Variable": {
    normal: () => import("./jetbrains-mono-normal.ts"),
    italic: () => import("./jetbrains-mono-italic.ts"),
  },
} satisfies Record<Exclude<WebFamily, "Paper Mono">, Record<"normal" | "italic", FaceLoader>>;

const paperMonoLoaders: ReadonlyMap<number, FaceLoader> = new Map<number, FaceLoader>([
  [100, () => import("./paper-mono-100.ts")],
  [200, () => import("./paper-mono-200.ts")],
  [300, () => import("./paper-mono-300.ts")],
  [400, () => import("./paper-mono-400.ts")],
  [500, () => import("./paper-mono-500.ts")],
  [600, () => import("./paper-mono-600.ts")],
  [700, () => import("./paper-mono-700.ts")],
  [800, () => import("./paper-mono-800.ts")],
]);

const paperMonoFallbackLoader: FaceLoader = () => import("./paper-mono-400.ts");

/** Resolve the lazy export module for one bundled web font face. */
export function bundledFontLoader(
  family: WebFamily,
  style: "normal" | "italic",
  weight: number,
): FaceLoader {
  if (family === "Paper Mono") {
    const matched = matchFontWeight(weight, webFonts["Paper Mono"].weights);

    return paperMonoLoaders.get(matched) ?? paperMonoFallbackLoader;
  }

  return variableLoaders[family][style];
}

/** Add every bundled font face referenced by a text layer and its rich-text runs. */
export function collectBundledLayerFonts(
  type: Typography,
  runs: Layer["runs"],
  styles: Set<FaceLoader>,
): boolean {
  const family = webFontFor(type.family);

  if (family === undefined) return false;
  const baseItalic = type.italic === true;
  styles.add(bundledFontLoader(family, baseItalic ? "italic" : "normal", type.weight));

  if (runs) {
    for (const run of runs) {
      const runItalic = run.italic ?? baseItalic;

      const runWeight = run.weight ?? (run.bold === undefined ? type.weight : run.bold ? 800 : 400);

      styles.add(bundledFontLoader(family, runItalic ? "italic" : "normal", runWeight));
    }
  }

  return true;
}
