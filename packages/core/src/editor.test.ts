import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  apply,
  commit,
  LayerId,
  readSheet,
  newLayer,
  toWorld,
  writeSheet,
  zoomAt,
  type Sheet,
} from "./index.ts";

const frame = newLayer(LayerId.make("frame"), "Frame", { x: 100, y: 20, width: 300, height: 100 });

const text = newLayer(
  LayerId.make("title"),
  "Text",
  { x: 5, y: 10, width: 180, height: 36 },
  frame.id,
);

const doc: Sheet = { version: 1, name: "Print", layers: [frame, text] };

it("keeps the pointer over the same world point when zooming", () => {
  const cursor = { x: 300, y: 160 };
  const camera = { x: 100, y: 60, zoom: 2 };
  assert.deepEqual(toWorld(zoomAt(camera, cursor, 3), cursor), { x: 100, y: 50 });
});

it("removes the entire selected subtree", () => {
  assert.deepEqual(apply(doc, { kind: "remove", ids: new Set([frame.id]) }).layers, []);
  assert.strictEqual(doc.layers.length, 2);
});

it.effect("preserves parent links through a save and reload", () =>
  Effect.gen(function* () {
    const encoded = yield* writeSheet(doc);
    assert.deepEqual(yield* readSheet(encoded), doc);
  }),
);

it.effect("rejects duplicate IDs, orphan children and invalid sizes", () =>
  Effect.gen(function* () {
    assert.isTrue(yield* Effect.isFailure(commit(doc, { kind: "add", layers: [frame] })));
    assert.isTrue(yield* Effect.isFailure(readSheet(JSON.stringify({ ...doc, layers: [text] }))));
    assert.isTrue(
      yield* Effect.isFailure(
        commit(doc, { kind: "change", edits: new Map([[text.id, { width: -1 }]]) }),
      ),
    );
  }),
);

it("clamps repeated zoom changes at both limits", () => {
  const cursor = { x: 11, y: 15 };
  let camera = { x: 10, y: 15, zoom: 1 };

  for (let step = 0; step < 30; step++) camera = zoomAt(camera, cursor, 2);
  assert.strictEqual(camera.zoom, 8);

  for (let step = 0; step < 30; step++) camera = zoomAt(camera, cursor, 0.5);
  assert.strictEqual(camera.zoom, 0.05);
  assert.closeTo(toWorld(camera, cursor).x, 1, 0.00001);
});
