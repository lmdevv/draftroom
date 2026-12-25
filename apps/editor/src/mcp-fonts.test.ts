import { expect, it } from "vitest";
import { fontFamilyInfo } from "./mcp-fonts.ts";

const inter = { family: '"Inter Variable"', weight: "100 900", style: "normal" };

const web = [inter, { ...inter }, { ...inter, style: "italic" }];

it("combines Unicode subsets and prefers declared web faces to local matches", () => {
  const local = [{ family: "Inter Variable", style: "Regular" }];

  expect(fontFamilyInfo("  'inter'  ", web, local)).toEqual({
    family: "Inter Variable",
    source: "web",
    localFontsChecked: true,
    faces: [
      { style: "normal", weight: "100 900" },
      { style: "italic", weight: "100 900" },
    ],
  });
  expect(fontFamilyInfo("Inter", [], local).source).toBe("missing");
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
