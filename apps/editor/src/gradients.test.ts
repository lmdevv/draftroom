import { expect, test } from "vitest";
import { LayerId, newLayer } from "@draftroom/core";
import { changeStack } from "./fill-stack.ts";
import { changeFill, isGradient } from "./gradients.ts";

// Each pair is a solid color and the second stop Paper gave the gradient made from it.
test.for([
  ["#000000", "#484848"],
  ["#202020", "#484848"],
  ["#404040", "#595959"],
  ["#606060", "#838383"],
  ["#646464", "#484848"],
  ["#808080", "#5d5d5d"],
  ["#989898", "#707070"],
  ["#dddddd", "#a4a4a4"],
  ["#ffffff", "#bebebe"],
  ["#3366ff", "#173ed6"],
  ["#4a1040", "#692e5d"],
  ["#ff0000", "#c70000"],
  ["#00ff88", "#00c266"],
  ["#ffff00", "#c0c000"],
  ["#ff00ff", "#c900c9"],
  ["#0000aa", "#0331c7"],
  ["#aa0000", "#d33c2f"],
  ["#005500", "#287125"],
] as const)("a gradient made from %s ends in %s", ([color, end]) => {
  const fill = changeFill(color, "linear");

  expect(fill).toEqual({
    kind: "linear",
    angle: 180,
    stops: [
      { position: 0, color, opacity: 1 },
      { position: 100, color: end, opacity: 1 },
    ],
  });
});

test("wide colors keep their color space in a new gradient", () => {
  for (const color of ["color(display-p3 1 0 0)", "oklch(0.7 0.3 150)"]) {
    const fill = changeFill(color, "conic");

    if (!isGradient(fill)) throw new Error("Expected a gradient");
    expect(fill).toMatchObject({ angle: 180 });
    expect(fill.stops[1]?.color.split("(")[0]).toBe(color.split("(")[0]);
  }
});

test("an added fill is an opaque copy of the top color", () => {
  const box = { x: 0, y: 0, width: 80, height: 80 };
  const tile = newLayer(LayerId.make("tile"), "Rectangle", box);
  const layer = { ...tile, fill: "#3366ff", fillOpacity: 0.4 };
  const added = changeStack(layer, { kind: "add" });

  expect(added?.index).toBe(0);
  expect(added?.patch.fillStack?.above).toEqual([
    { fill: "#3366ff", fillOpacity: 1, fillEnabled: true },
  ]);

  const gradient = { ...layer, fill: changeFill("#ff0000", "linear") };
  expect(changeStack(gradient, { kind: "add" })?.patch.fillStack?.above[0]?.fill).toBe("#ff0000");
});
