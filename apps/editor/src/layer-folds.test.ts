import { assert, describe, it } from "vitest";
import { LayerId, PageId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { indexScene, type Scene } from "./geometry.ts";
import { foldLayers, foldedSelection, type FoldState } from "./layer-folds.ts";

const box = { x: 0, y: 0, width: 100, height: 80 };

const pageA = PageId.make("page-a");

const pageB = PageId.make("page-b");

function frame(
  name: string,
  parent: LayerId | null = null,
  extra?: Partial<Pick<Layer, "locked" | "hidden" | "group">>,
): Layer {
  return { ...newLayer(LayerId.make(name), "Frame", box, parent), ...extra };
}

function rect(name: string, parent: LayerId | null = null): Layer {
  return newLayer(LayerId.make(name), "Rectangle", box, parent);
}

function sceneOf(layers: readonly Layer[]): Scene {
  const sheet: Sheet = { version: 1, name: "Folds", layers };

  return indexScene(sheet);
}

describe("foldLayers", () => {
  it("toggles individual layer folds without mutating previous state", () => {
    const first = LayerId.make("first");
    const second = LayerId.make("second");
    const initial: FoldState = new Map();

    const one = foldLayers(initial, { kind: "toggle", page: pageA, id: first });
    assert.isEmpty(initial);
    assert.deepEqual(one.get(pageA), new Set([first]));

    const two = foldLayers(one, { kind: "toggle", page: pageA, id: second });
    assert.deepEqual(one.get(pageA), new Set([first]));
    assert.deepEqual(two.get(pageA), new Set([first, second]));

    const remaining = foldLayers(two, { kind: "toggle", page: pageA, id: first });
    assert.deepEqual(two.get(pageA), new Set([first, second]));
    assert.deepEqual(remaining.get(pageA), new Set([second]));

    const cleared = foldLayers(remaining, { kind: "toggle", page: pageA, id: second });
    assert.deepEqual(remaining.get(pageA), new Set([second]));
    assert.isUndefined(cleared.get(pageA));
    assert.isEmpty(cleared);
  });

  it("collapses all actual parents including concealed, grouped and protected branches", () => {
    const outer = frame("outer");
    const inner = frame("inner", outer.id);
    const leaf = rect("leaf", inner.id);
    const group = frame("group", outer.id, { group: true });
    const member = rect("member", group.id);
    const locked = frame("locked", null, { locked: true });
    const lockedNested = frame("locked-nested", locked.id);
    const lockedLeaf = rect("locked-leaf", lockedNested.id);
    const hidden = frame("hidden", null, { hidden: true });
    const hiddenChild = rect("hidden-child", hidden.id);
    const emptyFrame = frame("empty-frame");
    const rootLeaf = rect("root-leaf");

    const scene = sceneOf([
      outer,
      inner,
      leaf,
      group,
      member,
      locked,
      lockedNested,
      lockedLeaf,
      hidden,
      hiddenChild,
      emptyFrame,
      rootLeaf,
    ]);

    const partiallyFolded = foldLayers(new Map(), { kind: "toggle", page: pageA, id: outer.id });
    const collapsed = foldLayers(partiallyFolded, { kind: "collapse", page: pageA, scene });

    assert.deepEqual(partiallyFolded.get(pageA), new Set([outer.id]));
    assert.deepEqual(
      collapsed.get(pageA),
      new Set([outer.id, inner.id, group.id, locked.id, lockedNested.id, hidden.id]),
    );
    assert.isFalse(collapsed.get(pageA)?.has(emptyFrame.id));
    assert.isFalse(collapsed.get(pageA)?.has(rootLeaf.id));
    assert.isFalse(collapsed.get(pageA)?.has(leaf.id));

    const repeated = foldLayers(collapsed, { kind: "collapse", page: pageA, scene });
    assert.strictEqual(repeated, collapsed);

    const sameSizeStale: FoldState = new Map([
      [
        pageA,
        new Set([
          outer.id,
          inner.id,
          group.id,
          locked.id,
          lockedNested.id,
          LayerId.make("stale-id"),
        ]),
      ],
    ]);

    const refreshed = foldLayers(sameSizeStale, { kind: "collapse", page: pageA, scene });
    assert.notStrictEqual(refreshed, sameSizeStale);
    assert.deepEqual(refreshed.get(pageA), collapsed.get(pageA));
  });

  it("ignores empty child lists and orphan parent keys during collapse", () => {
    const real = frame("real");
    const child = rect("child", real.id);
    const empty = frame("empty");
    const orphan = LayerId.make("orphan");
    const base = sceneOf([real, child, empty]);
    const children = new Map(base.children);
    children.set(empty.id, []);
    children.set(orphan, [child]);

    const synthetic: Scene = {
      byId: base.byId,
      children,
      scroll: base.scroll,
      svgGroups: base.svgGroups,
    };

    const collapsed = foldLayers(new Map(), { kind: "collapse", page: pageA, scene: synthetic });
    assert.deepEqual(collapsed.get(pageA), new Set([real.id]));
  });

  it("reveals the branch of a layer and leaves other branches closed", () => {
    const outer = frame("outer");
    const inner = frame("inner", outer.id);
    const leaf = rect("leaf", inner.id);
    const other = frame("other");
    const scene = sceneOf([outer, inner, leaf, other, rect("other-leaf", other.id)]);
    const closed = foldLayers(new Map(), { kind: "collapse", page: pageA, scene });

    const shown = foldLayers(closed, {
      kind: "reveal",
      page: pageA,
      scene,
      ids: new Set([leaf.id, LayerId.make("missing")]),
    });

    assert.deepEqual(shown.get(pageA), new Set([other.id]));

    // A selected parent stays closed itself.
    const parent = foldLayers(closed, {
      kind: "reveal",
      page: pageA,
      scene,
      ids: new Set([inner.id]),
    });

    assert.deepEqual(parent.get(pageA), new Set([inner.id, other.id]));
  });

  it("clears the page when collapsing a scene with no parents", () => {
    const emptyScene = sceneOf([frame("empty"), rect("leaf")]);
    const initial: FoldState = new Map();
    assert.strictEqual(
      foldLayers(initial, { kind: "collapse", page: pageA, scene: emptyScene }),
      initial,
    );

    const stale = foldLayers(initial, { kind: "toggle", page: pageA, id: LayerId.make("stale") });
    const cleared = foldLayers(stale, { kind: "collapse", page: pageA, scene: emptyScene });
    assert.isUndefined(cleared.get(pageA));
    assert.isEmpty(cleared);
    assert.deepEqual(stale.get(pageA), new Set([LayerId.make("stale")]));
  });

  it("isolates pages across toggle, collapse and expand, and clears all pages on reset", () => {
    const aParent = frame("a-parent");
    const aChild = rect("a-child", aParent.id);
    const bParent = frame("b-parent");
    const bNested = frame("b-nested", bParent.id);
    const bLeaf = rect("b-leaf", bNested.id);

    const sceneA = sceneOf([aParent, aChild]);
    const sceneB = sceneOf([bParent, bNested, bLeaf]);

    let state: FoldState = new Map();
    state = foldLayers(state, { kind: "collapse", page: pageA, scene: sceneA });
    state = foldLayers(state, { kind: "collapse", page: pageB, scene: sceneB });
    const pageBFolds = state.get(pageB);

    const afterExpandA = foldLayers(state, { kind: "expand", page: pageA });
    assert.isUndefined(afterExpandA.get(pageA));
    assert.strictEqual(afterExpandA.get(pageB), pageBFolds);
    assert.deepEqual(afterExpandA.get(pageB), new Set([bParent.id, bNested.id]));

    assert.strictEqual(foldLayers(afterExpandA, { kind: "expand", page: pageA }), afterExpandA);

    const afterToggleA = foldLayers(afterExpandA, { kind: "toggle", page: pageA, id: aParent.id });
    assert.deepEqual(afterToggleA.get(pageA), new Set([aParent.id]));
    assert.strictEqual(afterToggleA.get(pageB), pageBFolds);

    const reset = foldLayers(afterToggleA, { kind: "reset" });
    assert.isEmpty(reset);
    assert.deepEqual(afterToggleA.get(pageA), new Set([aParent.id]));
    assert.deepEqual(afterToggleA.get(pageB), new Set([bParent.id, bNested.id]));
    assert.strictEqual(foldLayers(reset, { kind: "reset" }), reset);
  });

  it("opens specific folded parents while keeping unrelated branches closed", () => {
    const outer = frame("outer");
    const inner = frame("inner", outer.id);
    const leaf = rect("leaf", inner.id);
    const other = frame("other");
    const otherChild = rect("other-child", other.id);
    const scene = sceneOf([outer, inner, leaf, other, otherChild]);

    const collapsed = foldLayers(new Map(), { kind: "collapse", page: pageA, scene });
    const opened = foldLayers(collapsed, { kind: "open", page: pageA, ids: [outer.id, inner.id] });
    assert.deepEqual(opened.get(pageA), new Set([other.id]));
    assert.strictEqual(foldLayers(opened, { kind: "open", page: pageA, ids: [outer.id] }), opened);
  });
});

describe("foldedSelection", () => {
  const outer = frame("outer");
  const middle = frame("middle", outer.id);
  const inner = frame("inner", middle.id);
  const leaf = rect("leaf", inner.id);
  const sibling = frame("sibling");
  const siblingLeaf = rect("sibling-leaf", sibling.id);
  const hiddenParent = frame("hidden-parent", null, { hidden: true, locked: true });
  const hiddenLeaf = rect("hidden-leaf", hiddenParent.id);

  const scene = sceneOf([
    outer,
    middle,
    inner,
    leaf,
    sibling,
    siblingLeaf,
    hiddenParent,
    hiddenLeaf,
  ]);

  it("returns empty when nothing is selected, nothing is folded, or selection is visible", () => {
    assert.isEmpty(foldedSelection(scene, new Set(), new Set([outer.id])));
    assert.isEmpty(foldedSelection(scene, new Set([leaf.id]), new Set()));
    assert.isEmpty(foldedSelection(scene, new Set([leaf.id]), new Set([sibling.id])));
  });

  it("returns only the outermost visible folded ancestor for nested folded branches", () => {
    const selected = new Set([leaf.id]);

    assert.deepEqual(
      foldedSelection(scene, selected, new Set([outer.id, inner.id])),
      new Set([outer.id]),
    );

    assert.deepEqual(foldedSelection(scene, selected, new Set([inner.id])), new Set([inner.id]));

    assert.deepEqual(foldedSelection(scene, selected, new Set([outer.id])), new Set([outer.id]));
  });

  it("excludes a selected folded layer itself unless a descendant is also selected", () => {
    const folded = new Set([inner.id]);

    assert.isEmpty(foldedSelection(scene, new Set([inner.id]), folded));
    assert.isEmpty(foldedSelection(scene, new Set([outer.id]), new Set([outer.id])));
    assert.deepEqual(foldedSelection(scene, new Set([inner.id, leaf.id]), folded), folded);
    assert.deepEqual(
      foldedSelection(scene, new Set([outer.id, leaf.id]), new Set([outer.id, inner.id])),
      new Set([outer.id]),
    );

    assert.deepEqual(
      foldedSelection(scene, new Set([inner.id]), new Set([outer.id, inner.id])),
      new Set([outer.id]),
    );
  });

  it("aggregates across multiple branches, protected ancestors and unknown IDs without mutation", () => {
    const selected = new Set([leaf.id, siblingLeaf.id, hiddenLeaf.id, LayerId.make("missing")]);
    const folded = new Set([middle.id, inner.id, sibling.id, hiddenParent.id, LayerId.make("old")]);

    const result = foldedSelection(scene, selected, folded);
    assert.deepEqual(result, new Set([middle.id, sibling.id, hiddenParent.id]));
    assert.equal(selected.size, 4);
    assert.equal(folded.size, 5);
  });

  it("marks the outer closed branch when every layer in a deep chain is selected", () => {
    const depth = 2000;
    const layers: Layer[] = [];
    let parent: LayerId | null = null;

    for (let index = 0; index < depth; index += 1) {
      const node = frame(`node-${index}`, parent);
      layers.push(node);
      parent = node.id;
    }

    const deepScene = sceneOf(layers);
    const allSelected = new Set(layers.map((layer) => layer.id));
    const mid = layers[500];
    const deeper = layers[1500];
    assert.isDefined(mid);
    assert.isDefined(deeper);

    assert.deepEqual(
      foldedSelection(deepScene, allSelected, new Set([mid.id, deeper.id])),
      new Set([mid.id]),
    );
  });
});
