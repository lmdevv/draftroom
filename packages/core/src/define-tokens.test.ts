import { assert, it } from "@effect/vitest";
import { Effect, Predicate } from "effect";
import {
  changeColorToken,
  changeNumberVariable,
  changeTypographyToken,
  ColorTokenId,
  exportTokens,
  fromSheet,
  importTokens,
  LayerId,
  newLayer,
  NumberVariableId,
  PageId,
  readDesign,
  reconcileTokens,
  ThemeModeId,
  TypographyTokenId,
  writeDesign,
  type ColorTokenCommand,
  type DesignFile,
  type Layer,
  type NumberVariableCommand,
  type Typography,
  type TypographyToken,
  type TypographyTokenCommand,
} from "./index.ts";

const box = { x: 10, y: 20, width: 120, height: 60 };

const makeLayer = (id: string, kind: Layer["kind"], overrides?: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), kind, box),
  ...overrides,
});

const headingType: Typography = {
  family: "Inter Variable",
  weight: 700,
  lineHeight: "1.2",
  letterSpacing: "-2%",
  align: "left",
  transform: "none",
  decoration: "none",
  overflow: "visible",
  lines: 2,
};

const bodyType: Typography = {
  family: "sans-serif",
  weight: 400,
  italic: true,
  lineHeight: "1.5",
  letterSpacing: "0px",
  align: "left",
  transform: "none",
  decoration: "none",
  overflow: "clip",
  lines: 3,
};

const headingValue = { fontSize: 32, typography: headingType };

const bodyValue = { fontSize: 16, typography: bodyType };

const darkMode = ThemeModeId.make("dark");

const existingColor = {
  id: ColorTokenId.make("brand"),
  name: "Brand",
  value: "#112233",
  overrides: [{ modeId: darkMode, value: "#ddeeff" }],
};

const aliasedColor = {
  id: ColorTokenId.make("surface"),
  alias: existingColor.id,
  name: "Surface",
  value: existingColor.value,
  overrides: existingColor.overrides,
};

const existingNumber = {
  id: NumberVariableId.make("space"),
  name: "Space",
  value: 16,
  overrides: [{ modeId: darkMode, value: 24 }],
};

const aliasedNumber = {
  id: NumberVariableId.make("gutter"),
  alias: existingNumber.id,
  name: "Gutter",
  value: existingNumber.value,
  overrides: existingNumber.overrides,
};

const existingType = {
  id: TypographyTokenId.make("heading"),
  name: "Heading",
  value: headingValue,
  overrides: [{ modeId: darkMode, value: bodyValue }],
};

const aliasedType = {
  id: TypographyTokenId.make("title"),
  alias: existingType.id,
  name: "Title",
  value: existingType.value,
  overrides: existingType.overrides,
};

function richFile(): DesignFile {
  const base = fromSheet({
    version: 1,
    name: "System",
    layers: [
      makeLayer("card", "Rectangle", {
        fill: existingColor.value,
        fillToken: existingColor.id,
        width: existingNumber.value,
        numberBindings: { width: existingNumber.id },
      }),
      makeLayer("headline", "Text", {
        text: "Hello",
        fontSize: headingValue.fontSize,
        bold: true,
        typography: headingValue.typography,
        typographyToken: existingType.id,
        locked: true,
      }),
    ],
  });

  return {
    ...base,
    themeModes: [{ id: darkMode, name: "Dark" }],
    colorTokens: [existingColor, aliasedColor],
    numberVariables: [existingNumber, aliasedNumber],
    typographyTokens: [existingType, aliasedType],
    pages: [
      base.pages[0],
      {
        id: PageId.make("archive"),
        name: "Archive",
        layers: [makeLayer("hidden", "Rectangle", { hidden: true })],
      },
    ],
  };
}

it.effect("defines unbound tokens across all families without touching layers or pages", () =>
  Effect.gen(function* () {
    const empty = fromSheet({ version: 1, name: "Empty", layers: [] });
    const emptySnapshot = structuredClone(empty);

    const emptyColor = yield* changeColorToken(empty, {
      kind: "define",
      id: ColorTokenId.make("shared"),
      name: "  Shared  ",
      value: "  #3B82F6  ",
    });

    const emptyNumber = yield* changeNumberVariable(emptyColor, {
      kind: "define",
      id: NumberVariableId.make("shared"),
      name: " Shared ",
      value: 0,
    });

    const emptyAll = yield* changeTypographyToken(emptyNumber, {
      kind: "define",
      id: TypographyTokenId.make("shared"),
      name: "\tShared\n",
      value: bodyValue,
    });

    assert.deepEqual(emptyAll.colorTokens, [
      { id: ColorTokenId.make("shared"), name: "Shared", value: "#3b82f6" },
    ]);
    assert.deepEqual(emptyAll.numberVariables, [
      { id: NumberVariableId.make("shared"), name: "Shared", value: 0 },
    ]);
    assert.deepEqual(emptyAll.typographyTokens, [
      { id: TypographyTokenId.make("shared"), name: "Shared", value: bodyValue },
    ]);
    assert.strictEqual(emptyAll.pages, empty.pages);
    assert.deepEqual(empty, emptySnapshot);
    assert.deepEqual(yield* readDesign(yield* writeDesign(emptyAll)), emptyAll);

    const file = richFile();
    const snapshot = structuredClone(file);

    const withColor = yield* changeColorToken(file, {
      kind: "define",
      id: ColorTokenId.make("accent"),
      name: "  Accent  ",
      value: "  #AABBCC  ",
    });

    const withNumber = yield* changeNumberVariable(withColor, {
      kind: "define",
      id: NumberVariableId.make("zero-inset"),
      name: " Zero Inset ",
      value: 0,
    });

    const withFraction = yield* changeNumberVariable(withNumber, {
      kind: "define",
      id: NumberVariableId.make("hairline"),
      name: "Hairline",
      value: 12.5,
    });

    const defined = yield* changeTypographyToken(withFraction, {
      kind: "define",
      id: TypographyTokenId.make("body"),
      name: "  Body  ",
      value: bodyValue,
    });

    assert.strictEqual(defined.pages, file.pages);
    assert.strictEqual(defined.themeModes, file.themeModes);
    assert.strictEqual(defined.themeMode, file.themeMode);
    assert.strictEqual(defined.colorTokens?.[0], existingColor);
    assert.strictEqual(defined.colorTokens?.[1], aliasedColor);
    assert.deepEqual(defined.colorTokens?.[2], {
      id: ColorTokenId.make("accent"),
      name: "Accent",
      value: "#aabbcc",
    });
    assert.isFalse("alias" in (defined.colorTokens?.[2] ?? {}));
    assert.isFalse("overrides" in (defined.colorTokens?.[2] ?? {}));

    assert.strictEqual(defined.numberVariables?.[0], existingNumber);
    assert.strictEqual(defined.numberVariables?.[1], aliasedNumber);
    assert.deepEqual(defined.numberVariables?.slice(2), [
      { id: NumberVariableId.make("zero-inset"), name: "Zero Inset", value: 0 },
      { id: NumberVariableId.make("hairline"), name: "Hairline", value: 12.5 },
    ]);

    assert.strictEqual(defined.typographyTokens?.[0], existingType);
    assert.strictEqual(defined.typographyTokens?.[1], aliasedType);
    assert.deepEqual(defined.typographyTokens?.[2], {
      id: TypographyTokenId.make("body"),
      name: "Body",
      value: bodyValue,
    });

    assert.strictEqual(reconcileTokens(defined, file), defined);
    assert.deepEqual(file, snapshot);
    assert.deepEqual(yield* readDesign(yield* writeDesign(defined)), defined);

    const exported = yield* exportTokens(defined);
    const reimported = (yield* importTokens(empty, exported)).design;
    assert.deepEqual(reimported.colorTokens, defined.colorTokens);
    assert.deepEqual(reimported.numberVariables, defined.numberVariables);
    assert.deepEqual(reimported.typographyTokens, defined.typographyTokens);
  }),
);

it.effect("rejects invalid define commands across all families without mutating the file", () =>
  Effect.gen(function* () {
    const file = richFile();
    const snapshot = structuredClone(file);

    const invalidColors: readonly ColorTokenCommand[] = [
      { kind: "define", id: ColorTokenId.make("fresh"), name: "", value: "#10b981" },
      { kind: "define", id: ColorTokenId.make("fresh"), name: "   ", value: "#10b981" },
      { kind: "define", id: existingColor.id, name: "Fresh", value: "#10b981" },
      { kind: "define", id: existingColor.id, name: existingColor.name, value: "#10b981" },
      { kind: "define", id: ColorTokenId.make("fresh"), name: "Brand", value: "#10b981" },
      { kind: "define", id: ColorTokenId.make("fresh"), name: "  BRAND  ", value: "#10b981" },
      { kind: "define", id: ColorTokenId.make("fresh"), name: "surface", value: "#10b981" },
      ...["#fff", "red", "#12345g", "", "3b82f6"].map((value): ColorTokenCommand => ({
        kind: "define",
        id: ColorTokenId.make("fresh"),
        name: "Fresh",
        value,
      })),
    ];

    for (const command of invalidColors) {
      const error = yield* Effect.flip(changeColorToken(file, command));
      assert.isTrue(Predicate.isTagged(error, "InvalidColorToken"));
      assert.isAbove(error.reason.trim().length, 0);
    }

    const invalidNumbers: readonly NumberVariableCommand[] = [
      { kind: "define", id: NumberVariableId.make("fresh"), name: "", value: 8 },
      { kind: "define", id: NumberVariableId.make("fresh"), name: " \t ", value: 8 },
      { kind: "define", id: existingNumber.id, name: "Fresh", value: 8 },
      { kind: "define", id: existingNumber.id, name: existingNumber.name, value: 8 },
      { kind: "define", id: NumberVariableId.make("fresh"), name: "Space", value: 8 },
      { kind: "define", id: NumberVariableId.make("fresh"), name: "  SPACE  ", value: 8 },
      { kind: "define", id: NumberVariableId.make("fresh"), name: "gutter", value: 8 },
      ...[-10_001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map(
        (value): NumberVariableCommand => ({
          kind: "define",
          id: NumberVariableId.make("fresh"),
          name: "Fresh",
          value,
        }),
      ),
    ];

    for (const command of invalidNumbers) {
      const error = yield* Effect.flip(changeNumberVariable(file, command));
      assert.isTrue(Predicate.isTagged(error, "InvalidNumberVariable"));
      assert.isAbove(error.reason.trim().length, 0);
    }

    const invalidTypographyValues: readonly TypographyToken["value"][] = [
      { ...bodyValue, fontSize: 0 },
      { ...bodyValue, fontSize: -8 },
      { ...bodyValue, fontSize: Number.NaN },
      { ...bodyValue, typography: { ...bodyType, weight: 0 } },
      { ...bodyValue, typography: { ...bodyType, lineHeight: "0" } },
      { ...bodyValue, typography: { ...bodyType, letterSpacing: "wide" } },
      { ...bodyValue, typography: { ...bodyType, lines: 0 } },
    ];

    const invalidTypography: readonly TypographyTokenCommand[] = [
      { kind: "define", id: TypographyTokenId.make("fresh"), name: "", value: bodyValue },
      { kind: "define", id: TypographyTokenId.make("fresh"), name: "   ", value: bodyValue },
      { kind: "define", id: existingType.id, name: "Fresh", value: bodyValue },
      { kind: "define", id: existingType.id, name: existingType.name, value: bodyValue },
      { kind: "define", id: TypographyTokenId.make("fresh"), name: "Heading", value: bodyValue },
      {
        kind: "define",
        id: TypographyTokenId.make("fresh"),
        name: "  HEADING  ",
        value: bodyValue,
      },
      { kind: "define", id: TypographyTokenId.make("fresh"), name: "title", value: bodyValue },
      ...invalidTypographyValues.map((value): TypographyTokenCommand => ({
        kind: "define",
        id: TypographyTokenId.make("fresh"),
        name: "Fresh",
        value,
      })),
    ];

    for (const command of invalidTypography) {
      const error = yield* Effect.flip(changeTypographyToken(file, command));
      assert.isTrue(Predicate.isTagged(error, "InvalidTypographyToken"));
      assert.isAbove(error.reason.trim().length, 0);
    }

    assert.deepEqual(file, snapshot);
  }),
);
