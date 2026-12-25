import { NodeFileSystem } from "@effect/platform-node";
import { resolve } from "node:path";
import { Effect, FileSystem, Schema } from "effect";

const metadataUrl = "https://fonts.google.com/metadata/fonts";

const githubTreeUrl = "https://api.github.com/repos/google/fonts/git/trees/main";

const categories = ["sans-serif", "serif", "monospace", "display", "handwriting"] as const;

type Category = (typeof categories)[number];

const categoryMap: ReadonlyMap<string, number> = new Map<string, number>([
  ["sans serif", 0],
  ["sans-serif", 0],
  ["serif", 1],
  ["monospace", 2],
  ["display", 3],
  ["handwriting", 4],
]);

const RawAxis = Schema.Struct({
  tag: Schema.NonEmptyString,
  min: Schema.Finite,
  max: Schema.Finite,
  defaultValue: Schema.Finite,
});

const RawRegistryAxis = Schema.Struct({
  tag: Schema.NonEmptyString,
  displayName: Schema.NonEmptyString,
});

const RawFamily = Schema.Struct({
  family: Schema.NonEmptyString,
  category: Schema.NonEmptyString,
  subsets: Schema.Array(Schema.NonEmptyString),
  fonts: Schema.Record(Schema.String, Schema.Json),
  axes: Schema.Array(RawAxis),
});

const RawMetadata = Schema.Struct({
  axisRegistry: Schema.optionalKey(Schema.Array(RawRegistryAxis)),
  familyMetadataList: Schema.NonEmptyArray(RawFamily),
});

const GithubTreeEntry = Schema.Struct({
  path: Schema.NonEmptyString,
  url: Schema.optionalKey(Schema.NonEmptyString),
});

const GithubTree = Schema.Struct({
  tree: Schema.Array(GithubTreeEntry),
});

class GenerateCatalogError extends Schema.TaggedError<
  GenerateCatalogError,
  { readonly brand: unique symbol }
>()("GenerateCatalogError", { message: Schema.String }) {}

const decodeMetadata = Schema.decodeEffect(Schema.fromJsonString(RawMetadata));

const decodeGithubTree = Schema.decodeEffect(Schema.fromJsonString(GithubTree));

const fetchText = Effect.fn("googleFonts.fetchText")(function* (url: string) {
  const response = yield* Effect.tryPromise({
    try: () =>
      fetch(url, {
        headers: { accept: "application/json", "user-agent": "draftroom-font-catalog-generator" },
      }),
    catch: () => new GenerateCatalogError({ message: "Failed to fetch " + url }),
  });

  if (!response.ok) {
    return yield* new GenerateCatalogError({
      message: "HTTP " + String(response.status) + " fetching " + url,
    });
  }

  return yield* Effect.tryPromise({
    try: () => response.text(),
    catch: () => new GenerateCatalogError({ message: "Failed to read body from " + url }),
  });
});

function familySlug(family: string): string {
  return family.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseStyleVariants(fonts: Readonly<Record<string, Schema.Json>>) {
  let hasNormal = false;
  let hasItalic = false;
  const weights = new Set<number>();

  for (const key of Object.keys(fonts)) {
    const match = /^(\d+)(i)?$/.exec(key);

    if (match?.[1] === undefined) continue;
    const weight = Number.parseInt(match[1], 10);

    if (weight >= 1 && weight <= 1000) weights.add(weight);

    if (match[2] === "i") hasItalic = true;
    else hasNormal = true;
  }

  if (!hasNormal && !hasItalic) hasNormal = true;

  if (weights.size === 0) weights.add(400);

  return {
    styleMask: (hasNormal ? 1 : 0) | (hasItalic ? 2 : 0),
    weights: Array.from(weights).toSorted((a, b) => a - b),
  };
}

function categoryIndex(raw: string): number {
  const index = categoryMap.get(raw.trim().toLowerCase());

  if (index !== undefined) return index;
  const fallback: Category = "sans-serif";

  return categories.indexOf(fallback);
}

const fetchLicenseSlugs = Effect.fn("googleFonts.licenses")(function* () {
  const rootJson = yield* fetchText(githubTreeUrl);

  const rootTree = yield* decodeGithubTree(rootJson).pipe(
    Effect.mapError(() => new GenerateCatalogError({ message: "Unexpected GitHub tree shape" })),
  );

  const loadDir = Effect.fn("googleFonts.licenseDir")(function* (name: "apache" | "ufl") {
    const entry = rootTree.tree.find((item) => item.path === name);

    if (entry?.url === undefined)
      return yield* new GenerateCatalogError({ message: "Missing " + name + " tree entry" });
    const dirJson = yield* fetchText(entry.url);

    const dirTree = yield* decodeGithubTree(dirJson).pipe(
      Effect.mapError(
        () => new GenerateCatalogError({ message: "Unexpected " + name + " tree shape" }),
      ),
    );

    return new Set(dirTree.tree.map((item) => item.path.toLowerCase()));
  });

  const apache = yield* loadDir("apache");
  const ufl = yield* loadDir("ufl");

  return { apache, ufl };
});

const generate = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(resolve(import.meta.dirname, ".."));

  const rawText = yield* fetchText(metadataUrl);
  const stripped = rawText.replace(/^\)\]\}'\r?\n?/, "");

  const metadata = yield* decodeMetadata(stripped).pipe(
    Effect.mapError(
      () => new GenerateCatalogError({ message: "Unexpected Google Fonts metadata shape" }),
    ),
  );

  const licenses = yield* fetchLicenseSlugs();

  const subsetSet = new Set<string>();

  for (const item of metadata.familyMetadataList) {
    for (const subset of item.subsets) {
      if (subset !== "menu") subsetSet.add(subset);
    }
  }

  const subsets = Array.from(subsetSet).toSorted((a, b) => a.localeCompare(b));
  const subsetIndex = new Map<string, number>(subsets.map((name, index) => [name, index]));

  const axisLabelsEntries: [string, string][] = [];

  for (const axis of metadata.axisRegistry ?? []) {
    axisLabelsEntries.push([axis.tag, axis.displayName]);
  }

  axisLabelsEntries.sort(([a], [b]) => a.localeCompare(b));
  const axes = Object.fromEntries(axisLabelsEntries);

  const sortedFamilies = metadata.familyMetadataList.toSorted((a, b) =>
    a.family.localeCompare(b.family, "en", { sensitivity: "base" }),
  );

  const families = sortedFamilies.map((item) => {
    const { styleMask, weights } = parseStyleVariants(item.fonts);
    const slug = familySlug(item.family);
    const licenseIndex = licenses.apache.has(slug) ? 1 : licenses.ufl.has(slug) ? 2 : 0;

    const itemAxes = item.axes.map(
      (axis) => [axis.tag, axis.min, axis.max, axis.defaultValue] as const,
    );

    const itemSubsets: number[] = [];

    for (const subset of item.subsets) {
      if (subset === "menu") continue;
      const idx = subsetIndex.get(subset);

      if (idx !== undefined) itemSubsets.push(idx);
    }

    itemSubsets.sort((a, b) => a - b);

    return [
      item.family,
      categoryIndex(item.category),
      styleMask,
      weights,
      itemAxes,
      itemSubsets,
      licenseIndex,
    ] as const;
  });

  const payload = JSON.stringify({ version: 1, subsets, axes, families });

  const moduleSource = [
    "// Generated by scripts/generate-google-fonts.ts. Do not edit by hand.",
    "/** Compact JSON payload for the offline Google Fonts catalog. */",
    "export const googleFontsData = " + JSON.stringify(payload) + ";",
    "",
  ].join("\n");

  const outputPath = resolve(root, "apps/editor/src/google-fonts-data.ts");
  yield* fs.writeFileString(outputPath, moduleSource);

  process.stdout.write(
    "Wrote " +
      String(families.length) +
      " Google Font families (" +
      String(payload.length) +
      " bytes) to apps/editor/src/google-fonts-data.ts\n",
  );
});

await Effect.runPromise(generate.pipe(Effect.provide(NodeFileSystem.layer)));
