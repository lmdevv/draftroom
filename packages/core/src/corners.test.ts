import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  commit,
  encodeStyles,
  LayerId,
  newLayer,
  pasteStyles,
  readDesign,
  readSheet,
  writeDesign,
  writeSheet,
  type Layer,
  type Sheet,
} from "./index.ts";

const box = { x: 10, y: 20, width: 160, height: 100 };

const corners = { topLeft: 4, topRight: 8, bottomRight: 12.5, bottomLeft: 0 } as const;

const make = (id: string, kind: Layer["kind"], patch: Partial<Layer> = {}): Layer => ({
  ...newLayer(LayerId.make(id), kind, box),
  ...patch,
});

const sheetOf = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Corners", layers });

const setRadius = (doc: Sheet, id: LayerId, radius: Layer["radius"]) =>
  commit(doc, { kind: "change", edits: new Map([[id, { radius }]]) });

const fails = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.flip(effect), (error) => assert.isTrue(Schema.isSchemaError(error)));

it.effect("round-trips independent corners alongside legacy scalar layers", () =>
  Effect.gen(function* () {
    const sheet = sheetOf([
      make("frame", "Frame", { radius: corners }),
      make("rect", "Rectangle", {
        radius: { topLeft: 0, topRight: 16, bottomRight: 6, bottomLeft: 2 },
      }),
      make("legacy", "Frame", { radius: 10 }),
      make("group", "Frame", { group: true, radius: 6 }),
      make("text", "Text", { radius: 5 }),
      make("ellipse", "Ellipse", { radius: 14 }),
    ]);

    const saved = yield* writeSheet(sheet);
    assert.deepEqual(yield* readSheet(saved), sheet);
    const design = yield* readDesign(saved);
    assert.deepEqual(design.pages[0].layers, sheet.layers);
    assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
  }),
);

it.effect(
  "rejects independent corners on invalid kinds and negative values, and keeps those of a group",
  () =>
    Effect.gen(function* () {
      const empty = sheetOf([]);

      const group = make("group", "Frame", { group: true });
      const rounded = yield* setRadius(sheetOf([group]), group.id, corners);
      assert.deepEqual(
        (yield* readDesign(JSON.stringify(rounded))).pages[0].layers,
        rounded.layers,
      );
      assert.deepEqual(rounded.layers[0]?.radius, corners);

      for (const layer of [make("text", "Text"), make("ellipse", "Ellipse")]) {
        const invalid = { ...layer, radius: corners };
        yield* fails(commit(empty, { kind: "add", layers: [invalid] }));
        yield* fails(setRadius(sheetOf([layer]), layer.id, corners));
        yield* fails(readDesign(JSON.stringify(sheetOf([invalid]))));
      }

      const rect = make("rect", "Rectangle");
      const doc = sheetOf([rect]);

      for (const bad of [-1, { ...corners, topLeft: -1 }, { ...corners, bottomRight: Infinity }]) {
        yield* fails(setRadius(doc, rect.id, bad));
      }
    }),
);

it.effect("transfers uniform and independent radii both ways while ellipse ignores radii", () =>
  Effect.gen(function* () {
    const frame = make("frame", "Frame", { fill: "#112233", radius: corners });
    const rect = make("rect", "Rectangle", { fill: "#445566", radius: 12 });
    const ellipse = make("ellipse", "Ellipse", { fill: "#778899", radius: 20 });
    const doc = sheetOf([frame, rect, ellipse]);

    const fromFrame = yield* encodeStyles(frame);
    const toIndependent = yield* pasteStyles(doc, new Set([rect.id, ellipse.id]), fromFrame);
    assert.deepEqual(toIndependent.layers[1]?.radius, corners);
    assert.equal(toIndependent.layers[2]?.fill, "#112233");
    assert.equal(toIndependent.layers[2]?.radius, 20);

    const fromRect = yield* encodeStyles(rect);
    const toUniform = yield* pasteStyles(toIndependent, new Set([frame.id, ellipse.id]), fromRect);
    assert.equal(toUniform.layers[0]?.radius, 12);
    assert.equal(toUniform.layers[2]?.fill, "#445566");
    assert.equal(toUniform.layers[2]?.radius, 20);
  }),
);
