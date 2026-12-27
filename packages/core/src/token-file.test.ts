import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  changeColorToken,
  changeNumberVariable,
  ColorTokenId,
  NumberVariableId,
  TypographyTokenId,
  ThemeModeId,
  exportTokens,
  importTokens,
  fromSheet,
  LayerId,
  newLayer,
  readDesign,
  writeDesign,
  typeStyleOf,
  type DesignFile,
} from "./index.ts";

const text = newLayer(LayerId.make("label"), "Text", { x: 0, y: 0, width: 32, height: 40 });

const base = fromSheet({ version: 1, name: "Tern", layers: [text] });

/** Import a file whose every token can be read. */
const importAll = Effect.fn("test.importAll")(function* (file: DesignFile, source: string) {
  const { design, skipped } = yield* importTokens(file, source);
  assert.deepEqual(skipped, []);

  return design;
});

const deep = ColorTokenId.make("deep");

const brand = ColorTokenId.make("brand");

const surface = ColorTokenId.make("surface");

const lagoon = ThemeModeId.make("lagoon");

const ink = { value: "#163744", overrides: [{ modeId: lagoon, value: "#115e67" }] };

const style = typeStyleOf(text);

const library: DesignFile = {
  ...base,
  themeModes: [{ id: lagoon, name: "Lagoon" }],
  themeMode: lagoon,
  colorTokens: [
    { id: surface, name: "Surface", alias: brand, ...ink },
    { id: deep, name: "Ocean / Deep", ...ink },
    { id: brand, name: "Ocean", alias: deep, ...ink },
    { id: ColorTokenId.make("other"), name: "Ocean/Deep", value: "#001122" },
    {
      id: ColorTokenId.make("escape"),
      name: "__proto__ / $contrast.{100} / constructor",
      value: "#44eeaa",
    },
  ],
  numberVariables: [{ id: NumberVariableId.make("wide"), name: "Space / Wide", value: 32 }],
  typographyTokens: [
    {
      id: TypographyTokenId.make("label"),
      name: "Label",
      value: {
        ...style,
        typography: {
          ...style.typography,
          italic: true,
          lineHeight: "122%",
          letterSpacing: "-2.50%",
          overflow: "ellipsis",
        },
      },
      overrides: [{ modeId: lagoon, value: style }],
    },
  ],
};

it.effect(
  "exports typed groups, $root references, exact editor settings and ordered definitions",
  () =>
    Effect.gen(function* () {
      const json = yield* exportTokens(library);

      const schema = Schema.Struct({
        Colors: Schema.Struct({
          Surface: Schema.Struct({ $value: Schema.Literal("{Colors.Ocean.$root}") }),
          Ocean: Schema.Struct({
            $root: Schema.Struct({ $value: Schema.Literal("{Colors.Ocean.Deep}") }),
            Deep: Schema.Struct({
              $type: Schema.Literal("color"),
              $value: Schema.Struct({
                colorSpace: Schema.Literal("srgb"),
                components: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]),
              }),
            }),
          }),
        }),
        Dimensions: Schema.Struct({
          Space: Schema.Struct({
            Wide: Schema.Struct({
              $type: Schema.Literal("dimension"),
              $value: Schema.Struct({ unit: Schema.Literal("px"), value: Schema.Literal(32) }),
            }),
          }),
        }),
        Typography: Schema.Struct({
          Label: Schema.Struct({
            $type: Schema.Literal("typography"),
            $value: Schema.Struct({ lineHeight: Schema.Literal(1.22) }),
          }),
        }),
      });

      yield* Schema.decodeEffect(Schema.fromJsonString(schema))(json);
      const restored = yield* importAll(base, json);
      assert.deepEqual(restored, library);
      assert.strictEqual(yield* importAll(restored, json), restored);
      assert.deepEqual(yield* readDesign(yield* writeDesign(restored)), library);
    }),
);

it.effect(
  "changing a theme source updates chained aliases and bound layers, deleting preserves each mode",
  () =>
    Effect.gen(function* () {
      const bound = yield* changeColorToken(library, {
        kind: "bind",
        layerId: text.id,
        id: surface,
      });

      const updated = yield* changeColorToken(bound, {
        kind: "edit",
        id: deep,
        name: "Marine",
        modeId: lagoon,
        value: "#ff9988",
      });

      assert.strictEqual(updated.pages[0].layers[0]?.fill, "#ff9988");
      assert.strictEqual(updated.colorTokens?.[0]?.value, ink.value);
      const deleted = yield* changeColorToken(updated, { kind: "delete", id: deep });
      assert.strictEqual(deleted.colorTokens?.[0]?.alias, brand);
      assert.isUndefined(deleted.colorTokens?.[1]?.alias);
      assert.deepEqual(deleted.colorTokens?.[1]?.overrides, [{ modeId: lagoon, value: "#ff9988" }]);
      assert.deepEqual(yield* readDesign(yield* writeDesign(deleted)), deleted);
      assert.isTrue(
        yield* Effect.isFailure(
          changeColorToken(bound, { kind: "alias", id: deep, name: "Deep", target: surface }),
        ),
      );
      assert.isTrue(
        yield* Effect.isFailure(
          changeColorToken(bound, { kind: "edit", id: brand, name: "Brand", value: "#abcdef" }),
        ),
      );

      const stale = yield* writeDesign(bound);
      assert.isTrue(yield* Effect.isFailure(readDesign(stale.replace(ink.value, "#abcdef"))));
    }),
);

it.effect("imports external grouped forward references and rejects indirect zero widths", () =>
  Effect.gen(function* () {
    const file = yield* importAll(
      base,
      JSON.stringify({
        Size: {
          $type: "dimension",
          Label: { $value: "{Size.Base}" },
          Base: { $value: { value: 24, unit: "px" } },
        },
      }),
    );

    const [label, source] = file.numberVariables ?? [];
    assert.isDefined(label);
    assert.isDefined(source);
    assert.strictEqual(label.name, "Size / Label");
    assert.strictEqual(label.alias, source.id);

    const bound = yield* changeNumberVariable(file, {
      kind: "bind",
      layerId: text.id,
      property: "width",
      id: label.id,
    });

    assert.strictEqual(bound.pages[0].layers[0]?.width, 24);

    const failure = yield* Effect.flip(
      changeNumberVariable(bound, { kind: "edit", name: source.name, id: source.id, value: 0 }),
    );

    assert.match(failure.reason, /greater than zero/);
  }),
);

it.effect(
  "rejects conflicting libraries, missing sources, mixed types, invalid modes and malformed data",
  () =>
    Effect.gen(function* () {
      const valid = { $type: "dimension", $value: { value: 16, unit: "px" } };

      for (const input of [
        null,
        [],
        {},
        { One: valid, Two: { $value: "{Gone}" } },
        { One: valid, Two: { $type: "color", $value: "{One}" } },
        { One: { $value: "{Two}" }, Two: { $value: "{One}" } },
        { One: valid, Two: { ...valid, Three: valid } },
        { "Invalid.Key": valid },
        { Space: { Wide: valid } },
        { One: valid, $extensions: { "org.draftroom": { version: 1, themeMode: "missing" } } },
      ])
        assert.isTrue(yield* Effect.isFailure(importAll(library, JSON.stringify(input))));
      assert.isTrue(yield* Effect.isFailure(importAll(library, "{")));
    }),
);

it.effect(
  "reads supported external typography and color, rejects lossy values, and preserves the receiving theme",
  () =>
    Effect.gen(function* () {
      const heading = {
        fontFamily: "serif",
        fontWeight: 700,
        fontSize: { value: 24, unit: "px" },
        lineHeight: 1.25,
        letterSpacing: { value: -0.75, unit: "px" },
      };

      const blue = { colorSpace: "srgb", components: [0, 0.5, 1], hex: "#0080FF", alpha: 1 };

      const importType = (value: Schema.Json) =>
        importAll(library, JSON.stringify({ Title: { $type: "typography", $value: value } }));

      const importBlue = (value: Schema.Json) =>
        importAll(library, JSON.stringify({ Blue: { $type: "color", $value: value } }));

      const file = yield* importType(heading);
      const title = file.typographyTokens?.at(-1);
      assert.strictEqual(title?.value.typography.letterSpacing, "-0.75px");
      assert.strictEqual(title?.value.typography.lineHeight, "1.25");
      assert.strictEqual(title?.value.typography.family, "serif");
      assert.strictEqual(file.themeMode, lagoon);
      assert.strictEqual(file.pages, library.pages);
      const p3 = yield* importBlue({ colorSpace: "display-p3", components: [1, 0.123456, 0] });
      assert.strictEqual(p3.colorTokens?.at(-1)?.value, "color(display-p3 1 0.123456 0)");
      assert.deepEqual(yield* importAll(base, yield* exportTokens(p3)), p3);
      const wideOklch = yield* importBlue({ colorSpace: "oklch", components: [0.7, 0.25, 145] });
      assert.strictEqual(wideOklch.colorTokens?.at(-1)?.value, "oklch(0.7 0.25 145)");
      assert.deepEqual(yield* importAll(base, yield* exportTokens(wideOklch)), wideOklch);
      const color = yield* importBlue(blue);
      assert.strictEqual(color.colorTokens?.at(-1)?.value, blue.hex);
      assert.deepEqual(yield* importAll(base, yield* exportTokens(color)), color);

      for (const value of [
        { ...heading, fontFamily: "Unknown" },
        { ...heading, fontWeight: 0 },
        { ...heading, lineHeight: 0 },
        { ...heading, fontSize: { unit: "px", value: 0 } },
        { ...heading, letterSpacing: { unit: "rem", value: 1 } },
      ])
        assert.isTrue(yield* Effect.isFailure(importType(value)));

      for (const value of [
        { ...blue, alpha: 0.2 },
        { ...blue, hex: "#000000" },
        { ...blue, components: [0, 0, 2] },
        { ...blue, colorSpace: "display-p3" },
      ])
        assert.isTrue(yield* Effect.isFailure(importBlue(value)));
    }),
);
