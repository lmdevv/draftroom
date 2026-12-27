import { Effect } from "effect";
import { expect, it } from "vitest";
import { loadGoogleFontCatalog } from "./google-fonts-catalog.ts";
import { fontFamilyBatchInfo, fontFamilyInfo } from "./mcp-fonts.ts";

const inter = { family: '"Inter Variable"', weight: "100 900", style: "normal" };

const sourceSerif = { family: '"Source Serif 4 Variable"', weight: "200 900", style: "normal" };

const jetbrainsMono = { family: '"JetBrains Mono Variable"', weight: "100 800", style: "normal" };

const paperMono = [100, 200, 300, 400, 500, 600, 700, 800].flatMap((weight) => [
  { family: "'Paper Mono'", weight: String(weight), style: "normal" },
  { family: "'Paper Mono'", weight: String(weight), style: "normal" },
]);

const web = [
  inter,
  { ...inter },
  { ...inter, style: "italic" },
  sourceSerif,
  { ...sourceSerif },
  { ...sourceSerif, style: "italic" },
  jetbrainsMono,
  { ...jetbrainsMono },
  { ...jetbrainsMono, style: "italic" },
  ...paperMono,
];

it("matches bundled web families by canonical or short name, dedupes subsets, and prefers web over local", () => {
  const local = [
    { family: "Inter Variable", style: "Regular" },
    { family: "Source Serif 4 Variable", style: "Regular" },
    { family: "JetBrains Mono Variable", style: "Regular" },
  ];

  const cases = [
    {
      queries: ["  'inter'  ", "Inter Variable"],
      family: "Inter Variable",
      weight: "100 900",
    },
    {
      queries: [' "source serif 4" ', "Source Serif 4 Variable"],
      family: "Source Serif 4 Variable",
      weight: "200 900",
    },
    {
      queries: ["  JetBrains Mono  ", "jetbrains mono variable"],
      family: "JetBrains Mono Variable",
      weight: "100 800",
    },
  ] as const;

  for (const { queries, family, weight } of cases)
    for (const query of queries)
      expect(fontFamilyInfo(query, web, local)).toEqual({
        family,
        source: "web",
        localFontsChecked: true,
        faces: [
          { style: "normal", weight },
          { style: "italic", weight },
        ],
      });

  expect(fontFamilyInfo("  'paper mono'  ", web, local)).toEqual({
    family: "Paper Mono",
    source: "web",
    localFontsChecked: true,
    faces: [100, 200, 300, 400, 500, 600, 700, 800].map((weight) => ({
      style: "normal",
      weight: String(weight),
    })),
  });
});

it("prefers exact declared web faces before bundled short-name aliases", () => {
  const exact = { family: "Source Serif 4", weight: "400", style: "normal" };
  const mixed = [sourceSerif, exact, { ...exact }];

  expect(fontFamilyInfo("Source Serif 4", mixed, null)).toEqual({
    family: "Source Serif 4",
    source: "web",
    localFontsChecked: false,
    faces: [{ style: "normal", weight: "400" }],
  });
  expect(fontFamilyInfo("Source Serif 4 Variable", mixed, null)).toEqual({
    family: "Source Serif 4 Variable",
    source: "web",
    localFontsChecked: false,
    faces: [{ style: "normal", weight: "200 900" }],
  });
});

it("does not classify missing bundled web fonts as generic and preserves local fallback", () => {
  const local = [{ family: "Inter Variable", style: "Regular" }];

  for (const family of [
    "Inter Variable",
    "Source Serif 4 Variable",
    "JetBrains Mono Variable",
    "Inter",
    "Source Serif 4",
    "JetBrains Mono",
  ])
    expect(fontFamilyInfo(family, [], null)).toEqual({
      family,
      source: "missing",
      faces: [],
      localFontsChecked: false,
    });

  expect(fontFamilyInfo("Inter", [], local).source).toBe("missing");
  expect(fontFamilyInfo("Inter Variable", [], local)).toEqual({
    family: "Inter Variable",
    source: "local",
    localFontsChecked: true,
    faces: [{ style: "Regular", weight: "400" }],
  });
});

it("only reports styles of the requested family and leaves uncertain weights unknown", () => {
  const local = [
    "Regular",
    "Regular",
    "Bold Italic",
    "SemiBold",
    "Extra Light",
    "Italic",
    "Condensed",
    "Fett",
  ].map((style) => ({ family: "Harbor", style }));

  expect(fontFamilyInfo(" HARBOR ", web, [...local, { family: "Other", style: "Medium" }])).toEqual(
    {
      family: "Harbor",
      source: "local",
      localFontsChecked: true,
      faces: [
        { style: "Regular", weight: "400" },
        { style: "Bold Italic", weight: "700" },
        { style: "SemiBold", weight: "600" },
        { style: "Extra Light", weight: "200" },
        { style: "Italic", weight: "400" },
        { style: "Condensed", weight: null },
        { style: "Fett", weight: null },
      ],
    },
  );
});

it("distinguishes CSS generic families from names and font stacks", () => {
  for (const family of ["system-ui", "monospace", "serif", "sans-serif"])
    expect(fontFamilyInfo(family, web, [{ family, style: "Regular" }])).toEqual({
      family,
      source: "generic",
      faces: [],
      localFontsChecked: true,
    });

  expect(fontFamilyInfo(" Inter, sans-serif ", web, null)).toEqual({
    family: "Inter, sans-serif",
    source: "missing",
    faces: [],
    localFontsChecked: false,
  });
});

it("resolves offline Google catalog families and prefers installed local copies over Google", async () => {
  const catalog = await Effect.runPromise(loadGoogleFontCatalog);

  const playfair = fontFamilyInfo("Playfair Display", web, null, catalog);
  expect(playfair.source).toBe("google");
  expect(playfair.family).toBe("Playfair Display");
  expect(playfair.category).toBe("serif");
  expect(playfair.license).toBe("OFL");
  expect(playfair.faces.some((face) => face.style === "normal")).toBe(true);
  expect(playfair.faces.some((face) => face.style === "italic")).toBe(true);
  expect(fontFamilyInfo("google:Playfair Display", web, null, catalog)).toEqual(playfair);

  const ubuntu = fontFamilyInfo("Ubuntu", web, null, catalog);
  expect(ubuntu.source).toBe("google");
  expect(ubuntu.license).toBe("UFL");

  const aclonica = fontFamilyInfo("Aclonica", web, null, catalog);
  expect(aclonica.source).toBe("google");
  expect(aclonica.license).toBe("Apache");

  // Installed local copy takes precedence over the Google Fonts catalog.
  const local = [{ family: "Playfair Display", style: "Regular" }];
  expect(fontFamilyInfo("Playfair Display", web, local, catalog)).toEqual({
    family: "Playfair Display",
    source: "local",
    localFontsChecked: true,
    faces: [{ style: "Regular", weight: "400" }],
  });

  // Bundled web fonts still win over the catalog.
  expect(fontFamilyInfo("Inter", web, null, catalog).source).toBe("web");

  // Dynamically loaded Google faces in document.fonts still report catalog metadata and license.
  const loadedGoogle = [...web, { family: "Playfair Display", weight: "400 900", style: "normal" }];

  expect(fontFamilyInfo("Playfair Display", loadedGoogle, null, catalog)).toMatchObject({
    family: "Playfair Display",
    source: "google",
    category: "serif",
    license: "OFL",
  });
});

it("resolves batch familyNames into per-family results and errors", async () => {
  const catalog = await Effect.runPromise(loadGoogleFontCatalog);

  const batch = fontFamilyBatchInfo(
    ["Inter", "Playfair Display", "NotARealFontXYZ"],
    web,
    null,
    catalog,
  );

  expect(batch.localFontsChecked).toBe(false);
  expect(batch.fontsPerFamily["Inter"]).toMatchObject({
    family: "Inter Variable",
    source: "web",
  });
  expect(batch.fontsPerFamily["Playfair Display"]).toMatchObject({
    family: "Playfair Display",
    source: "google",
    category: "serif",
    license: "OFL",
  });
  expect(batch.fontsPerFamily["NotARealFontXYZ"]).toBeUndefined();
  expect(batch.errors["NotARealFontXYZ"]).toMatchObject({
    code: "FontNotFound",
  });
  expect(Object.keys(batch.errors)).toEqual(["NotARealFontXYZ"]);
});
