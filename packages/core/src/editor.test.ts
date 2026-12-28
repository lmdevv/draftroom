import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  apply,
  commit,
  LayerId,
  movableLayer,
  readSheet,
  newLayer,
  toWorld,
  writeSheet,
  zoomAt,
  type Layer,
  type ReparentPlacement,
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

it.effect("inserts a branch before a sibling, or in front without one", () =>
  Effect.gen(function* () {
    const card = { ...frame, id: LayerId.make("card"), parent: frame.id };
    const label = { ...text, id: LayerId.make("caption"), parent: card.id };
    const add = { kind: "add", layers: [card, label] } as const;
    const next = yield* commit(doc, { ...add, before: text.id });
    assert.deepEqual(next.layers, [frame, card, label, text]);
    assert.deepEqual(yield* readSheet(yield* writeSheet(next)), next);
    const front = apply(doc, add);
    assert.deepEqual(apply(doc, { ...add, before: frame.id }), front);
    assert.deepEqual(apply(doc, { ...add, before: LayerId.make("missing") }), front);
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
  assert.strictEqual(camera.zoom, 256);

  for (let step = 0; step < 30; step++) camera = zoomAt(camera, cursor, 0.5);
  assert.strictEqual(camera.zoom, 0.02);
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

    const wrap = { enabled: true, gap: 14.5, align: "space-evenly" } as const;
    const updated = { ...doc, layers: [{ ...frame, layout, overflow: "visible" as const }, text] };
    const wrapped = { ...doc, layers: [{ ...frame, layout: { ...layout, wrap } }, text] };
    assert.deepEqual(yield* readSheet(yield* writeSheet(wrapped)), wrapped);

    const overlapping = {
      ...doc,
      layers: [{ ...frame, layout: { ...layout, gap: -12.5, wrap: { ...wrap, gap: -6 } } }, text],
    };

    assert.deepEqual(yield* readSheet(yield* writeSheet(overlapping)), overlapping);
    assert.deepEqual(yield* readSheet(JSON.stringify(doc)), doc);
    assert.deepEqual(yield* readSheet(yield* writeSheet(updated)), updated);

    for (const layers of [
      [{ ...frame, layout: { ...layout, gap: -10_001 } }],
      [{ ...frame, layout: { ...layout, padding: -1 } }],
      [{ ...frame, layout: { ...layout, wrap: { ...wrap, gap: -10_001 } } }],
      [{ ...frame, layout: { ...layout, wrap: { ...wrap, align: "unsupported" } } }],
      [{ ...frame, layout: { ...layout, wrap: { ...wrap, enabled: "yes" } } }],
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
    const placement: ReparentPlacement = { x: 7, y: 21, rotation: -30 };

    const move = {
      kind: "reparent",
      parent: target.id,
      placements: new Map([[frame.id, placement]]),
    } as const;

    const moved = yield* commit(sheet, move);
    assert.deepEqual(
      moved.layers.map((layer) => layer.id),
      [target.id, frame.id, text.id],
    );
    assert.isNull(moved.layers[1]?.pins);
    assert.strictEqual(
      apply(moved, {
        kind: "reparent",
        parent: frame.id,
        placements: new Map([[target.id, placement]]),
      }),
      moved,
    );
    assert.strictEqual(apply(moved, { ...move, parent: text.id }), moved);
    assert.strictEqual(apply(moved, { ...move, parent: frame.id }), moved);
    const lifted = yield* commit(moved, { ...move, parent: null });
    assert.isNull(lifted.layers[1]?.parent);
    assert.isNull(lifted.layers[1].pins);
    assert.deepEqual(yield* readSheet(yield* writeSheet(lifted)), lifted);
  }),
);

it.effect("reparents whole branches in paint order, including protected descendants", () =>
  Effect.gen(function* () {
    const target = { ...frame, id: LayerId.make("harbor") };
    const child = { ...text, locked: true };
    const resident = { ...text, id: LayerId.make("resident"), parent: target.id };
    const stamp = { ...frame, id: LayerId.make("stamp") };
    const sheet = { ...doc, layers: [frame, child, stamp, target, resident] };
    const fixed = { mode: "fixed", min: 20, max: 140 } as const;
    const pose = { x: 15, y: 88, rotation: -18 };
    const placed = { ...pose, width: 96, height: 84, widthSizing: fixed, heightSizing: fixed };

    const command = {
      kind: "reparent",
      parent: target.id,
      placements: new Map<LayerId, ReparentPlacement>([
        [stamp.id, { ...pose, x: 120 }],
        [frame.id, placed],
      ]),
    } as const;

    const moved = yield* commit(sheet, command);

    assert.deepEqual(moved.layers, [
      target,
      resident,
      { ...frame, ...placed, parent: target.id, pins: null },
      child,
      { ...stamp, ...pose, x: 120, parent: target.id, pins: null },
    ]);
    assert.strictEqual(apply(sheet, command).layers[3], child);
    assert.deepEqual(yield* readSheet(yield* writeSheet(moved)), moved);
  }),
);

function reparentCommand(parent: LayerId, ...sources: LayerId[]) {
  return {
    kind: "reparent",
    parent,
    placements: new Map(sources.map((id) => [id, { x: 1, y: 2, rotation: 3 }])),
  } as const;
}

it.effect("rejects an invalid source or destination without moving the rest", () =>
  Effect.gen(function* () {
    const nested = { ...frame, id: LayerId.make("nested"), parent: frame.id };
    const leaf = { ...text, parent: nested.id };
    const locked = { ...frame, id: LayerId.make("locked"), locked: true };
    const hidden = { ...frame, id: LayerId.make("hidden"), hidden: true };
    const inLocked = { ...nested, id: LayerId.make("in-locked"), parent: locked.id };
    const inHidden = { ...nested, id: LayerId.make("in-hidden"), parent: hidden.id };
    const target = { ...frame, id: LayerId.make("target") };
    const sibling = { ...frame, id: LayerId.make("sibling") };
    const layers = [frame, nested, leaf, locked, inLocked, hidden, inHidden, sibling, target];
    const sheet = { ...doc, layers };
    const missing = LayerId.make("missing");

    const protectedIds = [missing, locked.id, hidden.id, inLocked.id, inHidden.id];

    const rejected = [
      reparentCommand(target.id),
      reparentCommand(leaf.id, sibling.id),
      reparentCommand(target.id, frame.id, nested.id),
      reparentCommand(target.id, frame.id, leaf.id),
      reparentCommand(frame.id, sibling.id, frame.id),
      reparentCommand(nested.id, sibling.id, frame.id),
      ...protectedIds.map((id) => reparentCommand(target.id, sibling.id, id)),
      ...protectedIds.map((id) => reparentCommand(id, sibling.id)),
    ];

    for (const command of rejected) {
      assert.strictEqual(apply(sheet, command), sheet);
      assert.strictEqual(yield* commit(sheet, command), sheet);
    }

    const byId = new Map(layers.map((layer) => [layer.id, layer]));
    assert.strictEqual(movableLayer(byId, sibling.id, target.id), sibling);
    assert.isUndefined(movableLayer(byId, sibling.id, null));
    assert.isUndefined(movableLayer(byId, frame.id, nested.id));

    for (const id of protectedIds) {
      assert.isUndefined(movableLayer(byId, id, target.id));
      assert.isUndefined(movableLayer(byId, sibling.id, id));
    }
  }),
);

it.effect(
  "stack drops join the flow, keep absolute stack children pinned and clear pins on lift",
  () =>
    Effect.gen(function* () {
      const stack = {
        ...frame,
        layout: { direction: "row", padding: 8, gap: 8, align: "start", justify: "start" } as const,
      };

      const free = { ...frame, id: LayerId.make("free") };
      const pinned = { ...text, pins: { horizontal: "end", vertical: "center" } as const };

      const edgePinned = {
        ...text,
        id: LayerId.make("edge-pinned"),
        parent: free.id,
        pins: { horizontal: "end", vertical: "start" } as const,
      };

      const incoming = { ...frame, id: LayerId.make("incoming") };
      const other = { ...frame, id: LayerId.make("other") };
      const sheet = { ...doc, layers: [stack, pinned, free, edgePinned, incoming, other] };

      const placements = new Map([
        [incoming.id, { x: 50, y: 10, rotation: 0 }],
        [edgePinned.id, { x: 30, y: 10, rotation: 0 }],
        [pinned.id, { x: 10, y: 10, rotation: 0 }],
      ]);

      const move = { kind: "reparent", parent: stack.id, placements } as const;
      const moved = yield* commit(sheet, move);
      assert.strictEqual(apply(moved, move), moved);
      assert.deepEqual(
        moved.layers.map((layer) => layer.id),
        [stack.id, pinned.id, free.id, other.id, edgePinned.id, incoming.id],
      );
      assert.deepEqual(moved.layers[1]?.pins, pinned.pins);
      assert.isNull(moved.layers[4]?.pins);
      assert.isNull(moved.layers[5]?.pins);
      const lifted = yield* commit(moved, { ...move, parent: null });
      assert.deepEqual(
        lifted.layers.map((layer) => layer.id),
        [stack.id, pinned.id, edgePinned.id, incoming.id, free.id, other.id],
      );
      assert.isNull(lifted.layers[1]?.pins);
      assert.isNull(lifted.layers[2]?.pins);
      assert.isNull(lifted.layers[3]?.pins);
      assert.deepEqual(yield* readSheet(yield* writeSheet(lifted)), lifted);
    }),
);

it.effect("reparent with before orders same-parent and cross-parent drops in one command", () =>
  Effect.gen(function* () {
    const stack = {
      ...frame,
      id: LayerId.make("stack"),
      layout: { direction: "row", padding: 8, gap: 8, align: "start", justify: "start" } as const,
    };

    const otherStack = {
      ...stack,
      id: LayerId.make("other-stack"),
      layout: {
        direction: "grid",
        padding: 8,
        gap: 8,
        align: "start",
        justify: "start",
        grid: { columns: "repeat(2, 1fr)", rows: "auto", rowGap: 8, autoFlow: "row" },
      } as const,
    };

    const a = { ...text, id: LayerId.make("a"), parent: stack.id, pins: null };
    const b = { ...text, id: LayerId.make("b"), parent: stack.id, pins: null };

    const abs = {
      ...text,
      id: LayerId.make("abs"),
      parent: stack.id,
      pins: { horizontal: "end", vertical: "start" } as const,
    };

    const loose = { ...text, id: LayerId.make("loose"), parent: null };
    const branch = { ...frame, id: LayerId.make("branch"), parent: null };
    const nested = { ...text, id: LayerId.make("nested"), parent: branch.id };
    const sheet = { ...doc, layers: [stack, a, b, abs, otherStack, loose, branch, nested] };
    const at = { x: 10, y: 20, rotation: 0 };

    // Drop two roots together before b: they keep document order (loose, branch+nested) and join flow.
    const joined = yield* commit(sheet, {
      kind: "reparent",
      parent: stack.id,
      before: b.id,
      placements: new Map([
        [branch.id, at],
        [loose.id, at],
      ]),
    });

    assert.deepEqual(
      joined.layers.filter((layer) => layer.parent === stack.id).map((layer) => layer.id),
      [a.id, loose.id, branch.id, b.id, abs.id],
    );
    assert.isNull(joined.layers.find((layer) => layer.id === loose.id)?.pins);
    assert.isNull(joined.layers.find((layer) => layer.id === branch.id)?.pins);
    assert.strictEqual(joined.layers.find((layer) => layer.id === nested.id)?.parent, branch.id);

    // Reorder an absolute child inside its own stack: it stays absolute and moves in one command.
    const reorderedAbs = yield* commit(joined, {
      kind: "reparent",
      parent: stack.id,
      before: a.id,
      placements: new Map([[abs.id, { x: abs.x, y: abs.y, rotation: abs.rotation }]]),
    });

    assert.deepEqual(
      reorderedAbs.layers.filter((layer) => layer.parent === stack.id).map((layer) => layer.id),
      [abs.id, a.id, loose.id, branch.id, b.id],
    );
    assert.deepEqual(reorderedAbs.layers.find((layer) => layer.id === abs.id)?.pins, abs.pins);

    // No-op same-parent reorder returns the original sheet unchanged.
    assert.strictEqual(
      apply(reorderedAbs, {
        kind: "reparent",
        parent: stack.id,
        before: a.id,
        placements: new Map([[abs.id, { x: abs.x, y: abs.y, rotation: abs.rotation }]]),
      }),
      reorderedAbs,
    );

    // Moving abs and a from stack to grid keeps abs pinned and puts a into grid flow.
    const intoGrid = yield* commit(reorderedAbs, {
      kind: "reparent",
      parent: otherStack.id,
      before: null,
      placements: new Map([
        [abs.id, at],
        [a.id, at],
      ]),
    });

    assert.deepEqual(
      intoGrid.layers.filter((layer) => layer.parent === otherStack.id).map((layer) => layer.id),
      [abs.id, a.id],
    );
    assert.deepEqual(intoGrid.layers.find((layer) => layer.id === abs.id)?.pins, abs.pins);
    assert.isNull(intoGrid.layers.find((layer) => layer.id === a.id)?.pins);

    // If the anchor sibling disappeared, moved layers land last.
    const fallback = yield* commit(intoGrid, {
      kind: "reparent",
      parent: otherStack.id,
      before: LayerId.make("deleted"),
      placements: new Map([[b.id, at]]),
    });

    assert.deepEqual(
      fallback.layers.filter((layer) => layer.parent === otherStack.id).map((layer) => layer.id),
      [abs.id, a.id, b.id],
    );
    assert.isNull(fallback.layers.find((layer) => layer.id === b.id)?.pins);
    assert.deepEqual(yield* readSheet(yield* writeSheet(fallback)), fallback);
  }),
);

it.effect("a placement only supplies geometry, even when given a whole layer", () =>
  Effect.gen(function* () {
    const source = { ...frame, id: LayerId.make("source") };
    const sheet = { ...doc, layers: [source, frame] };
    const placement: Layer = { ...text, locked: true, fill: "#112233", rotation: 25 };

    const move = {
      kind: "reparent",
      parent: frame.id,
      placements: new Map([[source.id, placement]]),
    } as const;

    const result = yield* commit(sheet, move);
    const { x, y, width, height, rotation } = placement;
    assert.deepEqual(result.layers[1], {
      ...source,
      parent: frame.id,
      pins: null,
      x,
      y,
      width,
      height,
      rotation,
    });
    const invalid = { ...move, placements: new Map([[source.id, { ...placement, width: -5 }]]) };
    assert.isTrue(yield* Effect.isFailure(commit(sheet, invalid)));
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
