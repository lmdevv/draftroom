import { LayerId, newLayer, typographyOf, type Layer } from "@draftroom/core";
import { assert, it } from "vitest";
import { typingShift } from "./sizing.ts";

const text = newLayer(LayerId.make("text"), "Text", { x: 0, y: 0, width: 40, height: 20 });

const aligned = (align: "left" | "center" | "right", patch: Partial<Layer> = {}): Layer => ({
  ...text,
  typography: { ...typographyOf(text), align },
  ...patch,
});

const before = { width: 40, height: 20 };

const after = { width: 100, height: 60 };

it("grows text away from the edge or middle it is aligned to", () => {
  assert.deepEqual(typingShift(aligned("left"), before, after), { x: 0, y: 0 });
  assert.deepEqual(typingShift(aligned("center"), before, after), { x: -30, y: 0 });
  assert.deepEqual(typingShift(aligned("right"), before, after), { x: -60, y: 0 });
  assert.deepEqual(typingShift(aligned("left", { verticalAlign: "middle" }), before, after), {
    x: 0,
    y: -20,
  });
  assert.deepEqual(typingShift(aligned("right", { verticalAlign: "bottom" }), before, after), {
    x: -60,
    y: -40,
  });
});

it("keeps the aligned corner in place on a rotated layer", () => {
  // The box turns around its middle, so the top left corner of a quarter turn sits at the top right.
  const corner = ({ x, y }: { x: number; y: number }, size: typeof before) => ({
    x: x + size.width / 2 + size.height / 2,
    y: y + size.height / 2 - size.width / 2,
  });

  const shift = typingShift(aligned("left", { rotation: 90 }), before, after);
  assert.deepEqual(corner(shift, after), corner({ x: 0, y: 0 }, before));
});
