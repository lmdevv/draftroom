import { assert, it } from "@effect/vitest";
import { Predicate } from "effect";
import {
  ColorTokenId,
  LayerId,
  apply,
  collectSelectionColors,
  defaultShaderFill,
  fromSheet,
  isShaderFill,
  newLayer,
  patchLayer,
  reconcileTokens,
  replaceSelectionColor,
  replaceSelectionColorOpacity,
  selectionColorScope,
  typographyOf,
  withSheet,
  type ColorToken,
  type Layer,
  type Sheet,
} from "./index.ts";

it("collects distinct colors with layer counts across fills, gradients, borders, outlines, shadows, text, and runs", () => {
  const shared = "#6346ed";
  const accentId = ColorTokenId.make("accent");
  const tokens: readonly ColorToken[] = [{ id: accentId, name: "Accent", value: shared }];

  const frame: Layer = {
    ...newLayer(LayerId.make("frame"), "Frame", { x: 0, y: 0, width: 320, height: 220 }),
    fill: "#ffffff",
    border: { width: 2, color: shared },
  };

  const gradientBox: Layer = {
    ...newLayer(
      LayerId.make("grad"),
      "Rectangle",
      { x: 10, y: 10, width: 80, height: 80 },
      frame.id,
    ),
    fill: {
      kind: "linear",
      angle: 90,
      stops: [
        { position: 0, color: "#6346ED", opacity: 1 },
        { position: 100, color: "#0ea5e9", opacity: 1 },
      ],
    },
    outline: { width: 3, style: "dashed", color: shared, offset: 4, enabled: true },
    shadows: [
      { inset: false, visible: true, x: 0, y: 4, blur: 8, spread: 0, color: shared, opacity: 0.4 },
    ],
  };

  const copy: Layer = {
    ...newLayer(LayerId.make("copy"), "Text", { x: 10, y: 100, width: 200, height: 40 }, frame.id),
    text: "Hello World",
    fill: "#111827",
    runs: [{ start: 6, end: 11, color: shared }],
  };

  const tokenized: Layer = {
    ...newLayer(LayerId.make("tok"), "Ellipse", { x: 110, y: 10, width: 50, height: 50 }, frame.id),
    fill: shared,
    fillToken: accentId,
  };

  const lockedChild: Layer = {
    ...newLayer(
      LayerId.make("locked"),
      "Rectangle",
      { x: 180, y: 10, width: 40, height: 40 },
      frame.id,
    ),
    fill: "#ef4444",
    locked: true,
  };

  const outsideTokenized: Layer = {
    ...newLayer(LayerId.make("outside"), "Rectangle", { x: 400, y: 10, width: 50, height: 50 }),
    fill: shared,
    fillToken: accentId,
  };

  const sheet: Sheet = {
    version: 1,
    name: "Colors",
    layers: [frame, gradientBox, copy, tokenized, lockedChild, outsideTokenized],
  };

  const scope = selectionColorScope(sheet.layers, [frame]);
  assert.equal(scope.length, 4);

  const entries = collectSelectionColors(scope, tokens);
  const sharedEntry = entries.find((entry) => entry.color.toLowerCase() === shared);
  assert.isDefined(sharedEntry);
  assert.equal(sharedEntry.layerCount, 4);
  assert.deepEqual(sharedEntry.tokenNames, ["Accent"]);
  assert.isUndefined(entries.find((entry) => entry.color === "#ef4444"));

  const replacement = "#059669";
  const edits = replaceSelectionColor(scope, shared, replacement);
  assert.equal(edits.size, 4);

  const nextSheet = apply(sheet, { kind: "change", edits });
  const design = { ...fromSheet(sheet), colorTokens: tokens };
  const reconciled = reconcileTokens(withSheet(design, nextSheet), design);
  const updated = reconciled.pages[0].layers;

  // Frame border updated
  assert.equal(updated[0]?.border?.color, replacement);
  // Gradient stop, outline, and shadow updated
  const nextGrad = updated[1];
  assert.isDefined(nextGrad);

  if (!Predicate.isString(nextGrad.fill) && nextGrad.fill.kind === "linear") {
    assert.equal(nextGrad.fill.stops[0]?.color, replacement);
    assert.equal(nextGrad.fill.stops[1]?.color, "#0ea5e9");
  } else {
    assert.fail("Expected linear gradient");
  }

  assert.equal(nextGrad.outline?.color, replacement);
  assert.equal(nextGrad.shadows?.[0]?.color, replacement);

  // Rich text run updated
  assert.equal(updated[2]?.runs?.[0]?.color, replacement);

  // Selected token-bound layer detached cleanly; unselected sibling keeps token & original color.
  assert.equal(updated[3]?.fill, replacement);
  assert.isUndefined(updated[3]?.fillToken);
  assert.equal(updated[5]?.fill, shared);
  assert.equal(updated[5]?.fillToken, accentId);
});

it("lists and replaces shader settings and underline colors", () => {
  const box = { x: 0, y: 0, width: 80, height: 60 };
  const shader = defaultShaderFill("dot-grid");

  const pattern: Layer = {
    ...newLayer(LayerId.make("pattern"), "Rectangle", box),
    fill: {
      ...shader,
      params: {
        ...shader.params,
        colorBack: "#ffffff00",
        colorFill: "#12345680",
        colorStroke: "#abcdef",
      },
    },
  };

  const label = newLayer(LayerId.make("label"), "Text", box);

  const underlined: Layer = {
    ...label,
    fill: "#111827",
    typography: {
      ...typographyOf(label),
      decoration: "underline",
      underline: { color: "#123456" },
    },
  };

  const layers = [pattern, underlined];
  const entry = collectSelectionColors(layers).find((item) => item.color === "#123456");
  assert.strictEqual(entry?.layerCount, 2);
  assert.isFalse(collectSelectionColors(layers).some((item) => item.color === "#ffffff"));

  const edits = replaceSelectionColor(layers, "#123456", "#00ff00");
  const fill = edits.get(pattern.id)?.fill;

  if (fill === undefined || Predicate.isString(fill) || !isShaderFill(fill))
    throw new Error("Expected a shader fill");
  assert.strictEqual(fill.params.colorFill, "#00ff0080");
  assert.strictEqual(fill.params.colorStroke, "#abcdef");
  assert.strictEqual(edits.get(underlined.id)?.typography?.underline?.color, "#00ff00");
});

const edge = (color: string, visible: boolean) =>
  visible ? { color, width: 2 } : { color, width: 2, visible };

const bordered = (shown: string): Layer => ({
  ...newLayer(LayerId.make("box-" + shown), "Rectangle", { x: 0, y: 0, width: 80, height: 60 }),
  fill: "#ffffff",
  border: {
    ...edge("#000001", shown === "top"),
    sides: {
      right: edge("#000002", shown === "right"),
      bottom: edge("#000003", shown === "bottom"),
      left: edge("#000004", shown === "left"),
    },
  },
});

it("leaves hidden border sides out of the selection colors and of a replacement", () => {
  const colors = new Map([
    ["top", "#000001"],
    ["right", "#000002"],
    ["bottom", "#000003"],
    ["left", "#000004"],
  ]);

  for (const [shown, visibleColor] of colors) {
    const layer = bordered(shown);
    assert.sameMembers(
      collectSelectionColors([layer]).map((item) => item.color),
      ["#ffffff", visibleColor],
      shown,
    );

    for (const color of colors.values())
      assert.strictEqual(
        replaceSelectionColor([layer], color, "#ff0000").size,
        color === visibleColor ? 1 : 0,
        shown + " " + color,
      );
  }
});

function patchAll(
  layers: readonly Layer[],
  edits: ReturnType<typeof replaceSelectionColor>,
): readonly Layer[] {
  return layers.map((layer) => patchLayer(layer, edits.get(layer.id) ?? {}));
}

it("keeps the held uses apart after they get the color of another use", () => {
  const box = { x: 0, y: 0, width: 80, height: 60 };

  const layerOf = (id: string, fill: string): Layer => ({
    ...newLayer(LayerId.make(id), "Rectangle", box),
    fill,
  });

  const layers = [layerOf("a", "#ff0000"), layerOf("b", "#ff0000"), layerOf("c", "#0000ff")];
  const red = collectSelectionColors(layers).find((entry) => entry.color === "#ff0000");
  assert.isDefined(red);
  assert.isFalse(red.held);

  const merged = patchAll(layers, replaceSelectionColor(layers, "#ff0000", "#0000ff", red.uses));
  assert.lengthOf(collectSelectionColors(merged), 1);

  const entries = collectSelectionColors(merged, undefined, red.uses);
  assert.deepEqual(
    entries.map(({ color, layerCount, held }) => ({ color, layerCount, held })),
    [
      { color: "#0000ff", layerCount: 2, held: true },
      { color: "#0000ff", layerCount: 1, held: false },
    ],
  );

  const next = patchAll(merged, replaceSelectionColor(merged, "#0000ff", "#00ff00", red.uses));
  assert.deepEqual(
    next.map(({ fill }) => fill),
    ["#00ff00", "#00ff00", "#0000ff"],
  );

  // Someone else recolored one of the held uses.
  const split = next.map((layer) =>
    layer.id === "a" ? patchLayer(layer, { fill: "#123456" }) : layer,
  );

  assert.isFalse(collectSelectionColors(split, undefined, red.uses).some((entry) => entry.held));

  // An opacity edit reaches the held uses alone, too.
  const faded = patchAll(merged, replaceSelectionColorOpacity(merged, "#0000ff", 0.3, red.uses));
  assert.deepEqual(
    faded.map(({ fillOpacity = 1 }) => fillOpacity),
    [0.3, 0.3, 1],
  );
});

it("orders selection colors by count then contents before frame, exposes layerIds and edits opacity atomically", () => {
  const frame: Layer = {
    ...newLayer(LayerId.make("frame"), "Frame", { x: 0, y: 0, width: 300, height: 200 }),
    fill: "#eeeeee",
  };

  const redWithBlue: Layer = {
    ...newLayer(
      LayerId.make("red-1"),
      "Rectangle",
      { x: 10, y: 10, width: 60, height: 60 },
      frame.id,
    ),
    fill: "#ff0000",
    fillOpacity: 0.5,
    border: { width: 2, color: "#0000ff", opacity: 0.75 },
  };

  const redTwo: Layer = {
    ...newLayer(
      LayerId.make("red-2"),
      "Rectangle",
      { x: 80, y: 10, width: 60, height: 60 },
      frame.id,
    ),
    fill: "#ff0000",
    fillOpacity: 0.5,
  };

  const greenBase = newLayer(
    LayerId.make("green"),
    "Text",
    { x: 10, y: 90, width: 120, height: 30 },
    frame.id,
  );

  const greenText: Layer = {
    ...greenBase,
    fill: "#008800",
    typography: {
      ...typographyOf(greenBase),
      decoration: "underline",
      underline: { color: "#123456", opacity: 0.6, colorEnabled: false },
    },
  };

  const all = [frame, redWithBlue, redTwo, greenText];
  const scope = selectionColorScope(all, [frame]);
  const entries = collectSelectionColors(scope);

  // Exact measured order: FF0000 (2), 0000FF (1), 008800 (1), EEEEEE (1); hidden underline color excluded.
  assert.deepEqual(
    entries.map((entry) => [entry.color, entry.layerCount]),
    [
      ["#ff0000", 2],
      ["#0000ff", 1],
      ["#008800", 1],
      ["#eeeeee", 1],
    ],
  );
  assert.deepEqual(entries[0]?.layerIds, [redWithBlue.id, redTwo.id]);
  assert.strictEqual(entries[0]?.opacity, 0.5);
  assert.strictEqual(entries[1]?.opacity, 0.75);
  assert.strictEqual(entries[2]?.opacity, 1);

  // Mixed opacity across uses reports undefined; replacing opacity updates every use.
  const mixedScope = selectionColorScope(
    [frame, redWithBlue, { ...redTwo, fillOpacity: 1 }, greenText],
    [frame],
  );

  assert.isUndefined(collectSelectionColors(mixedScope)[0]?.opacity);

  const opacityEdits = replaceSelectionColorOpacity(mixedScope, "#ff0000", 0.25);
  assert.strictEqual(opacityEdits.size, 2);
  assert.strictEqual(opacityEdits.get(redWithBlue.id)?.fillOpacity, 0.25);
  assert.strictEqual(opacityEdits.get(redTwo.id)?.fillOpacity, 0.25);
});

it("reads and sets the opacity of a color on a part of a text, together with its fill", () => {
  const red = "#ff0000";

  const text: Layer = {
    ...newLayer(LayerId.make("words"), "Text", { x: 0, y: 0, width: 200, height: 40 }),
    text: "Red word",
    fill: red,
    runs: [{ start: 4, end: 8, color: red, bold: true }],
  };

  const fadedPatch = replaceSelectionColorOpacity([text], red, 0.4).get(text.id);
  const faded: Layer = fadedPatch === undefined ? text : patchLayer(text, fadedPatch);
  assert.strictEqual(faded.fillOpacity, 0.4);
  assert.deepEqual(faded.runs, [{ start: 4, end: 8, color: red, bold: true, colorOpacity: 0.4 }]);
  assert.strictEqual(collectSelectionColors([faded])[0]?.opacity, 0.4);
  assert.strictEqual(replaceSelectionColorOpacity([faded], red, 0.4).size, 0);

  // A word with an opacity of its own makes the field mixed.
  assert.isUndefined(collectSelectionColors([{ ...faded, fillOpacity: 1 }])[0]?.opacity);

  const opaque = replaceSelectionColorOpacity([faded], red, 1).get(text.id);
  assert.deepEqual(opaque?.runs, text.runs);

  // A new color keeps the opacity.
  const blue = replaceSelectionColor([faded], red, "#0000ff").get(text.id);
  assert.strictEqual(blue?.runs?.[0]?.colorOpacity, 0.4);
});
