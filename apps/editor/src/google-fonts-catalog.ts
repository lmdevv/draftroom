import { Effect, Schema } from "effect";

const categories = ["sans-serif", "serif", "monospace", "display", "handwriting"] as const;

const licenses = ["OFL", "Apache", "UFL"] as const;

/** Normalized Google Fonts classification category. */
export type GoogleFontCategory = (typeof categories)[number];

/** Font slope variants offered by a catalog family. */
type GoogleFontStyle = "normal" | "italic";

/** Open-source license family reported in the checked-in catalog. */
type GoogleFontLicense = (typeof licenses)[number];

/** Variable axis metadata from the Google Fonts catalog. */
type GoogleFontAxis = {
  readonly tag: string;
  readonly min: number;
  readonly max: number;
  readonly defaultValue: number;
};

/** Decoded metadata for one Google Font family in the offline catalog. */
export type GoogleFontEntry = {
  readonly family: string;
  readonly category: GoogleFontCategory;
  readonly styles: readonly GoogleFontStyle[];
  readonly weights: readonly number[];
  readonly axes: readonly GoogleFontAxis[];
  readonly subsets: readonly string[];
  readonly license: GoogleFontLicense;
};

/** Decoded offline Google Fonts catalog with case-insensitive lookup and axis labels. */
export type GoogleFontCatalog = {
  readonly families: readonly GoogleFontEntry[];
  readonly byKey: ReadonlyMap<string, GoogleFontEntry>;
  readonly axisLabels: ReadonlyMap<string, string>;
};

/** Failure returned when the checked-in Google Fonts catalog cannot be loaded or decoded. */
export class GoogleCatalogError extends Schema.TaggedError<
  GoogleCatalogError,
  { readonly brand: unique symbol }
>()("GoogleCatalogError", { reason: Schema.String }) {}

const CompactAxis = Schema.Tuple([
  Schema.String.check(Schema.isPattern(/^(?=.{4}$)[A-Za-z0-9]{1,4} *$/)),
  Schema.Finite,
  Schema.Finite,
  Schema.Finite,
]).check(Schema.makeFilter(([, min, max, def]) => min <= def && def <= max));

const Weight = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }));

const CompactFamily = Schema.Tuple([
  Schema.String.check(
    Schema.isPattern(/^(?:[A-Za-z0-9]|[A-Za-z0-9][A-Za-z0-9 -]{0,118}[A-Za-z0-9])$/),
  ),
  Schema.Literals([0, 1, 2, 3, 4]),
  Schema.Literals([1, 2, 3]),
  Schema.NonEmptyArray(Weight),
  Schema.Array(CompactAxis),
  Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  Schema.Literals([0, 1, 2]),
]);

const CompactCatalog = Schema.Struct({
  version: Schema.Literal(1),
  subsets: Schema.Array(Schema.NonEmptyString),
  axes: Schema.Record(Schema.NonEmptyString, Schema.NonEmptyString),
  families: Schema.NonEmptyArray(CompactFamily),
});

const decodeCompact = Schema.decodeEffect(Schema.fromJsonString(CompactCatalog), {
  onExcessProperty: "error",
});

/** Decode and validate the compact offline Google Fonts catalog JSON string. */
export const decodeGoogleFontCatalog = Effect.fn("googleFonts.decodeCatalog")(function* (
  raw: string,
) {
  const data = yield* decodeCompact(raw).pipe(
    Effect.mapError(() => new GoogleCatalogError({ reason: "Malformed Google Fonts catalog" })),
  );

  const families: GoogleFontEntry[] = [];
  const byKey = new Map<string, GoogleFontEntry>();

  for (const tuple of data.families) {
    const [family, categoryIdx, styleMask, weights, rawAxes, subsetIndices, licenseIdx] = tuple;
    const key = family.toLowerCase();

    if (byKey.has(key)) {
      return yield* new GoogleCatalogError({
        reason: "Duplicate Google Font family: " + family,
      });
    }

    const styles: GoogleFontStyle[] = [];

    if ((styleMask & 1) !== 0) styles.push("normal");

    if ((styleMask & 2) !== 0) styles.push("italic");

    const subsets: string[] = [];

    for (const index of subsetIndices) {
      const subset = data.subsets[index];

      if (subset === undefined) {
        return yield* new GoogleCatalogError({
          reason: "Invalid subset index for " + family,
        });
      }

      subsets.push(subset);
    }

    const axes: GoogleFontAxis[] = rawAxes.map(([tag, min, max, defaultValue]) => ({
      tag,
      min,
      max,
      defaultValue,
    }));

    const entry: GoogleFontEntry = {
      family,
      category: categories[categoryIdx],
      styles,
      weights,
      axes,
      subsets,
      license: licenses[licenseIdx],
    };

    families.push(entry);
    byKey.set(key, entry);
  }

  return {
    families,
    byKey,
    axisLabels: new Map(Object.entries(data.axes)),
  } satisfies GoogleFontCatalog;
});

let cachedCatalog: Promise<GoogleFontCatalog> | null = null;

/** Lazily load and decode the checked-in Google Fonts catalog out of the main bundle. */
export const loadGoogleFontCatalog: Effect.Effect<GoogleFontCatalog, GoogleCatalogError> =
  Effect.tryPromise({
    try: () => {
      cachedCatalog ??= import("./google-fonts-data.ts").then(({ googleFontsData }) =>
        Effect.runPromise(decodeGoogleFontCatalog(googleFontsData)),
      );

      return cachedCatalog;
    },
    catch: () => {
      cachedCatalog = null;

      return new GoogleCatalogError({ reason: "Could not load Google Fonts catalog" });
    },
  });

/** Look up a family by display name or `google:` reference, case-insensitively. */
export function lookupGoogleFont(
  catalog: GoogleFontCatalog,
  family: string,
): GoogleFontEntry | undefined {
  const trimmed = family.trim();
  const bare = trimmed.startsWith("google:") ? trimmed.slice(7).trim() : trimmed;

  return catalog.byKey.get(bare.toLowerCase());
}

/** Rank offline catalog entries by exact match, prefix, word start, substring, or category. */
export function searchGoogleFonts(
  catalog: GoogleFontCatalog,
  query: string,
): readonly GoogleFontEntry[] {
  const needle = query.trim().toLowerCase();

  if (needle === "") return catalog.families;

  const exact: GoogleFontEntry[] = [];
  const prefix: GoogleFontEntry[] = [];
  const wordStart: GoogleFontEntry[] = [];
  const substring: GoogleFontEntry[] = [];
  const category: GoogleFontEntry[] = [];

  for (const entry of catalog.families) {
    const name = entry.family.toLowerCase();

    if (name === needle) exact.push(entry);
    else if (name.startsWith(needle)) prefix.push(entry);
    else if (name.includes(" " + needle)) wordStart.push(entry);
    else if (name.includes(needle)) substring.push(entry);
    else if (entry.category.includes(needle)) category.push(entry);
  }

  return [...exact, ...prefix, ...wordStart, ...substring, ...category];
}

/** Generic CSS fallback matching a Google Font family's classification. */
export function googleFontFallback(category: GoogleFontCategory): string {
  switch (category) {
    case "serif":
      return "serif";
    case "monospace":
      return "monospace";
    case "handwriting":
      return "cursive";
    case "sans-serif":
    case "display":
      return "sans-serif";
  }

  return category satisfies never;
}
