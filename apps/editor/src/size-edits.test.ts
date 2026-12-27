import {
  apply,
  LayerId,
  newLayer,
  relativeSizing,
  stretchPercent,
  type Layer,
} from "@draftroom/core";
import { assert, it } from "vitest";
import { indexScene } from "./geometry.ts";
import { sizeEdits } from "./size-edits.ts";

const id = (name: string) => LayerId.make(name);

const frame = newLayer(id("frame"), "Frame", { x: 0, y: 0, width: 333, height: 100 });

const child: Layer = {
  ...newLayer(id("child"), "Rectangle", { x: 33, y: 10, width: 51, height: 50 }, frame.id),
  pins: { horizontal: "scale", vertical: "start" },
};

function resize(layer: Layer, next: Parameters<typeof sizeEdits>[3]) {
  const sheet = { version: 1, name: "Size", layers: [frame, layer] } as const;
  const edits = sizeEdits(indexScene(sheet), [layer], "width", next);
  const [, resized = layer] = apply(sheet, { kind: "change", edits }).layers;

  return { resized, count: edits.size };
}

it("a typed percentage becomes the exact share of a Stretch layer", () => {
  const { resized } = resize(child, { kind: "relative", percent: 33.33 });
  assert.equal(stretchPercent(resized, "horizontal", frame), 33.33);
  assert.equal(resized.x, 33);
  assert.equal(resize(resized, { kind: "relative", percent: 33.33 }).count, 0);
});

it("pixels keep the pin of a Stretch layer and end a Relative size", () => {
  const { resized } = resize(child, { kind: "fixed", value: 80 });
  assert.deepEqual([resized.x, resized.width, resized.pins?.horizontal], [33, 80, "scale"]);

  const relative: Layer = { ...child, pins: null, widthSizing: relativeSizing(50) };
  const fixed = resize(relative, { kind: "fixed", value: 80 }).resized;
  assert.deepEqual([fixed.widthSizing?.mode, fixed.width], ["fixed", 80]);
});
