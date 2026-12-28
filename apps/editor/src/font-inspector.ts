import { useEffect, useState, useSyncExternalStore } from "react";
import { Effect, Schema } from "effect";
import interNormalUrl from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import interItalicUrl from "@fontsource-variable/inter/files/inter-latin-wght-italic.woff2?url";
import sourceSerifNormalUrl from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2?url";
import sourceSerifItalicUrl from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic.woff2?url";
import jetbrainsNormalUrl from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url";
import jetbrainsItalicUrl from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-italic.woff2?url";
import paperMonoNormalUrl from "@fontsource/paper-mono/files/paper-mono-latin-400-normal.woff2?url";
import {
  FontAxisTag,
  googleFamilyName,
  isGoogleFamily,
  type FontFeatureTag,
  type Typography,
} from "@draftroom/core";
import { loadGoogleFontCatalog, lookupGoogleFont } from "./google-fonts-catalog.ts";
import { googleFontCache } from "./google-fonts-cache.ts";
import {
  drawnGoogleFace,
  getGoogleFontsSnapshot,
  subscribeGoogleFonts,
} from "./google-fonts-loader.ts";
import {
  isUserOpenTypeFeature,
  parseFontTables,
  type ParsedFontTables,
} from "./opentype-tables.ts";
import { webFontFor, type WebFamily } from "./web-fonts.ts";

/** Visible variable axis descriptor rendered in the Text Details panel. */
export type InspectorAxis = {
  readonly tag: FontAxisTag;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly defaultValue: number;
  /** The font on the page has this axis, so its two ends really look different. */
  readonly drawn: boolean;
};

/** Variable axes, weight range and OpenType features discovered from the active font file. */
export type FontCapabilities = {
  readonly axes: readonly InspectorAxis[];
  readonly weightRange: { readonly min: number; readonly max: number } | undefined;
  readonly features: readonly FontFeatureTag[];
};

const emptyCapabilities: FontCapabilities = {
  axes: [],
  weightRange: undefined,
  features: [],
};

const bundledUrls: Record<WebFamily, Record<"normal" | "italic", string>> = {
  "Inter Variable": { normal: interNormalUrl, italic: interItalicUrl },
  "Source Serif 4 Variable": { normal: sourceSerifNormalUrl, italic: sourceSerifItalicUrl },
  "JetBrains Mono Variable": { normal: jetbrainsNormalUrl, italic: jetbrainsItalicUrl },
  "Paper Mono": { normal: paperMonoNormalUrl, italic: paperMonoNormalUrl },
};

const defaultAxisLabels: ReadonlyMap<string, string> = new Map([
  ["opsz", "Optical Size"],
  ["slnt", "Slant"],
  ["wdth", "Width"],
  ["wght", "Weight"],
  ["ital", "Italic"],
  ["GRAD", "Grade"],
  ["CASL", "Casual"],
  ["CRSV", "Cursive"],
  ["MONO", "Monospace"],
  ["SOFT", "Softness"],
  ["WONK", "Wonky"],
  ["ROND", "Roundness"],
]);

const isAxisTag = Schema.is(FontAxisTag);

const parsedCache = new Map<string, ParsedFontTables>();

async function parseBundledFont(
  family: WebFamily,
  style: "normal" | "italic",
): Promise<ParsedFontTables | undefined> {
  const key = "bundled:" + family + ":" + style;
  const cached = parsedCache.get(key);

  if (cached !== undefined) return cached;

  try {
    const response = await fetch(bundledUrls[family][style]);

    if (!response.ok) return undefined;
    const bytes = new Uint8Array(await response.arrayBuffer());

    const parsed = await Effect.runPromise(
      parseFontTables(bytes).pipe(Effect.orElseSucceed(() => undefined)),
    );

    if (parsed !== undefined) parsedCache.set(key, parsed);

    return parsed;
  } catch {
    return undefined;
  }
}

async function parseGoogleFaceBytes(
  bytes: Uint8Array | undefined,
  family: string,
  style: "normal" | "italic",
  version: number,
): Promise<ParsedFontTables | undefined> {
  if (bytes === undefined) return undefined;

  const key =
    "google:" +
    family.toLowerCase() +
    ":" +
    style +
    ":" +
    String(bytes.byteLength) +
    ":" +
    String(version);

  const cached = parsedCache.get(key);

  if (cached !== undefined) return cached;

  const parsed = await Effect.runPromise(
    parseFontTables(bytes).pipe(Effect.orElseSucceed(() => undefined)),
  );

  if (parsed !== undefined) parsedCache.set(key, parsed);

  return parsed;
}

/** Combine parsed font file tables (`fvar`, `GSUB`, `GPOS`) with catalog axis labels, hiding hidden axes. */
export function useFontCapabilities(
  family: Typography["family"],
  italic: boolean,
): FontCapabilities {
  const store = useSyncExternalStore(subscribeGoogleFonts, getGoogleFontsSnapshot);
  const [capabilities, setCapabilities] = useState<FontCapabilities>(emptyCapabilities);
  const style = italic ? "italic" : "normal";

  useEffect(() => {
    let cancelled = false;

    async function inspect() {
      const bundled = webFontFor(family);

      if (bundled !== undefined) {
        const tables = await parseBundledFont(bundled, style);

        if (cancelled) return;

        if (tables === undefined) {
          setCapabilities(emptyCapabilities);

          return;
        }

        const wght = tables.axes.find((axis) => axis.tag === "wght" && !axis.hidden);
        const axes: InspectorAxis[] = [];

        for (const axis of tables.axes) {
          if (axis.hidden || axis.tag === "wght") continue;
          axes.push({
            tag: axis.tag,
            label: defaultAxisLabels.get(axis.tag) ?? axis.tag,
            min: axis.min,
            max: axis.max,
            defaultValue: axis.defaultValue,
            drawn: true,
          });
        }

        setCapabilities({
          axes,
          weightRange: wght !== undefined ? { min: wght.min, max: wght.max } : undefined,
          features: tables.features.filter(isUserOpenTypeFeature),
        });

        return;
      }

      if (isGoogleFamily(family)) {
        const bare = googleFamilyName(family);

        const face = drawnGoogleFace(bare, style);

        const [catalog, tables] = await Promise.all([
          Effect.runPromise(loadGoogleFontCatalog.pipe(Effect.orElseSucceed(() => undefined))),
          parseGoogleFaceBytes(
            face ?? googleFontCache.cachedFaceBytes(bare, style),
            bare,
            style,
            store.version,
          ),
        ]);

        if (cancelled) return;

        const entry = catalog !== undefined ? lookupGoogleFont(catalog, bare) : undefined;
        const hiddenTags = new Set<string>();
        const axisMap = new Map<FontAxisTag, InspectorAxis>();
        let weightRange: { readonly min: number; readonly max: number } | undefined;

        if (tables !== undefined) {
          for (const axis of tables.axes) {
            if (axis.hidden) {
              hiddenTags.add(axis.tag);
              continue;
            }

            if (axis.tag === "wght") {
              weightRange = { min: axis.min, max: axis.max };
              continue;
            }

            axisMap.set(axis.tag, {
              tag: axis.tag,
              label:
                catalog?.axisLabels.get(axis.tag) ?? defaultAxisLabels.get(axis.tag) ?? axis.tag,
              min: axis.min,
              max: axis.max,
              defaultValue: axis.defaultValue,
              drawn: face !== undefined,
            });
          }
        }

        if (entry !== undefined) {
          for (const axis of entry.axes) {
            if (hiddenTags.has(axis.tag)) continue;

            if (axis.tag === "wght") {
              weightRange ??= { min: axis.min, max: axis.max };
              continue;
            }

            if (!isAxisTag(axis.tag) || axisMap.has(axis.tag)) continue;

            axisMap.set(axis.tag, {
              tag: axis.tag,
              label:
                catalog?.axisLabels.get(axis.tag) ?? defaultAxisLabels.get(axis.tag) ?? axis.tag,
              min: axis.min,
              max: axis.max,
              defaultValue: axis.defaultValue,
              drawn: false,
            });
          }
        }

        const features = tables !== undefined ? tables.features.filter(isUserOpenTypeFeature) : [];

        setCapabilities({
          axes: Array.from(axisMap.values()),
          weightRange,
          features,
        });

        return;
      }

      if (!cancelled) setCapabilities(emptyCapabilities);
    }

    void inspect();

    return () => {
      cancelled = true;
    };
  }, [family, style, store.version]);

  return capabilities;
}
