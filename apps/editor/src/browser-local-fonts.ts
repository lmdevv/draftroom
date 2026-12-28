import { LocalFamily, type DesignFile } from "@draftroom/core";
import { Option, Predicate, Schema } from "effect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { missingLocalFonts, setLocalFaces, type LocalFace } from "./local-faces.ts";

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

/** Fonts this page draws with, by the exact font they stand for. */
let registeredFaces: ReadonlyMap<string, FontFace> = new Map();

/** Counts the times the installed fonts were listed. A file may have changed in between. */
let listings = 0;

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

type FontPermissions = {
  query(descriptor: { readonly name: string }): Promise<{ readonly state: string }>;
};

/** Whether the person already allowed this page to read local fonts, so that no question appears. */
async function mayReadLocalFonts(): Promise<boolean> {
  if (!hasBrowserLocalFontAccess()) return false;

  try {
    const permissions: FontPermissions = navigator.permissions;

    return (await permissions.query({ name: "local-fonts" })).state === "granted";
  } catch {
    // A browser that does not know this permission would have to ask.
    return false;
  }
}

/** Query installed local fonts via the browser's Local Font Access API and register them for canvas use. */
async function loadBrowserLocalFonts(): Promise<BrowserLocalFontResult> {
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

  listings += 1;
  const nextFaces = new Map<string, FontFace>();
  const readable: LocalFace[] = [];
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

    const { blob } = entry;
    const address = 'local("' + escapeCssFontName(sourceName) + '")';

    readable.push({
      id: "browser:" + String(listings) + ":" + faceKey + ":" + sourceName,
      family: parsed.value,
      weight: Number(weight),
      italic,
      postScriptName: sourceName,
      address,
      read: async () => {
        if (blob === undefined) throw new Error("Font data unavailable");

        return await (await blob.call(entry)).arrayBuffer();
      },
    });

    const registeredKey = faceKey + ":" + sourceName;
    const present = registeredFaces.get(registeredKey);

    if (present !== undefined) {
      nextFaces.set(registeredKey, present);
      continue;
    }

    try {
      const face = new FontFace(parsed.value, address, {
        weight,
        style: italic ? "italic" : "normal",
      });

      document.fonts.add(face);
      nextFaces.set(registeredKey, face);
    } catch {
      // Ignore faces whose descriptor the browser declines to register.
    }
  }

  for (const [key, face] of registeredFaces) if (!nextFaces.has(key)) document.fonts.delete(face);
  registeredFaces = nextFaces;
  setLocalFaces(readable);

  return {
    ok: true,
    families: Array.from(families).toSorted((a, b) => a.localeCompare(b)),
  };
}

const noFamilies: readonly (typeof LocalFamily.Type)[] = [];

/**
 * Local fonts of a browser tab. A file that uses some gets them at the start when the person
 * allowed that before. Nobody is asked without a click.
 */
export function useBrowserLocalFonts(pages: DesignFile["pages"], enabled: boolean) {
  const [families, setFamilies] = useState(noFamilies);
  const [checked, setChecked] = useState(false);
  const [problem, setProblem] = useState<string>();
  const started = useRef(false);

  const missing = useMemo(
    () => (enabled ? missingLocalFonts(pages, families) : []),
    [enabled, pages, families],
  );

  const reload = useCallback(async () => {
    const result = await loadBrowserLocalFonts();
    setChecked(true);

    if (!result.ok) {
      setProblem(result.reason);

      return result;
    }

    setProblem(undefined);
    setFamilies(result.families);

    return { ok: true, count: result.families.length } as const;
  }, []);

  const needed = missing.length > 0;

  useEffect(() => {
    if (!needed || started.current) return;
    started.current = true;

    const load = async () => {
      if (await mayReadLocalFonts()) await reload();
      else setChecked(true);
    };

    void load();
  }, [needed, reload]);

  return {
    families,
    /** Fonts of the file that are not here, once it is known. */
    missing: checked ? missing : [],
    problem,
    reload: hasBrowserLocalFontAccess() ? reload : undefined,
  };
}
