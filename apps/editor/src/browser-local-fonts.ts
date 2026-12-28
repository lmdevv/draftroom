import { LocalFamily } from "@draftroom/core";
import { Option, Predicate, Schema } from "effect";

type BrowserFontData = {
  readonly family?: unknown;
  readonly postscriptName?: unknown;
  readonly style?: unknown;
  readonly blob?: () => Promise<Blob>;
};

type BrowserFontWindow = Window & {
  readonly queryLocalFonts?: () => Promise<readonly BrowserFontData[]>;
};

type BrowserLocalFontResult =
  | { readonly ok: true; readonly families: readonly (typeof LocalFamily.Type)[] }
  | { readonly ok: false; readonly reason: string };

const parseLocalFamily = Schema.decodeOption(LocalFamily);

let registeredFaces: FontFace[] = [];

function weightFromStyle(style: string): string {
  if (/thin/i.test(style)) return "100";

  if (/extra ?light/i.test(style)) return "200";

  if (/light/i.test(style)) return "300";

  if (/medium/i.test(style)) return "500";

  if (/semi ?bold|demi/i.test(style)) return "600";

  if (/extra ?bold/i.test(style)) return "800";

  if (/bold/i.test(style)) return "700";

  if (/black|heavy/i.test(style)) return "900";

  return "400";
}

function escapeCssFontName(name: string): string {
  return name.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

/** Return true when the current browser exposes the Local Font Access API. */
export function hasBrowserLocalFontAccess(): boolean {
  const browser: BrowserFontWindow = window;

  return Predicate.isFunction(browser.queryLocalFonts);
}

/** Query installed local fonts via the browser's Local Font Access API and register them for canvas use. */
export async function loadBrowserLocalFonts(): Promise<BrowserLocalFontResult> {
  const browser: BrowserFontWindow = window;

  if (!Predicate.isFunction(browser.queryLocalFonts)) {
    return {
      ok: false,
      reason: "This browser does not support reading local fonts.",
    };
  }

  let faces: readonly BrowserFontData[];

  try {
    faces = await browser.queryLocalFonts();
  } catch {
    return {
      ok: false,
      reason: "Local font access was blocked. Allow permission in your browser and try again.",
    };
  }

  const nextFaces: FontFace[] = [];
  const seenKeys = new Set<string>();
  const families = new Set<typeof LocalFamily.Type>();

  for (const entry of faces) {
    if (!Predicate.isString(entry.family)) continue;
    const trimmed = entry.family.trim();
    const parsed = parseLocalFamily("local:" + trimmed);

    if (Option.isNone(parsed)) continue;
    families.add(parsed.value);

    const styleName = Predicate.isString(entry.style) ? entry.style : "";
    const weight = weightFromStyle(styleName);
    const italic = /italic|oblique/i.test(styleName);
    const faceKey = parsed.value + ":" + weight + ":" + (italic ? "i" : "n");

    if (seenKeys.has(faceKey)) continue;
    seenKeys.add(faceKey);

    const sourceName =
      Predicate.isString(entry.postscriptName) && entry.postscriptName.trim().length > 0
        ? entry.postscriptName.trim()
        : trimmed;

    try {
      const face = new FontFace(parsed.value, 'local("' + escapeCssFontName(sourceName) + '")', {
        weight,
        style: italic ? "italic" : "normal",
      });

      document.fonts.add(face);
      nextFaces.push(face);
    } catch {
      // Ignore faces whose descriptor the browser declines to register.
    }
  }

  for (const oldFace of registeredFaces) document.fonts.delete(oldFace);
  registeredFaces = nextFaces;

  return {
    ok: true,
    families: Array.from(families).toSorted((a, b) => a.localeCompare(b)),
  };
}
