import { assert, it } from "vitest";
import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { indexScene, insideParent, localPoint } from "./geometry.ts";
import {
  dragSpacingLayout,
  flexLayoutOf,
  paddingOf,
  spacingControls,
  withPadding,
} from "./spacing-handles.ts";

function flexSheet(extra: Partial<Layer> = {}): Sheet {
  const frame: Layer = {
    ...newLayer(LayerId.make("flex"), "Frame", { x: 100, y: 100, width: 320, height: 140 }),
    layout: { direction: "row", gap: 16, padding: 20, align: "center", justify: "start" },
    ...extra,
  };

  const first = newLayer(
    LayerId.make("a"),
    "Rectangle",
    { x: 20, y: 30, width: 70, height: 80 },
    frame.id,
  );

  const second = newLayer(
    LayerId.make("b"),
    "Rectangle",
    { x: 106, y: 30, width: 70, height: 80 },
    frame.id,
  );

  const third = newLayer(
    LayerId.make("c"),
    "Rectangle",
    { x: 192, y: 30, width: 70, height: 80 },
    frame.id,
  );

  return { version: 1, name: "Flex", layers: [frame, first, second, third] };
}

it("places padding handles on all four edges and gap handles between adjacent flow children", () => {
  const doc = flexSheet();
  const scene = indexScene(doc);
  const frame = scene.byId.get(LayerId.make("flex"));
  assert.isDefined(frame);

  const controls = spacingControls(scene, frame, 1);
  const kinds = controls.map((control) => control.kind);
  assert.deepEqual(kinds, [
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "gap",
    "gap",
  ]);

  // Gap handles sit centered between adjacent children, never overlapping them.
  const gaps = controls.filter((control) => control.kind === "gap");
  assert.equal(gaps[0]?.x, 98);
  assert.equal(gaps[1]?.x, 184);
  assert.equal(gaps[0]?.y, 70);
});

it("edits gap and independent padding edges, clamps only padding at zero, and collapses uniform padding", () => {
  const layout = {
    direction: "row" as const,
    gap: 16,
    padding: 20,
    align: "center" as const,
    justify: "start" as const,
  };

  const widerGap = dragSpacingLayout(layout, "gap", { x: 12, y: 0 });
  assert.equal(widerGap.layout.gap, 40);
  assert.equal(widerGap.reading, "Gap · 40px");

  const overlap = dragSpacingLayout(layout, "gap", { x: -14, y: 0 });
  assert.equal(overlap.layout.gap, -12);
  assert.equal(overlap.reading, "Gap · -12px");
  assert.equal(dragSpacingLayout(layout, "gap", { x: -9000, y: 0 }).layout.gap, -10_000);

  const clampedPad = dragSpacingLayout(layout, "padding-top", { x: 0, y: -100 });
  assert.equal(paddingOf(clampedPad.layout).top, 0);

  const leftPad = dragSpacingLayout(layout, "padding-left", { x: 10, y: 0 });
  assert.deepEqual(paddingOf(leftPad.layout), { top: 20, right: 20, bottom: 20, left: 40 });
  assert.equal(leftPad.reading, "Left padding · 40px");

  const both = dragSpacingLayout(layout, "padding-right", { x: -10, y: 0 }, { symmetric: true });
  assert.deepEqual(paddingOf(both.layout), { top: 20, right: 40, bottom: 20, left: 40 });
  assert.equal(both.reading, "Padding X · 40px");

  const stepped = dragSpacingLayout(layout, "padding-top", { x: 0, y: 11 }, { stepped: true });
  assert.deepEqual(paddingOf(stepped.layout), { top: 40, right: 20, bottom: 20, left: 20 });

  const collapsed = withPadding(leftPad.layout, { top: 24, right: 24, bottom: 24, left: 24 });
  assert.isUndefined(collapsed.paddingSides);
  assert.equal(collapsed.padding, 24);
});

it("projects world drag deltas accurately on rotated and flipped flex frames", () => {
  // 90deg rotated + horizontally flipped frame:
  // layerMatrix(90, flipX=true) = [[0, -1], [-1, 0]] (local +x points UP? Wait: sx=-1, cos=0, sin=1 => a=0, b=-1, c=-1, d=0).
  // Dragging in world -y direction increases local +x!
  const doc = flexSheet({ rotation: 90, flipX: true });
  const scene = indexScene(doc);
  const frame = scene.byId.get(LayerId.make("flex"));
  assert.isDefined(frame);

  const local = localPoint(frame);
  const start = local(insideParent(scene, frame.parent, { x: 260, y: 170 }));
  const end = local(insideParent(scene, frame.parent, { x: 260, y: 150 }));
  const delta = { x: end.x - start.x, y: end.y - start.y };

  assert.closeTo(delta.x, 20, 1e-6);
  assert.closeTo(delta.y, 0, 1e-6);

  const layout = flexLayoutOf(frame);
  assert.isDefined(layout);
  const updated = dragSpacingLayout(layout, "gap", delta);
  assert.equal(updated.layout.gap, 56);
});

it("puts gap handles between the children that CSS order draws next to each other", () => {
  const doc = flexSheet();

  // The list says A, B, C and the canvas draws B, C, A.
  const at = new Map([
    ["a", 192],
    ["b", 20],
    ["c", 106],
  ]);

  const scene = indexScene({
    ...doc,
    layers: doc.layers.map((layer) =>
      Object.assign({}, layer, {
        x: at.get(layer.id) ?? layer.x,
        ...(layer.id === "a" && { otherStyles: { order: "1" } }),
      }),
    ),
  });

  const frame = scene.byId.get(LayerId.make("flex"));
  assert.isDefined(frame);
  const gaps = spacingControls(scene, frame, 1).filter((control) => control.kind === "gap");
  assert.deepEqual(
    gaps.map(({ band }) => [band.x, band.width]),
    [
      [90, 16],
      [176, 16],
    ],
  );
});
