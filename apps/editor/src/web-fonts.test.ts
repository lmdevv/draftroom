import { compile } from "tailwindcss";
import { Scanner } from "@tailwindcss/oxide";
import { expect, it } from "vitest";
import { LayerId, matchFontWeight, newLayer, typographyOf } from "@draftroom/core";
import {
  bundledFontLoader,
  collectBundledLayerFonts,
  embedFont,
  type FaceLoader,
} from "./export-fonts.ts";
import { indexScene } from "./geometry.ts";
import { layerCss } from "./layer-css.ts";
import { tailwindClass } from "./tailwind.ts";
import { typeStyle } from "./typography.ts";
import { editedWeight, webFontFor, webFonts } from "./web-fonts.ts";

it("resolves canonical names and picker labels for bundled web fonts", () => {
  expect(webFontFor("Inter")).toBe("Inter Variable");
  expect(webFontFor(" inter variable ")).toBe("Inter Variable");
  expect(webFontFor("Source Serif 4")).toBe("Source Serif 4 Variable");
  expect(webFontFor("source serif 4 variable")).toBe("Source Serif 4 Variable");
  expect(webFontFor("JetBrains Mono")).toBe("JetBrains Mono Variable");
  expect(webFontFor("jetbrains mono variable")).toBe("JetBrains Mono Variable");
  expect(webFontFor("Paper Mono")).toBe("Paper Mono");
  expect(webFontFor("  paper mono  ")).toBe("Paper Mono");
  expect(webFontFor("serif")).toBeUndefined();
  expect(webFontFor("Unknown")).toBeUndefined();
});

it("clamps weight edits to each web font axis, static weights, and standard generic bounds", () => {
  expect(editedWeight("Source Serif 4 Variable", 100)).toBe(200);
  expect(editedWeight("Source Serif 4 Variable", 635)).toBe(635);
  expect(editedWeight("Source Serif 4 Variable", 1000)).toBe(900);
  expect(editedWeight("JetBrains Mono Variable", 100)).toBe(100);
  expect(editedWeight("JetBrains Mono Variable", 900)).toBe(800);
  expect(editedWeight("Paper Mono", 50)).toBe(100);
  expect(editedWeight("Paper Mono", 350)).toBe(300);
  expect(editedWeight("Paper Mono", 400)).toBe(400);
  expect(editedWeight("Paper Mono", 450)).toBe(500);
  expect(editedWeight("Paper Mono", 635)).toBe(700);
  expect(editedWeight("Paper Mono", 900)).toBe(800);
  expect(editedWeight("Inter Variable", 50)).toBe(100);
  expect(editedWeight("serif", 950)).toBe(900);
});

it("matches CSS Fonts Level 4 static weights and embeds only used Paper Mono weights", () => {
  const weights = [100, 200, 300, 400, 500, 600, 700, 800] as const;
  expect(matchFontWeight(50, weights)).toBe(100);
  expect(matchFontWeight(350, weights)).toBe(300);
  expect(matchFontWeight(400, weights)).toBe(400);
  expect(matchFontWeight(450, weights)).toBe(500);
  expect(matchFontWeight(550, weights)).toBe(600);
  expect(matchFontWeight(750, weights)).toBe(800);
  expect(matchFontWeight(900, weights)).toBe(800);

  const loaders = new Set<FaceLoader>();

  collectBundledLayerFonts(
    { ...typographyOf({ bold: false }), family: "Paper Mono", weight: 400, italic: true },
    [{ start: 0, end: 4, bold: true }],
    loaders,
  );

  expect(loaders.size).toBe(2);
  expect(loaders.has(bundledFontLoader("Paper Mono", "normal", 400))).toBe(true);
  expect(loaders.has(bundledFontLoader("Paper Mono", "normal", 800))).toBe(true);
  expect(bundledFontLoader("Paper Mono", "italic", 635)).toBe(
    bundledFontLoader("Paper Mono", "normal", 700),
  );

  const embedded = embedFont(
    "@font-face { font-family: 'Paper Mono'; font-weight: 400; src: url(./files/paper-mono-latin-400-normal.woff2) format(woff2); }",
    "Paper Mono\nSIL OPEN FONT LICENSE",
    new Map([["./files/paper-mono-latin-400-normal.woff2", "data:font/woff2;base64,AAAA"]]),
  );

  expect(embedded.css).toContain("data:font/woff2;base64,AAAA");
  expect(embedded.license).toContain("SIL OPEN FONT LICENSE");
});

it("emits font stacks in layer CSS and Tailwind utilities that scan cleanly from TSX", async () => {
  const frame = newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 320, height: 120 });
  const tailwind = await compile("@tailwind utilities;");

  const cases = [
    {
      family: "Inter Variable",
      layer: "Inter Variable",
      compiled: "'Inter Variable'",
    },
    {
      family: "Source Serif 4 Variable",
      layer: '"Source Serif 4 Variable", serif',
      compiled: "'Source Serif 4 Variable', serif",
    },
    {
      family: "JetBrains Mono Variable",
      layer: '"JetBrains Mono Variable", monospace',
      compiled: "'JetBrains Mono Variable', monospace",
    },
    {
      family: "Paper Mono",
      layer: '"Paper Mono", monospace',
      compiled: "'Paper Mono', monospace",
    },
  ] as const;

  for (const { family, layer, compiled } of cases) {
    const label = {
      ...newLayer(LayerId.make("label"), "Text", { x: 0, y: 0, width: 200, height: 40 }, frame.id),
      typography: { ...typographyOf({ bold: false }), family, weight: 635 },
    };

    const stack = webFonts[family].stack;
    expect(stack).toBe(layer);
    expect(typeStyle(label.typography).fontFamily).toBe(layer);
    expect(
      layerCss(indexScene({ version: 1, name: "Spec", layers: [frame, label] }), label),
    ).toContain("font-family: " + layer + ";");

    const utility = tailwindClass("font-family", layer);
    expect(utility).not.toContain('"');
    const tsx = "<p className={" + JSON.stringify(utility) + "}>Specimen</p>";
    const candidates = new Scanner({}).scanFiles([{ extension: "tsx", content: tsx }]);
    const css = tailwind.build(candidates);
    expect(css).toContain("font-family: " + compiled + ";");
  }

  const extra = [
    tailwindClass("font-optical-sizing", "none"),
    tailwindClass("font-variation-settings", '"opsz" 24, "wdth" 110'),
    tailwindClass("font-feature-settings", '"smcp" 1, "tnum" 1'),
    tailwindClass("text-decoration-color", "#e11d48"),
    tailwindClass("text-decoration-thickness", "2px"),
    tailwindClass("text-underline-offset", "4px"),
    tailwindClass("text-decoration-style", "wavy"),
    tailwindClass("align-items", "baseline"),
    tailwindClass("align-items", "last baseline"),
  ];

  for (const utility of extra) {
    expect(utility).not.toContain('"');
  }

  const tsx = "<p className={" + JSON.stringify(extra.join(" ")) + "}>Specimen</p>";
  const extraCss = tailwind.build(new Scanner({}).scanFiles([{ extension: "tsx", content: tsx }]));
  expect(extraCss).toContain("font-optical-sizing: none;");
  expect(extraCss).toContain("font-variation-settings: 'opsz' 24, 'wdth' 110;");
  expect(extraCss).toContain("font-feature-settings: 'smcp' 1, 'tnum' 1;");
  expect(extraCss).toContain("text-decoration-color: #e11d48;");
  expect(extraCss).toContain("text-decoration-thickness: 2px;");
  expect(extraCss).toContain("text-underline-offset: 4px;");
  expect(extraCss).toContain("text-decoration-style: wavy;");
  expect(extraCss).toContain("align-items: baseline;");
  expect(extraCss).toContain("align-items: last baseline;");
});
