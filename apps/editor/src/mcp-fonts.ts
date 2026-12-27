import { genericFontFamilies } from "@draftroom/core";
import {
  lookupGoogleFont,
  type GoogleFontCatalog,
  type GoogleFontCategory,
  type GoogleFontEntry,
} from "./google-fonts-catalog.ts";
import { webFontFor } from "./web-fonts.ts";

export type LocalFace = { readonly family: string; readonly style: string };

type WebFace = LocalFace & { readonly weight: string };

type Face = { readonly style: string; readonly weight: string | null };

const generics = new Set<string>(genericFontFamilies);

// The Local Font Access API supplies style names, not numeric weights.
const weights = new Map<string, string>([
  ["thin", "100"],
  ["hairline", "100"],
  ["extralight", "200"],
  ["ultralight", "200"],
  ["light", "300"],
  ["regular", "400"],
  ["normal", "400"],
  ["book", "400"],
  ["roman", "400"],
  ["plain", "400"],
  ["medium", "500"],
  ["semibold", "600"],
  ["demibold", "600"],
  ["demi", "600"],
  ["bold", "700"],
  ["extrabold", "800"],
  ["ultrabold", "800"],
  ["black", "900"],
  ["heavy", "900"],
]);

function localWeight(style: string) {
  const normalized = style.toLowerCase().replace(/[\s_-]+/g, "");

  if (normalized === "italic" || normalized === "oblique") return "400";

  return weights.get(normalized.replace(/(italic|oblique)$/, "")) ?? null;
}

function unquote(family: string) {
  return family
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();
}

function lookup(entries: readonly (WebFace | LocalFace)[], key: string) {
  let family: string | undefined;
  const faces = new Map<string, Face>();

  for (const entry of entries) {
    const name = unquote(entry.family);

    if (name.toLowerCase() !== key) continue;
    family ??= name;
    const style = entry.style.trim();
    const weight = "weight" in entry ? entry.weight : localWeight(style);
    faces.set(JSON.stringify([style, weight]), { style, weight });
  }

  return family === undefined ? undefined : { family, faces: [...faces.values()] };
}

function googleCatalogFaces(entry: GoogleFontEntry): readonly Face[] {
  const wght = entry.axes.find((axis) => axis.tag === "wght");

  if (wght !== undefined) {
    const range = String(wght.min) + " " + String(wght.max);

    return entry.styles.map((style) => ({ style, weight: range }));
  }

  const faces: Face[] = [];

  for (const style of entry.styles) {
    for (const weight of entry.weights) {
      faces.push({ style, weight: String(weight) });
    }
  }

  return faces;
}

type FontFamilyInfo = {
  readonly family: string;
  readonly source: "web" | "generic" | "local" | "google" | "missing";
  readonly faces: readonly Face[];
  readonly localFontsChecked: boolean;
  readonly category?: GoogleFontCategory;
  readonly license?: "OFL" | "Apache" | "UFL";
  readonly axes?: GoogleFontEntry["axes"];
};

export function fontFamilyInfo(
  family: string,
  web: readonly WebFace[],
  local: readonly LocalFace[] | null,
  catalog?: GoogleFontCatalog,
): FontFamilyInfo {
  const raw = unquote(family);
  const requested = raw.startsWith("google:") ? raw.slice(7).trim() : raw;
  const key = requested.toLowerCase();
  const localFontsChecked = local !== null;
  const canonical = webFontFor(requested)?.toLowerCase();

  if (canonical !== undefined) {
    const bundledHit = lookup(web, key) ?? (canonical !== key ? lookup(web, canonical) : undefined);

    if (bundledHit) return { ...bundledHit, source: "web", localFontsChecked };
  }

  if (generics.has(key)) return { family: key, source: "generic", faces: [], localFontsChecked };
  const installed = local === null ? undefined : lookup(local, key);

  if (installed) return { ...installed, source: "local", localFontsChecked };

  if (catalog !== undefined) {
    const google = lookupGoogleFont(catalog, requested);

    if (google !== undefined) {
      return {
        family: google.family,
        source: "google",
        faces: googleCatalogFaces(google),
        localFontsChecked,
        category: google.category,
        license: google.license,
        axes: google.axes,
      };
    }
  }

  const webHit = lookup(web, key);

  if (webHit) return { ...webHit, source: "web", localFontsChecked };

  return { family: requested, source: "missing", faces: [], localFontsChecked };
}

type FontFamilyLookupError = {
  readonly code: "FontNotFound";
  readonly message: string;
};

type FontFamilyBatchInfo = {
  readonly fontsPerFamily: Record<string, FontFamilyInfo>;
  readonly errors: Record<string, FontFamilyLookupError>;
  readonly localFontsChecked: boolean;
};

/** Resolve a batch of font family names into per-family info records and per-family errors. */
export function fontFamilyBatchInfo(
  familyNames: readonly string[],
  web: readonly WebFace[],
  local: readonly LocalFace[] | null,
  catalog?: GoogleFontCatalog,
): FontFamilyBatchInfo {
  const fontsPerFamily: Record<string, FontFamilyInfo> = {};
  const errors: Record<string, FontFamilyLookupError> = {};
  const localFontsChecked = local !== null;

  for (const name of familyNames) {
    const trimmed = name.trim();
    const info = fontFamilyInfo(trimmed, web, local, catalog);

    if (info.source === "missing") {
      errors[trimmed] = {
        code: "FontNotFound",
        message: localFontsChecked
          ? 'Font family "' + trimmed + '" was not found in loaded, local, or Google fonts.'
          : 'Font family "' +
            trimmed +
            '" was not found in loaded or Google fonts. Local fonts were not checked.',
      };
    } else {
      fontsPerFamily[trimmed] = info;
    }
  }

  return { fontsPerFamily, errors, localFontsChecked };
}
