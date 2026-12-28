import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  commit,
  copyLayers,
  decodeLayers,
  encodeLayers,
  encodeStyles,
  fromSheet,
  layerClipboardMarker,
  LayerId,
  newLayer,
  pasteStyles,
  readDesign,
  readSheet,
  writeDesign,
  writeSheet,
  type Layer,
  type Sheet,
  drawnLayer,
  svgGroupIds,
} from "./index.ts";

type Shadow = NonNullable<Layer["shadows"]>[number];

const box = { x: 12, y: 24, width: 180, height: 96 };

const drop: Shadow = {
  inset: false,
  visible: true,
  x: 0,
  y: 8.5,
  blur: 16,
  spread: -2.5,
  color: "#112233",
  opacity: 0.35,
};

const stack = [
  drop,
  { ...drop, inset: true, x: -3, color: "#ABCDEF" },
  { ...drop, visible: false },
];

const make = (id: string, kind: Layer["kind"], patch: Partial<Layer> = {}): Layer => ({
  ...newLayer(LayerId.make(id), kind, box),
  ...patch,
});

const sheetOf = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Shadows", layers });

it.effect("keeps shadow order and hidden settings in documents, copies and the clipboard", () =>
  Effect.gen(function* () {
    const frame = make("frame", "Frame", { shadows: stack });
    const rect = make("tile", "Rectangle", { parent: frame.id });
    const sheet = sheetOf([frame, rect]);
    const design = fromSheet(sheet);
    assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
    assert.deepEqual(yield* readDesign(yield* writeSheet(sheet)), design);
    const layers = yield* decodeLayers(yield* encodeLayers(sheet.layers));
    assert.deepEqual(layers, sheet.layers);
    let index = 0;

    const copies = copyLayers(
      layers,
      () => LayerId.make("copy-" + String(++index)),
      () => ({ parent: null, x: 0, y: 0, pins: null }),
    );

    assert.deepEqual(
      copies.layers.map((layer) => layer.shadows),
      [stack, undefined],
    );
  }),
);

it.effect("decodes legacy documents without inserting an empty stack", () =>
  Effect.gen(function* () {
    const original = sheetOf([make("plain", "Text")]);
    const saved = yield* writeSheet(original);
    assert.isFalse(saved.includes("shadows"));
    assert.deepEqual(yield* readSheet(saved), original);
  }),
);

it.effect("keeps the shadows of a group that is no SVG without drawing them", () =>
  Effect.gen(function* () {
    const group = make("group", "Frame", { group: true });
    const shaded = { ...group, shadows: stack };

    const edited = yield* commit(sheetOf([group]), {
      kind: "change",
      edits: new Map([[group.id, { shadows: stack }]]),
    });

    assert.deepStrictEqual(edited.layers, [shaded]);
    const read = yield* readSheet(JSON.stringify(edited));
    assert.deepStrictEqual(read.layers, [shaded]);
    assert.isUndefined(drawnLayer(shaded, svgGroupIds(read.layers)).shadows);
  }),
);

it.effect("rejects malformed shadow settings without dropping individual entries", () =>
  Effect.gen(function* () {
    const rect = make("tile", "Rectangle");

    for (const patch of [
      { blur: -0.1 },
      { x: Infinity },
      { y: "3" },
      { spread: null },
      { color: "#fff" },
      { opacity: 1.01 },
      { visible: 1 },
      { inset: "false" },
    ]) {
      const data = JSON.stringify({
        ...sheetOf([]),
        layers: [{ ...rect, shadows: [drop, { ...drop, ...patch }] }],
      });

      assert.isTrue(Schema.isSchemaError(yield* Effect.flip(readSheet(data))));
    }

    const invalid = encodeStyles({ ...rect, shadows: [{ ...drop, spread: NaN }] });
    assert.isTrue(Schema.isSchemaError(yield* Effect.flip(invalid)));
    const extra = JSON.stringify([{ ...rect, shadows: [{ ...drop, extra: true }] }]);
    assert.isTrue(
      Schema.isSchemaError(yield* Effect.flip(decodeLayers(layerClipboardMarker + "1\n" + extra))),
    );
  }),
);

it.effect("pastes across kinds, skips groups and clears shadows with legacy styles", () =>
  Effect.gen(function* () {
    const targets = sheetOf([
      make("text", "Text"),
      make("oval", "Ellipse"),
      make("group", "Frame", { group: true }),
    ]);

    const all = new Set(targets.layers.map((layer) => layer.id));
    const style = yield* encodeStyles(make("card", "Rectangle", { shadows: stack }));
    const next = yield* pasteStyles(targets, all, style);
    assert.deepEqual(
      next.layers.map((layer) => layer.shadows),
      [stack, stack, undefined],
    );
    assert.strictEqual(yield* pasteStyles(next, all, style), next);
    const plain = yield* encodeStyles(make("plain", "Frame"));
    assert.isFalse(plain.includes("shadows"));
    const cleared = yield* pasteStyles(next, all, plain);

    for (const layer of cleared.layers) assert.isFalse("shadows" in layer);
  }),
);
