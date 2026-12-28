import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  LocalFamily,
  TypographyTokenId,
  googleFamilyOf,
  typographyOf,
  type TypographyToken,
} from "@draftroom/core";
import { loadGoogleFontCatalog } from "./google-fonts-catalog.ts";
import {
  buildFontMenuRows,
  fontFamilyLabel,
  fontMenuEmptyHint,
  fontMenuRowHeight,
  moveActiveRow,
  visibleFontWindow,
} from "./font-menu-model.ts";

describe("Font menu sectioning, search, virtualisation and keyboard navigation", () => {
  it("orders sections as Tokens, Favourites, In this file, Local, and Google and filters offline", async () => {
    const catalog = await Effect.runPromise(loadGoogleFontCatalog);
    const roboto = googleFamilyOf("Roboto");
    const lora = googleFamilyOf("Lora");

    if (roboto === undefined || lora === undefined) throw new Error("Expected valid GoogleFamily");

    const token: TypographyToken = {
      id: TypographyTokenId.make("heading-1"),
      name: "Heading",
      value: { fontSize: 32, typography: { ...typographyOf({ bold: true }), family: lora } },
    };

    const rows = buildFontMenuRows({
      query: "",
      tokens: [token],
      includeTokens: true,
      favourites: [roboto],
      fileFamilies: ["Inter Variable", lora],
      localFamilies: [LocalFamily.make("local:Harbor Sans")],
      catalog,
    });

    const headers = rows.filter((row) => row.kind === "header").map((row) => row.label);
    expect(headers).toEqual(["Tokens", "Favourites", "In this file", "Local", "Google"]);

    // Bundled families are not duplicated in the Google section.
    const googleLabels = rows
      .filter((row) => row.kind === "family" && row.id.startsWith("google:"))
      .map((row) => row.label);

    expect(googleLabels).not.toContain("Inter");
    expect(googleLabels).toContain("Roboto");
    expect(googleLabels).toContain("Playfair Display");

    // Offline search narrows all sections.
    const filtered = buildFontMenuRows({
      query: "playfair",
      tokens: [token],
      includeTokens: true,
      favourites: [roboto],
      fileFamilies: ["Inter Variable"],
      localFamilies: [LocalFamily.make("local:Harbor Sans")],
      catalog,
    });

    expect(filtered.some((row) => row.kind === "family" && row.label === "Playfair Display")).toBe(
      true,
    );
    expect(filtered.some((row) => row.kind === "family" && row.label === "Inter")).toBe(false);
  });

  it("computes bounded virtual windows and skips section headers during keyboard navigation", () => {
    const slice = visibleFontWindow(2000, fontMenuRowHeight * 50, fontMenuRowHeight * 9);
    expect(slice.start).toBe(44);
    expect(slice.end).toBe(65);
    expect(slice.end - slice.start).toBeLessThan(30);

    const rows = buildFontMenuRows({
      query: "",
      tokens: [],
      includeTokens: false,
      favourites: ["serif"],
      fileFamilies: ["Inter Variable"],
      localFamilies: [],
      catalog: null,
    });

    const first = moveActiveRow(rows, -1, "first");
    expect(rows[first]?.kind).toBe("family");

    const next = moveActiveRow(rows, first, "next");
    expect(rows[next]?.kind).toBe("family");
    expect(next).toBeGreaterThan(first + 1); // skipped "In this file" header

    const back = moveActiveRow(rows, next, "prev");
    expect(back).toBe(first);

    const last = moveActiveRow(rows, first, "last");
    expect(rows[last]?.kind).toBe("family");
    expect(fontFamilyLabel("Inter Variable")).toBe("Inter");
    expect(fontFamilyLabel(LocalFamily.make("local:Harbor"))).toBe("Harbor");
  });

  it("explains newly installed fonts accurately for desktop, browser local font access, and unsupported browsers", () => {
    const desktop = fontMenuEmptyHint({ isDesktop: true, hasLocalFontAccess: false });
    expect(desktop.environment).toBe("desktop");
    expect(desktop.canReload).toBe(true);
    expect(desktop.buttonLabel).toBe("Reload local fonts");
    expect(desktop.message).toMatch(/restart Draftroom/i);

    const browserWithApi = fontMenuEmptyHint({ isDesktop: false, hasLocalFontAccess: true });
    expect(browserWithApi.environment).toBe("browser-local-fonts");
    expect(browserWithApi.canReload).toBe(true);
    expect(browserWithApi.buttonLabel).toBe("Reload local fonts");
    expect(browserWithApi.message).toMatch(/reload the page or restart your browser/i);

    const browserWithoutApi = fontMenuEmptyHint({ isDesktop: false, hasLocalFontAccess: false });
    expect(browserWithoutApi.environment).toBe("browser-no-local-fonts");
    expect(browserWithoutApi.canReload).toBe(false);
    expect(browserWithoutApi.message).toMatch(/cannot read local fonts/i);
  });
});
