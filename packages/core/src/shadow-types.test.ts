import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  applyPatch,
  blurFilter,
  boxShadowCss,
  ClientId,
  designToReplica,
  diffReplica,
  dropShadowCss,
  encodeStyles,
  fromSheet,
  layerFilterCss,
  LayerId,
  newLayer,
  newShadow,
  OperationSeq,
  parseCssColor,
  parseShadowCss,
  pasteStyles,
  readDesign,
  readSheet,
  replicaToDesign,
  splitDropShadows,
  withSheet,
  writeDesign,
  type Layer,
  type Shadow,
  type Sheet,
} from "./index.ts";

const box = { x: 12, y: 24, width: 180, height: 96 };

const outer: Shadow = { ...newShadow, x: 4, y: 6, blur: 8, spread: 10 };

const inner: Shadow = { ...newShadow, inset: true, x: 1 };

const dropped: Layer = {
  ...newLayer(LayerId.make("label"), "Text", box),
  shadows: [outer, inner, { ...outer, visible: false }],
  shadowType: "drop",
};

const sheetOf = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Shadows", layers });

it("paints outer shadows through the filter and inner ones through the box", () => {
  assert.strictEqual(dropShadowCss(dropped), "drop-shadow(rgba(0, 0, 0, 0.2) 4px 6px 8px)");
  assert.strictEqual(boxShadowCss(dropped), "rgba(0, 0, 0, 0.2) 1px 2px 3px 0px inset");
  assert.isUndefined(dropShadowCss({ shadows: [outer] }));
  assert.include(boxShadowCss({ shadows: [outer] }), "8px 10px");
});

it("applies drop shadows before the layer's other filters", () => {
  const css = layerFilterCss({ ...dropped, filters: [blurFilter(5), blurFilter(9, "backdrop")] });
  assert.strictEqual(css, "drop-shadow(rgba(0, 0, 0, 0.2) 4px 6px 8px) blur(5px)");
});

it.effect("keeps the shadow type and unused spread in documents and copied styles", () =>
  Effect.gen(function* () {
    const design = fromSheet(sheetOf([dropped]));
    assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
    const target = sheetOf([newLayer(LayerId.make("tile"), "Rectangle", box)]);
    const all = new Set(target.layers.map((layer) => layer.id));
    const pasted = yield* pasteStyles(target, all, yield* encodeStyles(dropped));
    assert.strictEqual(pasted.layers[0]?.shadowType, "drop");
    assert.strictEqual(pasted.layers[0]?.shadows?.[0]?.spread, 10);
  }),
);

it.effect("keeps a shadow type on groups and rejects unknown types", () =>
  Effect.gen(function* () {
    const group: Layer = { ...newLayer(LayerId.make("group"), "Frame", box), group: true };

    const kept = yield* readSheet(JSON.stringify(sheetOf([{ ...group, shadowType: "drop" }])));
    assert.strictEqual(kept.layers[0]?.shadowType, "drop");
    const glowing = { ...sheetOf([]), layers: [{ ...dropped, shadowType: "glow" }] };
    const unknown = yield* Effect.flip(readSheet(JSON.stringify(glowing)));
    assert.isTrue(Schema.isSchemaError(unknown));
  }),
);

it("merges a shadow type with a shadow edited by someone else", () => {
  const plain: Layer = { ...newLayer(LayerId.make("tile"), "Rectangle", box), shadows: [outer] };
  const file = fromSheet(sheetOf([plain]));
  const base = designToReplica(file);

  const change = (patch: Partial<Layer>, client: string) =>
    diffReplica(base, withSheet(file, sheetOf([{ ...plain, ...patch }])), {
      clientId: ClientId.make(client),
      seq: OperationSeq.make(1),
    });

  const merged = [
    change({ shadowType: "drop" }, "ada"),
    change({ shadows: [inner] }, "ben"),
  ].reduce((replica, patch) => applyPatch(replica, patch), base);

  const [layer] = activePage(replicaToDesign(merged)).layers;
  assert.strictEqual(layer?.shadowType, "drop");
  assert.deepEqual(layer?.shadows, [inner]);
});

const offset = Schema.Int.check(Schema.isBetween({ minimum: -500, maximum: 500 }));

const radius = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }));

it.prop(
  "reads back every shadow list it writes",
  [
    Schema.Array(
      Schema.Struct({ x: offset, y: offset, blur: radius, spread: offset, inset: Schema.Boolean }),
    ).check(Schema.isMaxLength(5)),
  ],
  ([entries]) => {
    const shadows = entries.map((entry): Shadow => ({ ...newShadow, ...entry }));
    assert.deepEqual(parseShadowCss(boxShadowCss({ shadows }) ?? "none", parseCssColor), shadows);
    const layer = { shadows, shadowType: "drop" } as const;
    const { shadows: css, rest } = splitDropShadows(dropShadowCss(layer) ?? "");
    assert.strictEqual(rest, "");
    assert.deepEqual(
      parseShadowCss(css, parseCssColor),
      shadows
        .filter((shadow) => !shadow.inset)
        .map((shadow) => Object.assign({}, shadow, { spread: 0 })),
    );
  },
);

it("reads CSS shadows with colors in either position and rejects other units", () => {
  const expected: Shadow = { ...newShadow, x: 0, y: 2, blur: 4, opacity: 1 };
  assert.deepEqual(parseShadowCss("0 2px 4px #000", parseCssColor), [expected]);
  assert.deepEqual(parseShadowCss("#000 0 2px 4px 0", parseCssColor), [expected]);

  for (const css of [
    "1em 2px #000",
    "2px #000",
    "0 0 -1px #000",
    "0 0 #000 #111",
    "0 0 1px 1px 1px",
  ])
    assert.isUndefined(parseShadowCss(css, parseCssColor), css);
});

it("leaves a shadow behind other filters in place", () => {
  const css = "drop-shadow(rgb(0, 0, 0) 1px 2px 3px) blur(2px) drop-shadow(#000 1px 1px)";
  assert.deepEqual(splitDropShadows(css), {
    shadows: "rgb(0, 0, 0) 1px 2px 3px",
    rest: "blur(2px) drop-shadow(#000 1px 1px)",
  });
});
