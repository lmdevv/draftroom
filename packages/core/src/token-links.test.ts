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
