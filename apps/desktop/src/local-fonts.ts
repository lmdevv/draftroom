import { LocalFamily } from "@draftroom/core";
import { type DesktopFont, FontId } from "@draftroom/editor/desktop-protocol";
import { Effect, Option, Schema } from "effect";
import { basename, extname, isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { fileVersion, fontFiles } from "./disk.ts";
import { withFontFile } from "./font-file.ts";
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
};

/** Enough to keep a disk busy without holding many files open. */
const filesAtOnce = 4;

type DiscoveredFace = {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly asset: LocalFontAsset;
};

type ScannedCollection = { readonly version: string; readonly faces: readonly TtcFaceInfo[] };

/** What the last scan found out, so that files without changes are not read again. */
type FontMemory = {
  readonly collections: ReadonlyMap<string, ScannedCollection>;
  readonly ids: ReadonlyMap<string, typeof FontId.Type>;
};

/** Installed fonts, and the files behind their IDs. */
export type FontCatalog = {
  readonly fonts: readonly (typeof DesktopFont.Type)[];
  readonly lookup: (raw: string) => LocalFontAsset | undefined;
  readonly memory: FontMemory;
};

/** Where the fonts of an app are listed until its first scan is done. */
export const emptyFontCatalog: FontCatalog = {
  fonts: [],
  lookup: () => undefined,
  memory: { collections: new Map(), ids: new Map() },
};

const versionOf = (path: string) =>
  Effect.tryPromise({ try: () => fileVersion(path), catch: () => undefined }).pipe(
    Effect.orElseSucceed(() => undefined),
  );

/** List the faces of each collection, a few files at a time. Unreadable files have none. */
const readCollections = Effect.fn("desktop.readCollections")(function* (
  paths: readonly string[],
  known: FontMemory["collections"],
) {
  const scanned = yield* Effect.forEach(
    new Set(paths.filter((path) => isAbsolute(path) && collectionPattern.test(path))),
    (path) =>
      Effect.gen(function* () {
        const version = yield* versionOf(path);

        if (version === undefined) return [];
        const before = known.get(path);

        if (before?.version === version) return [[path, before] as const];

        const faces = yield* withFontFile(path, inspectTtc).pipe(
          Effect.orElseSucceed((): readonly TtcFaceInfo[] => []),
        );

        return [[path, { version, faces }] as const];
      }),
    { concurrency: filesAtOnce },
  );

  return new Map<string, ScannedCollection>(scanned.flat());
});

type Discovery = {
  readonly faces: readonly DiscoveredFace[];
  readonly collections: FontMemory["collections"];
};

const scanDirectory = Effect.fn("desktop.scanFontDirectory")(function* (
  root: string,
  known: FontMemory["collections"],
) {
  const paths = yield* Effect.tryPromise({
    try: () => fontFiles(root),
    catch: () => undefined,
  }).pipe(Effect.orElseSucceed((): string[] => []));

  const collections = yield* readCollections(paths, known);

  const faces = paths.flatMap((path): readonly DiscoveredFace[] => {
    if (!isAbsolute(path)) return [];

    if (collectionPattern.test(path)) {
      return (collections.get(path)?.faces ?? []).map((face) => ({
        family: face.family,
        weight: face.weight,
        italic: face.italic,
        asset: { kind: "ttc", path, faceIndex: face.faceIndex },
      }));
    }

    const contentType = singleFontTypes.get(extname(path).toLowerCase());
    const [family, style = "Regular"] = basename(path, extname(path)).split("-");

    if (contentType === undefined || family === undefined || family.trim().length === 0) return [];

    return [
      {
        family,
        weight: weightOfStyle(style),
        italic: /italic|oblique/i.test(style),
        asset: { kind: "file", path, contentType },
      },
    ];
  });

  return { faces, collections } satisfies Discovery;
});

const scanDirectories = Effect.fn("desktop.scanFontDirectories")(function* (
  scanRoots: readonly string[],
  known: FontMemory["collections"],
) {
  const found = yield* Effect.forEach(scanRoots, (root) => scanDirectory(root, known));

  return {
    faces: found.flatMap((item) => item.faces),
    collections: new Map(found.flatMap((item) => Array.from(item.collections))),
  } satisfies Discovery;
});

const parseFontconfigOutput = Effect.fn("desktop.parseFontconfig")(function* (
  text: string,
  known: FontMemory["collections"],
) {
  const rows = text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split("\t"));

  const collections = yield* readCollections(
    rows.flatMap(([, , path]) => (path === undefined ? [] : [path])),
    known,
  );

  const faces = rows.flatMap(
    ([name, style = "", path, rawIndex = ""]): readonly DiscoveredFace[] => {
      if (name === undefined || path === undefined || !isAbsolute(path)) return [];

      if (collectionPattern.test(path)) {
        const index = /^\d+$/.test(rawIndex.trim()) ? Number.parseInt(rawIndex.trim(), 10) : 0;
        const matched = collections.get(path)?.faces.find((face) => face.faceIndex === index);

        if (matched === undefined) return [];

        return [
          {
            family: name.trim().length > 0 ? name.trim() : matched.family,
            weight: matched.weight,
            italic: matched.italic,
            asset: { kind: "ttc", path, faceIndex: matched.faceIndex },
          },
        ];
      }

      const contentType = singleFontTypes.get(extname(path).toLowerCase());

      if (contentType === undefined) return [];

      return [
        {
          family: name,
          weight: weightOfStyle(style),
          italic: /italic|oblique/i.test(style),
          asset: { kind: "file", path, contentType },
        },
      ];
    },
  );

  return { faces, collections } satisfies Discovery;
});

/**
 * List the installed fonts. Only the opaque IDs of this catalog can resolve to a font file.
 *
 * @param previous - The last catalog. A font whose file did not change keeps its ID.
 */
export const localFonts = Effect.fn("desktop.localFonts")(function* (
  options?: LocalFontScanOptions,
  previous: FontCatalog = emptyFontCatalog,
) {
  const known = previous.memory.collections;
  const walk = scanDirectories(options?.roots ?? roots, known);

  const discovered =
    options?.roots !== undefined && options.fontconfig === undefined
      ? yield* walk
      : yield* Effect.tryPromise({
          try: options?.fontconfig ?? fontconfig,
          catch: () => "MissingFontconfig" as const,
        }).pipe(
          Effect.flatMap((text) => parseFontconfigOutput(text, known)),
          Effect.catch(() => walk),
        );

  const seen = new Set<string>();

  const chosen = discovered.faces.flatMap((item) => {
    const family = familyName("local:" + item.family.trim());

    if (Option.isNone(family)) return [];
    const key = JSON.stringify([family.value, item.weight, item.italic]);

    if (seen.has(key)) return [];
    seen.add(key);

    return [{ ...item, family: family.value, key }];
  });

  const versions = new Map(
    yield* Effect.forEach(
      new Set(chosen.map((item) => item.asset.path)),
      (path) => versionOf(path).pipe(Effect.map((version) => [path, version] as const)),
      { concurrency: filesAtOnce },
    ),
  );

  const ids = new Map<string, typeof FontId.Type>();
  const assets = new Map<typeof FontId.Type, LocalFontAsset>();
  const fonts: (typeof DesktopFont.Type)[] = [];

  for (const { family, weight, italic, asset, key } of chosen) {
    const version = versions.get(asset.path);

    if (version === undefined) continue;

    const identity = JSON.stringify([
      key,
      asset.path,
      asset.kind === "ttc" ? asset.faceIndex : null,
      version,
    ]);

    const id = previous.memory.ids.get(identity) ?? FontId.make(crypto.randomUUID());
    ids.set(identity, id);
    assets.set(id, asset);
    fonts.push({ id, family, weight, italic });
  }

  const catalog: FontCatalog = {
    fonts: fonts.toSorted(
      (a, b) =>
        a.family.localeCompare(b.family) ||
        a.weight - b.weight ||
        Number(a.italic) - Number(b.italic),
    ),
    lookup: (raw) =>
      Option.getOrUndefined(
        Option.flatMap(parseId(raw), (id) => Option.fromUndefinedOr(assets.get(id))),
      ),
    memory: { collections: discovered.collections, ids },
  };

  return catalog;
});
