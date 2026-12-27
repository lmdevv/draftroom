import { assert, describe, it } from "vitest";
import {
  apply,
  ComponentId,
  editableRoots,
  LayerId,
  newLayer,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { moveRows } from "./hierarchy.ts";
import {
  canDropIntoContentSlot,
  canMoveToCanvas,
  LAYER_INDENT,
  resolveRowDrop,
} from "./row-drop.ts";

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

function childIds(sheet: Sheet, parent: LayerId | null): readonly LayerId[] {
  return sheet.layers.filter((layer) => layer.parent === parent).map((layer) => layer.id);
}

/** Every layer from the top of the list to the bottom, with folded frames open. */
function listed(sheet: Sheet, parent: LayerId | null = null): readonly LayerId[] {
  return childIds(sheet, parent).flatMap((child) => [child].concat(listed(sheet, child)));
}

describe("moveRows", () => {
  const back = rect("back");
  const board = frame("board");
  const kid = rect("kid", board.id);
  const mid = rect("mid");
  const top = rect("top");
  const sheet: Sheet = { version: 1, name: "Page", layers: [back, board, kid, mid, top] };

  function toCanvas(...rows: readonly Layer[]) {
    const command = moveRows(indexScene(sheet), rows, null);

    return command === null ? sheet : apply(sheet, command);
  }

  it("lifts a row to just above the frame it left and keeps rows already on the canvas in place", () => {
    const lifted = [back.id, board.id, kid.id, mid.id, top.id];
    assert.deepEqual(childIds(toCanvas(kid), null), lifted);
    assert.deepEqual(childIds(toCanvas(back, kid), null), lifted);
    assert.deepEqual(childIds(toCanvas(kid, top), null), lifted);
    assert.strictEqual(toCanvas(back, top), sheet);
  });
});

/** A seeded generator (mulberry32), so a failing drop can be repeated from its seed. */
function randomFrom(seed: number) {
  let state = seed;

  return (limit: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * limit);
  };
}

function randomTree(random: (limit: number) => number): Sheet {
  const layers: Layer[] = [];

  for (let index = 0; index < 14; index += 1) {
    const frames = layers.filter((layer) => layer.kind === "Frame");
    const parent = frames[random(frames.length + 2)]?.id ?? null;
    const name = "layer-" + String(index);
    const extra = random(12) === 0 ? { locked: true } : {};
    layers.push(random(2) === 0 ? frame(name, parent, extra) : rect(name, parent, extra));
  }

  return { version: 1, name: "Random", layers };
}

/** Put the moved layers, in list order, before a sibling that stays, or last. */
function spliced(
  siblings: readonly LayerId[],
  moved: readonly LayerId[],
  before: LayerId | null,
): readonly LayerId[] {
  const from = before === null ? siblings.length : siblings.indexOf(before);
  const next = siblings.slice(from).find((item) => !moved.includes(item));
  const staying = siblings.filter((item) => !moved.includes(item));
  const at = next === undefined ? staying.length : staying.indexOf(next);

  return [...staying.slice(0, at), ...moved, ...staying.slice(at)];
}

it("random row drops keep every layer and the order that the list shows", () => {
  let drops = 0;

  for (let seed = 1; seed <= 60; seed += 1) {
    const random = randomFrom(seed);
    let sheet = randomTree(random);

    for (let step = 0; step < 60; step += 1) {
      const scene = indexScene(sheet);
      const pick = () => sheet.layers[random(sheet.layers.length)]?.id;
      const chosen = new Set([pick(), pick(), pick()].filter((item) => item !== undefined));
      const rows = editableRoots(sheet.layers, chosen);
      const dragged = new Set(rows.map((row) => row.id));
      const target = pick();

      if (target === undefined) throw new Error("Expected a row");

      const drop = resolveRowDrop({
        scene,
        folded: new Set([pick()].filter((item) => item !== undefined)),
        dragged,
        target,
        fraction: random(100) / 100,
        x: random(80) - 60,
      });

      if (drop === undefined) continue;
      const command = moveRows(scene, rows, drop.parent, drop.before);

      if (command === null) throw new Error("Expected the drop to move a row");
      const next = apply(sheet, command);
      const where = `seed ${String(seed)}, step ${String(step)}`;
      const order = listed(sheet);
      const moved = order.filter((item) => dragged.has(item));

      assert.deepEqual(
        childIds(next, drop.parent),
        spliced(childIds(sheet, drop.parent), moved, drop.before),
        where,
      );

      for (const layer of sheet.layers) {
        if (layer.id === drop.parent) continue;

        assert.deepEqual(
          childIds(next, layer.id),
          childIds(sheet, layer.id).filter((item) => !dragged.has(item)),
          where,
        );
      }

      // The walk from the page finds each layer once, so nothing was lost, doubled or cut off.
      assert.deepEqual(listed(next).toSorted(), order.toSorted(), where);
      assert.lengthOf(next.layers, order.length, where);
      const saved = new Map(next.layers.map((layer, index) => [layer.id, index]));

      for (const [index, layer] of next.layers.entries())
        if (layer.parent !== null)
          assert.isBelow(saved.get(layer.parent) ?? Infinity, index, where);

      sheet = next;
      drops += 1;
    }
  }

  assert.isAbove(drops, 1_000);
});

describe("component content slot row drops", () => {
  const cardMain = frame("cardMain", null, { componentId: ComponentId.make("cardMain") });
  const headerMain = frame("headerMain", cardMain.id);
  const bodyMain = frame("bodyMain", cardMain.id, { contentSlot: "children" });

  const inst = frame("inst", null, { instanceOf: ComponentId.make("cardMain") });
  const instHeader = frame("instHeader", inst.id, { sourceNodeId: headerMain.id });

  const instSlot = frame("instSlot", inst.id, {
    sourceNodeId: bodyMain.id,
    contentSlot: "children",
  });

  const defaultChild = rect("defaultChild", instSlot.id, { sourceNodeId: id("default-src") });
  const loose = rect("loose");
  const selfInst = frame("selfInst", null, { instanceOf: ComponentId.make("cardMain") });

  const scene = sceneOf([
    cardMain,
    headerMain,
    bodyMain,
    inst,
    instHeader,
    instSlot,
    defaultChild,
    loose,
    selfInst,
  ]);

  const none = new Set<LayerId>();

  it("allows dropping into a content slot and its default child, while blocking non-slot instance frames and self-cycles", () => {
    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: instSlot.id,
        fraction: 0.5,
        x: 10,
      }),
      { parent: instSlot.id, before: null, depth: 2, indicator: "inside" },
    );

    // Dropping onto a dimmed default child inside an untouched slot targets the slot container.
    assert.deepEqual(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: defaultChild.id,
        fraction: 0.5,
        x: 10,
      }),
      { parent: instSlot.id, before: null, depth: 2, indicator: "inside" },
    );

    // Non-slot projected frame still refuses drops inside it.
    assert.isUndefined(
      resolveRowDrop({
        scene,
        folded: none,
        dragged: new Set([loose.id]),
        target: instHeader.id,
        fraction: 0.5,
        x: 10,
      }),
    );

    // Placeholder drop check accepts loose layers and refuses self-containment cycles.
    assert.isTrue(canDropIntoContentSlot(scene, new Set([loose.id]), instSlot.id));
    assert.isFalse(canDropIntoContentSlot(scene, new Set([selfInst.id]), instSlot.id));
    assert.isFalse(canDropIntoContentSlot(scene, new Set([cardMain.id]), instSlot.id));
  });
});
