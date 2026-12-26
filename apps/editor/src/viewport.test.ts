import { describe, expect, it } from "vitest";
import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { branchBounds, visibleRootIds } from "./viewport.ts";

const square: Layer = {
  ...newLayer(LayerId.make("square"), "Rectangle", { x: 100, y: -800, width: 40, height: 40 }),
  shadows: [
    { x: 900, y: 0, blur: 0, spread: 0, color: "#000000", opacity: 1, visible: true, inset: false },
  ],
};

const bounds = (layer: Layer) =>
  branchBounds(indexScene({ version: 1, name: "Bounds", layers: [layer] }), layer);

describe("painted bounds", () => {
  it("turns a shadow with its layer, so a layer above the view stays drawn", () => {
    const turned = { ...square, rotation: 90 };
    const box = bounds(turned);
    expect(box.x).toBeCloseTo(100);
    expect(box.y).toBeCloseTo(-800);
    expect(box.width).toBeCloseTo(40);
    expect(box.height).toBeCloseTo(940);

    const scene = indexScene({ version: 1, name: "Bounds", layers: [turned] });
    const view = { x: 0, y: 0, width: 400, height: 300 };
    expect(visibleRootIds(scene, view, new Set())).toEqual(new Set([turned.id]));
  });

  it("mirrors a shadow with its layer", () => {
    expect(bounds({ ...square, flipX: true })).toMatchObject({ x: -800, width: 940 });
  });

  it("turns drop shadows too", () => {
    const box = bounds({ ...square, rotation: 90, shadowType: "drop" });
    expect(box.y + box.height).toBeCloseTo(140);
  });
});
