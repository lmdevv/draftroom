import type { GoogleFontEntry } from "./google-fonts-catalog.ts";

/** Production Google Fonts CSS2 origin. */
export const defaultGoogleFontsBaseUrl = "https://fonts.googleapis.com";

const defaultFontAssetOrigin = "https://fonts.gstatic.com";

const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const baseStorageKey = "draftroom.google-fonts-base";

/** Minimal parameters describing one on-demand Google Fonts CSS2 request. */
export type GoogleFontRequest = {
  readonly family: string;
  readonly italic: boolean;
  readonly weight: number;
  readonly axes?: Readonly<Record<string, number>>;
  readonly opticalSizing?: "auto" | "none";
  readonly entry?: GoogleFontEntry;
  readonly previewText?: string;
};

/** Parsed `@font-face` declaration extracted from a Google Fonts CSS2 stylesheet. */
export type ParsedGoogleFace = {
  readonly family: string;
  readonly style: "normal" | "italic";
  readonly weight: string;
  readonly url: string;
  readonly unicodeRange?: string;
};

function parseLoopbackOrigin(raw: string | null | undefined): string | undefined {
  if (raw === undefined || raw === null || raw.trim() === "") return undefined;

  try {
    const parsed = new URL(raw.trim());

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;

    if (!loopbackHosts.has(parsed.hostname)) return undefined;

    return parsed.origin;
  } catch {
    return undefined;
  }
}

function isDevOrTestBuild(): boolean {
  return import.meta.env.DEV || import.meta.env.MODE === "test";
}

/** Resolve the Google Fonts CSS base URL, permitting loopback overrides only in dev and test builds. */
export function resolveGoogleFontsBaseUrl(override?: string): string {
  if (!isDevOrTestBuild()) return defaultGoogleFontsBaseUrl;

  const direct = parseLoopbackOrigin(override);

  if (direct !== undefined) return direct;

  if ("window" in globalThis) {
    const fromQuery = parseLoopbackOrigin(
      new URLSearchParams(window.location.search).get("googleFontsBase"),
    );

    if (fromQuery !== undefined) return fromQuery;

    try {
      const fromStorage = parseLoopbackOrigin(window.sessionStorage.getItem(baseStorageKey));

      if (fromStorage !== undefined) return fromStorage;
    } catch {
      // Ignore restricted sessionStorage.
    }
  }

  return defaultGoogleFontsBaseUrl;
}

/** Allowed asset origin for `.woff2` files referenced by a stylesheet from `baseUrl`. */
export function allowedFontAssetOrigin(baseUrl: string): string {
  if (!isDevOrTestBuild()) return defaultFontAssetOrigin;
  const loopback = parseLoopbackOrigin(baseUrl);

  return loopback ?? defaultFontAssetOrigin;
}

function closestWeight(weights: readonly number[], target: number): number {
  let best = weights[0] ?? 400;
  let bestDistance = Math.abs(best - target);

  for (const weight of weights) {
    const distance = Math.abs(weight - target);

    if (distance < bestDistance) {
      best = weight;
      bestDistance = distance;
    }
  }

  return best;
}

function compareAxisTag(left: string, right: string): number {
  const leftLower = left === left.toLowerCase();
  const rightLower = right === right.toLowerCase();

  if (leftLower !== rightLower) return leftLower ? -1 : 1;

  return left < right ? -1 : left > right ? 1 : 0;
}

function formatAxisNumber(value: number): string {
  return String(Number(value.toFixed(4)));
}

/** Build a Google Fonts CSS2 URL requesting only the family, style and axes in use. */
export function buildGoogleCssUrl(request: GoogleFontRequest, baseUrl?: string): string {
  const origin = resolveGoogleFontsBaseUrl(baseUrl);
  const encodedFamily = encodeURIComponent(request.family).replaceAll("%20", "+");
  const entry = request.entry;

  if (request.previewText !== undefined && request.previewText !== "") {
    const weight = entry !== undefined ? closestWeight(entry.weights, 400) : 400;
    const spec = weight === 400 ? encodedFamily : encodedFamily + ":wght@" + String(weight);

    return (
      origin +
      "/css2?family=" +
      spec +
      "&text=" +
      encodeURIComponent(request.previewText) +
      "&display=swap"
    );
  }

  const supportsItalic = entry === undefined || entry.styles.includes("italic");
  const supportsNormal = entry === undefined || entry.styles.includes("normal");
  const wantItalic = request.italic && supportsItalic;
  const italicOnly = !supportsNormal && supportsItalic;

  if (entry !== undefined && entry.axes.length > 0) {
    const activeTags: { readonly tag: string; readonly value: string }[] = [];

    if (wantItalic || italicOnly) {
      activeTags.push({ tag: "ital", value: "1" });
    }

    const byTag = new Map(entry.axes.map((axis) => [axis.tag, axis]));
    const wght = byTag.get("wght");

    if (wght !== undefined) {
      activeTags.push({
        tag: "wght",
        value: formatAxisNumber(wght.min) + ".." + formatAxisNumber(wght.max),
      });
    }

    const opsz = byTag.get("opsz");

    if (
      opsz !== undefined &&
      (request.opticalSizing !== "none" || request.axes?.opsz !== undefined)
    ) {
      activeTags.push({
        tag: "opsz",
        value: formatAxisNumber(opsz.min) + ".." + formatAxisNumber(opsz.max),
      });
    }

    if (request.axes !== undefined) {
      for (const tag of Object.keys(request.axes)) {
        if (tag === "wght" || tag === "opsz" || tag === "ital") continue;
        const axis = byTag.get(tag);

        if (axis !== undefined) {
          activeTags.push({
            tag,
            value: formatAxisNumber(axis.min) + ".." + formatAxisNumber(axis.max),
          });
        }
      }
    }

    activeTags.sort((a, b) => compareAxisTag(a.tag, b.tag));

    if (activeTags.length > 0) {
      const names = activeTags.map((item) => item.tag).join(",");
      const values = activeTags.map((item) => item.value).join(",");

      return (
        origin + "/css2?family=" + encodedFamily + ":" + names + "@" + values + "&display=swap"
      );
    }
  }

  const weight =
    entry !== undefined ? closestWeight(entry.weights, request.weight) : Math.round(request.weight);

  if (wantItalic || italicOnly) {
    return (
      origin + "/css2?family=" + encodedFamily + ":ital,wght@1," + String(weight) + "&display=swap"
    );
  }

  if (weight !== 400) {
    return origin + "/css2?family=" + encodedFamily + ":wght@" + String(weight) + "&display=swap";
  }

  return origin + "/css2?family=" + encodedFamily + "&display=swap";
}

function unquote(value: string): string {
  return value.trim().replace(/^(['"])([\s\S]*)\1$/, "$2");
}

function isAllowedAssetUrl(raw: string, allowedOrigin: string): string | undefined {
  try {
    const parsed = new URL(raw.trim());

    if (parsed.origin !== allowedOrigin) return undefined;

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;

    return parsed.href;
  } catch {
    return undefined;
  }
}

/** Parse `@font-face` blocks from a Google Fonts CSS2 response, keeping only allowed font URLs. */
export function parseGoogleFontCss(
  css: string,
  allowedOrigin: string,
): readonly ParsedGoogleFace[] {
  const faces: ParsedGoogleFace[] = [];
  const blockPattern = /@font-face\s*\{([^}]*)\}/gi;

  for (const match of css.matchAll(blockPattern)) {
    const body = match[1];

    if (body === undefined) continue;

    const familyMatch = /font-family\s*:\s*([^;]+)/i.exec(body);
    const styleMatch = /font-style\s*:\s*([^;]+)/i.exec(body);
    const weightMatch = /font-weight\s*:\s*([^;]+)/i.exec(body);
    const rangeMatch = /unicode-range\s*:\s*([^;]+)/i.exec(body);
    const srcMatch = /src\s*:\s*([^;]+)/i.exec(body);

    if (familyMatch?.[1] === undefined || srcMatch?.[1] === undefined) continue;

    const family = unquote(familyMatch[1]);

    if (family === "") continue;

    let url: string | undefined;

    for (const urlMatch of srcMatch[1].matchAll(
      /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)(?:\s*format\(\s*['"]?([^)'"]+)['"]?\s*\))?/gi,
    )) {
      const candidate = urlMatch[1] ?? urlMatch[2] ?? urlMatch[3];
      const format = urlMatch[4]?.trim().toLowerCase();

      if (candidate === undefined) continue;

      if (
        format !== undefined &&
        format !== "woff2" &&
        format !== "truetype" &&
        format !== "opentype"
      )
        continue;

      const safe = isAllowedAssetUrl(candidate, allowedOrigin);

      if (safe !== undefined) {
        url = safe;
        break;
      }
    }

    if (url === undefined) continue;

    const rawStyle = styleMatch?.[1]?.trim().toLowerCase() ?? "normal";

    const style: "normal" | "italic" =
      rawStyle === "italic" || rawStyle.startsWith("oblique") ? "italic" : "normal";

    const weight = weightMatch?.[1]?.trim() ?? "400";
    const unicodeRange = rangeMatch?.[1]?.trim();

    faces.push(
      unicodeRange !== undefined && unicodeRange !== ""
        ? { family, style, weight, url, unicodeRange }
        : { family, style, weight, url },
    );
  }

  return faces;
}

type CodePointRange = readonly [number, number];

function parseUnicodeRanges(spec: string): readonly CodePointRange[] {
  const ranges: CodePointRange[] = [];

  for (const token of spec.split(",")) {
    const part = token.trim();

    if (!/^U\+/i.test(part)) continue;
    const body = part.slice(2);

    if (body.includes("?")) {
      const low = Number.parseInt(body.replaceAll("?", "0"), 16);
      const high = Number.parseInt(body.replaceAll("?", "F"), 16);

      if (Number.isInteger(low) && Number.isInteger(high)) ranges.push([low, high]);
      continue;
    }

    const [startRaw, endRaw] = body.split("-");
    const start = startRaw !== undefined ? Number.parseInt(startRaw, 16) : Number.NaN;
    const end = endRaw !== undefined ? Number.parseInt(endRaw, 16) : start;

    if (Number.isInteger(start) && Number.isInteger(end) && start <= end) {
      ranges.push([start, end]);
    }
  }

  return ranges;
}

/** True when a `@font-face` `unicode-range` overlaps at least one code point in `text`. */
export function unicodeRangeMatchesText(unicodeRange: string | undefined, text: string): boolean {
  if (unicodeRange === undefined || unicodeRange.trim() === "") return true;
  const ranges = parseUnicodeRanges(unicodeRange);

  if (ranges.length === 0) return true;
  const sample = text.trim() === "" ? "A" : text;

  for (const char of sample) {
    const code = char.codePointAt(0);

    if (code === undefined) continue;

    for (const [start, end] of ranges) {
      if (code >= start && code <= end) return true;
    }
  }

  return false;
}
