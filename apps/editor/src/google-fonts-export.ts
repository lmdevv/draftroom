import { Effect } from "effect";
import { loadGoogleFontCatalog, lookupGoogleFont } from "./google-fonts-catalog.ts";
import {
  googleFontCache,
  type CachedFontFace,
  type GoogleFontCache,
} from "./google-fonts-cache.ts";
import {
  buildGoogleCssUrl,
  resolveGoogleFontsBaseUrl,
  unicodeRangeMatchesText,
} from "./google-fonts-css.ts";
import { loadGoogleFontFace } from "./google-fonts-loader.ts";
import { isGoogleFontsEnabled } from "./preferences.ts";

/** One Google Font face usage collected from a rendered layer tree for standalone export. */
export type GoogleExportFace = {
  readonly family: string;
  readonly style: "normal" | "italic";
  readonly weight: number;
  readonly axes?: Readonly<Record<string, number>>;
  readonly opticalSizing?: "auto" | "none";
  readonly text: string;
};

type MutableGoogleExportFace = {
  readonly family: string;
  readonly style: "normal" | "italic";
  readonly weight: number;
  readonly axes?: Readonly<Record<string, number>>;
  readonly opticalSizing?: "auto" | "none";
  text: string;
};

/** Embedded stylesheet and deduplicable license comment for one exported Google Font face. */
type EmbeddedGoogleFont = {
  readonly css: string;
  readonly license: string;
};

/** Result of embedding Google Fonts for export, including any families that could not be embedded. */
export type EmbedGoogleResult = {
  readonly fonts: readonly EmbeddedGoogleFont[];
  readonly missing: readonly string[];
};

const oflNotice =
  "SIL OPEN FONT LICENSE Version 1.1\n" +
  "This Font Software is licensed under the SIL Open Font License, Version 1.1.\n" +
  "Permission is hereby granted, free of charge, to any person obtaining a copy of the Font Software,\n" +
  "to use, study, copy, merge, embed, modify, redistribute, and sell modified and unmodified copies\n" +
  "of the Font Software, subject to the conditions of the SIL Open Font License, Version 1.1\n" +
  "(https://openfontlicense.org).";

const apacheNotice =
  "Apache License, Version 2.0\n" +
  "Licensed under the Apache License, Version 2.0 (the 'License'); you may not use this file\n" +
  "except in compliance with the License. You may obtain a copy of the License at\n" +
  "https://www.apache.org/licenses/LICENSE-2.0. Unless required by applicable law or agreed to in\n" +
  "writing, software distributed under the License is distributed on an 'AS IS' BASIS, WITHOUT\n" +
  "WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.";

const uflNotice =
  "UBUNTU FONT LICENCE Version 1.0\n" +
  "This Font Software is licensed under the Ubuntu Font Licence, Version 1.0.\n" +
  "Permission is hereby granted, free of charge, to any person obtaining a copy of the Font Software,\n" +
  "to use, study, copy, merge, embed, modify, redistribute, and sell modified and unmodified copies\n" +
  "of the Font Software, subject to the terms of the Ubuntu Font Licence 1.0\n" +
  "(https://ubuntu.com/legal/font-licence).";

const licenseNotices = {
  OFL: oflNotice,
  Apache: apacheNotice,
  UFL: uflNotice,
} as const;

function googleLicenseComment(family: string, license: "OFL" | "Apache" | "UFL"): string {
  const safeFamily = family.replaceAll("*/", "* /").replaceAll(/[\r\n]+/g, " ");

  return "/*\nFont: " + safeFamily + "\n" + licenseNotices[license] + "\n*/";
}

/** Record one used Google Font face (deduplicated by family, style, weight and axes) during HTML render. */
export function trackGoogleExportFace(
  target: Map<string, MutableGoogleExportFace>,
  face: GoogleExportFace,
): void {
  const axisKeys = face.axes === undefined ? "" : Object.keys(face.axes).toSorted().join(",");

  const key = [
    face.family.toLowerCase(),
    face.style,
    String(face.weight),
    face.opticalSizing ?? "auto",
    axisKeys,
  ].join("|");

  const existing = target.get(key);

  if (existing !== undefined) {
    existing.text += face.text;

    return;
  }

  target.set(key, { ...face });
}

/** Encode binary data for a `data:` URL. */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];

  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.byteLength));
    let chunk = "";

    for (const byte of slice) {
      chunk += String.fromCharCode(byte);
    }

    parts.push(chunk);
  }

  return btoa(parts.join(""));
}

/** Read the type of a font file from its first bytes. */
export function detectFontFormat(bytes: Uint8Array) {
  if (bytes.byteLength >= 4) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sig = view.getUint32(0, false);

    if (sig === 0x774f4632) return { mime: "font/woff2", format: "woff2" } as const;

    if (sig === 0x774f4646) return { mime: "font/woff", format: "woff" } as const;

    if (sig === 0x4f54544f) return { mime: "font/otf", format: "opentype" } as const;
  }

  return { mime: "font/ttf", format: "truetype" } as const;
}

const resolveCachedFaces = Effect.fn("googleFonts.resolveCachedFaces")(function* (
  cache: GoogleFontCache,
  cssUrl: string,
  text: string,
) {
  const sheet = yield* cache.getStylesheet(cssUrl);

  if (sheet === undefined || sheet.faces.length === 0) return undefined;

  const matching = sheet.faces.filter((face) => unicodeRangeMatchesText(face.unicodeRange, text));
  const selected = matching.length > 0 ? matching : sheet.faces.slice(0, 1);

  const loaded = yield* Effect.forEach(selected, (face) => cache.getFace(face.url), {
    concurrency: 4,
  });

  const resolved: CachedFontFace[] = [];

  for (const item of loaded) {
    if (item === undefined || item.preview === true) return undefined;
    resolved.push(item);
  }

  return resolved;
});

type EmbedGoogleOptions = {
  readonly baseUrl?: string;
  readonly cache?: GoogleFontCache;
};

/**
 * Embed only the Google Font faces actually used in an exported tree, matched by exact
 * family, style, weight and axes (excluding menu previews), together with the family's
 * license comment taken from the offline catalog (`OFL`, `Apache` or `UFL`).
 */
export const embedGoogleFaces = Effect.fn("googleFonts.embedExport")(function* (
  faces: ReadonlyMap<string, GoogleExportFace>,
  options: EmbedGoogleOptions = {},
): Effect.fn.Return<EmbedGoogleResult> {
  const embedded: EmbeddedGoogleFont[] = [];
  const missing = new Set<string>();

  if (faces.size === 0) return { fonts: embedded, missing: [] };

  const catalog = yield* loadGoogleFontCatalog.pipe(Effect.orElseSucceed(() => undefined));
  const enabled = isGoogleFontsEnabled();
  const cache = options.cache ?? googleFontCache;
  const baseUrl = resolveGoogleFontsBaseUrl(options.baseUrl);
  const emittedUrls = new Set<string>();

  for (const request of faces.values()) {
    const entry = catalog !== undefined ? lookupGoogleFont(catalog, request.family) : undefined;
    const displayFamily = entry?.family ?? request.family;

    const cssRequest = {
      family: request.family,
      italic: request.style === "italic",
      weight: request.weight,
      ...(request.axes !== undefined && { axes: request.axes }),
      ...(request.opticalSizing !== undefined && { opticalSizing: request.opticalSizing }),
      ...(entry !== undefined && { entry }),
    };

    const cssUrl = buildGoogleCssUrl(cssRequest, baseUrl);
    let selected = yield* resolveCachedFaces(cache, cssUrl, request.text);

    if (selected === undefined && enabled) {
      yield* loadGoogleFontFace({
        ...cssRequest,
        text: request.text,
        enabled: true,
        baseUrl,
        cache,
      }).pipe(Effect.ignore);
      selected = yield* resolveCachedFaces(cache, cssUrl, request.text);
    }

    if (selected === undefined || selected.length === 0) {
      missing.add(displayFamily);
      continue;
    }

    const freshFaces = selected.filter((face) => !emittedUrls.has(face.url));

    if (freshFaces.length === 0) continue;

    for (const face of freshFaces) emittedUrls.add(face.url);

    const license = entry !== undefined ? googleLicenseComment(displayFamily, entry.license) : "";

    const rules = freshFaces.map((face) => {
      const { mime, format } = detectFontFormat(face.bytes);
      const dataUri = "data:" + mime + ";base64," + bytesToBase64(face.bytes);
      const escapedFamily = face.family.replaceAll("\\", "\\\\").replaceAll('"', '\\"');

      const lines = [
        "@font-face {",
        '  font-family: "' + escapedFamily + '";',
        "  font-style: " + face.style + ";",
        "  font-weight: " + face.weight + ";",
        "  font-display: swap;",
        '  src: url("' + dataUri + '") format("' + format + '");',
      ];

      if (face.unicodeRange !== undefined && face.unicodeRange !== "") {
        lines.push("  unicode-range: " + face.unicodeRange + ";");
      }

      lines.push("}");

      return lines.join("\n");
    });

    embedded.push({ css: rules.join("\n"), license });
  }

  return { fonts: embedded, missing: Array.from(missing) };
});
