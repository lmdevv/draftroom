import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  changePage,
  commit,
  copyLayers,
  decodeLayers,
  encodeLayers,
  fromSheet,
  layerClipboardMarker,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  readSheet,
  withSheet,
  writeDesign,
  writeSheet,
  type LayoutGuide,
  type Sheet,
} from "./index.ts";

const box = { x: 24, y: 32, width: 360, height: 640 };

const frame = newLayer(LayerId.make("deck"), "Frame", box);

const sheet: Sheet = { version: 1, name: "Deck", layers: [frame] };

const grid: LayoutGuide = { kind: "grid", size: 1, visible: true, color: "#ff3366", opacity: 0.15 };

const columns: LayoutGuide = {
  kind: "columns",
  count: 64,
  gap: 12.5,
  margin: 32.25,
  visible: false,
  color: "#ABCDEF",
  opacity: 1,
};

const rows: LayoutGuide = { ...columns, kind: "rows", count: 1, margin: 0, gap: 0, opacity: 0 };

const expectSchemaFailure = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(effect);
    assert.isTrue(Schema.isSchemaError(error));
  });

it.effect("legacy frames round-trip without a guides field", () =>
  Effect.gen(function* () {
    const saved = yield* writeSheet(sheet);
    assert.isFalse(saved.includes("layoutGuides"));
    assert.deepEqual(yield* readSheet(saved), sheet);
    const migrated = yield* readDesign(saved);
    assert.deepEqual(migrated, fromSheet(sheet));
    assert.deepEqual(yield* readDesign(yield* writeDesign(migrated)), migrated);
    assert.deepEqual(yield* decodeLayers(yield* encodeLayers(sheet.layers)), sheet.layers);
  }),
);

it.effect("frame guides survive save, migration, clipboard and duplication", () =>
  Effect.gen(function* () {
    const outer = { ...frame, layoutGuides: [columns, rows] };
    const inner = { ...frame, id: LayerId.make("inner"), parent: outer.id, layoutGuides: [grid] };
    const layers = [outer, inner];
    const original = { ...sheet, layers };
    const saved = yield* writeSheet(original);
    assert.deepEqual(yield* readSheet(saved), original);
    const migrated = yield* readDesign(saved);
    assert.deepEqual(migrated, fromSheet(original));
    const second = changePage(migrated, { kind: "add", id: PageId.make("second"), name: "Specs" });

    const design = withSheet(second, {
      ...sheet,
      layers: [{ ...frame, id: LayerId.make("specs"), layoutGuides: [] }],
    });

    assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
    assert.deepEqual(yield* decodeLayers(yield* encodeLayers(layers)), layers);
    let index = 0;

    const copies = copyLayers(
      layers,
      () => LayerId.make("copy-" + String(++index)),
      () => ({ parent: null, x: 0, y: 0, pins: null }),
    );

    assert.deepEqual(
      copies.layers.map((layer) => layer.layoutGuides),
      [outer.layoutGuides, inner.layoutGuides],
    );
  }),
);

it.effect("only frames can carry guides, even when the list is empty", () =>
  Effect.gen(function* () {
    for (const kind of ["Rectangle", "Ellipse", "Text"] as const) {
      const layer = newLayer(LayerId.make("item"), kind, box);

      for (const layoutGuides of [[], [grid]]) {
        const item = { ...layer, layoutGuides };
        yield* expectSchemaFailure(commit(sheet, { kind: "add", layers: [item] }));
        yield* expectSchemaFailure(
          commit(
            { ...sheet, layers: [layer] },
            { kind: "change", edits: new Map([[layer.id, { layoutGuides }]]) },
          ),
        );
        yield* expectSchemaFailure(readDesign(JSON.stringify({ ...sheet, layers: [item] })));
        yield* expectSchemaFailure(encodeLayers([item]));
      }
    }
  }),
);

it.effect("files and clipboard reject incomplete or mixed guide shapes", () =>
  Effect.gen(function* () {
    const malformed = [
      null,
      {},
      [null],
      [{ kind: "grid", size: 8 }],
      [{ ...grid, kind: "diagonal" }],
      [{ ...grid, count: 4 }],
      [{ ...columns, size: 8 }],
      [{ ...columns, kind: "grid" }],
      [{ ...grid, visible: 0 }],
      [{ ...columns, count: "4" }],
      [{ ...rows, gap: undefined }],
      [{ ...grid, color: "red" }],
      [{ ...columns, count: 65 }],
      [{ ...rows, opacity: -1 }],
    ];

    for (const layoutGuides of malformed) {
      const layers = [{ ...frame, layoutGuides }];
      yield* expectSchemaFailure(readDesign(JSON.stringify({ ...sheet, layers })));
      yield* expectSchemaFailure(
        decodeLayers(layerClipboardMarker + "1\n" + JSON.stringify(layers)),
      );
    }
  }),
);

const edit = (doc: Sheet, layoutGuides: readonly LayoutGuide[]) =>
  commit(doc, { kind: "change", edits: new Map([[frame.id, { layoutGuides }]]) });

it.effect("guide changes validate geometry and paint before committing", () =>
  Effect.gen(function* () {
    const attached = yield* edit(sheet, [grid, columns]);
    assert.deepEqual(attached.layers[0]?.layoutGuides, [grid, columns]);
    assert.deepEqual((yield* edit(attached, [])).layers[0]?.layoutGuides, []);

    const invalid: readonly LayoutGuide[] = [
      { ...grid, size: 0.5 },
      { ...grid, size: Infinity },
      { ...grid, color: "#123" },
      { ...grid, opacity: 1.1 },
      { ...columns, count: 0 },
      { ...columns, count: 65 },
      { ...columns, count: 2.5 },
      { ...rows, margin: -1 },
      { ...columns, gap: -1 },
      { ...rows, margin: NaN },
    ];

    for (const guide of invalid) yield* expectSchemaFailure(edit(sheet, [guide]));
  }),
);
