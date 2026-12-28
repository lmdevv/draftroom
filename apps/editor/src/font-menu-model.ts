import {
  googleFamilyName,
  googleFamilyOf,
  isGoogleFamily,
  typographyOf,
  webFontFamilies,
  type DesignFile,
  type LocalFamily,
  type Typography,
  type TypographyToken,
} from "@draftroom/core";
import { searchGoogleFonts, type GoogleFontCatalog } from "./google-fonts-catalog.ts";
import { webFontFor, webFonts } from "./web-fonts.ts";

/** Uniform row height in pixels for O(1) virtualised scrolling. */
export const fontMenuRowHeight = 32;

/** Visible listbox viewport height in pixels. */
export const fontMenuViewportHeight = 288;

const overscan = 6;

const genericLabels: ReadonlyMap<Typography["family"], string> = new Map([
  ["system-ui", "System UI"],
  ["serif", "Serif"],
  ["sans-serif", "Sans-serif"],
  ["monospace", "Monospace"],
]);

const bundledLowerNames = new Set(webFontFamilies.map((id) => webFonts[id].label.toLowerCase()));

/** Guidance shown in the font menu when a search matches no listed font. */
type FontMenuEmptyHint = {
  readonly environment: "desktop" | "browser-local-fonts" | "browser-no-local-fonts";
  readonly message: string;
  readonly canReload: boolean;
  readonly buttonLabel?: string;
};

/**
 * Describe what is actually true for newly installed system fonts in the current runtime.
 * Desktop can rescan system fonts immediately; Chromium browsers with Local Font Access can
 * re-query fonts immediately (with page reload/restart fallback); other browsers cannot read
 * local fonts directly.
 */
export function fontMenuEmptyHint(options: {
  readonly isDesktop: boolean;
  readonly hasLocalFontAccess: boolean;
}): FontMenuEmptyHint {
  if (options.isDesktop) {
    return {
      environment: "desktop",
      message:
        "Just installed a font? Reload local fonts to scan again, or restart Draftroom if it still does not appear.",
      canReload: true,
      buttonLabel: "Reload local fonts",
    };
  }

  if (options.hasLocalFontAccess) {
    return {
      environment: "browser-local-fonts",
      message:
        "Just installed a font? Reload local fonts to check again, or reload the page or restart your browser if it still does not appear.",
      canReload: true,
      buttonLabel: "Reload local fonts",
    };
  }

  return {
    environment: "browser-no-local-fonts",
    message:
      "This browser cannot read local fonts. Open Draftroom Desktop for newly installed fonts, or reload or restart your browser after installing system fonts.",
    canReload: false,
  };
}

/** Human-readable display label for any saved Typography family reference. */
export function fontFamilyLabel(family: Typography["family"]): string {
  const bundled = webFontFor(family);

  if (bundled !== undefined) return webFonts[bundled].label;

  const generic = genericLabels.get(family);

  if (generic !== undefined) return generic;

  if (family.startsWith("local:")) return family.slice(6);

  if (isGoogleFamily(family)) return googleFamilyName(family);

  return family;
}

/** Collect unique font families currently referenced by text layers across the document. */
export function collectFileFamilies(design: DesignFile): readonly Typography["family"][] {
  const seen = new Set<Typography["family"]>();
  const ordered: Typography["family"][] = [];

  for (const page of design.pages) {
    for (const layer of page.layers) {
      if (layer.kind !== "Text") continue;
      const family = typographyOf(layer).family;

      if (!seen.has(family)) {
        seen.add(family);
        ordered.push(family);
      }
    }
  }

  return ordered;
}

/** One virtualised row in the font menu listbox. */
export type FontMenuRow =
  | { readonly kind: "header"; readonly id: string; readonly label: string }
  | {
      readonly kind: "token";
      readonly id: string;
      readonly token: TypographyToken;
      readonly label: string;
      readonly subtitle: string;
    }
  | {
      readonly kind: "family";
      readonly id: string;
      readonly family: Typography["family"];
      readonly label: string;
      readonly badge?: string;
      readonly previewFamily?: string;
    };

/** Inputs required to construct the sectioned, searchable virtualised font menu list. */
export type FontMenuInput = {
  readonly query: string;
  readonly tokens: readonly TypographyToken[];
  readonly includeTokens: boolean;
  readonly favourites: readonly Typography["family"][];
  readonly fileFamilies: readonly Typography["family"][];
  readonly localFamilies: readonly (typeof LocalFamily.Type)[];
  readonly catalog: GoogleFontCatalog | null;
};

function matchesQuery(label: string, family: string, needle: string): boolean {
  if (needle === "") return true;

  return label.toLowerCase().includes(needle) || family.toLowerCase().includes(needle);
}

function familyRow(
  section: string,
  family: Typography["family"],
  localSet: ReadonlySet<string>,
): Extract<FontMenuRow, { readonly kind: "family" }> {
  const label = fontFamilyLabel(family);

  if (family.startsWith("local:")) {
    return {
      kind: "family",
      id: section + ":" + family,
      family,
      label,
      badge: localSet.has(family) ? "Local" : "Missing",
    };
  }

  if (isGoogleFamily(family)) {
    const bare = googleFamilyName(family);

    return {
      kind: "family",
      id: section + ":" + family,
      family,
      label,
      badge: "Google",
      previewFamily: bare,
    };
  }

  return {
    kind: "family",
    id: section + ":" + family,
    family,
    label,
  };
}

/** Build ordered sections: Tokens, Favourites, In this file, Local, and Google. */
export function buildFontMenuRows(input: FontMenuInput): readonly FontMenuRow[] {
  const needle = input.query.trim().toLowerCase();
  const localSet = new Set<string>(input.localFamilies);
  const rows: FontMenuRow[] = [];

  if (input.includeTokens && input.tokens.length > 0) {
    const matchedTokens = input.tokens.filter(
      (token) =>
        needle === "" ||
        token.name.toLowerCase().includes(needle) ||
        fontFamilyLabel(token.value.typography.family).toLowerCase().includes(needle),
    );

    if (matchedTokens.length > 0) {
      rows.push({ kind: "header", id: "hdr:tokens", label: "Tokens" });

      for (const token of matchedTokens) {
        rows.push({
          kind: "token",
          id: "token:" + token.id,
          token,
          label: token.name,
          subtitle: fontFamilyLabel(token.value.typography.family),
        });
      }
    }
  }

  if (input.favourites.length > 0) {
    const matchedFavs = input.favourites.filter((family) =>
      matchesQuery(fontFamilyLabel(family), family, needle),
    );

    if (matchedFavs.length > 0) {
      rows.push({ kind: "header", id: "hdr:favourites", label: "Favourites" });

      for (const family of matchedFavs) {
        rows.push(familyRow("fav", family, localSet));
      }
    }
  }

  if (input.fileFamilies.length > 0) {
    const matchedFile = input.fileFamilies.filter((family) =>
      matchesQuery(fontFamilyLabel(family), family, needle),
    );

    if (matchedFile.length > 0) {
      rows.push({ kind: "header", id: "hdr:file", label: "In this file" });

      for (const family of matchedFile) {
        rows.push(familyRow("file", family, localSet));
      }
    }
  }

  const builtInFamilies: readonly Typography["family"][] = [
    ...webFontFamilies,
    "system-ui",
    "serif",
    "sans-serif",
    "monospace",
    ...input.localFamilies,
  ];

  const matchedLocal = builtInFamilies.filter((family) =>
    matchesQuery(fontFamilyLabel(family), family, needle),
  );

  if (matchedLocal.length > 0) {
    rows.push({ kind: "header", id: "hdr:local", label: "Local" });

    for (const family of matchedLocal) {
      rows.push(familyRow("local", family, localSet));
    }
  }

  if (input.catalog !== null) {
    const results = searchGoogleFonts(input.catalog, input.query);
    const googleRows: Extract<FontMenuRow, { readonly kind: "family" }>[] = [];

    for (const entry of results) {
      if (bundledLowerNames.has(entry.family.toLowerCase())) continue;
      const ref = googleFamilyOf(entry.family);

      if (ref === undefined) continue;

      googleRows.push({
        kind: "family",
        id: "google:" + ref,
        family: ref,
        label: entry.family,
        badge: entry.axes.length > 0 ? "Variable" : entry.category,
        previewFamily: entry.family,
      });
    }

    if (googleRows.length > 0) {
      rows.push({ kind: "header", id: "hdr:google", label: "Google" });
      rows.push(...googleRows);
    }
  }

  return rows;
}

/** Visible row index bounds `[start, end)` inside the virtualised font menu. */
export type FontWindow = { readonly start: number; readonly end: number };

/** Compute the visible slice `[start, end)` for a virtualised uniform-height list. */
export function visibleFontWindow(
  totalRows: number,
  scrollTop: number,
  viewportHeight = fontMenuViewportHeight,
): FontWindow {
  const start = Math.max(0, Math.floor(scrollTop / fontMenuRowHeight) - overscan);

  const end = Math.min(
    totalRows,
    Math.ceil((scrollTop + viewportHeight) / fontMenuRowHeight) + overscan,
  );

  return { start, end };
}

/** Find the next selectable (non-header) option index in the given direction. */
export function moveActiveRow(
  rows: readonly FontMenuRow[],
  current: number,
  direction: "next" | "prev" | "first" | "last",
): number {
  if (rows.length === 0) return -1;

  if (direction === "first") {
    return rows.findIndex((row) => row.kind !== "header");
  }

  if (direction === "last") {
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      if (rows[index]?.kind !== "header") return index;
    }

    return -1;
  }

  const delta = direction === "next" ? 1 : -1;
  let index = current < 0 ? (delta > 0 ? 0 : rows.length - 1) : current + delta;

  while (index >= 0 && index < rows.length) {
    if (rows[index]?.kind !== "header") return index;
    index += delta;
  }

  return current >= 0 && rows[current]?.kind !== "header"
    ? current
    : moveActiveRow(rows, -1, delta > 0 ? "first" : "last");
}
