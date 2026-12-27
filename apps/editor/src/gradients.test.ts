import { expect, test } from "vitest";
import { LayerId, newLayer, sampleGradientAt } from "@draftroom/core";
import { changeStack } from "./fill-stack.ts";
import {
  addStop,
  appendSampledStop,
  changeFill,
  distributeStops,
  isGradient,
  isSizedRadial,
  moveStopPosition,
  removeStop,
  reverseStops,
  rotateLinearGradient,
  setStopHint,
  type Gradient,
} from "./gradients.ts";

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
    mix: "oklab",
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
    expect(fill).toMatchObject({ angle: 180, mix: "oklab" });
    expect(fill.stops[1]?.color.split("(")[0]).toBe(color.split("(")[0]);
  }
});

test("new radial is a nearest-side circle in oklab and kind switches keep stops, hints, and mixing", () => {
  const radial = changeFill("#3366ff", "radial", { width: 120, height: 80 });

  if (!isGradient(radial) || !isSizedRadial(radial)) throw new Error("Expected sized radial");
  expect(radial.mix).toBe("oklab");
  expect(radial.x).toBe(50);
  expect(radial.y).toBe(50);
  expect(radial.radius.x).toBeCloseTo(33.3333, 3);
  expect(radial.radius.y).toBe(50);

  const hinted = {
    ...radial,
    mix: "oklch" as const,
    stops: setStopHint(radial.stops, 0, 28.91),
  };

  const toLinear = changeFill(hinted, "linear", { width: 120, height: 80 });
  const toConic = changeFill(toLinear, "conic", { width: 120, height: 80 });
  const backToRadial = changeFill(toConic, "radial", { width: 120, height: 80 });

  if (!isGradient(toLinear) || !isGradient(toConic) || !isGradient(backToRadial))
    throw new Error("Expected gradients");

  expect(toLinear.mix).toBe("oklch");
  expect(toLinear.stops).toEqual(hinted.stops);
  expect(toConic.mix).toBe("oklch");
  expect(toConic.stops).toEqual(hinted.stops);
  expect(backToRadial.mix).toBe("oklch");
  expect(backToRadial.stops).toEqual(hinted.stops);

  // Legacy sRGB gradient preserves omitted mix across kind switches.
  const legacyLinear = {
    kind: "linear" as const,
    angle: 90,
    stops: hinted.stops,
  };

  const legacyConic = changeFill(legacyLinear, "conic", { width: 120, height: 80 });

  if (!isGradient(legacyConic)) throw new Error("Expected conic");
  expect(legacyConic.mix).toBeUndefined();
  expect(legacyConic.stops).toEqual(hinted.stops);
});

test("rotateLinearGradient preserves pixel span length and normalizes 0/270 to 180/90 with reversed stops", () => {
  const box = { width: 120, height: 80 };

  const start = {
    kind: "linear" as const,
    angle: 180,
    mix: "oklab" as const,
    stops: [
      { position: 0, color: "#112233", opacity: 1, hint: 28.91 },
      { position: 100, color: "#ffd680", opacity: 1 },
    ],
  };

  const step1 = rotateLinearGradient(start, box);
  expect(step1.angle).toBe(90);
  expect(step1.stops[0]?.position).toBeCloseTo(16.6667, 3);
  expect(step1.stops[1]?.position).toBeCloseTo(83.3333, 3);
  expect(step1.stops[0]?.hint).toBeCloseTo(35.94, 2);
  expect(step1.stops[0]?.color).toBe("#112233");

  const step2 = rotateLinearGradient(step1, box);
  expect(step2.angle).toBe(180);
  expect(step2.stops[0]?.position).toBe(0);
  expect(step2.stops[1]?.position).toBe(100);
  expect(step2.stops[0]?.hint).toBeCloseTo(71.09, 2);
  expect(step2.stops[0]?.color).toBe("#ffd680");

  const step3 = rotateLinearGradient(step2, box);
  expect(step3.angle).toBe(90);
  expect(step3.stops[0]?.position).toBeCloseTo(16.6667, 3);
  expect(step3.stops[1]?.position).toBeCloseTo(83.3333, 3);
  expect(step3.stops[0]?.hint).toBeCloseTo(64.06, 2);
  expect(step3.stops[0]?.color).toBe("#ffd680");

  const step4 = rotateLinearGradient(step3, box);
  expect(step4.angle).toBe(180);
  expect(step4.stops[0]?.position).toBe(0);
  expect(step4.stops[1]?.position).toBe(100);
  expect(step4.stops[0]?.hint).toBeCloseTo(28.91, 2);
  expect(step4.stops[0]?.color).toBe("#112233");
});

test("a tall layer keeps every stop through Rotate, past the box as Paper stores them", () => {
  const box = { width: 80, height: 120 };

  const start: Gradient = {
    kind: "linear",
    angle: 180,
    mix: "oklab",
    stops: [
      { position: 0, color: "#dddddd", opacity: 1 },
      { position: 10, color: "#123456", opacity: 1, hint: 80 },
      { position: 100, color: "#a4a4a4", opacity: 1 },
    ],
  };

  const once = rotateLinearGradient(start, box);
  expect(once.angle).toBe(90);
  expect(once.stops.map((stop) => stop.position)).toEqual([-25, -10, 125]);
  expect(once.stops[1]?.hint).toBe(95);

  let turned = once;

  for (let turn = 1; turn < 4; turn++) turned = rotateLinearGradient(turned, box);
  expect(turned).toEqual(start);
});

test("changing the gradient type keeps its reach on tall and wide layers", () => {
  const tall = { width: 80, height: 120 };
  const linear = changeFill("#dddddd", "linear", tall);

  if (!isGradient(linear) || linear.kind !== "linear") throw new Error("Expected linear");
  const turned = rotateLinearGradient(linear, tall);

  // Measured in Paper on an 80 by 120 layer.
  for (const fill of ["#dddddd", linear, turned]) {
    const radial = changeFill(fill, "radial", tall);
    expect(radial).toMatchObject({ kind: "radial", radius: { x: 75, y: 50 }, x: 50, y: 50 });
    expect(isGradient(radial) && radial.stops.map((stop) => stop.position)).toEqual([0, 100]);
  }

  const partial = changeFill(
    { ...turned, stops: moveStopPosition(turned.stops, 0, 12.8) },
    "radial",
    tall,
  );

  expect(isGradient(partial) && partial.stops[0]?.position).toBeCloseTo(25.2, 9);
  expect(isGradient(partial) && partial.stops[1]?.position).toBe(100);

  const wideRadial = {
    kind: "radial" as const,
    radius: { x: 168.75, y: 112.5 },
    x: 50,
    y: 50,
    stops: linear.stops,
  };

  const back = changeFill(wideRadial, "linear", tall);
  expect(isGradient(back) && back.stops.map((stop) => stop.position)).toEqual([-62.5, 162.5]);
  expect(changeFill(back, "radial", tall)).toEqual(wideRadial);
  expect(changeFill(turned, "conic", tall)).toMatchObject({ angle: 90, stops: linear.stops });
});

test("distributeStops spaces stops evenly and removes hints, and reverseStops mirrors hints", () => {
  const stops = [
    { position: 5, color: "#111111", opacity: 1, hint: 12 },
    { position: 25, color: "#555555", opacity: 0.8, hint: 40 },
    { position: 70, color: "#999999", opacity: 0.6, hint: 90 },
    { position: 95, color: "#eeeeee", opacity: 1 },
  ];

  const distributed = distributeStops(stops);
  expect(distributed.map((s) => s.position)).toEqual([0, 33.33, 66.67, 100]);
  expect(distributed.every((s) => s.hint === undefined)).toBe(true);

  const reaching = distributeStops([
    { position: -25, color: "#111111", opacity: 1 },
    { position: 0, color: "#555555", opacity: 1 },
    { position: 125, color: "#eeeeee", opacity: 1 },
  ]);

  expect(reaching.map((s) => s.position)).toEqual([-25, 50, 125]);

  const reversed = reverseStops(stops);
  expect(reversed.map((s) => s.position)).toEqual([5, 30, 75, 95]);
  expect(reversed.map((s) => s.hint)).toEqual([10, 60, 88, undefined]);
});

test("addStop samples visible color with mixing and hint and halves the left hint", () => {
  const stops = [
    { position: 0, color: "#ff0000", opacity: 1, hint: 28.91 },
    { position: 100, color: "#0000ff", opacity: 1 },
  ];

  const oklabAdded = addStop(stops, { mix: "oklab" });
  const oklchAdded = addStop(stops, { mix: "oklch" });
  const expectedOklab = sampleGradientAt(stops, 50, "oklab");
  const expectedOklch = sampleGradientAt(stops, 50, "oklch");

  expect(oklabAdded[1]?.position).toBe(50);
  expect(oklabAdded[1]?.color).toBe(expectedOklab.color);
  expect(oklabAdded[0]?.hint).toBeCloseTo(14.455, 3);
  expect(oklabAdded[1]?.hint).toBeUndefined();

  expect(oklchAdded[1]?.color).toBe(expectedOklch.color);
  expect(oklchAdded[1]?.color).not.toBe(oklabAdded[1]?.color);

  // Edge: hint equal to left or right stop.
  const leftStep = addStop(
    [
      { position: 0, color: "#ff0000", opacity: 1, hint: 0 },
      { position: 100, color: "#0000ff", opacity: 1 },
    ],
    { mix: "oklab" },
  );

  expect(leftStep[1]?.color).toBe("#0000ff");
  expect(leftStep[0]?.hint).toBe(0);

  const rightStep = addStop(
    [
      { position: 0, color: "#ff0000", opacity: 1, hint: 100 },
      { position: 100, color: "#0000ff", opacity: 1 },
    ],
    { mix: "oklab" },
  );

  expect(rightStep[1]?.color).toBe("#ff0000");
  expect(rightStep[0]?.hint).toBe(50);

  // Moving and removing stops keeps hints valid.
  const moved = moveStopPosition(oklabAdded, 1, 80);
  expect(moved[0]?.hint).toBeCloseTo((14.455 / 50) * 80, 3);
  const removed = removeStop(oklabAdded, 2);
  expect(removed).toHaveLength(2);
  expect(removed[1]?.hint).toBeUndefined();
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

test("appendSampledStop turns a solid into a linear gradient and appends evenly spread stops", () => {
  const first = appendSampledStop("#112233", "#aa0000");

  expect(first).toEqual({
    kind: "linear",
    angle: 180,
    mix: "oklab",
    stops: [
      { position: 0, color: "#112233", opacity: 1 },
      { position: 100, color: "#aa0000", opacity: 1 },
    ],
  });

  if (first === undefined) throw new Error("Expected gradient");
  const second = appendSampledStop(first, "#00bb00");
  expect(second).toEqual({
    kind: "linear",
    angle: 180,
    mix: "oklab",
    stops: [
      { position: 0, color: "#112233", opacity: 1 },
      { position: 50, color: "#aa0000", opacity: 1 },
      { position: 100, color: "#00bb00", opacity: 1 },
    ],
  });

  if (second === undefined) throw new Error("Expected gradient");
  const third = appendSampledStop(second, "#0000cc");
  expect(third?.stops).toEqual([
    { position: 0, color: "#112233", opacity: 1 },
    { position: 33.33, color: "#aa0000", opacity: 1 },
    { position: 66.67, color: "#00bb00", opacity: 1 },
    { position: 100, color: "#0000cc", opacity: 1 },
  ]);

  // Radial and conic gradients keep their kind and geometry while appending at the end.
  const radial: Gradient = {
    kind: "radial",
    x: 40,
    y: 60,
    radius: { x: 30, y: 45 },
    mix: "oklch",
    stops: [
      { position: 0, color: "#ff0000", opacity: 1, hint: 25 },
      { position: 100, color: "#0000ff", opacity: 0.5 },
    ],
  };

  const extended = appendSampledStop(radial, "#00ff00");
  expect(extended).toEqual({
    kind: "radial",
    x: 40,
    y: 60,
    radius: { x: 30, y: 45 },
    mix: "oklch",
    stops: [
      { position: 0, color: "#ff0000", opacity: 1 },
      { position: 50, color: "#0000ff", opacity: 0.5 },
      { position: 100, color: "#00ff00", opacity: 1 },
    ],
  });

  // Image fills are not converted.
  expect(
    appendSampledStop(
      { kind: "image", src: "data:image/png;base64,AA==", width: 10, height: 10, fit: "cover" },
      "#ff0000",
    ),
  ).toBeUndefined();
});
