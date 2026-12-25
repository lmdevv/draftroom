import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  GoogleCatalogError,
  decodeGoogleFontCatalog,
  googleFontFallback,
  loadGoogleFontCatalog,
  lookupGoogleFont,
  searchGoogleFonts,
} from "./google-fonts-catalog.ts";

describe("Google Fonts offline catalog", () => {
  it("loads and decodes the checked-in catalog lazily with expected families, axes and licenses", async () => {
    const catalog = await Effect.runPromise(loadGoogleFontCatalog);
    expect(catalog.families.length).toBeGreaterThan(1500);

    const inter = lookupGoogleFont(catalog, "Inter");
    expect(inter).toBeDefined();
    expect(inter?.category).toBe("sans-serif");
    expect(inter?.styles).toEqual(["normal", "italic"]);
    expect(inter?.weights).toContain(400);
    expect(inter?.weights).toContain(700);
    expect(inter?.axes.some((axis) => axis.tag === "wght")).toBe(true);
    expect(inter?.axes.some((axis) => axis.tag === "opsz")).toBe(true);
    expect(inter?.subsets).toContain("latin");
    expect(inter?.license).toBe("OFL");

    const roboto = lookupGoogleFont(catalog, "google:Roboto");
    expect(roboto).toBeDefined();
    expect(roboto?.family).toBe("Roboto");
    expect(roboto?.axes.some((axis) => axis.tag === "wdth")).toBe(true);

    const ubuntu = lookupGoogleFont(catalog, "ubuntu");
    expect(ubuntu?.license).toBe("UFL");

    const aclonica = lookupGoogleFont(catalog, "Aclonica");
    expect(aclonica?.license).toBe("Apache");

    expect(catalog.axisLabels.get("opsz")).toBe("Optical Size");
    expect(catalog.axisLabels.get("wght")).toBe("Weight");
  });

  it("ranks exact, prefix, word-boundary, substring and category matches offline", async () => {
    const catalog = await Effect.runPromise(loadGoogleFontCatalog);

    const results = searchGoogleFonts(catalog, "Inter");
    expect(results[0]?.family).toBe("Inter");
    expect(results.some((entry) => entry.family === "Inter Tight")).toBe(true);

    const mono = searchGoogleFonts(catalog, "monospace");
    expect(mono.length).toBeGreaterThan(20);
    expect(
      mono.every(
        (entry) =>
          entry.category === "monospace" || entry.family.toLowerCase().includes("monospace"),
      ),
    ).toBe(true);
  });

  it("maps each catalog category to a CSS generic fallback", () => {
    expect(googleFontFallback("sans-serif")).toBe("sans-serif");
    expect(googleFontFallback("serif")).toBe("serif");
    expect(googleFontFallback("monospace")).toBe("monospace");
    expect(googleFontFallback("display")).toBe("sans-serif");
    expect(googleFontFallback("handwriting")).toBe("cursive");
  });

  it("rejects malformed catalog payloads, out-of-range subset indices, bad axes and duplicate families", () => {
    const valid = JSON.stringify({
      version: 1,
      subsets: ["latin"],
      axes: { wght: "Weight" },
      families: [["Inter", 0, 3, [400, 700], [["wght", 100, 900, 400]], [0], 0]],
    });

    expect(Effect.runSync(decodeGoogleFontCatalog(valid)).families).toHaveLength(1);

    const invalidPayloads = [
      "not json",
      JSON.stringify({ version: 2, subsets: [], axes: {}, families: [] }),
      JSON.stringify({
        version: 1,
        subsets: ["latin"],
        axes: {},
        families: [["Inter", 0, 3, [400], [], [5], 0]],
      }),
      JSON.stringify({
        version: 1,
        subsets: ["latin"],
        axes: {},
        families: [["Inter", 0, 3, [400], [["wght", 900, 100, 400]], [0], 0]],
      }),
      JSON.stringify({
        version: 1,
        subsets: ["latin"],
        axes: {},
        families: [
          ["Inter", 0, 1, [400], [], [0], 0],
          ["inter", 0, 1, [400], [], [0], 0],
        ],
      }),
      JSON.stringify({
        version: 1,
        subsets: ["latin"],
        axes: {},
        families: [["https://evil.example/font", 0, 1, [400], [], [0], 0]],
      }),
      JSON.stringify({
        version: 1,
        subsets: ["latin"],
        axes: {},
        families: [["Inter", 0, 1, [400], [], [0], 0]],
        extra: true,
      }),
    ];

    for (const payload of invalidPayloads) {
      const error = Effect.runSync(Effect.flip(decodeGoogleFontCatalog(payload)));
      expect(error).toBeInstanceOf(GoogleCatalogError);
    }
  });
});
