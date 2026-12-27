import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  activePage,
  applyPatch,
  changeNumberVariable,
  changeTheme,
  changeThemeToken,
  changeTypographyToken,
  ClientId,
  convertNumberVariableKind,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  ServerSeq,
  settleEdit,
  ThemeModeId,
  ThemeTokenId,
  typographyOf,
  TypographyTokenId,
  type DesignFile,
  type Layer,
  type ThemeToken,
  type TokenBindingProperty,
} from "./index.ts";
import { updateLayers } from "./resize.ts";

const box = LayerId.make("box");

const title = LayerId.make("title");

const night = ThemeModeId.make("night");

const start = fromSheet({
  version: 1,
  name: "Links",
  layers: [
    { ...newLayer(box, "Rectangle", { x: 0, y: 0, width: 120, height: 80 }), radius: 4 },
    { ...newLayer(title, "Text", { x: 0, y: 100, width: 200, height: 40 }), fontSize: 20 },
  ],
});

/** Creating a mode also shows it, so go back to Base. */
const withNight = changeTheme(start, { kind: "create", id: night, name: "Night" }).pipe(
  Effect.flatMap((file) => changeTheme(file, { kind: "document", mode: null })),
);

type NumericKind = Exclude<ThemeToken["kind"], "fontFamily" | "lineHeight" | "letterSpacing">;

const define = (file: DesignFile, tokenKind: NumericKind, name: string, value: number) =>
  changeThemeToken(file, {
    kind: "define",
    tokenKind,
    id: ThemeTokenId.make(name),
    name,
    value,
  });

const bind = (file: DesignFile, name: string, layerId: LayerId, property: TokenBindingProperty) =>
  changeThemeToken(file, { kind: "bind", id: ThemeTokenId.make(name), layerId, property });

const alias = (file: DesignFile, name: string, target: string) =>
  changeThemeToken(file, {
    kind: "alias",
    id: ThemeTokenId.make(name),
    name,
    target: ThemeTokenId.make(target),
  });

function layerOf(file: DesignFile, id: LayerId): Layer {
  const layer = activePage(file).layers.find((item) => item.id === id);
  assert.isDefined(layer);

  return layer;
}

describe("a width token on both min and max", () => {
  it.effect("moves past its old value", () =>
    Effect.gen(function* () {
      let file = yield* define(start, "container", "card", 200);
      file = yield* bind(file, "card", box, "maxWidth");
      file = yield* bind(file, "card", box, "minWidth");

      for (const value of [300, 100]) {
        file = yield* changeThemeToken(file, {
          kind: "edit",
          id: ThemeTokenId.make("card"),
          name: "card",
          value,
        });
        assert.deepEqual(layerOf(file, box).widthSizing, { mode: "fixed", min: value, max: value });
        assert.isTrue(isDesign(file));
      }
    }),
  );

  it.effect("switches a min and max pair to a mode where both are larger", () =>
    Effect.gen(function* () {
      let file = yield* withNight;
      file = yield* define(file, "container", "low", 100);
      file = yield* define(file, "container", "high", 200);

      for (const [name, value] of [
        ["low", 500],
        ["high", 600],
      ] as const)
        file = yield* changeThemeToken(file, {
          kind: "edit",
          id: ThemeTokenId.make(name),
          name,
          value,
          modeId: night,
        });
      file = yield* bind(file, "low", box, "minWidth");
      file = yield* bind(file, "high", box, "maxWidth");

      const dark = yield* changeTheme(file, { kind: "document", mode: night });
      assert.deepEqual(layerOf(dark, box).widthSizing, { mode: "fixed", min: 500, max: 600 });
      assert.deepEqual(layerOf(dark, box).tokenBindings, {
        minWidth: ThemeTokenId.make("low"),
        maxWidth: ThemeTokenId.make("high"),
      });

      const shared = normalizeReplica(designToReplica(dark));
      assert.deepEqual(layerOf(shared, box), layerOf(dark, box));

      const light = yield* changeTheme(dark, { kind: "document", mode: null });
      assert.deepEqual(layerOf(light, box).widthSizing, { mode: "fixed", min: 100, max: 200 });
    }),
  );

  it.effect("still refuses a minimum above the maximum", () =>
    Effect.gen(function* () {
      let file = yield* define(start, "container", "low", 100);
      file = yield* define(file, "container", "high", 200);
      file = yield* bind(file, "low", box, "minWidth");
      file = yield* bind(file, "high", box, "maxWidth");

      const error = yield* Effect.flip(
        changeThemeToken(file, {
          kind: "edit",
          id: ThemeTokenId.make("low"),
          name: "low",
          value: 250,
        }),
      );

      assert.equal(error.reason, "Min width cannot exceed max width.");
    }),
  );

  it.effect("keeps the maximum when a mode puts the minimum above it", () =>
    Effect.gen(function* () {
      let file = yield* withNight;
      file = yield* define(file, "container", "low", 100);
      file = yield* define(file, "container", "high", 200);
      file = yield* bind(file, "low", box, "minWidth");
      file = yield* bind(file, "high", box, "maxWidth");
      file = yield* changeThemeToken(file, {
        kind: "edit",
        id: ThemeTokenId.make("low"),
        name: "low",
        value: 900,
        modeId: night,
      });

      const dark = yield* changeTheme(file, { kind: "document", mode: night });
      assert.deepEqual(layerOf(dark, box).tokenBindings, { maxWidth: ThemeTokenId.make("high") });
      assert.deepEqual(layerOf(dark, box).widthSizing, { mode: "fixed", min: 100, max: 200 });
      assert.isTrue(isDesign(normalizeReplica(designToReplica(dark))));
    }),
  );
});

/** Two people edit the same document at once. Every order of arrival must agree. */
function meet(base: DesignFile, one: DesignFile, two: DesignFile): DesignFile {
  const replica = designToReplica(base);

  const patches = [one, two].map((design, index) =>
    diffReplica(replica, settleEdit(base, design, false), {
      clientId: ClientId.make(String(index).repeat(8)),
      seq: OperationSeq.make(1),
    }),
  );

  const [first, second] = [patches, patches.toReversed()].map((order) =>
    normalizeReplica(
      order.reduce(
        (current, patch, index) => applyPatch(current, patch, ServerSeq.make(index + 1)),
        replica,
      ),
    ),
  );

  assert.isDefined(first);
  assert.deepEqual(first, second);

  return first;
}

describe("two people link one property through two systems", () => {
  it.effect("keeps the type style over a font size token", () =>
    Effect.gen(function* () {
      const body = TypographyTokenId.make("body");
      let file = yield* define(start, "fontSize", "large", 40);
      file = yield* changeTypographyToken(file, {
        kind: "define",
        id: body,
        name: "Body",
        value: { fontSize: 14, typography: typographyOf(layerOf(file, title)) },
      });
      const style = yield* changeTypographyToken(file, { kind: "bind", id: body, layerId: title });
      const size = yield* bind(file, "large", title, "fontSize");

      for (const merged of [meet(file, style, size), meet(file, size, style)]) {
        assert.isTrue(isDesign(merged));
        assert.equal(layerOf(merged, title).typographyToken, body);
        assert.isUndefined(layerOf(merged, title).tokenBindings);
        assert.equal(layerOf(merged, title).fontSize, 14);
      }
    }),
  );

  for (const [property, kind] of [
    ["radius", "radius"],
    ["width", "container"],
  ] as const)
    it.effect(`keeps the number variable over a ${kind} token on ${property}`, () =>
      Effect.gen(function* () {
        const id = NumberVariableId.make("size");
        let file = yield* define(start, kind, "typed", 30);
        file = yield* changeNumberVariable(file, { kind: "define", id, name: "size", value: 9 });

        const number = yield* changeNumberVariable(file, {
          kind: "bind",
          id,
          layerId: box,
          property,
        });

        const typed = yield* bind(file, "typed", box, property);

        for (const merged of [meet(file, number, typed), meet(file, typed, number)]) {
          assert.isTrue(isDesign(merged));
          assert.deepEqual(layerOf(merged, box).numberBindings, { [property]: id });
          assert.isUndefined(layerOf(merged, box).tokenBindings);
          assert.equal(layerOf(merged, box)[property], 9);
        }
      }),
    );
});

describe("token definitions", () => {
  it.effect("breaks an alias cycle that two people make at once", () =>
    Effect.gen(function* () {
      let file = yield* define(start, "radius", "a", 4);
      file = yield* define(file, "radius", "b", 8);

      const merged = meet(file, yield* alias(file, "a", "b"), yield* alias(file, "b", "a"));

      assert.isTrue(isDesign(merged));
      assert.deepEqual(
        merged.themeTokens?.map((token) => [token.name, token.alias ?? null]),
        [
          ["a", ThemeTokenId.make("b")],
          ["b", null],
        ],
      );
      assert.deepEqual(new Set(merged.themeTokens?.map((token) => token.value)).size, 1);
    }),
  );

  it.effect("forgets a mode's values when the mode is deleted", () =>
    Effect.gen(function* () {
      const name = "gap";
      let file = yield* withNight;
      file = yield* define(file, "spacing", name, 8);
      file = yield* changeThemeToken(file, {
        kind: "edit",
        id: ThemeTokenId.make(name),
        name,
        value: 20,
        modeId: night,
      });
      file = yield* changeTheme(file, { kind: "delete", id: night });

      assert.deepEqual(file.themeTokens, [
        { id: ThemeTokenId.make(name), kind: "spacing", name, value: 8 },
      ]);
      assert.isTrue(isDesign(file));
    }),
  );

  it.effect("converts a number variable with the edits of the same form", () =>
    Effect.gen(function* () {
      const id = NumberVariableId.make("pad");
      const follower = NumberVariableId.make("inset");
      let file = yield* withNight;
      file = yield* changeNumberVariable(file, { kind: "define", id, name: "Pad", value: 8 });
      file = yield* changeNumberVariable(file, {
        kind: "edit",
        id,
        name: "Pad",
        value: 20,
        modeId: night,
      });
      file = yield* changeNumberVariable(file, {
        kind: "define",
        id: follower,
        name: "Inset",
        value: 1,
      });
      file = yield* changeNumberVariable(file, {
        kind: "alias",
        id: follower,
        name: "Inset",
        target: id,
      });
      file = yield* changeNumberVariable(file, {
        kind: "bind",
        id,
        layerId: box,
        property: "radius",
      });

      const plain = yield* convertNumberVariableKind(file, id, "radius");
      assert.deepEqual(plain.themeTokens, [
        {
          id: ThemeTokenId.make("pad"),
          kind: "radius",
          name: "Pad",
          value: 8,
          overrides: [{ modeId: night, value: 20 }],
        },
      ]);

      const edited = yield* convertNumberVariableKind(file, id, "radius", {
        name: "Card inset",
        edit: { value: 40, modeId: night },
      });

      assert.deepEqual(edited.themeTokens, [
        {
          id: ThemeTokenId.make("pad"),
          kind: "radius",
          name: "Card inset",
          value: 8,
          overrides: [{ modeId: night, value: 40 }],
        },
      ]);

      const base = yield* convertNumberVariableKind(file, id, "radius", { edit: { value: 12 } });
      assert.equal(layerOf(base, box).radius, 12);
      assert.deepEqual(layerOf(base, box).tokenBindings, { radius: ThemeTokenId.make("pad") });

      assert.deepEqual(base.numberVariables, [
        { id: follower, name: "Inset", value: 12, overrides: [{ modeId: night, value: 20 }] },
      ]);
      assert.isTrue(isDesign(base));
    }),
  );
});

describe("one property has one source", () => {
  it.effect("a type style replaces the font tokens of a text layer", () =>
    Effect.gen(function* () {
      const body = TypographyTokenId.make("body");
      let file = yield* define(start, "fontSize", "large", 40);
      file = yield* bind(file, "large", title, "fontSize");
      file = yield* changeTypographyToken(file, {
        kind: "define",
        id: body,
        name: "Body",
        value: { fontSize: 14, typography: typographyOf(layerOf(file, title)) },
      });
      file = yield* changeTypographyToken(file, { kind: "bind", id: body, layerId: title });
      assert.isUndefined(layerOf(file, title).tokenBindings);
      assert.equal(layerOf(file, title).fontSize, 14);
      assert.isTrue(isDesign(file));
    }),
  );

  it.effect("a typed token replaces the number variable of its property only", () =>
    Effect.gen(function* () {
      const id = NumberVariableId.make("size");
      let file = yield* define(start, "radius", "round", 18);
      file = yield* changeNumberVariable(file, { kind: "define", id, name: "size", value: 60 });

      for (const property of ["radius", "width"] as const)
        file = yield* changeNumberVariable(file, { kind: "bind", id, layerId: box, property });
      file = yield* bind(file, "round", box, "radius");
      assert.deepEqual(layerOf(file, box).numberBindings, { width: id });
      assert.deepEqual(layerOf(file, box).tokenBindings, { radius: ThemeTokenId.make("round") });
      assert.isTrue(isDesign(file));
    }),
  );

  it.effect("a layer keeps the width of its token when its group is resized", () =>
    Effect.gen(function* () {
      let file = yield* define(start, "container", "narrow", 60);
      file = yield* bind(file, "narrow", box, "width");

      const group = newLayer(LayerId.make("group"), "Frame", {
        x: 0,
        y: 0,
        width: 200,
        height: 100,
      });

      const inside = [
        { ...layerOf(file, box), parent: group.id },
        { ...layerOf(file, title), parent: group.id },
      ];

      const layers = updateLayers([{ ...group, group: true }, ...inside], (layer) =>
        layer.id === group.id ? { ...layer, width: 400 } : layer,
      );

      assert.deepEqual(
        layers.map((layer) => layer.width),
        [400, 60, 400],
      );
    }),
  );
});
