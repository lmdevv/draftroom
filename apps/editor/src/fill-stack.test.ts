import { LayerId, newLayer, orderedFills, type Layer } from "@draftroom/core";
import { expect, it } from "vitest";
import { changeStack, paintLayer, paintPatch } from "./fill-stack.ts";

const paint = (fill: string) => ({ fill, fillEnabled: true, fillOpacity: 1 });

const layer: Layer = {
  ...newLayer(LayerId.make("card"), "Rectangle", { x: 0, y: 0, width: 80, height: 60 }),
  fill: "#222222",
  fillBlendMode: "multiply",
  fillStack: {
    above: [paint("#111111")],
    below: [{ ...paint("#333333"), fillBlendMode: "screen" }],
  },
};

it("shows each row with its own blend mode, not the one of the primary fill", () => {
  expect(paintLayer(layer, 0).fillBlendMode).toBeUndefined();
  expect(paintLayer(layer, 1).fillBlendMode).toBe("multiply");
  expect(paintLayer(layer, 2).fillBlendMode).toBe("screen");

  const recolored = { ...layer, ...paintPatch(layer, 0, { fill: "#ffffff" }) };
  expect(orderedFills(recolored).map((row) => row.fillBlendMode)).toEqual([
    undefined,
    "multiply",
    "screen",
  ]);
});

it("takes the blend mode away together with a removed primary fill", () => {
  const plainBelow: Layer = {
    ...layer,
    fillStack: { above: [], below: [paint("#333333")] },
  };

  expect(changeStack(plainBelow, { kind: "remove", index: 0 })?.patch).toMatchObject({
    fill: "#333333",
    fillBlendMode: "normal",
  });
  expect(changeStack(layer, { kind: "remove", index: 1 })?.patch).toMatchObject({
    fill: "#333333",
    fillBlendMode: "screen",
  });
});
