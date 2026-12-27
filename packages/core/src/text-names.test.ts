import { assert, it } from "@effect/vitest";
import {
  apply,
  LayerId,
  nameFromText,
  newLayer,
  type Layer,
  type Patch,
  type Sheet,
} from "./index.ts";

const box = { x: 0, y: 0, width: 120, height: 40 };

const label = newLayer(LayerId.make("label"), "Text", box);

const change = (layer: Layer, patch: Patch) => {
  const sheet: Sheet = { version: 1, name: "Pier", layers: [layer] };

  return apply(sheet, { kind: "change", edits: new Map([[layer.id, patch]]) }).layers[0];
};

it("names text after its first twenty letters on one line", () => {
  assert.equal(nameFromText("Hi"), "Hi");
  assert.equal(nameFromText("One two three four five six"), "One two three four f…");
  assert.equal(nameFromText("12345678901234567890"), "12345678901234567890");
  assert.equal(nameFromText("  First\n Second  line "), "First Second line");
  assert.equal(nameFromText("⛵️".repeat(3)), "⛵️".repeat(3));
  assert.equal(nameFromText(" \n "), "Text");
});

it("keeps the name in step with the words until someone renames the layer", () => {
  const ferry = change(label, { text: "Ferry" });
  assert.equal(ferry?.name, "Ferry");
  assert.equal(ferry && change(ferry, { text: "Night ferry" })?.name, "Night ferry");
  assert.equal(change({ ...label, name: "Sign" }, { text: "Ferry" })?.name, "Sign");
  assert.equal(change(label, { text: "Ferry", name: "Sign" })?.name, "Sign");
  assert.equal(change(label, { fontSize: 40 })?.name, "Text");
  // An instance follows the names of its main component.
  assert.equal(
    change({ ...label, sourceNodeId: LayerId.make("main") }, { text: "Ferry" })?.name,
    "Text",
  );
});

const convert = (layer: Layer) =>
  apply(
    { version: 1, name: "Pier", layers: [layer] },
    { kind: "shape", ids: new Set([layer.id]), layerKind: "Frame" },
  ).layers[0];

it("turns a rectangle into a frame that keeps its look and its own name", () => {
  const tile = { ...newLayer(LayerId.make("tile"), "Rectangle", box), radius: 12, fill: "#2f6f8f" };

  assert.deepEqual(convert(tile), { ...tile, kind: "Frame", name: "Frame", overflow: "visible" });
  assert.equal(convert({ ...tile, name: "Deck" })?.name, "Deck");
  const round = { ...tile, kind: "Ellipse" } as const;
  assert.deepEqual(convert(round), round);
});
