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
  type Typography,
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

it.effect("preserves stack settings, rejects invalid frames and keeps prior freeform files", () =>
  Effect.gen(function* () {
    const layout = {
      direction: "row",
      gap: 8,
      padding: 4,
      align: "center",
      justify: "space-between",
    } as const;

    const updated = { ...doc, layers: [{ ...frame, layout, overflow: "visible" as const }, text] };
    assert.deepEqual(yield* readSheet(JSON.stringify(doc)), doc);
    assert.deepEqual(yield* readSheet(yield* writeSheet(updated)), updated);

    for (const layers of [
      [{ ...frame, layout: { ...layout, gap: -1 } }],
      [frame, { ...text, layout }],
      [{ ...frame, overflow: "unknown" }],
    ]) {
      assert.isTrue(yield* Effect.isFailure(readSheet(JSON.stringify({ ...doc, layers }))));
    }
  }),
);

it.effect(
  "reorders a frame with its children and refuses to move it before another parent's child",
  () =>
    Effect.gen(function* () {
      const group = { ...frame, id: LayerId.make("card"), parent: frame.id };
      const label = { ...text, id: LayerId.make("caption"), parent: group.id };
      const sheet = { ...doc, layers: [frame, text, group, label] };
      const reordered = yield* commit(sheet, { kind: "insert", id: group.id, before: text.id });
      assert.deepEqual(reordered.layers, [frame, group, label, text]);
      assert.deepEqual(
        yield* commit(reordered, { kind: "insert", id: group.id, before: null }),
        sheet,
      );
      assert.deepEqual(
        yield* commit(sheet, { kind: "insert", id: text.id, before: label.id }),
        sheet,
      );
    }),
);

it.effect("applies nested pinning once and restores saved constraints", () =>
  Effect.gen(function* () {
    const container = { ...frame, id: LayerId.make("container"), width: 500, height: 180 };

    const inner = {
      ...frame,
      parent: container.id,
      pins: { horizontal: "stretch", vertical: "center" } as const,
    };

    const child = { ...text, pins: { horizontal: "end", vertical: "start" } as const };
    const source = { ...doc, layers: [container, inner, child] };
    const decoded = yield* readSheet(JSON.stringify(source));

    const result = yield* commit(decoded, {
      kind: "change",
      edits: new Map([[container.id, { width: 580, height: 221 }]]),
    });

    assert.deepEqual(result.layers, [
      { ...container, width: 580, height: 221 },
      { ...inner, width: 380, y: 40.5 },
      { ...child, x: 85 },
    ]);
    assert.deepEqual(yield* readSheet(yield* writeSheet(result)), result);
    assert.deepEqual(
      yield* commit(result, {
        kind: "change",
        edits: new Map([[container.id, { width: 500, height: 180 }]]),
      }),
      source,
    );
  }),
);

it.effect("rejects pins without a frame and malformed pin modes", () =>
  Effect.gen(function* () {
    const pins = { horizontal: "start", vertical: "stretch" };
    assert.isTrue(
      yield* Effect.isFailure(readSheet(JSON.stringify({ ...doc, layers: [{ ...frame, pins }] }))),
    );
    assert.isTrue(
      yield* Effect.isFailure(
        readSheet(
          JSON.stringify({
            ...doc,
            layers: [frame, { ...text, pins: { ...pins, horizontal: "oops" } }],
          }),
        ),
      ),
    );
  }),
);

it.effect("moves a subtree without cycles or orphaning descendants", () =>
  Effect.gen(function* () {
    const target = {
      ...frame,
      id: LayerId.make("target"),
      layout: { direction: "row", padding: 0, gap: 0, align: "start", justify: "start" } as const,
    };

    const sheet = { ...doc, layers: [frame, text, target] };

    const move = {
      kind: "reparent",
      id: frame.id,
      parent: target.id,
      x: 7,
      y: 21,
      rotation: -30,
    } as const;

    const moved = yield* commit(sheet, move);
    assert.deepEqual(
      moved.layers.map((layer) => layer.id),
      [target.id, frame.id, text.id],
    );
    assert.deepEqual(moved.layers[1]?.pins, { horizontal: "start", vertical: "start" });
    assert.deepEqual(apply(moved, { ...move, id: target.id, parent: frame.id }), moved);
    assert.deepEqual(apply(moved, { ...move, parent: text.id }), moved);
    assert.deepEqual(apply(moved, { ...move, parent: frame.id }), moved);
    const lifted = yield* commit(moved, { ...move, parent: null });
    assert.isNull(lifted.layers[1]?.parent);
    assert.isNull(lifted.layers[1].pins);
    assert.deepEqual(yield* readSheet(yield* writeSheet(lifted)), lifted);
  }),
);

it.effect("round trips responsive dimensions and rejects contradictory sizing rules", () =>
  Effect.gen(function* () {
    const widthSizing = { mode: "fill", min: 30, max: 80 } as const;
    const responsive = { ...doc, layers: [frame, { ...text, widthSizing }] };
    assert.deepEqual(yield* readSheet(yield* writeSheet(responsive)), responsive);

    for (const limits of [{ min: 81 }, { max: 0 }, { mode: "unknown" }]) {
      const invalid = { ...text, widthSizing: { ...widthSizing, ...limits } };
      assert.isTrue(
        yield* Effect.isFailure(readSheet(JSON.stringify({ ...doc, layers: [frame, invalid] }))),
      );
    }
  }),
);

it.effect("keeps text layout through JSON and rejects malformed typography", () =>
  Effect.gen(function* () {
    const typography: Typography = {
      family: "serif",
      weight: 600,
      lineHeight: "135%",
      letterSpacing: "-0.75px",
      align: "center",
      transform: "capitalize",
      decoration: "underline",
      overflow: "clamp",
      lines: 2,
    };

    const styled = { ...doc, layers: [frame, { ...text, typography }] };
    assert.deepEqual(yield* readSheet(yield* writeSheet(styled)), styled);

    for (const patch of [
      { weight: 0 },
      { lineHeight: "0px" },
      { lines: 1.5 },
      { letterSpacing: "calc(1px)" },
      { lineHeight: "1em" },
      { letterSpacing: "1.5.3%" },
      { align: "middle" },
      { family: "unknown" },
      { overflow: "erase" },
    ]) {
      const invalid = { ...text, typography: { ...typography, ...patch } };
      assert.isTrue(
        yield* Effect.isFailure(readSheet(JSON.stringify({ ...doc, layers: [frame, invalid] }))),
      );
    }

    assert.isTrue(
      yield* Effect.isFailure(
        readSheet(JSON.stringify({ ...doc, layers: [{ ...frame, typography }] })),
      ),
    );
  }),
);

it.effect(
  "wraps measured siblings without losing nested branches or changing the surrounding order",
  () =>
    Effect.gen(function* () {
      const child = { ...frame, id: LayerId.make("nested"), parent: frame.id };
      const leaf = { ...text, id: LayerId.make("leaf"), parent: child.id };
      const next = { ...text, id: LayerId.make("next") };
      const sheet = { ...doc, layers: [frame, text, child, leaf, next] };

      const wrapper = {
        ...frame,
        id: LayerId.make("wrapper"),
        parent: frame.id,
        fillEnabled: false,
      };

      const command = {
        kind: "wrap",
        frame: wrapper,
        members: new Map([
          [child.id, { x: 60, y: 10 }],
          [text.id, { x: 0, y: 0 }],
        ]),
      } as const;

      const wrapped = yield* commit(sheet, command);
      assert.deepEqual(wrapped.layers, [
        frame,
        wrapper,
        { ...text, x: 0, y: 0, parent: wrapper.id },
        { ...child, x: 60, y: 10, parent: wrapper.id },
        leaf,
        next,
      ]);
      assert.deepEqual(yield* readSheet(yield* writeSheet(wrapped)), wrapped);
      assert.deepEqual(apply(sheet, { ...command, frame: { ...wrapper, id: leaf.id } }), sheet);
      assert.deepEqual(apply(sheet, { ...command, frame: { ...wrapper, parent: null } }), sheet);
      assert.deepEqual(
        apply(sheet, {
          ...command,
          members: new Map([
            [text.id, { x: 0, y: 0 }],
            [leaf.id, { x: 5, y: 5 }],
          ]),
        }),
        sheet,
      );
      const locked = { ...sheet, layers: [{ ...frame, locked: true }, text, child, leaf, next] };
      assert.deepEqual(apply(locked, command), locked);
    }),
);

it.effect("reads earlier documents with no border and round trips solid borders", () =>
  Effect.gen(function* () {
    const previous = yield* readSheet(yield* writeSheet(doc));
    assert.strictEqual(previous.layers[0]?.border, undefined);

    const next = yield* commit(previous, {
      kind: "change",
      edits: new Map([[frame.id, { border: { width: 3, color: "#184f45" } }]]),
    });

    assert.deepEqual(yield* readSheet(yield* writeSheet(next)), next);

    const invalid = yield* Effect.isFailure(
      commit(next, {
        kind: "change",
        edits: new Map([[frame.id, { border: { width: -1, color: "#184f45" } }]]),
      }),
    );

    assert.isTrue(invalid);
  }),
);

it.effect("a filled axis follows the container without also applying the stored pin", () =>
  Effect.gen(function* () {
    const child = {
      ...text,
      x: 0,
      widthSizing: { mode: "fill", min: null, max: null } as const,
      pins: { horizontal: "end", vertical: "stretch" } as const,
    };

    const source = { ...doc, layers: [frame, child] };

    const changed = yield* commit(source, {
      kind: "change",
      edits: new Map([[frame.id, { width: 390, height: 124 }]]),
    });

    assert.deepEqual(changed.layers[1], { ...child, height: 60 });
  }),
);
