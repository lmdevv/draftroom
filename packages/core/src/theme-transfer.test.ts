import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  ColorTokenId,
  NumberVariableId,
  ThemeModeId,
  TypographyTokenId,
  fromSheet,
  typographyOf,
  type DesignFile,
} from "./index.ts";
import { encodeTheme, pasteTheme, themeClipboardMarker } from "./theme-transfer.ts";

const emptyDoc = (name: string): DesignFile => fromSheet({ version: 1, name, layers: [] });

const darkId = ThemeModeId.make("dark-1");

const compactId = ThemeModeId.make("compact-1");

const brandId = ColorTokenId.make("brand-1");

const accentId = ColorTokenId.make("accent-1");

const gapId = NumberVariableId.make("gap-1");

const stackGapId = NumberVariableId.make("stack-gap-1");

const titleId = TypographyTokenId.make("title-1");

const heroId = TypographyTokenId.make("hero-1");

const baseType = { fontSize: 28, typography: { ...typographyOf({ bold: true }), weight: 700 } };

const compactType = {
  fontSize: 22,
  typography: { ...typographyOf({ bold: true }), weight: 600 },
};

const richSource: DesignFile = {
  ...emptyDoc("Source"),
  themeModes: [
    { id: darkId, name: "Dark" },
    { id: compactId, name: "Compact" },
  ],
  themeMode: darkId,
  colorTokens: [
    {
      id: brandId,
      name: "Brand",
      value: "oklch(0.7 0.28 145)",
      overrides: [{ modeId: darkId, value: "color(display-p3 1 0.2 0)" }],
    },
    {
      id: accentId,
      name: "Accent",
      alias: brandId,
      value: "oklch(0.7 0.28 145)",
      overrides: [{ modeId: darkId, value: "color(display-p3 1 0.2 0)" }],
    },
  ],
  numberVariables: [
    {
      id: gapId,
      name: "Space / Base",
      value: 16,
      overrides: [{ modeId: compactId, value: 8 }],
    },
    {
      id: stackGapId,
      name: "Space / Stack",
      alias: gapId,
      value: 16,
      overrides: [{ modeId: compactId, value: 8 }],
    },
  ],
  typographyTokens: [
    {
      id: titleId,
      name: "Heading",
      value: baseType,
      overrides: [{ modeId: compactId, value: compactType }],
    },
    {
      id: heroId,
      name: "Hero",
      alias: titleId,
      value: baseType,
      overrides: [{ modeId: compactId, value: compactType }],
    },
  ],
};

it.effect(
  "copies and pastes all token types, aliases, modes, and per-mode overrides into an empty file",
  () =>
    Effect.gen(function* () {
      const encoded = yield* encodeTheme(richSource);
      assert.isTrue(encoded.startsWith(themeClipboardMarker));

      const target = emptyDoc("Target");
      const { design, summary } = yield* pasteTheme(target, encoded);

      assert.deepEqual(summary, {
        modesAdded: 2,
        modesMatched: 0,
        colorTokens: 2,
        numberVariables: 2,
        typographyTokens: 2,
        themeTokens: 0,
        renamed: 0,
      });
      assert.deepEqual(design.themeModes, richSource.themeModes);
      assert.strictEqual(design.themeMode, richSource.themeMode);
      assert.deepEqual(design.colorTokens, richSource.colorTokens);
      assert.deepEqual(design.numberVariables, richSource.numberVariables);
      assert.deepEqual(design.typographyTokens, richSource.typographyTokens);
    }),
);

it.effect(
  "resolves mode and token name/ID conflicts predictably while preserving aliases and target tokens",
  () =>
    Effect.gen(function* () {
      const encoded = yield* encodeTheme(richSource);
      const targetDarkId = ThemeModeId.make("dark-target");
      const existingBrandId = ColorTokenId.make("brand-1");

      const target: DesignFile = {
        ...emptyDoc("Target"),
        themeModes: [{ id: targetDarkId, name: "dark" }],
        themeMode: targetDarkId,
        colorTokens: [{ id: existingBrandId, name: "brand", value: "#dc2626" }],
        numberVariables: [{ id: gapId, name: "SPACE / BASE", value: 24 }],
        typographyTokens: [{ id: titleId, name: "heading", value: compactType }],
      };

      const { design, summary } = yield* pasteTheme(target, encoded);

      assert.deepEqual(summary, {
        modesAdded: 1,
        modesMatched: 1,
        colorTokens: 2,
        numberVariables: 2,
        typographyTokens: 2,
        themeTokens: 0,
        renamed: 3,
      });

      // Existing mode matched case-insensitively; new mode appended; active mode preserved.
      assert.deepEqual(design.themeModes, [
        { id: targetDarkId, name: "dark" },
        { id: compactId, name: "Compact" },
      ]);
      assert.strictEqual(design.themeMode, targetDarkId);

      // Existing color token untouched; incoming conflicting token gets " 2" and fresh ID;
      // incoming alias points to the remapped incoming token and remapped dark mode ID.
      assert.strictEqual(design.colorTokens?.length, 3);
      assert.deepEqual(design.colorTokens?.[0], target.colorTokens?.[0]);
      const pastedBrand = design.colorTokens?.[1];
      const pastedAccent = design.colorTokens?.[2];
      assert.strictEqual(pastedBrand?.name, "Brand 2");
      assert.strictEqual(pastedBrand?.id, ColorTokenId.make("brand-1-2"));
      assert.deepEqual(pastedBrand?.overrides, [
        { modeId: targetDarkId, value: "color(display-p3 1 0.2 0)" },
      ]);
      assert.strictEqual(pastedAccent?.name, "Accent");
      assert.strictEqual(pastedAccent?.alias, pastedBrand?.id);
      assert.deepEqual(pastedAccent?.overrides, pastedBrand?.overrides);

      // Number variable & typography token conflicts follow the same deterministic " 2" rule.
      assert.strictEqual(design.numberVariables?.[1]?.name, "Space / Base 2");
      assert.strictEqual(design.numberVariables?.[2]?.alias, design.numberVariables?.[1]?.id);
      assert.strictEqual(design.typographyTokens?.[1]?.name, "Heading 2");
      assert.strictEqual(design.typographyTokens?.[2]?.alias, design.typographyTokens?.[1]?.id);

      // Pasting a second time increments cleanly to " 3" and " 2" for non-conflicting names.
      const second = yield* pasteTheme(design, encoded);
      assert.strictEqual(second.design.colorTokens?.[3]?.name, "Brand 3");
      assert.strictEqual(second.design.colorTokens?.[4]?.name, "Accent 2");
      assert.strictEqual(second.design.colorTokens?.[4]?.alias, second.design.colorTokens?.[3]?.id);
    }),
);

it.effect("rejects empty themes and untrusted or tampered clipboard payloads", () =>
  Effect.gen(function* () {
    const empty = emptyDoc("Empty");
    assert.isTrue(yield* Effect.isFailure(encodeTheme(empty)));

    const invalidPayloads = [
      "",
      "not a theme",
      "Draftroom theme v2\n{}",
      "Draftroom theme v1\nnot-json",
      "Draftroom theme v1\n{}",
      'Draftroom theme v1\n{"extra":true,"colorTokens":[{"id":"a","name":"A","value":"#112233"}]}',
      // Invalid color value
      'Draftroom theme v1\n{"colorTokens":[{"id":"a","name":"A","value":"red"}]}',
      // Dangling themeMode
      'Draftroom theme v1\n{"themeMode":"dark-1","colorTokens":[{"id":"a","name":"A","value":"#112233"}]}',
      // Override referencing missing mode
      'Draftroom theme v1\n{"colorTokens":[{"id":"a","name":"A","value":"#112233","overrides":[{"modeId":"ghost","value":"#000000"}]}]}',
      // Alias cycle
      'Draftroom theme v1\n{"colorTokens":[{"id":"a","name":"A","alias":"b","value":"#112233"},{"id":"b","name":"B","alias":"a","value":"#112233"}]}',
      // Dangling alias
      'Draftroom theme v1\n{"colorTokens":[{"id":"a","name":"A","alias":"missing","value":"#112233"}]}',
      // Tampered alias value mismatch
      'Draftroom theme v1\n{"colorTokens":[{"id":"a","name":"A","value":"#112233"},{"id":"b","name":"B","alias":"a","value":"#ffffff"}]}',
      // Duplicate case-insensitive names
      'Draftroom theme v1\n{"colorTokens":[{"id":"a","name":"Brand","value":"#112233"},{"id":"b","name":"brand","value":"#445566"}]}',
    ];

    for (const bad of invalidPayloads) {
      assert.isTrue(yield* Effect.isFailure(pasteTheme(empty, bad)), bad);
    }
  }),
);
