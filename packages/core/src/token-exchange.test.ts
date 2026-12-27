import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  changeThemeToken,
  exportTokens,
  fromSheet,
  importTokens,
  ThemeTokenId,
  typographyOf,
  TypographyTokenId,
  type DesignFile,
  type ThemeToken,
} from "./index.ts";

const empty = fromSheet({ version: 1, name: "Exchange", layers: [] });

const parse = Schema.decodeEffect(Schema.fromJsonString(Schema.JsonObject));

/** Export one typed token and return the JSON node that another tool reads. */
const exported = Effect.fn("test.exported")(function* (token: ThemeToken) {
  const json = yield* exportTokens({ ...empty, themeTokens: [token] });
  const { $extensions: extensions, ...groups } = yield* parse(json);

  const [[group, tokens]] = yield* Schema.decodeUnknownEffect(
    Schema.NonEmptyArray(
      Schema.Tuple([Schema.String, Schema.Record(Schema.String, Schema.JsonObject)]),
    ),
  )(Object.entries(groups));

  const node = tokens[token.name];
  assert.isDefined(node);

  return {
    node,
    /** Import the file again after another tool changed the standard value. */
    edited: (value: Schema.Json) =>
      importTokens(
        empty,
        JSON.stringify({
          $extensions: extensions,
          [group]: { [token.name]: { ...node, $value: value } },
        }),
      ).pipe(Effect.map(({ design }) => design.themeTokens?.[0]?.value)),
  };
});

const id = ThemeTokenId.make("sample");

const name = "Sample";

const px = (value: number) => ({ value, unit: "px" });

const cases: readonly {
  readonly token: ThemeToken;
  readonly type: string;
  readonly value: Schema.Json;
  readonly edit: Schema.Json;
  readonly result: string | number;
}[] = [
  {
    token: { id, name, kind: "opacity", value: 7 },
    type: "number",
    value: 0.07,
    edit: 0.5,
    result: 50,
  },
  {
    token: { id, name, kind: "radius", value: 8 },
    type: "dimension",
    value: px(8),
    edit: px(12),
    result: 12,
  },
  {
    token: { id, name, kind: "fontWeight", value: 700 },
    type: "fontWeight",
    value: 700,
    edit: "semi-bold",
    result: 600,
  },
  {
    token: { id, name, kind: "fontFamily", value: "Inter Variable" },
    type: "fontFamily",
    value: "Inter",
    edit: ["JetBrains Mono", "monospace"],
    result: "JetBrains Mono Variable",
  },
  {
    token: { id, name, kind: "lineHeight", value: "24px" },
    type: "dimension",
    value: px(24),
    edit: px(28),
    result: "28px",
  },
  {
    token: { id, name, kind: "lineHeight", value: "150%" },
    type: "number",
    value: 1.5,
    edit: 1.6,
    result: "1.6",
  },
  {
    token: { id, name, kind: "lineHeight", value: "auto" },
    type: "number",
    value: 1.2,
    edit: 1.4,
    result: "1.4",
  },
  {
    token: { id, name, kind: "letterSpacing", value: "5%" },
    type: "dimension",
    value: { value: 0.05, unit: "em" },
    edit: { value: -0.02, unit: "em" },
    result: "-2%",
  },
  {
    token: { id, name, kind: "letterSpacing", value: "2px" },
    type: "dimension",
    value: px(2),
    edit: px(3),
    result: "3px",
  },
];

describe("typed tokens in a token file", () => {
  for (const { token, type, value, edit, result } of cases)
    it.effect(`keeps the unit and later edits of ${token.kind} ${String(token.value)}`, () =>
      Effect.gen(function* () {
        const { node, edited } = yield* exported(token);

        assert.strictEqual(node.$type, type);
        assert.deepEqual(node.$value, value);
        assert.strictEqual(yield* edited(value), token.value);
        assert.strictEqual(yield* edited(edit), result);
      }),
    );

  it.effect("keeps an alias whose source changed its unit", () =>
    Effect.gen(function* () {
      const source = ThemeTokenId.make("body");
      const link = ThemeTokenId.make("note");

      let file: DesignFile = {
        ...empty,
        themeTokens: [
          { id: source, name: "Body", kind: "lineHeight", value: "24px" },
          { id: link, name: "Note", kind: "lineHeight", value: "24px" },
        ],
      };

      file = yield* changeThemeToken(file, {
        kind: "alias",
        id: link,
        name: "Note",
        target: source,
      });
      const json = yield* exportTokens(file);
      assert.deepEqual((yield* importTokens(empty, json)).design, file);

      const edited = json
        .replace('"$value":{"unit":"px","value":24}', '"$value":1.5')
        .replace('"$type":"dimension"', '"$type":"number"');

      const { design } = yield* importTokens(empty, edited);
      assert.deepEqual(
        design.themeTokens?.map((token) => token.value),
        ["1.5", "1.5"],
      );
    }),
  );

  it.effect("applies an edited type style and keeps its editor settings", () =>
    Effect.gen(function* () {
      const typography = {
        ...typographyOf({ bold: false }),
        italic: true,
        lineHeight: "150%",
        letterSpacing: "5%",
      };

      const json = yield* exportTokens({
        ...empty,
        typographyTokens: [
          {
            id: TypographyTokenId.make("body"),
            name: "Body",
            value: { fontSize: 20, typography },
          },
        ],
      });

      const { design } = yield* importTokens(
        empty,
        json.replace('"fontWeight":400', '"fontWeight":600').replace('"value":1}', '"value":3}'),
      );

      assert.deepEqual(design.typographyTokens?.[0]?.value, {
        fontSize: 20,
        typography: { ...typography, weight: 600, letterSpacing: "3px" },
      });
    }),
  );
});

describe("token files from other tools", () => {
  it.effect("reads font families, weights and numbers into the matching kind", () =>
    Effect.gen(function* () {
      const { design, skipped } = yield* importTokens(
        empty,
        JSON.stringify({
          Font: {
            Body: { $type: "fontFamily", $value: ["Inter", "sans-serif"] },
            Code: { $type: "fontFamily", $value: "monospace" },
            Link: { $type: "fontFamily", $value: "{Font.Body}" },
          },
          Strong: { $type: "fontWeight", $value: "bold" },
          Light: { $type: "fontWeight", $value: 300 },
          Muted: { opacity: { $type: "number", $value: 0.4 } },
          "line-height": { $type: "number", relaxed: { $value: 1.6 } },
          Columns: { $type: "number", $value: 12 },
        }),
      );

      assert.deepEqual(skipped, []);
      assert.deepEqual(
        design.themeTokens?.map((token) => [token.name, token.kind, token.value]),
        [
          ["Font / Body", "fontFamily", "Inter Variable"],
          ["Font / Code", "fontFamily", "monospace"],
          ["Font / Link", "fontFamily", "Inter Variable"],
          ["Strong", "fontWeight", 700],
          ["Light", "fontWeight", 300],
          ["Muted / opacity", "opacity", 40],
          ["line-height / relaxed", "lineHeight", "1.6"],
        ],
      );
      assert.strictEqual(design.themeTokens?.[2]?.alias, design.themeTokens?.[0]?.id);
      assert.deepEqual(
        design.numberVariables?.map(({ name: label, value }) => [label, value]),
        [["Columns", 12]],
      );
    }),
  );

  it.effect("lists what it cannot read and imports the rest", () =>
    Effect.gen(function* () {
      const { design, skipped } = yield* importTokens(
        empty,
        JSON.stringify({
          Gap: { $type: "dimension", $value: px(8) },
          Wide: { $type: "dimension", $value: { value: 2, unit: "rem" } },
          Fast: { $type: "duration", $value: { value: 100, unit: "ms" } },
          Quick: { $value: "{Fast}" },
        }),
      );

      assert.deepEqual(
        design.numberVariables?.map((token) => token.name),
        ["Gap"],
      );
      assert.deepEqual(
        skipped.map((token) => token.path),
        ["Wide", "Fast", "Quick"],
      );
      assert.isTrue(skipped.every((token) => token.reason.length > 0));
    }),
  );

  it.effect("still refuses a file with nothing to import", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        importTokens(empty, JSON.stringify({ Fast: { $type: "duration", $value: 1 } })),
      );

      assert.match(error.reason, /No token could be read.*Fast/);
    }),
  );
});
