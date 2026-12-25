import { describe, expect, it } from "vitest";
import {
  allowedFontAssetOrigin,
  buildGoogleCssUrl,
  defaultGoogleFontsBaseUrl,
  parseGoogleFontCss,
  resolveGoogleFontsBaseUrl,
  unicodeRangeMatchesText,
} from "./google-fonts-css.ts";
import type { GoogleFontEntry } from "./google-fonts-catalog.ts";

const robotoFlex: GoogleFontEntry = {
  family: "Roboto Flex",
  category: "sans-serif",
  styles: ["normal"],
  weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
  axes: [
    { tag: "GRAD", min: -200, max: 150, defaultValue: 0 },
    { tag: "opsz", min: 8, max: 144, defaultValue: 14 },
    { tag: "wdth", min: 25, max: 151, defaultValue: 100 },
    { tag: "wght", min: 100, max: 1000, defaultValue: 400 },
  ],
  subsets: ["latin", "latin-ext"],
  license: "OFL",
};

const lora: GoogleFontEntry = {
  family: "Lora",
  category: "serif",
  styles: ["normal", "italic"],
  weights: [400, 500, 600, 700],
  axes: [{ tag: "wght", min: 400, max: 700, defaultValue: 400 }],
  subsets: ["latin", "cyrillic"],
  license: "OFL",
};

const ubuntu: GoogleFontEntry = {
  family: "Ubuntu",
  category: "sans-serif",
  styles: ["normal", "italic"],
  weights: [300, 400, 500, 700],
  axes: [],
  subsets: ["latin"],
  license: "UFL",
};

describe("Google Fonts CSS2 URL builder", () => {
  it("requests only active style and axes in CSS2 canonical order (lowercase before uppercase)", () => {
    const basic = buildGoogleCssUrl({
      family: "Roboto Flex",
      italic: false,
      weight: 500,
      entry: robotoFlex,
    });

    expect(basic).toBe(
      "https://fonts.googleapis.com/css2?family=Roboto+Flex:opsz,wght@8..144,100..1000&display=swap",
    );

    const withCustom = buildGoogleCssUrl({
      family: "Roboto Flex",
      italic: false,
      weight: 600,
      opticalSizing: "none",
      axes: { GRAD: 50, wdth: 85 },
      entry: robotoFlex,
    });

    expect(withCustom).toBe(
      "https://fonts.googleapis.com/css2?family=Roboto+Flex:wdth,wght,GRAD@25..151,100..1000,-200..150&display=swap",
    );
  });

  it("requests italic or upright separately for variable and static families", () => {
    expect(buildGoogleCssUrl({ family: "Lora", italic: false, weight: 500, entry: lora })).toBe(
      "https://fonts.googleapis.com/css2?family=Lora:wght@400..700&display=swap",
    );

    expect(buildGoogleCssUrl({ family: "Lora", italic: true, weight: 500, entry: lora })).toBe(
      "https://fonts.googleapis.com/css2?family=Lora:ital,wght@1,400..700&display=swap",
    );

    expect(buildGoogleCssUrl({ family: "Ubuntu", italic: false, weight: 650, entry: ubuntu })).toBe(
      "https://fonts.googleapis.com/css2?family=Ubuntu:wght@700&display=swap",
    );

    expect(buildGoogleCssUrl({ family: "Ubuntu", italic: true, weight: 400, entry: ubuntu })).toBe(
      "https://fonts.googleapis.com/css2?family=Ubuntu:ital,wght@1,400&display=swap",
    );
  });

  it("builds minimal text-subset preview URLs and restricts base URL overrides to loopback", () => {
    expect(
      buildGoogleCssUrl(
        { family: "Playfair Display", italic: false, weight: 400, previewText: "Playfair Display" },
        "http://127.0.0.1:4123",
      ),
    ).toBe(
      "http://127.0.0.1:4123/css2?family=Playfair+Display&text=Playfair%20Display&display=swap",
    );

    expect(resolveGoogleFontsBaseUrl("http://127.0.0.1:8080/path")).toBe("http://127.0.0.1:8080");
    expect(resolveGoogleFontsBaseUrl("http://localhost:9000")).toBe("http://localhost:9000");
    expect(resolveGoogleFontsBaseUrl("https://evil.example")).toBe(defaultGoogleFontsBaseUrl);
    expect(allowedFontAssetOrigin(defaultGoogleFontsBaseUrl)).toBe("https://fonts.gstatic.com");
    expect(allowedFontAssetOrigin("http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
  });

  it("ignores ?googleFontsBase= and sessionStorage overrides in production builds", () => {
    const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    const prevDev = import.meta.env.DEV;
    const prevMode = import.meta.env.MODE;

    const fakeWindow = {
      location: { search: "?googleFontsBase=http%3A%2F%2F127.0.0.1%3A8080" },
      sessionStorage: {
        getItem: (key: string) =>
          key === "draftroom.google-fonts-base" ? "http://127.0.0.1:9000" : null,
      },
    };

    Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });

    try {
      // Allowed in dev/test builds.
      expect(resolveGoogleFontsBaseUrl()).toBe("http://127.0.0.1:8080");

      // Disabled in production builds: neither query param nor sessionStorage can redirect.
      import.meta.env.DEV = false;
      import.meta.env.MODE = "production";
      expect(resolveGoogleFontsBaseUrl()).toBe(defaultGoogleFontsBaseUrl);

      fakeWindow.location.search = "";
      expect(resolveGoogleFontsBaseUrl()).toBe(defaultGoogleFontsBaseUrl);
      expect(resolveGoogleFontsBaseUrl("http://127.0.0.1:8080")).toBe(defaultGoogleFontsBaseUrl);
      expect(allowedFontAssetOrigin("http://127.0.0.1:8080")).toBe("https://fonts.gstatic.com");
    } finally {
      import.meta.env.DEV = prevDev;
      import.meta.env.MODE = prevMode;

      if (windowDescriptor !== undefined) {
        Object.defineProperty(globalThis, "window", windowDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
    }
  });
});

describe("Google Fonts CSS parser and unicode-range subset matching", () => {
  it("extracts valid @font-face declarations and rejects unauthorized asset origins", () => {
    const css = `
/* cyrillic */
@font-face {
  font-family: 'Lora';
  font-style: italic;
  font-weight: 400 700;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/lora/v35/cyrillic.woff2) format('woff2');
  unicode-range: U+0301, U+0400-045F;
}
/* latin */
@font-face {
  font-family: 'Lora';
  font-style: italic;
  font-weight: 400 700;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/lora/v35/latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131;
}
/* evil */
@font-face {
  font-family: 'Lora';
  font-style: normal;
  font-weight: 400;
  src: url(https://attacker.example/leak.woff2) format('woff2');
}
`;

    const parsed = parseGoogleFontCss(css, "https://fonts.gstatic.com");
    expect(parsed).toEqual([
      {
        family: "Lora",
        style: "italic",
        weight: "400 700",
        url: "https://fonts.gstatic.com/s/lora/v35/cyrillic.woff2",
        unicodeRange: "U+0301, U+0400-045F",
      },
      {
        family: "Lora",
        style: "italic",
        weight: "400 700",
        url: "https://fonts.gstatic.com/s/lora/v35/latin.woff2",
        unicodeRange: "U+0000-00FF, U+0131",
      },
    ]);
  });

  it("matches only unicode-range subsets required by the text", () => {
    const latin = "U+0000-00FF, U+0131";
    const cyrillic = "U+0400-045F";
    const wildcard = "U+00??";

    expect(unicodeRangeMatchesText(latin, "Hello")).toBe(true);
    expect(unicodeRangeMatchesText(cyrillic, "Hello")).toBe(false);
    expect(unicodeRangeMatchesText(cyrillic, "Кино")).toBe(true);
    expect(unicodeRangeMatchesText(wildcard, "A")).toBe(true);
    expect(unicodeRangeMatchesText(latin, "")).toBe(true);
    expect(unicodeRangeMatchesText(cyrillic, "")).toBe(false);
    expect(unicodeRangeMatchesText(undefined, "anything")).toBe(true);
  });
});
