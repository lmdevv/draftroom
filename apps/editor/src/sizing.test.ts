import { LayerId, newLayer, typographyOf, type Layer } from "@draftroom/core";
import { assert, it } from "vitest";
import { shownSizing, typingShift } from "./sizing.ts";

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

const row: Layer = {
  ...newLayer(LayerId.make("row"), "Frame", { x: 0, y: 0, width: 400, height: 100 }),
  layout: { direction: "row", gap: 0, padding: 0, align: "start", justify: "start" },
};

const chip = newLayer(
  LayerId.make("chip"),
  "Rectangle",
  { x: 0, y: 0, width: 80, height: 50 },
  row.id,
);

it("says how a side gets its size when flex sizing overrules the saved mode", () => {
  const mode = (otherStyles: Layer["otherStyles"], drawn = 80, patch: Partial<Layer> = {}) =>
    shownSizing(
      "fixed",
      { ...chip, ...(otherStyles !== undefined && { otherStyles }), ...patch },
      { parent: row, side: "width", drawn },
    );

  assert.equal(mode(undefined), "fixed");
  assert.equal(mode({ "flex-grow": "2" }, 200), "fill");
  assert.equal(mode({ "flex-grow": "2" }, 80, { otherStylesDisabled: ["flex-grow"] }), "fixed");
  assert.equal(
    mode({ "flex-grow": "2" }, 80, { pins: { horizontal: "start", vertical: "start" } }),
    "fixed",
  );
  assert.equal(mode({ "flex-grow": "0", "flex-basis": "30%" }, 120), "flex");
  assert.equal(mode({ "flex-shrink": "1" }), "fixed");
  assert.equal(mode({ "flex-shrink": "1" }, 60), "flex");

  const growing = { ...chip, otherStyles: { "flex-grow": "1" } };
  const across = { parent: row, side: "height", drawn: 50 } as const;
  assert.equal(shownSizing("fixed", growing, across), "fixed");
});
