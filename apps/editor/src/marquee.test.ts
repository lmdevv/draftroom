import { assert, describe, it } from "vitest";
import { LayerId, newLayer, type Layer, type Point, type Sheet } from "@draftroom/core";
import { indexScene, insideParent, type Scene } from "./geometry.ts";
import { marqueeHits } from "./marquee.ts";

function makeDoc(layers: readonly Layer[]): Sheet {
  return { version: 1, name: "Marquee", layers };
}

function withScroll(scene: Scene, entries: ReadonlyArray<readonly [LayerId, Point]>): Scene {
  return { ...scene, scroll: new Map(entries) };
}

function withMeasured(scene: Scene, updates: readonly Layer[]): Scene {
  const byId = new Map(scene.byId);

  for (const layer of updates) byId.set(layer.id, layer);

  return { ...scene, byId };
}

describe("marqueeHits", () => {
  it("matches forward and reverse drags in every direction and includes frames and children", () => {
    const frame = newLayer(LayerId.make("frame"), "Frame", {
      x: 100,
      y: 100,
      width: 200,
      height: 150,
    });

    const rect = newLayer(
      LayerId.make("rect"),
      "Rectangle",
      { x: 20, y: 20, width: 60, height: 40 },
      frame.id,
    );

    const ellipse = newLayer(
      LayerId.make("ellipse"),
      "Ellipse",
      { x: 120, y: 80, width: 50, height: 50 },
      frame.id,
    );

    const label = newLayer(
      LayerId.make("label"),
      "Text",
      { x: 400, y: 100, width: 80, height: 30 },
      null,
    );

    const scene = indexScene(makeDoc([frame, rect, ellipse, label]));
    const expected = new Set([frame.id, rect.id]);

    assert.deepEqual(marqueeHits(scene, { x: 90, y: 90 }, { x: 150, y: 150 }), expected);
    assert.deepEqual(marqueeHits(scene, { x: 150, y: 150 }, { x: 90, y: 90 }), expected);
    assert.deepEqual(marqueeHits(scene, { x: 150, y: 90 }, { x: 90, y: 150 }), expected);
    assert.deepEqual(marqueeHits(scene, { x: 90, y: 150 }, { x: 150, y: 90 }), expected);

    assert.deepEqual(
      marqueeHits(scene, { x: 500, y: 260 }, { x: 210, y: 90 }),
      new Set([frame.id, ellipse.id, label.id]),
    );
  });

  it("selects along a straight drag and ignores a click or edge contact", () => {
    const box = newLayer(LayerId.make("box"), "Rectangle", {
      x: 100,
      y: 100,
      width: 100,
      height: 100,
    });

    const scene = indexScene(makeDoc([box]));

    assert.deepEqual(marqueeHits(scene, { x: 120, y: 120 }, { x: 120, y: 180 }), new Set([box.id]));
    assert.deepEqual(marqueeHits(scene, { x: 120, y: 120 }, { x: 180, y: 120 }), new Set([box.id]));
    assert.deepEqual(marqueeHits(scene, { x: 120, y: 120 }, { x: 120, y: 120 }), new Set());
    assert.deepEqual(marqueeHits(scene, { x: 0, y: 100 }, { x: 100, y: 200 }), new Set());
    assert.deepEqual(marqueeHits(scene, { x: 200, y: 200 }, { x: 250, y: 250 }), new Set());
    assert.deepEqual(
      marqueeHits(scene, { x: 0, y: 100 }, { x: 100.01, y: 200 }),
      new Set([box.id]),
    );
  });

  it("tests rotated rectangular bounds rather than axis-aligned bounding boxes", () => {
    const diamond: Layer = {
      ...newLayer(LayerId.make("diamond"), "Rectangle", {
        x: 100,
        y: 100,
        width: 100,
        height: 100,
      }),
      rotation: 45,
    };

    const quarterTurn: Layer = {
      ...newLayer(LayerId.make("quarter"), "Frame", {
        x: 300,
        y: 100,
        width: 100,
        height: 100,
      }),
      rotation: 90,
    };

    const scene = indexScene(makeDoc([diamond, quarterTurn]));

    // Empty corner inside the 45-degree rotated square's axis-aligned bounding box.
    assert.deepEqual(marqueeHits(scene, { x: 85, y: 85 }, { x: 110, y: 110 }), new Set());
    // Overlaps the top diamond vertex (which extends up to y = 150 - 50*sqrt(2) ≈ 79.29).
    assert.deepEqual(
      marqueeHits(scene, { x: 145, y: 78 }, { x: 155, y: 85 }),
      new Set([diamond.id]),
    );
    // Exact edge touch on a 90-degree rotated frame must not trigger from trig rounding.
    assert.deepEqual(marqueeHits(scene, { x: 400, y: 100 }, { x: 450, y: 200 }), new Set());
    assert.deepEqual(
      marqueeHits(scene, { x: 399.5, y: 100 }, { x: 450, y: 200 }),
      new Set([quarterTurn.id]),
    );
  });

  it("respects nested ancestor rotations consistently with insideParent", () => {
    const outer: Layer = {
      ...newLayer(LayerId.make("outer"), "Frame", { x: 100, y: 100, width: 200, height: 100 }),
      rotation: 90,
    };

    const inner: Layer = {
      ...newLayer(
        LayerId.make("inner"),
        "Rectangle",
        { x: 10, y: 10, width: 40, height: 20 },
        outer.id,
      ),
      rotation: 45,
    };

    const scene = indexScene(makeDoc([outer, inner]));

    // Outer center is (200, 150). Inner center in outer local space is (30, 20),
    // which is (-70, -30) from outer center. Rotating +90deg maps (-70, -30) -> (30, -70),
    // so inner center in world space is (230, 80).
    const center = { x: 230, y: 80 };
    const localInOuter = insideParent(scene, outer.id, center);
    assert.closeTo(localInOuter.x, 30, 1e-6);
    assert.closeTo(localInOuter.y, 20, 1e-6);

    assert.deepEqual(
      marqueeHits(scene, { x: 228, y: 78 }, { x: 232, y: 82 }),
      new Set([outer.id, inner.id]),
    );

    // Unrotated coordinates of inner (110..150, 110..130) lie outside the rotated outer frame.
    assert.deepEqual(marqueeHits(scene, { x: 110, y: 110 }, { x: 140, y: 130 }), new Set());
  });

  it("clips children by default and propagates unclipped through overflow visible", () => {
    const defaultClip = newLayer(LayerId.make("default-clip"), "Frame", {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });

    const clippedChild = newLayer(
      LayerId.make("clipped-child"),
      "Rectangle",
      { x: 80, y: 20, width: 80, height: 40 },
      defaultClip.id,
    );

    const visibleFrame: Layer = {
      ...newLayer(LayerId.make("visible-frame"), "Frame", {
        x: 300,
        y: 0,
        width: 100,
        height: 100,
      }),
      overflow: "visible",
    };

    const overflowChild = newLayer(
      LayerId.make("overflow-child"),
      "Rectangle",
      { x: 120, y: 20, width: 50, height: 40 },
      visibleFrame.id,
    );

    const scene = indexScene(makeDoc([defaultClip, clippedChild, visibleFrame, overflowChild]));

    // Outside default-clip frame: clipped portion of clippedChild is not hit.
    assert.deepEqual(marqueeHits(scene, { x: 110, y: 20 }, { x: 150, y: 60 }), new Set());
    // Inside default-clip frame: visible slice of clippedChild and its frame are hit.
    assert.deepEqual(
      marqueeHits(scene, { x: 85, y: 25 }, { x: 95, y: 55 }),
      new Set([defaultClip.id, clippedChild.id]),
    );
    // Overflowing child of overflow:visible frame is hit even when marquee misses the frame.
    assert.deepEqual(
      marqueeHits(scene, { x: 430, y: 25 }, { x: 460, y: 55 }),
      new Set([overflowChild.id]),
    );
  });

  it("enforces outer clipping around nested overflow visible frames", () => {
    const outer: Layer = {
      ...newLayer(LayerId.make("outer"), "Frame", { x: 0, y: 0, width: 100, height: 100 }),
      overflow: "hidden",
    };

    const inner: Layer = {
      ...newLayer(
        LayerId.make("inner"),
        "Frame",
        { x: 50, y: 0, width: 100, height: 100 },
        outer.id,
      ),
      overflow: "visible",
    };

    const insideOuter = newLayer(
      LayerId.make("inside-outer"),
      "Rectangle",
      { x: -30, y: 20, width: 20, height: 20 },
      inner.id,
    );

    const outsideOuter = newLayer(
      LayerId.make("outside-outer"),
      "Rectangle",
      { x: 60, y: 20, width: 30, height: 20 },
      inner.id,
    );

    const scene = indexScene(makeDoc([outer, inner, insideOuter, outsideOuter]));

    // Overflows inner to the left (x: 20..40 in outer), still inside outer's clip.
    assert.deepEqual(
      marqueeHits(scene, { x: 25, y: 25 }, { x: 35, y: 35 }),
      new Set([outer.id, insideOuter.id]),
    );

    // Overflows outer to the right (x: 110..140 in outer), clipped away by outer.
    assert.deepEqual(marqueeHits(scene, { x: 115, y: 25 }, { x: 135, y: 35 }), new Set());
  });

  it("accounts for scroll offsets and clips to the scrolled frame viewport", () => {
    const scroller: Layer = {
      ...newLayer(LayerId.make("scroller"), "Frame", { x: 100, y: 100, width: 120, height: 100 }),
      overflow: "scroll",
    };

    const scrolledOut = newLayer(
      LayerId.make("scrolled-out"),
      "Rectangle",
      { x: 10, y: 10, width: 80, height: 40 },
      scroller.id,
    );

    const scrolledIn = newLayer(
      LayerId.make("scrolled-in"),
      "Rectangle",
      { x: 10, y: 210, width: 80, height: 40 },
      scroller.id,
    );

    const rotatedScroller: Layer = {
      ...newLayer(LayerId.make("rotated-scroller"), "Frame", {
        x: 400,
        y: 100,
        width: 100,
        height: 100,
      }),
      rotation: 90,
      overflow: "scroll",
    };

    const rotatedChild = newLayer(
      LayerId.make("rotated-child"),
      "Rectangle",
      { x: 20, y: 120, width: 40, height: 30 },
      rotatedScroller.id,
    );

    const scene = withScroll(
      indexScene(makeDoc([scroller, scrolledOut, scrolledIn, rotatedScroller, rotatedChild])),
      [
        [scroller.id, { x: 0, y: 200 }],
        [rotatedScroller.id, { x: 0, y: 100 }],
      ],
    );

    // At viewport y: 110..150, scrolledIn (content y: 210..250) is visible; scrolledOut is scrolled off top.
    assert.deepEqual(
      marqueeHits(scene, { x: 120, y: 115 }, { x: 150, y: 145 }),
      new Set([scroller.id, scrolledIn.id]),
    );

    // Below the scroller viewport where scrolledIn would sit without scrolling/clipping.
    assert.deepEqual(marqueeHits(scene, { x: 120, y: 315 }, { x: 150, y: 345 }), new Set());

    // Rotated scroller center is (450, 150). With scroll y=100, rotatedChild sits at viewport
    // x: 20..60, y: 20..50 (center 40, 35 -> offset -10, -15 from center).
    // Rotating +90deg maps (-10, -15) -> (15, -10) -> world center (465, 140).
    assert.deepEqual(
      marqueeHits(scene, { x: 462, y: 138 }, { x: 468, y: 142 }),
      new Set([rotatedScroller.id, rotatedChild.id]),
    );
  });

  it("skips complete hidden and locked branches while keeping unlocked visible siblings", () => {
    const lockedFrame: Layer = {
      ...newLayer(LayerId.make("locked-frame"), "Frame", { x: 0, y: 0, width: 100, height: 100 }),
      locked: true,
      overflow: "visible",
    };

    const childInLocked = newLayer(
      LayerId.make("child-in-locked"),
      "Rectangle",
      { x: 10, y: 10, width: 150, height: 40 },
      lockedFrame.id,
    );

    const hiddenFrame: Layer = {
      ...newLayer(LayerId.make("hidden-frame"), "Frame", { x: 200, y: 0, width: 100, height: 100 }),
      hidden: true,
      overflow: "visible",
    };

    const childInHidden = newLayer(
      LayerId.make("child-in-hidden"),
      "Rectangle",
      { x: 10, y: 10, width: 150, height: 40 },
      hiddenFrame.id,
    );

    const openFrame = newLayer(LayerId.make("open-frame"), "Frame", {
      x: 400,
      y: 0,
      width: 120,
      height: 100,
    });

    const lockedLeaf: Layer = {
      ...newLayer(
        LayerId.make("locked-leaf"),
        "Rectangle",
        { x: 10, y: 10, width: 40, height: 40 },
        openFrame.id,
      ),
      locked: true,
    };

    const hiddenLeaf: Layer = {
      ...newLayer(
        LayerId.make("hidden-leaf"),
        "Rectangle",
        { x: 60, y: 10, width: 40, height: 40 },
        openFrame.id,
      ),
      hidden: true,
    };

    const editableLeaf = newLayer(
      LayerId.make("editable-leaf"),
      "Rectangle",
      { x: 10, y: 55, width: 40, height: 30 },
      openFrame.id,
    );

    const scene = indexScene(
      makeDoc([
        lockedFrame,
        childInLocked,
        hiddenFrame,
        childInHidden,
        openFrame,
        lockedLeaf,
        hiddenLeaf,
        editableLeaf,
      ]),
    );

    assert.deepEqual(
      marqueeHits(scene, { x: -10, y: -10 }, { x: 600, y: 120 }),
      new Set([openFrame.id, editableLeaf.id]),
    );
  });

  it("uses measured layer geometry from scene.byId over raw scene.children entries", () => {
    const stack: Layer = {
      ...newLayer(LayerId.make("stack"), "Frame", { x: 50, y: 50, width: 100, height: 100 }),
      layout: {
        direction: "row",
        gap: 10,
        padding: 10,
        align: "start",
        justify: "start",
      },
    };

    const item = newLayer(
      LayerId.make("item"),
      "Rectangle",
      { x: 0, y: 0, width: 20, height: 20 },
      stack.id,
    );

    const rawScene = indexScene(makeDoc([stack, item]));

    // Simulate indexScene(doc, stage) updating scene.byId with measured layout/responsive geometry.
    const measuredScene = withMeasured(rawScene, [
      { ...stack, width: 260, height: 120 },
      { ...item, x: 140, y: 10, width: 90, height: 60 },
    ]);

    // Stale raw item coordinates (50..70, 50..70) do not hit the measured item.
    assert.deepEqual(
      marqueeHits(measuredScene, { x: 52, y: 52 }, { x: 68, y: 68 }),
      new Set([stack.id]),
    );

    // Measured item coordinates (190..280, 60..120) are inside the measured stack (50..310).
    assert.deepEqual(
      marqueeHits(measuredScene, { x: 200, y: 70 }, { x: 250, y: 100 }),
      new Set([stack.id, item.id]),
    );
  });
});
