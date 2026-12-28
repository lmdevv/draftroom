import { LocalFamily } from "@draftroom/core";
import { type DesktopFont, FontId } from "@draftroom/editor/desktop-protocol";
import { Effect, Option, Schema } from "effect";
import { basename, extname, isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { bytes, fontFiles } from "./disk.ts";
import { fontconfig } from "./system.ts";
import { inspectTtc, weightOfStyle, type TtcFaceInfo } from "./ttc.ts";

const familyName = Schema.decodeOption(LocalFamily);

const parseId = Schema.decodeOption(FontId);

const singleFontTypes = new Map<string, string>([
  [".ttf", "font/ttf"],
  [".otf", "font/otf"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);

const collectionPattern = /\.(ttc|otc)$/i;

const roots = [
  "/usr/share/fonts",
  "/usr/local/share/fonts",
  join(homedir(), ".local/share/fonts"),
  join(homedir(), ".fonts"),
  "/Library/Fonts",
  "/System/Library/Fonts",
  join(homedir(), "Library/Fonts"),
  "C:\\Windows\\Fonts",
];

/** Resolved local font backing asset served at `/fonts/<id>`. */
export type LocalFontAsset =
  | {
      readonly kind: "file";
      readonly path: string;
      readonly contentType: string;
    }
  | {
      readonly kind: "ttc";
      readonly path: string;
      readonly faceIndex: number;
    };

/** Optional injectable discovery sources for testing local font catalogs without touching system folders. */
export type LocalFontScanOptions = {
  readonly fontconfig?: () => Promise<string>;
  readonly roots?: readonly string[];
  readonly readBytes?: (path: string) => Promise<Uint8Array>;
};

type DiscoveredFace = {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly asset: LocalFontAsset;
};

async function readCollectionFaces(
  path: string,
  cache: Map<string, readonly TtcFaceInfo[] | undefined>,
  readBytes: (target: string) => Promise<Uint8Array>,
): Promise<readonly TtcFaceInfo[] | undefined> {
  if (cache.has(path)) return cache.get(path);

  try {
    const raw = await readBytes(path);
    const faces = inspectTtc(raw);
    cache.set(path, faces);

    return faces;
  } catch {
    cache.set(path, undefined);

    return undefined;
  }
}

async function scanDirectory(
  root: string,
  ttcCache: Map<string, readonly TtcFaceInfo[] | undefined>,
  readBytes: (target: string) => Promise<Uint8Array>,
): Promise<readonly DiscoveredFace[]> {
  let paths: string[];

  try {
    paths = await fontFiles(root);
  } catch {
    return [];
  }

  const ttcPaths = Array.from(
    new Set(paths.filter((path) => isAbsolute(path) && collectionPattern.test(path))),
  );

  await Promise.all(ttcPaths.map((path) => readCollectionFaces(path, ttcCache, readBytes)));

  const discovered: DiscoveredFace[] = [];

  for (const path of paths) {
    if (!isAbsolute(path)) continue;

    if (collectionPattern.test(path)) {
      const faces = ttcCache.get(path);

      if (faces === undefined) continue;

      for (const face of faces) {
        discovered.push({
          family: face.family,
          weight: face.weight,
          italic: face.italic,
          asset: { kind: "ttc", path, faceIndex: face.faceIndex },
        });
      }

      continue;
    }

    const contentType = singleFontTypes.get(extname(path).toLowerCase());

    if (contentType === undefined) continue;
    const [family, style] = basename(path, extname(path)).split("-");

    if (family === undefined || family.trim().length === 0) continue;
    const resolvedStyle = style ?? "Regular";

    discovered.push({
      family,
      weight: weightOfStyle(resolvedStyle),
      italic: /italic|oblique/i.test(resolvedStyle),
      asset: { kind: "file", path, contentType },
    });
  }

  return discovered;
}

async function parseFontconfigOutput(
  text: string,
  ttcCache: Map<string, readonly TtcFaceInfo[] | undefined>,
  readBytes: (target: string) => Promise<Uint8Array>,
): Promise<readonly DiscoveredFace[]> {
  const rows = text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split("\t"));

  const ttcPaths = Array.from(
    new Set(
      rows.flatMap(([, , path]) =>
        path !== undefined && isAbsolute(path) && collectionPattern.test(path) ? [path] : [],
      ),
    ),
  );

  await Promise.all(ttcPaths.map((path) => readCollectionFaces(path, ttcCache, readBytes)));

  const discovered: DiscoveredFace[] = [];

  for (const [name, style, path, rawIndex] of rows) {
    if (name === undefined || path === undefined || !isAbsolute(path)) continue;

    if (collectionPattern.test(path)) {
      const faces = ttcCache.get(path);

      if (faces === undefined) continue;

      const parsedIndex =
        rawIndex !== undefined && /^\d+$/.test(rawIndex.trim())
          ? Number.parseInt(rawIndex.trim(), 10)
          : 0;

      const matched = faces.find((face) => face.faceIndex === parsedIndex);

      if (matched === undefined) continue;
      const resolvedFamily = name.trim().length > 0 ? name.trim() : matched.family;

      discovered.push({
        family: resolvedFamily,
        weight: matched.weight,
        italic: matched.italic,
        asset: { kind: "ttc", path, faceIndex: matched.faceIndex },
      });

      continue;
    }

    const contentType = singleFontTypes.get(extname(path).toLowerCase());

    if (contentType === undefined) continue;

    discovered.push({
      family: name,
      weight: weightOfStyle(style ?? ""),
      italic: /italic|oblique/i.test(style ?? ""),
      asset: { kind: "file", path, contentType },
    });
  }

  return discovered;
}

/** Only opaque IDs from this startup catalog can resolve to a local font file or collection face. */
export const localFonts = Effect.fn("desktop.localFonts")(function* (
  options?: LocalFontScanOptions,
) {
  const readBytes = options?.readBytes ?? bytes;
  const ttcCache = new Map<string, readonly TtcFaceInfo[] | undefined>();
  const scanRoots = options?.roots ?? roots;

  const useRootsDirectly = options?.roots !== undefined && options.fontconfig === undefined;

  const discovered = useRootsDirectly
    ? yield* Effect.forEach(scanRoots, (root) =>
        Effect.promise(() => scanDirectory(root, ttcCache, readBytes)),
      ).pipe(Effect.map((groups) => groups.flat()))
    : yield* Effect.tryPromise({
        try: options?.fontconfig ?? fontconfig,
        catch: () => "MissingFontconfig" as const,
      }).pipe(
        Effect.flatMap((text) =>
          Effect.promise(() => parseFontconfigOutput(text, ttcCache, readBytes)),
        ),
        Effect.catch(() =>
          Effect.forEach(scanRoots, (root) =>
            Effect.promise(() => scanDirectory(root, ttcCache, readBytes)),
          ).pipe(Effect.map((groups) => groups.flat())),
        ),
      );

  const assets = new Map<typeof FontId.Type, LocalFontAsset>();
  const seen = new Set<string>();
  const fonts: (typeof DesktopFont.Type)[] = [];

  for (const item of discovered) {
    const family = familyName("local:" + item.family.trim());

    if (Option.isNone(family)) continue;
    const key = JSON.stringify([family.value, item.weight, item.italic]);

    if (seen.has(key)) continue;
    seen.add(key);
    const id = FontId.make(crypto.randomUUID());
    assets.set(id, item.asset);
    fonts.push({ id, family: family.value, weight: item.weight, italic: item.italic });
  }

  return {
    fonts: fonts.toSorted(
      (a, b) =>
        a.family.localeCompare(b.family) ||
        a.weight - b.weight ||
        Number(a.italic) - Number(b.italic),
    ),
    lookup: (raw: string) =>
      Option.getOrUndefined(
        Option.flatMap(parseId(raw), (id) => Option.fromUndefinedOr(assets.get(id))),
      ),
  };
});
