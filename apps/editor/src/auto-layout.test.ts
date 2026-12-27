import { apply, LayerId, newLayer, relativeSizing, type Layer } from "@draftroom/core";
import { assert, it } from "vitest";
import { indexScene } from "./geometry.ts";
import { addAutoLayout, removeAutoLayout } from "./hierarchy.ts";

const id = (name: string) => LayerId.make(name);

const frame = newLayer(id("frame"), "Frame", { x: 0, y: 0, width: 400, height: 300 });

function rectangle(name: string, box: Pick<Layer, "x" | "y" | "width">, more: Partial<Layer> = {}) {
  return { ...newLayer(id(name), "Rectangle", { ...box, height: 50 }, frame.id), ...more };
}

function find(layers: readonly Layer[], name: string) {
  const layer = layers.find((item) => item.id === name);

  if (layer === undefined) throw new Error("Missing " + name);

  return layer;
}

function addLayout(...children: readonly Layer[]) {
  const sheet = { version: 1, name: "Layout", layers: [frame, ...children] } as const;
  const scene = indexScene(sheet);
  const command = addAutoLayout(scene, frame);

  if (command === null) throw new Error("Expected a layout");

  return apply(sheet, command, () => scene.byId).layers;
}

it("a column keeps the width of a Relative child on screen, although its padding leaves less room", () => {
  const layers = addLayout(
    rectangle("half", { x: 100, y: 20, width: 200 }, { widthSizing: relativeSizing(50) }),
    rectangle("other", { x: 100, y: 100, width: 200 }),
  );

  assert.deepEqual(
    [find(layers, "frame").layout?.direction, find(layers, "frame").width],
    ["column", 400],
  );
  const half = find(layers, "half");
  assert.deepEqual(half.widthSizing, relativeSizing(100));
  assert.equal(half.width, 200);
});

it("a side that fits its content makes Relative children Fixed at their size on screen", () => {
  const layers = addLayout(
    rectangle("half", { x: 20, y: 20, width: 100 }, { widthSizing: relativeSizing(25) }),
    rectangle("other", { x: 200, y: 20, width: 100 }),
  );

  assert.deepEqual(
    [find(layers, "frame").layout?.direction, find(layers, "frame").widthSizing],
    ["row", { mode: "hug", min: null, max: null }],
  );
  assert.deepEqual(
    [find(layers, "half").widthSizing?.mode, find(layers, "half").width],
    ["fixed", 100],
  );
});

it("removing the layout leaves a Stretch layer where its shares draw it", () => {
  const stack: Layer = {
    ...frame,
    layout: { direction: "row", gap: 0, padding: 0, align: "start", justify: "start" },
    widthSizing: { mode: "hug", min: null, max: null },
  };

  const badge = rectangle(
    "badge",
    { x: 40, y: 0, width: 200 },
    {
      pins: {
        horizontal: "scale",
        vertical: "start",
        shares: { horizontal: { start: 10, end: 40 } },
      },
    },
  );

  const sheet = { version: 1, name: "Layout", layers: [stack, badge] } as const;
  // The stack has grown since it was saved.
  const grown = indexScene({ ...sheet, layers: [{ ...stack, width: 600 }, badge] });
  const command = removeAutoLayout(grown, stack);

  if (command === null) throw new Error("Expected an edit");
  const { x, width } = find(apply(sheet, command, () => grown.byId).layers, "badge");
  assert.deepEqual([x, width], [60, 300]);
});
