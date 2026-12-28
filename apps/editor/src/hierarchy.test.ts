import { assert, it } from "vitest";
import { apply, LayerId, newLayer, type Layer } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { relocate } from "./hierarchy.ts";

it("marks dropped layers Absolute with start pins when relocating into a flex frame with absolute=true", () => {
  const stack: Layer = {
    ...newLayer(LayerId.make("stack"), "Frame", { x: 100, y: 100, width: 300, height: 200 }),
    layout: { direction: "row", gap: 12, padding: 16, align: "start", justify: "start" },
  };

  const flowChild = newLayer(
    LayerId.make("slot"),
    "Rectangle",
    { x: 0, y: 0, width: 80, height: 60 },
    stack.id,
  );

  const outside = newLayer(LayerId.make("outside"), "Rectangle", {
    x: 150,
    y: 350,
    width: 60,
    height: 40,
  });

  const doc = { version: 1, name: "ModDrop", layers: [stack, flowChild, outside] } as const;
  const scene = indexScene(doc);

  const command = relocate(scene, outside.id, stack.id, { x: 40, y: -180 }, { absolute: true });
  assert.isNotNull(command);

  const after = apply(doc, command);
  const dropped = after.layers.find((item) => item.id === outside.id);
  assert.isDefined(dropped);
  assert.equal(dropped.parent, stack.id);
  assert.deepEqual(dropped.pins, { horizontal: "start", vertical: "start" });
  assert.equal(dropped.x, 90);
  assert.equal(dropped.y, 70);
});
