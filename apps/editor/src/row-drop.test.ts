import { assert, describe, it } from "vitest";
import { ComponentId, LayerId, newLayer, type Layer } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { canMoveToCanvas, LAYER_INDENT, resolveRowDrop } from "./row-drop.ts";

const box = { x: 0, y: 0, width: 100, height: 60 };

const id = (name: string) => LayerId.make(name);

function frame(name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer {
  return { ...newLayer(id(name), "Frame", box, parent), name, ...extra };
}

function rect(name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer {
  return { ...newLayer(id(name), "Rectangle", box, parent), name, ...extra };
}

function sceneOf(layers: readonly Layer[]) {
  return indexScene({ version: 1, name: "Tree", layers });
}

describe("resolveRowDrop", () => {
  const outer = frame("outer");
  const inner = frame("inner", outer.id);
  const child1 = rect("child1", inner.id);
  const child2 = rect("child2", inner.id);
  const sibling = rect("sibling", outer.id);
  const empty = frame("empty");
  const loose = rect("loose");

  const scene = sceneOf([outer, inner, child1, child2, sibling, empty, loose]);
  const none = new Set<LayerId>();

  it("splits ordinary rows into upper gap above and lower gap below, across parents", () => {
    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: child1.id,
        fraction: 0.2,
        x: 10,
      }),
      { parent: inner.id, before: child1.id, depth: 2, indicator: "above" },
    );

    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: child1.id,
        fraction: 0.8,
        x: 10,
      }),
      { parent: inner.id, before: child2.id, depth: 2, indicator: "below" },
    );
  });

  it("resolves open frames with children to gap above (<25%) or first child (>=25%)", () => {
    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: inner.id,
        fraction: 0.2,
        x: 10,
      }),
      { parent: outer.id, before: inner.id, depth: 1, indicator: "above" },
    );

    for (const fraction of [0.25, 0.5, 0.95]) {
      assert.deepEqual(
        resolveRowDrop({
          scene,
          folded: none,
          dragged: new Set([loose.id]),
          target: inner.id,
          fraction,
          x: 10,
        }),
        { parent: inner.id, before: child1.id, depth: 2, indicator: "below" },
      );
    }
  });

  it("uses top quarter, middle half (inside as first child) and bottom quarter on closed and empty frames", () => {
    const closed = new Set([inner.id]);

    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: closed,
        dragged: new Set([loose.id]),
        target: inner.id,
        fraction: 0.1,
        x: 10,
      }),
      { parent: outer.id, before: inner.id, depth: 1, indicator: "above" },
    );

    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: closed,
        dragged: new Set([loose.id]),
        target: inner.id,
        fraction: 0.5,
        x: 10,
      }),
      { parent: inner.id, before: child1.id, depth: 2, indicator: "inside" },
    );

    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: closed,
        dragged: new Set([loose.id]),
        target: inner.id,
        fraction: 0.9,
        x: 10,
      }),
      { parent: outer.id, before: sibling.id, depth: 1, indicator: "below" },
    );

    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: empty.id,
        fraction: 0.5,
        x: 10,
      }),
      { parent: empty.id, before: null, depth: 1, indicator: "inside" },
    );

    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([child1.id]),
        target: empty.id,
        fraction: 0.85,
        x: 10,
      }),
      { parent: null, before: loose.id, depth: 0, indicator: "below" },
    );
  });

  it("uses x relative to the row icon to pick depth on a shared bottom gap", () => {
    // child2 is the last child of inner, and inner has sibling after it (so only depths 2 and 1 share the gap).
    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: child2.id,
        fraction: 0.8,
        x: 0,
      }),
      { parent: inner.id, before: null, depth: 2, indicator: "below" },
    );

    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: child2.id,
        fraction: 0.8,
        x: -1,
      }),
      { parent: outer.id, before: sibling.id, depth: 1, indicator: "below" },
    );

    // Clamps at depth 1 because `sibling` still follows `inner` inside `outer`.
    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: child2.id,
        fraction: 0.8,
        x: -LAYER_INDENT * 3,
      }),
      { parent: outer.id, before: sibling.id, depth: 1, indicator: "below" },
    );

    // Without `sibling`, depths 2, 1 and 0 all share the gap below `child2`.
    const tailScene = sceneOf([outer, inner, child1, child2, empty, loose]);

    assert.deepEqual(
      resolveRowDrop({
        scene: tailScene,
        folded: none,
        dragged: new Set([loose.id]),
        target: child2.id,
        fraction: 0.8,
        x: 2,
      }),
      { parent: inner.id, before: null, depth: 2, indicator: "below" },
    );

    assert.deepEqual(
      resolveRowDrop({
        scene: tailScene,
        folded: none,
        dragged: new Set([loose.id]),
        target: child2.id,
        fraction: 0.8,
        x: -LAYER_INDENT,
      }),
      { parent: outer.id, before: null, depth: 1, indicator: "below" },
    );

    assert.deepEqual(
      resolveRowDrop({
        scene: tailScene,
        folded: none,
        dragged: new Set([loose.id]),
        target: child2.id,
        fraction: 0.8,
        x: -LAYER_INDENT - 1,
      }),
      { parent: null, before: empty.id, depth: 0, indicator: "below" },
    );
  });

  it("rejects no-op drops, cycles, locked/hidden targets, and instance internals", () => {
    // Dropping child1 above child1 or above child2 is a no-op.
    assert.isUndefined(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([child1.id]),
        target: child1.id,
        fraction: 0.2,
        x: 5,
      }),
    );
    assert.isUndefined(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([child1.id]),
        target: child2.id,
        fraction: 0.2,
        x: 5,
      }),
    );

    // Dropping child2 above child1 IS valid.
    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([child2.id]),
        target: child1.id,
        fraction: 0.2,
        x: 5,
      }),
      { parent: inner.id, before: child1.id, depth: 2, indicator: "above" },
    );

    // Dropping outer into inner (its descendant) is rejected.
    assert.isUndefined(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([outer.id]),
        target: inner.id,
        fraction: 0.5,
        x: 5,
      }),
    );

    // Locked frame rejects drops inside it, but allows gaps above it in the unlocked parent.
    const locked = frame("locked", null, { locked: true });
    const inLocked = rect("in-locked", locked.id);
    const hidden = frame("hidden", null, { hidden: true });
    const group = frame("grp", null, { group: true });
    const inst = frame("inst", null, { instanceOf: ComponentId.make("comp-1") });
    const instChild = rect("inst-child", inst.id, { sourceNodeId: id("src-1") });
    const guarded = sceneOf([locked, inLocked, hidden, group, inst, instChild, loose]);

    assert.isUndefined(
      resolveRowDrop({
        scene: guarded,
        folded: none,
        dragged: new Set([loose.id]),
        target: locked.id,
        fraction: 0.5,
        x: 5,
      }),
    );
    assert.deepEqual(
      resolveRowDrop({
        scene: guarded,
        folded: none,
        dragged: new Set([loose.id]),
        target: locked.id,
        fraction: 0.1,
        x: 5,
      }),
      { parent: null, before: locked.id, depth: 0, indicator: "above" },
    );
    assert.isUndefined(
      resolveRowDrop({
        scene: guarded,
        folded: none,
        dragged: new Set([loose.id]),
        target: hidden.id,
        fraction: 0.5,
        x: 5,
      }),
    );

    // Groups still accept drops as containers.
    assert.deepEqual(
      resolveRowDrop({
        scene: guarded,
        folded: none,
        dragged: new Set([loose.id]),
        target: group.id,
        fraction: 0.5,
        x: 5,
      }),
      { parent: group.id, before: null, depth: 1, indicator: "inside" },
    );

    // Instances cannot receive children, so hovering them resolves to gaps around the instance.
    assert.deepEqual(
      resolveRowDrop({
        scene: guarded,
        folded: none,
        dragged: new Set([group.id]),
        target: inst.id,
        fraction: 0.6,
        x: 5,
      }),
      { parent: null, before: loose.id, depth: 0, indicator: "below" },
    );

    // An instance child cannot be dragged out.
    assert.isUndefined(
      resolveRowDrop({
        scene: guarded,
        folded: none,
        dragged: new Set([instChild.id]),
        target: group.id,
        fraction: 0.5,
        x: 5,
      }),
    );

    assert.isTrue(canMoveToCanvas(scene, new Set([child1.id, loose.id])));
    assert.isFalse(canMoveToCanvas(scene, new Set([loose.id])));
    assert.isFalse(canMoveToCanvas(guarded, new Set([instChild.id])));
  });

  it("handles multi-row selections including non-contiguous siblings", () => {
    const a = rect("a", outer.id);
    const b = rect("b", outer.id);
    const c = rect("c", outer.id);
    const multi = sceneOf([outer, a, b, c, loose]);

    // [a, b] dropped before c is a no-op.
    assert.isUndefined(
      resolveRowDrop({
        scene: multi,
        folded: none,
        dragged: new Set([a.id, b.id]),
        target: c.id,
        fraction: 0.2,
        x: 5,
      }),
    );

    // [a, c] dropped before b moves them together before b.
    assert.deepEqual(
      resolveRowDrop({
        scene: multi,
        folded: none,
        dragged: new Set([a.id, c.id]),
        target: b.id,
        fraction: 0.2,
        x: 5,
      }),
      { parent: outer.id, before: b.id, depth: 1, indicator: "above" },
    );
  });
});
