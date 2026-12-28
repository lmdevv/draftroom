import { useEffect, useSyncExternalStore } from "react";
import { Effect, Schema } from "effect";
import {
  googleFamilyName,
  isGoogleFamily,
  typographyOf,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import {
  googleFontFallback,
  loadGoogleFontCatalog,
  lookupGoogleFont,
  type GoogleFontCategory,
  type GoogleFontEntry,
} from "./google-fonts-catalog.ts";
import {
  allowedFontAssetOrigin,
  buildGoogleCssUrl,
  parseGoogleFontCss,
  resolveGoogleFontsBaseUrl,
  unicodeRangeMatchesText,
  type GoogleFontRequest,
} from "./google-fonts-css.ts";
import { googleFontCache, type GoogleFontCache } from "./google-fonts-cache.ts";

/** Failure returned when a Google Fonts stylesheet or face cannot be fetched or loaded. */
export class GoogleFontLoadError extends Schema.TaggedError<
  GoogleFontLoadError,
  { readonly brand: unique symbol }
>()("GoogleFontLoadError", {
  family: Schema.String,
  reason: Schema.String,
  disabled: Schema.Boolean,
}) {}

/** Lifecycle state tracked per Google Font family name (lowercased key). */
type GoogleFontLoadState =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly source: "google" | "cache" | "local" }
  | { readonly status: "error"; readonly reason: string; readonly disabled: boolean };

/** Reactive snapshot consumed by editor components for font status and fallback stacks. */
type GoogleFontsSnapshot = {
  readonly version: number;
  readonly states: ReadonlyMap<string, GoogleFontLoadState>;
  readonly categories: ReadonlyMap<string, GoogleFontCategory>;
};

const listeners = new Set<() => void>();

const states = new Map<string, GoogleFontLoadState>();

const categories = new Map<string, GoogleFontCategory>();

const registeredUrls = new Set<string>();

const drawnFaces = new Map<string, Uint8Array>();

const inFlight = new Map<string, Promise<void>>();

let version = 0;

let snapshot: GoogleFontsSnapshot = {
  version,
  states: new Map(),
  categories: new Map(),
};

function emit() {
  version += 1;
  snapshot = {
    version,
    states: new Map(states),
    categories: new Map(categories),
  };

  for (const listener of listeners) listener();
}

/** Subscribe to Google Fonts loading state changes. */
export function subscribeGoogleFonts(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** Read the latest immutable snapshot of Google Fonts load states. */
export function getGoogleFontsSnapshot(): GoogleFontsSnapshot {
  return snapshot;
}

const installedLocals = new Map<string, string>();

/** Record desktop-provided local families so installed copies take precedence over Google. */
function syncInstalledLocals(localFamilies: readonly string[]) {
  installedLocals.clear();

  for (const item of localFamilies) {
    const bare = item.startsWith("local:") ? item.slice(6) : item;
    installedLocals.set(bare.trim().toLowerCase(), item);
  }
}

/** Return the installed `local:` family matching a Google font name when present. */
export function localOverrideFor(family: string): string | undefined {
  return installedLocals.get(family.trim().toLowerCase());
}

/** Fallback generic CSS family for a loaded or catalog-known Google Font family. */
export function googleFallbackFor(family: string): string {
  const category = categories.get(family.toLowerCase());

  return category === undefined ? "sans-serif" : googleFontFallback(category);
}

function normalizeLocalNames(localFamilies: readonly string[]): ReadonlySet<string> {
  const names = new Set<string>();

  for (const item of localFamilies) {
    const bare = item.startsWith("local:") ? item.slice(6) : item;
    names.add(bare.trim().toLowerCase());
  }

  return names;
}

const privacyFetchInit: RequestInit = {
  referrerPolicy: "no-referrer",
  credentials: "omit",
  mode: "cors",
};

function copyToBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  return copy.buffer;
}

/** The file behind the newest face the page draws a Google family with, once it really loaded. */
export function drawnGoogleFace(
  family: string,
  style: "normal" | "italic",
): Uint8Array | undefined {
  return drawnFaces.get(style + ":" + family.toLowerCase());
}

const registerFace = Effect.fn("googleFonts.registerFace")(function* (
  family: string,
  style: "normal" | "italic",
  weight: string,
  unicodeRange: string | undefined,
  url: string,
  bytes: Uint8Array,
) {
  if (registeredUrls.has(url)) return;

  if (!("FontFace" in globalThis) || !("document" in globalThis)) {
    registeredUrls.add(url);

    return;
  }

  yield* Effect.tryPromise({
    try: async () => {
      const descriptors: FontFaceDescriptors =
        unicodeRange !== undefined ? { style, weight, unicodeRange } : { style, weight };

      const face = new FontFace(family, copyToBuffer(bytes), descriptors);
      await face.load();
      document.fonts.add(face);
      registeredUrls.add(url);
      drawnFaces.set(style + ":" + family.toLowerCase(), bytes);
      emit();
    },
    catch: () =>
      new GoogleFontLoadError({
        family,
        reason: "Could not load font binary",
        disabled: false,
      }),
  });
});

/** Options controlling one on-demand Google Fonts fetch and cache lookup. */
type LoadGoogleFontOptions = GoogleFontRequest & {
  readonly text: string;
  readonly enabled: boolean;
  readonly localFamilies?: readonly string[];
  readonly baseUrl?: string;
  readonly cache?: GoogleFontCache;
  readonly fetchFn?: typeof fetch;
};

/** Fetch only the requested family, style, axes and matching unicode subsets with strict privacy. */
export const loadGoogleFontFace = Effect.fn("googleFonts.loadFace")(function* (
  options: LoadGoogleFontOptions,
) {
  const familyKey = options.family.toLowerCase();
  const localNames = normalizeLocalNames(options.localFamilies ?? []);

  if (localNames.has(familyKey)) {
    const current = states.get(familyKey);

    if (current?.status !== "loaded" || current.source !== "local") {
      states.set(familyKey, { status: "loaded", source: "local" });
      emit();
    }

    return "local" as const;
  }

  const catalog = yield* loadGoogleFontCatalog.pipe(Effect.orElseSucceed(() => undefined));

  const entry: GoogleFontEntry | undefined =
    options.entry ??
    (catalog !== undefined ? lookupGoogleFont(catalog, options.family) : undefined);

  if (entry !== undefined && !categories.has(familyKey)) {
    categories.set(familyKey, entry.category);
  }

  const baseUrl = resolveGoogleFontsBaseUrl(options.baseUrl);
  const allowedOrigin = allowedFontAssetOrigin(baseUrl);
  const cssUrl = buildGoogleCssUrl(entry === undefined ? options : { ...options, entry }, baseUrl);
  const cache = options.cache ?? googleFontCache;
  const fetcher = options.fetchFn ?? fetch;

  const isPreview = options.previewText !== undefined && options.previewText !== "";

  if (!isPreview && states.get(familyKey)?.status !== "loaded") {
    states.set(familyKey, { status: "loading" });
    emit();
  }

  let fromNetwork = false;
  let sheet = yield* cache.getStylesheet(cssUrl);

  if (sheet === undefined) {
    if (!options.enabled) {
      if (!isPreview) {
        states.set(familyKey, {
          status: "error",
          reason: "Google Fonts disabled in preferences",
          disabled: true,
        });
        emit();
      }

      return yield* new GoogleFontLoadError({
        family: options.family,
        reason: "Google Fonts disabled in preferences",
        disabled: true,
      });
    }

    const cssText = yield* Effect.tryPromise({
      try: async () => {
        const response = await fetcher(cssUrl, privacyFetchInit);

        if (!response.ok) throw new Error("HTTP " + String(response.status));

        return await response.text();
      },
      catch: () =>
        new GoogleFontLoadError({
          family: options.family,
          reason: "Could not reach Google Fonts",
          disabled: false,
        }),
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (!isPreview) {
            states.set(familyKey, {
              status: "error",
              reason: error.reason,
              disabled: error.disabled,
            });
            emit();
          }
        }),
      ),
    );

    const parsed = parseGoogleFontCss(cssText, allowedOrigin);

    if (parsed.length === 0) {
      if (!isPreview) {
        states.set(familyKey, {
          status: "error",
          reason: "No valid font faces returned",
          disabled: false,
        });
        emit();
      }

      return yield* new GoogleFontLoadError({
        family: options.family,
        reason: "No valid font faces returned",
        disabled: false,
      });
    }

    sheet = { url: cssUrl, faces: parsed, accessedAt: Date.now() };
    yield* cache.putStylesheet(sheet);
    fromNetwork = true;
  }

  const matching = sheet.faces.filter((face) =>
    unicodeRangeMatchesText(face.unicodeRange, options.text),
  );

  const selected = matching.length > 0 ? matching : sheet.faces.slice(0, 1);

  yield* Effect.forEach(
    selected,
    (face) =>
      Effect.gen(function* () {
        let cached = yield* cache.getFace(face.url);

        if (cached === undefined) {
          if (!options.enabled) {
            return yield* new GoogleFontLoadError({
              family: options.family,
              reason: "Google Fonts disabled in preferences",
              disabled: true,
            });
          }

          const bytes = yield* Effect.tryPromise({
            try: async () => {
              const response = await fetcher(face.url, privacyFetchInit);

              if (!response.ok) throw new Error("HTTP " + String(response.status));

              return new Uint8Array(await response.arrayBuffer());
            },
            catch: () =>
              new GoogleFontLoadError({
                family: options.family,
                reason: "Could not download font file",
                disabled: false,
              }),
          });

          cached = {
            url: face.url,
            family: face.family,
            style: face.style,
            weight: face.weight,
            bytes,
            accessedAt: Date.now(),
            ...(face.unicodeRange !== undefined && { unicodeRange: face.unicodeRange }),
            ...(isPreview && { preview: true }),
          };
          yield* cache.putFace(cached);
          fromNetwork = true;
        }

        return yield* registerFace(
          face.family,
          face.style,
          face.weight,
          face.unicodeRange,
          face.url,
          cached.bytes,
        );
      }),
    { concurrency: 4 },
  ).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (!isPreview) {
          states.set(familyKey, {
            status: "error",
            reason: error.reason,
            disabled: error.disabled,
          });
          emit();
        }
      }),
    ),
  );

  const source = fromNetwork ? ("google" as const) : ("cache" as const);

  if (!isPreview) {
    const previous = states.get(familyKey);

    if (previous?.status !== "loaded" || previous.source !== source) {
      states.set(familyKey, { status: "loaded", source });
      emit();
    }
  }

  return source;
});

/** Deduplicated per-layer Google Font request collected from one page. */
type PageGoogleFontRequest = {
  readonly family: string;
  readonly italic: boolean;
  readonly weight: number;
  readonly axes?: Readonly<Record<string, number>>;
  readonly opticalSizing?: "auto" | "none";
  readonly text: string;
};

type MutablePageRequest = {
  readonly family: string;
  readonly italic: boolean;
  readonly weight: number;
  readonly axes?: Readonly<Record<string, number>>;
  readonly opticalSizing?: "auto" | "none";
  text: string;
};

/** Collect all Google Font families, styles, axes and text used on a single page. */
export function collectPageGoogleFonts(layers: readonly Layer[]): readonly PageGoogleFontRequest[] {
  const byKey = new Map<string, MutablePageRequest>();

  function add(
    family: string,
    italic: boolean,
    weight: number,
    axes: Readonly<Record<string, number>> | undefined,
    opticalSizing: "auto" | "none" | undefined,
    text: string,
  ) {
    const axisKeys = axes === undefined ? "" : Object.keys(axes).toSorted().join(",");

    const key = [
      family.toLowerCase(),
      italic ? "1" : "0",
      String(weight),
      opticalSizing ?? "auto",
      axisKeys,
    ].join("|");

    const existing = byKey.get(key);

    if (existing !== undefined) {
      existing.text += text;

      return;
    }

    const item: MutablePageRequest = {
      family,
      italic,
      weight,
      text,
      ...(axes !== undefined && { axes }),
      ...(opticalSizing !== undefined && { opticalSizing }),
    };

    byKey.set(key, item);
  }

  for (const layer of layers) {
    if (layer.kind !== "Text") continue;
    const type = typographyOf(layer);

    if (!isGoogleFamily(type.family)) continue;
    const family = googleFamilyName(type.family);

    add(family, type.italic === true, type.weight, type.axes, type.opticalSizing, layer.text);

    if (layer.runs !== undefined) {
      for (const run of layer.runs) {
        const runItalic = run.italic ?? type.italic === true;

        const runWeight =
          run.weight ?? (run.bold === undefined ? type.weight : run.bold ? 800 : 400);

        if (runItalic !== (type.italic === true) || runWeight !== type.weight) {
          add(
            family,
            runItalic,
            runWeight,
            type.axes,
            type.opticalSizing,
            layer.text.slice(run.start, run.end),
          );
        }
      }
    }
  }

  return Array.from(byKey.values());
}

function requestDedupeKey(request: PageGoogleFontRequest, enabled: boolean): string {
  const axisKeys = request.axes === undefined ? "" : Object.keys(request.axes).toSorted().join(",");

  return [
    request.family.toLowerCase(),
    request.italic ? "1" : "0",
    String(request.weight),
    request.opticalSizing ?? "auto",
    axisKeys,
    enabled ? "on" : "off",
    request.text,
  ].join("|");
}

function triggerLoad(
  request: PageGoogleFontRequest,
  enabled: boolean,
  localFamilies: readonly string[],
) {
  const key = requestDedupeKey(request, enabled);

  if (inFlight.has(key)) return;

  const task = Effect.runPromise(
    loadGoogleFontFace({
      ...request,
      enabled,
      localFamilies,
    }).pipe(Effect.ignore),
  ).finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, task);
}

const previewInFlight = new Set<string>();

/** Lazily fetch a minimal `&text=<family>` subset preview for the font menu when allowed. */
export function loadGooglePreview(
  family: string,
  enabled: boolean,
  localFamilies: readonly string[],
): void {
  if (!enabled) return;
  const key = family.toLowerCase();

  if (previewInFlight.has(key) || states.get(key)?.status === "loaded") return;

  if (normalizeLocalNames(localFamilies).has(key)) return;
  previewInFlight.add(key);

  void Effect.runPromise(
    loadGoogleFontFace({
      family,
      italic: false,
      weight: 400,
      previewText: family,
      text: family,
      enabled,
      localFamilies,
    }).pipe(Effect.ignore),
  ).finally(() => {
    previewInFlight.delete(key);
  });
}

/** Lazily load Google Fonts required by the active page, and report missing or blocked families. */
export function usePageGoogleFonts(
  sheet: Sheet,
  options: { readonly enabled: boolean; readonly desktopFamilies: readonly string[] },
) {
  const store = useSyncExternalStore(subscribeGoogleFonts, getGoogleFontsSnapshot);
  const requests = collectPageGoogleFonts(sheet.layers);
  const { enabled, desktopFamilies } = options;
  const desktopKey = desktopFamilies.join("\0");

  useEffect(() => {
    const locals = desktopKey === "" ? [] : desktopKey.split("\0");
    syncInstalledLocals(locals);
    const activeRequests = collectPageGoogleFonts(sheet.layers);

    for (const request of activeRequests) {
      triggerLoad(request, enabled, locals);
    }
  }, [sheet.layers, enabled, desktopKey]);

  const missing: string[] = [];
  let disabled = false;

  for (const request of requests) {
    const state = store.states.get(request.family.toLowerCase());

    if (state?.status === "error") {
      if (!missing.includes(request.family)) missing.push(request.family);

      if (state.disabled) disabled = true;
    }
  }

  function retry() {
    for (const request of requests) {
      const key = request.family.toLowerCase();

      if (states.get(key)?.status === "error") {
        states.delete(key);
      }
    }

    emit();

    for (const request of requests) {
      triggerLoad(request, options.enabled, options.desktopFamilies);
    }
  }

  return {
    missing,
    disabled,
    retry,
    version: store.version,
  };
}
