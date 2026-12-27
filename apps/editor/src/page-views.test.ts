import { LayerId, PageId, newLayer, type Camera } from "@draftroom/core";
import { assert, describe, it } from "vitest";
import { transitionPageView, type PageViewMemory } from "./page-views.ts";

const pageA = PageId.make("page-a");

const pageB = PageId.make("page-b");

const layerA1 = newLayer(LayerId.make("a1"), "Rectangle", { x: 10, y: 10, width: 80, height: 40 });

const layerA2 = newLayer(LayerId.make("a2"), "Rectangle", { x: 120, y: 10, width: 80, height: 40 });

const layerB1 = newLayer(LayerId.make("b1"), "Rectangle", { x: 20, y: 20, width: 60, height: 60 });

const camA: Camera = { x: 10, y: 20, zoom: 1.25 };

const camB: Camera = { x: -40, y: 50, zoom: 0.75 };

function initial(file: symbol, page: PageId): PageViewMemory {
  return { file, page, pages: new Map() };
}

describe("transitionPageView", () => {
  it("remembers and restores per-page selection and camera within an open file", () => {
    const file = Symbol("file-1");
    const first = initial(file, pageA);

    const toB = transitionPageView(first, {
      file,
      page: pageB,
      camera: camA,
      selection: new Set([layerA1.id, layerA2.id]),
      layers: [layerB1],
    });

    assert.isFalse(toB.resetFolds);
    assert.isUndefined(toB.camera);
    assert.deepEqual([...toB.selection], []);

    const backToA = transitionPageView(toB.memory, {
      file,
      page: pageA,
      camera: camB,
      selection: new Set([layerB1.id]),
      layers: [layerA1, layerA2],
    });

    assert.deepEqual(backToA.camera, camA);
    assert.deepEqual([...backToA.selection], [layerA1.id, layerA2.id]);

    const backToB = transitionPageView(backToA.memory, {
      file,
      page: pageB,
      camera: camA,
      selection: new Set([layerA1.id]),
      layers: [layerB1],
    });

    assert.deepEqual(backToB.camera, camB);
    assert.deepEqual([...backToB.selection], [layerB1.id]);
  });

  it("drops layers that were deleted or moved off the page while away", () => {
    const file = Symbol("file-1");

    const toB = transitionPageView(initial(file, pageA), {
      file,
      page: pageB,
      camera: camA,
      selection: new Set([layerA1.id, layerA2.id]),
      layers: [layerB1, layerA2],
    });

    // layerA1 was deleted and layerA2 moved to pageB; only layerA1-absent leaves empty, or keeping a2-only:
    const backToA = transitionPageView(toB.memory, {
      file,
      page: pageA,
      camera: camB,
      selection: new Set(),
      layers: [layerA1],
    });

    assert.deepEqual([...backToA.selection], [layerA1.id]);
  });

  it("records an empty selection when leaving after deselecting", () => {
    const file = Symbol("file-1");

    const toB = transitionPageView(initial(file, pageA), {
      file,
      page: pageB,
      camera: camA,
      selection: new Set([layerA1.id]),
      layers: [layerB1],
    });

    const backToA = transitionPageView(toB.memory, {
      file,
      page: pageA,
      camera: camB,
      selection: new Set(),
      layers: [layerA1],
    });

    assert.deepEqual([...backToA.selection], [layerA1.id]);

    // User deselects on pageA before leaving again.
    const toBAgain = transitionPageView(backToA.memory, {
      file,
      page: pageB,
      camera: camA,
      selection: new Set(),
      layers: [layerB1],
    });

    const backToAAgain = transitionPageView(toBAgain.memory, {
      file,
      page: pageA,
      camera: camB,
      selection: new Set(),
      layers: [layerA1],
    });

    assert.deepEqual([...backToAAgain.selection], []);
  });

  it("preserves the departing page selection when cross-page undo restores another page", () => {
    const file = Symbol("file-1");

    const toB = transitionPageView(initial(file, pageA), {
      file,
      page: pageB,
      camera: camA,
      selection: new Set([layerA1.id, layerA2.id]),
      layers: [layerB1],
    });

    const backToA = transitionPageView(toB.memory, {
      file,
      page: pageA,
      camera: camB,
      selection: new Set([layerB1.id]),
      layers: [layerA1, layerA2],
    });

    // Cross-page undo jumps from pageA to pageB, setting React selection to {layerB1} first.
    const undoToB = transitionPageView(backToA.memory, {
      file,
      page: pageB,
      camera: camA,
      selection: new Set([layerB1.id]),
      layers: [layerB1],
      restoredSelection: new Set([layerB1.id]),
      departingSelection: new Set([layerA1.id, layerA2.id]),
    });

    assert.deepEqual(undoToB.camera, camB);
    assert.deepEqual([...undoToB.selection], [layerB1.id]);

    // Returning to pageA still restores pageA's selection instead of pageB's undone layers.
    const returnToA = transitionPageView(undoToB.memory, {
      file,
      page: pageA,
      camera: camB,
      selection: new Set([layerB1.id]),
      layers: [layerA1, layerA2],
    });

    assert.deepEqual([...returnToA.selection], [layerA1.id, layerA2.id]);
  });

  it("clears all remembered selections when opening another file even with identical IDs", () => {
    const file1 = Symbol("file-1");
    const file2 = Symbol("file-2");

    const toB = transitionPageView(initial(file1, pageA), {
      file: file1,
      page: pageB,
      camera: camA,
      selection: new Set([layerA1.id]),
      layers: [layerB1],
    });

    const openedOther = transitionPageView(toB.memory, {
      file: file2,
      page: pageA,
      camera: camB,
      selection: new Set([layerB1.id]),
      layers: [layerA1],
    });

    assert.isTrue(openedOther.resetFolds);
    assert.isUndefined(openedOther.camera);
    assert.deepEqual([...openedOther.selection], []);
  });

  it("clones caller selection sets so later mutation cannot corrupt remembered pages", () => {
    const file = Symbol("file-1");
    const mutable = new Set([layerA1.id]);

    const toB = transitionPageView(initial(file, pageA), {
      file,
      page: pageB,
      camera: camA,
      selection: mutable,
      layers: [layerB1],
    });

    mutable.clear();

    const backToA = transitionPageView(toB.memory, {
      file,
      page: pageA,
      camera: camB,
      selection: new Set(),
      layers: [layerA1],
    });

    assert.deepEqual([...backToA.selection], [layerA1.id]);
  });
});
