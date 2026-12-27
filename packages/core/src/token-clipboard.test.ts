import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  classifyCssTokenPaste,
  ColorTokenId,
  formatTokensCss,
  fromSheet,
  isDesign,
  LayerId,
  maxCssTokenPasteChars,
  maxCssTokenPasteCount,
  newLayer,
  PageId,
  parseCssTokens,
  pasteCssTokens,
  pasteOverCssTokens,
  ThemeModeId,
  ThemeTokenId,
  type DesignFile,
  type TokenRef,
} from "./index.ts";

function makeDoc(): DesignFile {
  const pageId = PageId.make("canvas");
  const cardId = LayerId.make("card");
  const night = ThemeModeId.make("night");
  const accentId = ColorTokenId.make("accent");
  const radId = ThemeTokenId.make("rad-md");

  return {
    version: 2,
    name: "Clipboard Spec",
    activePageId: pageId,
    pages: [
      {
        id: pageId,
        name: "Canvas",
        layers: [
          {
            ...newLayer(cardId, "Frame", { x: 0, y: 0, width: 320, height: 180 }),
            name: "Card",
            fill: "#3b82f6",
            fillToken: accentId,
            radius: 8,
            tokenBindings: { radius: radId },
          },
        ],
      },
    ],
    themeModes: [{ id: night, name: "Night" }],
    colorTokens: [
      {
        id: accentId,
        name: "blue-500",
        value: "#3b82f6",
        overrides: [{ modeId: night, value: "#1d4ed8" }],
      },
      { id: ColorTokenId.make("gray"), name: "gray-500", value: "#6b7280" },
    ],
    themeTokens: [
      { id: radId, kind: "radius", name: "md", value: 8 },
      { id: ThemeTokenId.make("space-md"), kind: "spacing", name: "md", value: 16 },
      { id: ThemeTokenId.make("op-half"), kind: "opacity", name: "half", value: 50 },
      { id: ThemeTokenId.make("ct-sm"), kind: "container", name: "sm", value: 384 },
      { id: ThemeTokenId.make("bp-md"), kind: "breakpoint", name: "md", value: 768 },
      {
        id: ThemeTokenId.make("ff-sans"),
        kind: "fontFamily",
        name: "sans",
        value: "Inter Variable",
      },
      { id: ThemeTokenId.make("fw-bold"), kind: "fontWeight", name: "bold", value: 700 },
      { id: ThemeTokenId.make("fs-lg"), kind: "fontSize", name: "lg", value: 18 },
      { id: ThemeTokenId.make("lh-normal"), kind: "lineHeight", name: "normal", value: "150%" },
      { id: ThemeTokenId.make("ls-tight"), kind: "letterSpacing", name: "tight", value: "-2.5%" },
    ],
  };
}

describe("token CSS clipboard", () => {
  it.effect("round-trips all 11 Tailwind CSS 4 token kinds cleanly as valid CSS variables", () =>
    Effect.gen(function* () {
      const doc = makeDoc();

      const refs: readonly TokenRef[] = [
        { family: "color", id: ColorTokenId.make("accent") },
        ...(doc.themeTokens ?? []).map((token): TokenRef => ({
          family: "theme",
          kind: token.kind,
          id: token.id,
        })),
      ];

      const css = formatTokensCss(doc, refs);
      assert.include(css, "--color-blue-500: #3b82f6;");
      assert.include(css, "--radius-md: 8px;");
      assert.include(css, "--spacing-md: 16px;");
      assert.include(css, "--opacity-half: 50%;");
      assert.include(css, "--container-sm: 384px;");
      assert.include(css, "--breakpoint-md: 768px;");
      assert.include(css, "--font-sans: Inter;");
      assert.include(css, "--font-weight-bold: 700;");
      assert.include(css, "--text-lg: 18px;");
      assert.include(css, "--leading-normal: 150%;");
      assert.include(css, "--tracking-tight: -0.025em;");

      // Pasting into a fresh document creates all 11 tokens with matching values
      const blank = fromSheet({ version: 1, name: "Target", layers: [] });
      const pasted = yield* pasteCssTokens(blank, css, (name) => name);
      assert.isTrue(isDesign(pasted.design));
      assert.strictEqual(pasted.added, 11);
      assert.strictEqual(pasted.renamed, 0);
      assert.strictEqual(pasted.design.colorTokens?.[0]?.name, "blue-500");
      assert.strictEqual(pasted.design.colorTokens?.[0]?.value, "#3b82f6");
      assert.strictEqual(
        pasted.design.themeTokens?.find((t) => t.kind === "letterSpacing")?.value,
        "-2.5%",
      );
      assert.strictEqual(
        pasted.design.themeTokens?.find((t) => t.kind === "fontFamily")?.value,
        "Inter Variable",
      );

      // Pasting again into the same document assigns unique names
      const again = yield* pasteCssTokens(pasted.design, css, (name) => name);
      assert.isTrue(isDesign(again.design));
      assert.strictEqual(again.added, 11);
      assert.strictEqual(again.renamed, 11);
      assert.strictEqual(again.design.colorTokens?.[1]?.name, "blue-500 2");
    }),
  );

  it.effect("parses :root and @theme blocks including Tailwind rem and oklch values", () =>
    Effect.gen(function* () {
      const css = `
        /* Tailwind v4 palette */
        @theme default {
          --color-blue-500: oklch(62.3% 0.214 259.815);
          --radius-lg: 0.5rem;
          --container-sm: 24rem;
          --breakpoint-md: 48rem;
          --font-weight-semibold: 600;
          --text-2xl: 1.5rem;
          --leading-tight: 1.25;
          --tracking-wide: 0.025em;
        }
        :root {
          --opacity-muted: 0.5;
          --spacing-gap: 12px;
        }
      `;

      assert.strictEqual(classifyCssTokenPaste(css), "tokens");
      const parsed = yield* parseCssTokens(css);
      assert.strictEqual(parsed.length, 10);
      assert.deepEqual(
        parsed.find((t) => t.kind === "radius"),
        { kind: "radius", name: "lg", value: 8 },
      );
      assert.deepEqual(
        parsed.find((t) => t.kind === "container"),
        { kind: "container", name: "sm", value: 384 },
      );
      assert.deepEqual(
        parsed.find((t) => t.kind === "opacity"),
        { kind: "opacity", name: "muted", value: 50 },
      );
      assert.deepEqual(
        parsed.find((t) => t.kind === "letterSpacing"),
        { kind: "letterSpacing", name: "wide", value: "2.5%" },
      );
    }),
  );

  it("treats plain text that merely mentions a CSS variable as ordinary text", () => {
    const proseSamples = [
      "Use --color-blue-500 for primary actions.",
      "Set --spacing-md: 16px inside the card rule.",
      "Look up var(--radius-lg) in our theme.",
      "--color-blue-500 is the default brand color",
      "Check @theme docs before editing",
      "Hello world",
    ];

    for (const sample of proseSamples) {
      assert.strictEqual(classifyCssTokenPaste(sample), "not-tokens", sample);
    }
  });

  it.effect(
    "refuses hostile inputs: url(), scripts, escapes, unknown types, oversized payloads",
    () =>
      Effect.gen(function* () {
        const hostileCases: readonly [string, string][] = [
          ["--color-bg: url(https://evil.test/x.png);", "Hostile"],
          [":root { --color-bg: URL ( 'javascript:alert(1)' ); }", "Hostile"],
          ["@theme { --color-a: #fff; } <script>alert(1)</script>", "Hostile"],
          ["--color-a: #fff; --font-bad: \\75rl(x);", "Hostile"],
          ["--shadow-md: 0 4px 6px black;", "UnknownType"],
          [":root { --custom-foo: 12px; }", "UnknownType"],
          ["--color-a: #fff;\n".repeat(maxCssTokenPasteCount + 5), "TooMany"],
          ["--color-a: #" + "0".repeat(maxCssTokenPasteChars) + ";", "TooLarge"],
        ];

        for (const [input, expectedCode] of hostileCases) {
          const failure = yield* Effect.flip(parseCssTokens(input));
          assert.strictEqual(failure.code, expectedCode, input.slice(0, 60));
        }
      }),
  );

  it.effect(
    "pasteOverCssTokens replaces selected tokens where the type matches and propagates to layers",
    () =>
      Effect.gen(function* () {
        const doc = makeDoc();

        const targets: readonly TokenRef[] = [
          { family: "color", id: ColorTokenId.make("accent") },
          { family: "color", id: ColorTokenId.make("gray") },
          { family: "theme", kind: "radius", id: ThemeTokenId.make("rad-md") },
          { family: "theme", kind: "spacing", id: ThemeTokenId.make("space-md") },
        ];

        // Single incoming color updates BOTH selected colors; incoming radius updates radius; spacing untouched
        const pasted = yield* pasteOverCssTokens(
          doc,
          "--color-new: #16a34a;\n--radius-new: 20px;",
          targets,
        );

        assert.isTrue(isDesign(pasted.design));
        assert.strictEqual(pasted.updated, 3);
        assert.strictEqual(pasted.skipped, 1);
        assert.strictEqual(pasted.design.colorTokens?.[0]?.value, "#16a34a");
        assert.strictEqual(pasted.design.colorTokens?.[1]?.value, "#16a34a");
        assert.strictEqual(pasted.design.themeTokens?.[0]?.value, 20);
        // Bound Card layer updated immediately!
        assert.strictEqual(pasted.design.pages[0].layers[0]?.fill, "#16a34a");
        assert.strictEqual(pasted.design.pages[0].layers[0]?.radius, 20);

        // Paste over in Night mode updates only the Night override
        const night = ThemeModeId.make("night");

        const nightPaste = yield* pasteOverCssTokens(
          doc,
          "--color-a: #0f172a;",
          [{ family: "color", id: ColorTokenId.make("accent") }],
          night,
        );

        assert.strictEqual(nightPaste.design.colorTokens?.[0]?.value, "#3b82f6");
        assert.strictEqual(nightPaste.design.colorTokens?.[0]?.overrides?.[0]?.value, "#0f172a");

        // Non-matching type returns NoMatches and changes nothing
        const mismatch = yield* Effect.flip(
          pasteOverCssTokens(doc, "--breakpoint-xl: 1280px;", [
            { family: "color", id: ColorTokenId.make("accent") },
          ]),
        );

        assert.strictEqual(mismatch.code, "NoMatches");
      }),
  );
});
