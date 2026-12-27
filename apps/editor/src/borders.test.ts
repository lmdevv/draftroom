import { LayerId, newLayer, type Border, type Layer } from "@draftroom/core";
import { expect, it } from "vitest";
import { arrangementEdits } from "./arrange.ts";
import { borderOverlay, innerRadius } from "./borders.ts";
import { fitFrame } from "./fit-frame.ts";
import { contentOffset, indexScene, paddingBox } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";

const line = { color: "#643223", width: 10 };

const border: Border = {
  ...line,
  sides: {
    left: { ...line, width: 8 },
    right: { ...line, width: 4 },
    bottom: { ...line, width: 6 },
  },
};

const frame: Layer = {
  ...newLayer(LayerId.make("shoal"), "Frame", { x: 0, y: 0, width: 340, height: 168 }),
  border,
};

const child = newLayer(
  LayerId.make("marker"),
  "Rectangle",
  { x: 0, y: 0, width: 40, height: 32 },
  frame.id,
);

const sheet = { version: 1, name: "Shoal", layers: [frame, child] } as const;

it("uses both sides of each axis for positioning, alignment and fitting", () => {
  const scene = indexScene(sheet);
  expect(contentOffset(scene, frame)).toEqual({ x: -8, y: -10 });
  expect(paddingBox(frame)).toEqual({ width: 328, height: 152 });
  expect(arrangementEdits(scene, [child], { axis: "x", mode: "end" }).get(child.id)).toMatchObject({
    x: 288,
  });
  expect(arrangementEdits(scene, [child], { axis: "y", mode: "end" }).get(child.id)).toMatchObject({
    y: 120,
  });
  expect(fitFrame(scene, frame).get(frame.id)).toMatchObject({ width: 52, height: 48 });
  const hidden = { ...frame, border: { ...border, enabled: false } };
  expect(paddingBox(hidden)).toEqual({ width: 340, height: 168 });
});

it("rotates the extra paint about the layer center and excludes disabled paint", () => {
  const outside: Layer = { ...frame, border: { ...border, placement: "outside" } };
  expect(exportBounds(outside)).toEqual({ x: -8, y: -10, width: 352, height: 184 });
  const rotated = exportBounds({ ...outside, rotation: 90 });
  expect(rotated.x).toBeCloseTo(80);
  expect(rotated.y).toBeCloseTo(-94);
  expect(rotated.width).toBeCloseTo(184);
  expect(rotated.height).toBeCloseTo(352);
  expect(
    exportBounds({ ...frame, border: { ...border, placement: "outside", enabled: false } }),
  ).toEqual({ x: 0, y: 0, width: 340, height: 168 });
});

it("shrinks corners that do not fit before it takes the border off them", () => {
  const none = { ...line, width: 0 };

  const wide: Layer = {
    ...frame,
    width: 200,
    height: 100,
    radius: 999,
    border: { ...line, width: 12, sides: { right: none, bottom: none, left: none } },
  };

  // Two corners of 50 px share each short side. The border takes 12 px off the top ones.
  expect(innerRadius(wide)).toBe("50px 50px 50px 50px / 38px 38px 50px 50px");

  // The left side holds 80 + 10 px in 60 px, so every corner becomes two thirds as large.
  expect(
    innerRadius({
      ...wide,
      width: 120,
      height: 60,
      border: { ...line, width: 2 },
      radius: { topLeft: 80, topRight: 10, bottomRight: 10, bottomLeft: 10 },
    }),
  ).toBe("51.333px 4.667px 4.667px 4.667px / 51.333px 4.667px 4.667px 4.667px");
});

it("gives the inside of a centered border its own corners", () => {
  const plain: Layer = { ...frame, radius: 16, border: { ...line, placement: "center" } };

  expect(innerRadius(plain)).toBe("11px");
  expect(innerRadius({ ...plain, border: { ...line, placement: "outside" } })).toBe("inherit");
  expect(innerRadius({ ...plain, radius: 0 })).toBe("inherit");
});

it("treats a hidden border side as zero width in content box, layout, alignment, fitting, overlay and export bounds", () => {
  const topHidden: Border = { ...border, visible: false };
  const hiddenTopFrame: Layer = { ...frame, border: topHidden };
  const scene = indexScene({ version: 1, name: "TopHidden", layers: [hiddenTopFrame, child] });

  // Top is hidden (width 0), right is 4, bottom is 6, left is 8.
  expect(contentOffset(scene, hiddenTopFrame)).toEqual({ x: -8, y: 0 });
  expect(paddingBox(hiddenTopFrame)).toEqual({ width: 328, height: 162 });
  expect(arrangementEdits(scene, [child], { axis: "y", mode: "end" }).get(child.id)).toMatchObject({
    y: 130,
  });
  expect(fitFrame(scene, hiddenTopFrame).get(hiddenTopFrame.id)).toMatchObject({
    width: 52,
    height: 38,
  });

  const outsideHiddenTop: Layer = {
    ...frame,
    border: { ...topHidden, placement: "outside" },
  };

  expect(exportBounds(outsideHiddenTop)).toEqual({ x: -8, y: 0, width: 352, height: 174 });
  const overlay = borderOverlay(outsideHiddenTop);
  expect(overlay).toBeDefined();
  expect(overlay?.top).toBe(0);
  expect(overlay?.borderTop).toBeUndefined();
  expect(overlay?.borderBottom).toBe("6px solid #643223");
  expect(overlay?.borderLeft).toBe("8px solid #643223");
});
