import { Effect } from "effect";
import { assert, it } from "vitest";
import {
  activePage,
  changeComponent,
  commit,
  fromSheet,
  LayerId,
  newLayer,
  type Layer,
  type Point,
  type Sheet,
} from "@draftroom/core";
import { indexScene, type Scene } from "./geometry.ts";
import { relativePose } from "./hierarchy.ts";
import { selectionBounds } from "./viewport.ts";
import { fitFrame } from "./fit-frame.ts";
import { canResize, resizeEdits } from "./resize-selection.ts";

function documentWith(layers: readonly Layer[]): Sheet {
  return { version: 1, name: "Fit Frame", layers };
}

function layerById(doc: Sheet, id: LayerId): Layer {
  const found = doc.layers.find((layer) => layer.id === id);
  assert.isDefined(found);

  return found;
}

function measuredScene(
  doc: Sheet,
  overrides: ReadonlyMap<LayerId, Partial<Pick<Layer, "x" | "y" | "width" | "height">>> = new Map(),
  scroll: ReadonlyMap<LayerId, Point> = new Map(),
): Scene {
  const base = indexScene(doc);
  const byId = new Map(base.byId);

  for (const [id, patch] of overrides) {
    const existing = byId.get(id);

    if (existing !== undefined) byId.set(id, { ...existing, ...patch });
  }

  return { children: base.children, byId, scroll, svgGroups: base.svgGroups };
}

function applyFit(doc: Sheet, scene: Scene, frame: Layer) {
  const edits = fitFrame(scene, frame);
  const next = Effect.runSync(commit(doc, { kind: "change", edits }));

  return { edits, next };
}

it("returns empty edits for empty, hidden-only and already-fit frames", () => {
  const empty = newLayer(LayerId.make("empty"), "Frame", { x: 10, y: 20, width: 200, height: 150 });

  const hiddenOnly = newLayer(LayerId.make("hidden-only"), "Frame", {
    x: 240,
    y: 20,
    width: 200,
    height: 150,
  });

  const hiddenChild = {
    ...newLayer(
      LayerId.make("hidden-child"),
      "Rectangle",
      { x: 30, y: 40, width: 60, height: 50 },
      hiddenOnly.id,
    ),
    hidden: true,
  };

  const fitted = {
    ...newLayer(LayerId.make("fitted"), "Frame", { x: 480, y: 20, width: 120, height: 90 }),
    border: { width: 10, color: "#123456" },
    rotation: 25,
  };

  const exactChild = newLayer(
    LayerId.make("exact-child"),
    "Rectangle",
    { x: 0, y: 0, width: 100, height: 70 },
    fitted.id,
  );

  const disabledBorder = {
    ...newLayer(LayerId.make("disabled-border"), "Frame", {
      x: 640,
      y: 20,
      width: 100,
      height: 70,
    }),
    border: { width: 12, color: "#123456", enabled: false },
  };

  const disabledBorderChild = newLayer(
    LayerId.make("disabled-border-child"),
    "Rectangle",
    { x: 0, y: 0, width: 100, height: 70 },
    disabledBorder.id,
  );

  const alreadyFillFrame = newLayer(LayerId.make("already-fill"), "Frame", {
    x: 780,
    y: 20,
    width: 140,
    height: 80,
  });

  const alreadyFillChild = {
    ...newLayer(
      LayerId.make("already-fill-child"),
      "Rectangle",
      { x: 0, y: 0, width: 40, height: 40 },
      alreadyFillFrame.id,
    ),
    widthSizing: { mode: "fill", min: null, max: null } as const,
    heightSizing: { mode: "fill", min: null, max: null } as const,
  };

  const scene = measuredScene(
    documentWith([
      empty,
      hiddenOnly,
      hiddenChild,
      fitted,
      exactChild,
      disabledBorder,
      disabledBorderChild,
      alreadyFillFrame,
      alreadyFillChild,
    ]),
    new Map([[alreadyFillChild.id, { width: 140, height: 80 }]]),
  );

  assert.isEmpty(fitFrame(scene, empty));
  assert.isEmpty(fitFrame(scene, hiddenOnly));
  assert.isEmpty(fitFrame(scene, fitted));
  assert.isEmpty(fitFrame(scene, disabledBorder));
  assert.isEmpty(fitFrame(scene, alreadyFillFrame));
});

it("fits visible rotated and locked children with border, rebases hidden children and repeats as a no-op", () => {
  const frame = {
    ...newLayer(LayerId.make("frame"), "Frame", { x: 100, y: 80, width: 400, height: 300 }),
    name: "Card",
    fill: "#f0f2f8",
    opacity: 0.9,
    border: { width: 6, color: "#223344" },
  };

  const rotated = {
    ...newLayer(
      LayerId.make("rotated"),
      "Rectangle",
      { x: 40, y: 50, width: 80, height: 40 },
      frame.id,
    ),
    rotation: 30,
  };

  const locked = {
    ...newLayer(
      LayerId.make("locked"),
      "Ellipse",
      { x: 160, y: 90, width: 50, height: 50 },
      frame.id,
    ),
    locked: true,
  };

  const hidden = {
    ...newLayer(
      LayerId.make("hidden"),
      "Rectangle",
      { x: 320, y: 240, width: 40, height: 30 },
      frame.id,
    ),
    hidden: true,
  };

  const doc = documentWith([frame, rotated, locked, hidden]);
  const before = indexScene(doc);
  const rotatedBefore = selectionBounds(before, new Set([rotated.id]));
  const lockedBefore = selectionBounds(before, new Set([locked.id]));
  assert.isDefined(rotatedBefore);
  assert.isDefined(lockedBefore);

  const { edits, next } = applyFit(doc, before, frame);
  assert.isNotEmpty(edits);

  const after = indexScene(next);
  const fittedFrame = layerById(next, frame.id);
  const nextRotated = layerById(next, rotated.id);
  const nextLocked = layerById(next, locked.id);
  const nextHidden = layerById(next, hidden.id);

  assert.equal(fittedFrame.name, frame.name);
  assert.equal(fittedFrame.fill, frame.fill);
  assert.equal(fittedFrame.opacity, frame.opacity);
  assert.deepEqual(fittedFrame.border, frame.border);
  assert.isTrue(nextLocked.locked);
  assert.isTrue(nextHidden.hidden);

  const rotatedAfter = selectionBounds(after, new Set([rotated.id]));
  const lockedAfter = selectionBounds(after, new Set([locked.id]));
  assert.isDefined(rotatedAfter);
  assert.isDefined(lockedAfter);

  for (const [expected, actual] of [
    [rotatedBefore, rotatedAfter],
    [lockedBefore, lockedAfter],
  ] as const) {
    assert.closeTo(actual.x, expected.x, 1e-9);
    assert.closeTo(actual.y, expected.y, 1e-9);
    assert.closeTo(actual.width, expected.width, 1e-9);
    assert.closeTo(actual.height, expected.height, 1e-9);
  }

  // Hidden child moves by the exact same local offset as visible children.
  assert.closeTo(nextHidden.x - hidden.x, nextLocked.x - locked.x, 1e-9);
  assert.closeTo(nextHidden.y - hidden.y, nextLocked.y - locked.y, 1e-9);
  assert.closeTo(nextRotated.x - rotated.x, nextLocked.x - locked.x, 1e-9);
  assert.closeTo(nextRotated.y - rotated.y, nextLocked.y - locked.y, 1e-9);

  // Frame hugs only the visible children plus twice the border, ignoring the distant hidden child.
  const visibleBounds = selectionBounds(after, new Set([rotated.id, locked.id]));
  assert.isDefined(visibleBounds);
  assert.closeTo(fittedFrame.width, visibleBounds.width + 12, 1e-9);
  assert.closeTo(fittedFrame.height, visibleBounds.height + 12, 1e-9);

  assert.isEmpty(fitFrame(after, fittedFrame));
});

it("preserves world positions across rotated, bordered and scrolled nested frames", () => {
  const outer = {
    ...newLayer(LayerId.make("outer"), "Frame", { x: 120, y: 60, width: 500, height: 420 }),
    rotation: -20,
    border: { width: 5, color: "#111111" },
    overflow: "scroll" as const,
  };

  const frame = {
    ...newLayer(
      LayerId.make("frame"),
      "Frame",
      { x: 80, y: 70, width: 260, height: 180 },
      outer.id,
    ),
    rotation: 35,
    border: { width: 8, color: "#334455" },
    overflow: "scroll" as const,
  };

  const first = {
    ...newLayer(
      LayerId.make("first"),
      "Rectangle",
      { x: 45, y: 30, width: 90, height: 50 },
      frame.id,
    ),
    rotation: 15,
  };

  const second = newLayer(
    LayerId.make("second"),
    "Ellipse",
    { x: 140, y: 110, width: 70, height: 60 },
    frame.id,
  );

  const doc = documentWith([outer, frame, first, second]);
  const outerScroll = { x: 11, y: 7 };

  const before = measuredScene(
    doc,
    new Map(),
    new Map([
      [outer.id, outerScroll],
      [frame.id, { x: 24, y: 16 }],
    ]),
  );

  const beforePoses = [first, second].map((child) => ({
    id: child.id,
    pose: relativePose(before, child, null, { x: 0, y: 0 }),
    bounds: selectionBounds(before, new Set([child.id])),
  }));

  const { next } = applyFit(doc, before, frame);
  // Once the frame fits its contents, its own scroll collapses to zero while the ancestor scroll remains.
  const after = measuredScene(next, new Map(), new Map([[outer.id, outerScroll]]));

  for (const item of beforePoses) {
    const moved = layerById(next, item.id);
    const nextPose = relativePose(after, moved, null, { x: 0, y: 0 });
    const nextBounds = selectionBounds(after, new Set([item.id]));
    assert.isDefined(item.bounds);
    assert.isDefined(nextBounds);
    assert.closeTo(nextPose.x, item.pose.x, 1e-9);
    assert.closeTo(nextPose.y, item.pose.y, 1e-9);
    assert.closeTo(nextPose.rotation, item.pose.rotation, 1e-9);
    assert.closeTo(nextBounds.x, item.bounds.x, 1e-9);
    assert.closeTo(nextBounds.y, item.bounds.y, 1e-9);
  }

  assert.isEmpty(fitFrame(after, layerById(next, frame.id)));
});

it("overrides core pin cascades for end, center and stretch children without touching subtrees", () => {
  const frame = newLayer(LayerId.make("frame"), "Frame", {
    x: 50,
    y: 40,
    width: 360,
    height: 240,
  });

  const anchoredEnd = {
    ...newLayer(
      LayerId.make("end"),
      "Rectangle",
      { x: 140, y: 90, width: 60, height: 40 },
      frame.id,
    ),
    pins: { horizontal: "end", vertical: "center" } as const,
  };

  const stretchedFrame = {
    ...newLayer(
      LayerId.make("stretched"),
      "Frame",
      { x: 20, y: 20, width: 100, height: 70 },
      frame.id,
    ),
    pins: { horizontal: "stretch", vertical: "stretch" } as const,
  };

  const grandchild = {
    ...newLayer(
      LayerId.make("grandchild"),
      "Rectangle",
      { x: 15, y: 12, width: 30, height: 20 },
      stretchedFrame.id,
    ),
    pins: { horizontal: "end", vertical: "stretch" } as const,
  };

  const hiddenStretched = {
    ...newLayer(
      LayerId.make("hidden-stretched"),
      "Rectangle",
      { x: 280, y: 180, width: 50, height: 35 },
      frame.id,
    ),
    hidden: true,
    pins: { horizontal: "stretch", vertical: "end" } as const,
  };

  const doc = documentWith([frame, anchoredEnd, stretchedFrame, grandchild, hiddenStretched]);
  const before = indexScene(doc);
  const { edits, next } = applyFit(doc, before, frame);

  assert.isUndefined(edits.get(grandchild.id));

  const fittedFrame = layerById(next, frame.id);
  assert.equal(fittedFrame.x, 70);
  assert.equal(fittedFrame.y, 60);
  assert.equal(fittedFrame.width, 180);
  assert.equal(fittedFrame.height, 110);

  const nextEnd = layerById(next, anchoredEnd.id);
  assert.equal(nextEnd.x, 120);
  assert.equal(nextEnd.y, 70);
  assert.equal(nextEnd.width, 60);
  assert.equal(nextEnd.height, 40);
  assert.deepEqual(nextEnd.pins, anchoredEnd.pins);

  const nextStretched = layerById(next, stretchedFrame.id);
  assert.equal(nextStretched.x, 0);
  assert.equal(nextStretched.y, 0);
  assert.equal(nextStretched.width, 100);
  assert.equal(nextStretched.height, 70);
  assert.deepEqual(nextStretched.pins, stretchedFrame.pins);

  const nextHidden = layerById(next, hiddenStretched.id);
  assert.equal(nextHidden.x, 260);
  assert.equal(nextHidden.y, 160);
  assert.equal(nextHidden.width, 50);
  assert.equal(nextHidden.height, 35);
  assert.deepEqual(nextHidden.pins, hiddenStretched.pins);

  assert.deepEqual(layerById(next, grandchild.id), grandchild);
  assert.isEmpty(fitFrame(indexScene(next), fittedFrame));

  // Even when shiftX is zero, an end-pinned child must still override the parent's shrink cascade.
  const zeroShiftFrame = newLayer(LayerId.make("zero-shift"), "Frame", {
    x: 0,
    y: 0,
    width: 300,
    height: 120,
  });

  const flushEndChild = {
    ...newLayer(
      LayerId.make("flush-end"),
      "Rectangle",
      { x: 0, y: 0, width: 120, height: 120 },
      zeroShiftFrame.id,
    ),
    pins: { horizontal: "end", vertical: "start" } as const,
  };

  const zeroShiftDoc = documentWith([zeroShiftFrame, flushEndChild]);
  const zeroShiftResult = applyFit(zeroShiftDoc, indexScene(zeroShiftDoc), zeroShiftFrame);
  assert.equal(layerById(zeroShiftResult.next, flushEndChild.id).x, 0);
  assert.isEmpty(
    fitFrame(indexScene(zeroShiftResult.next), layerById(zeroShiftResult.next, zeroShiftFrame.id)),
  );
});

it("honors frame min and max limits while keeping visible children stationary", () => {
  const frame = {
    ...newLayer(LayerId.make("frame"), "Frame", { x: 100, y: 120, width: 300, height: 220 }),
    rotation: 20,
    border: { width: 4, color: "#445566" },
    widthSizing: { mode: "fixed", min: 200, max: 320 } as const,
    heightSizing: { mode: "fixed", min: 30, max: 90 } as const,
  };

  const child = newLayer(
    LayerId.make("child"),
    "Rectangle",
    { x: 40, y: 30, width: 60, height: 140 },
    frame.id,
  );

  const doc = documentWith([frame, child]);
  const before = indexScene(doc);
  const childBefore = selectionBounds(before, new Set([child.id]));
  assert.isDefined(childBefore);

  const { next } = applyFit(doc, before, frame);
  const after = indexScene(next);
  const fittedFrame = layerById(next, frame.id);
  const nextChild = layerById(next, child.id);

  assert.equal(fittedFrame.width, 200);
  assert.equal(fittedFrame.height, 90);
  assert.deepEqual(fittedFrame.widthSizing, frame.widthSizing);
  assert.deepEqual(fittedFrame.heightSizing, frame.heightSizing);
  assert.equal(nextChild.x, 0);
  assert.equal(nextChild.y, 0);

  const childAfter = selectionBounds(after, new Set([child.id]));
  assert.isDefined(childAfter);
  assert.closeTo(childAfter.x, childBefore.x, 1e-9);
  assert.closeTo(childAfter.y, childBefore.y, 1e-9);

  assert.isEmpty(fitFrame(after, fittedFrame));
});

it("freezes responsive fill child axes only when the frame resizes along that axis", () => {
  const frame = newLayer(LayerId.make("frame"), "Frame", { x: 20, y: 30, width: 300, height: 200 });

  const anchor = newLayer(
    LayerId.make("anchor"),
    "Rectangle",
    { x: 0, y: 0, width: 50, height: 40 },
    frame.id,
  );

  const fillChild = {
    ...newLayer(
      LayerId.make("fill-child"),
      "Rectangle",
      { x: 40, y: 0, width: 80, height: 60 },
      frame.id,
    ),
    widthSizing: { mode: "fill", min: 20, max: 400 } as const,
    heightSizing: { mode: "fill", min: null, max: null } as const,
  };

  const doc = documentWith([frame, anchor, fillChild]);
  // In the rendered DOM, fillChild fills the 300x200 frame on both axes.
  const before = measuredScene(doc, new Map([[fillChild.id, { width: 300, height: 200 }]]));

  const { next } = applyFit(doc, before, frame);
  const fittedFrame = layerById(next, frame.id);
  const nextFill = layerById(next, fillChild.id);

  // Width grew from 300 to 340 so width freezes at measured 300; height stayed 200 so height stays fill.
  assert.equal(fittedFrame.width, 340);
  assert.equal(fittedFrame.height, 200);
  assert.equal(nextFill.width, 300);
  assert.deepEqual(nextFill.widthSizing, { mode: "fixed", min: 20, max: 400 });
  assert.deepEqual(nextFill.heightSizing, fillChild.heightSizing);

  // Simulating the next measured frame: height still resolves to 200, so repeat fit is a no-op.
  const after = measuredScene(next, new Map([[fillChild.id, { height: 200 }]]));
  assert.isEmpty(fitFrame(after, fittedFrame));

  // A rotated fill child would shrink endlessly without freezing its fill width at the measured size.
  const rotatedFrame = newLayer(LayerId.make("rotated-fill-frame"), "Frame", {
    x: 0,
    y: 0,
    width: 300,
    height: 200,
  });

  const rotatedFill = {
    ...newLayer(
      LayerId.make("rotated-fill-child"),
      "Rectangle",
      { x: 0, y: 0, width: 60, height: 50 },
      rotatedFrame.id,
    ),
    rotation: 45,
    widthSizing: { mode: "fill", min: null, max: null } as const,
  };

  const rotatedDoc = documentWith([rotatedFrame, rotatedFill]);
  const rotatedBefore = measuredScene(rotatedDoc, new Map([[rotatedFill.id, { width: 300 }]]));
  const rotatedResult = applyFit(rotatedDoc, rotatedBefore, rotatedFrame);
  const nextRotatedFill = layerById(rotatedResult.next, rotatedFill.id);
  assert.equal(nextRotatedFill.width, 300);
  assert.deepEqual(nextRotatedFill.widthSizing, { mode: "fixed", min: null, max: null });
  assert.isEmpty(
    fitFrame(indexScene(rotatedResult.next), layerById(rotatedResult.next, rotatedFrame.id)),
  );
});

it("keeps an in-flow flex child frame's slot and raw coordinates while moving a pinned sibling", () => {
  const stack = {
    ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 600, height: 300 }),
    layout: {
      direction: "row",
      gap: 16,
      padding: 12,
      align: "start",
      justify: "start",
    } as const,
  };

  const inFlow = {
    ...newLayer(
      LayerId.make("in-flow"),
      "Frame",
      { x: 999, y: 888, width: 100, height: 140 },
      stack.id,
    ),
    widthSizing: { mode: "fill", min: null, max: null } as const,
  };

  const flowChild = {
    ...newLayer(
      LayerId.make("flow-child"),
      "Rectangle",
      { x: 25, y: 15, width: 120, height: 60 },
      inFlow.id,
    ),
    pins: { horizontal: "end", vertical: "stretch" } as const,
  };

  const pinnedInStack = {
    ...newLayer(
      LayerId.make("pinned-in-stack"),
      "Frame",
      { x: 320, y: 40, width: 200, height: 160 },
      stack.id,
    ),
    pins: { horizontal: "end", vertical: "start" } as const,
  };

  const pinnedChild = newLayer(
    LayerId.make("pinned-child"),
    "Rectangle",
    { x: 30, y: 20, width: 80, height: 50 },
    pinnedInStack.id,
  );

  const doc = documentWith([stack, inFlow, flowChild, pinnedInStack, pinnedChild]);

  // Flex layout measured inFlow at (12, 12) with fill width 576.
  const before = measuredScene(
    doc,
    new Map([[inFlow.id, { x: 12, y: 12, width: 576, height: 140 }]]),
  );

  const flowResult = applyFit(doc, before, inFlow);
  const flowPatch = flowResult.edits.get(inFlow.id);
  assert.isDefined(flowPatch);
  assert.isUndefined(flowPatch.x);
  assert.isUndefined(flowPatch.y);

  const nextInFlow = layerById(flowResult.next, inFlow.id);
  assert.equal(nextInFlow.x, 999);
  assert.equal(nextInFlow.y, 888);
  assert.equal(nextInFlow.width, 120);
  assert.equal(nextInFlow.height, 60);
  assert.deepEqual(nextInFlow.widthSizing, { mode: "fixed", min: null, max: null });

  const nextFlowChild = layerById(flowResult.next, flowChild.id);
  assert.equal(nextFlowChild.x, 0);
  assert.equal(nextFlowChild.y, 0);
  assert.equal(nextFlowChild.width, 120);
  assert.equal(nextFlowChild.height, 60);

  const afterFlow = measuredScene(
    flowResult.next,
    new Map([[inFlow.id, { x: 12, y: 12, width: 120, height: 60 }]]),
  );

  assert.isEmpty(fitFrame(afterFlow, nextInFlow));

  // A pinned frame inside a flex parent is freely positioned and moves to keep its child in place.
  const pinnedBefore = selectionBounds(before, new Set([pinnedChild.id]));
  assert.isDefined(pinnedBefore);

  const pinnedResult = applyFit(doc, before, pinnedInStack);
  const nextPinnedFrame = layerById(pinnedResult.next, pinnedInStack.id);
  assert.equal(nextPinnedFrame.x, 350);
  assert.equal(nextPinnedFrame.y, 60);
  assert.equal(nextPinnedFrame.width, 80);
  assert.equal(nextPinnedFrame.height, 50);
  assert.deepEqual(nextPinnedFrame.pins, pinnedInStack.pins);

  const pinnedAfter = selectionBounds(indexScene(pinnedResult.next), new Set([pinnedChild.id]));
  assert.isDefined(pinnedAfter);
  assert.closeTo(pinnedAfter.x, pinnedBefore.x, 1e-9);
  assert.closeTo(pinnedAfter.y, pinnedBefore.y, 1e-9);
});

it("leaves an instance alone, because its layers cannot move", () => {
  const main = newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 200, height: 120 });

  const inner = newLayer(
    LayerId.make("inner"),
    "Frame",
    { x: 20, y: 20, width: 100, height: 60 },
    main.id,
  );

  const dot = newLayer(
    LayerId.make("dot"),
    "Rectangle",
    { x: 30, y: 10, width: 20, height: 20 },
    inner.id,
  );

  const copy = LayerId.make("copy");

  const file = Effect.runSync(
    changeComponent(fromSheet(documentWith([main, inner, dot])), {
      kind: "promote",
      id: main.id,
    }).pipe(
      Effect.flatMap((promoted) =>
        changeComponent(promoted, {
          kind: "instantiate",
          id: copy,
          source: main.id,
          parent: null,
          x: 300,
          y: 0,
        }),
      ),
    ),
  );

  const doc = { ...documentWith([]), layers: activePage(file).layers };
  const scene = indexScene(doc);
  const nested = doc.layers.find((layer) => layer.parent === copy);
  assert.isDefined(nested);

  for (const frame of [layerById(doc, copy), nested]) {
    assert.isFalse(canResize(scene, frame, "fit"));
    assert.isEmpty(resizeEdits(scene, [frame], "fit"));
    assert.isEmpty(fitFrame(scene, frame, "width"));
  }

  assert.isTrue(canResize(scene, layerById(doc, main.id), "fit"));
});
