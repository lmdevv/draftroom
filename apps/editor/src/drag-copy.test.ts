import { apply, LayerId, newLayer, type Layer } from "@draftroom/core";
import { assert, it } from "vitest";
import { prepareCopies } from "./drag-copy.ts";
import { indexScene } from "./geometry.ts";
import { adoptEnclosed } from "./hierarchy.ts";

const box = { x: 0, y: 0, width: 40, height: 40 };

const id = (name: string) => LayerId.make(name);

const at = { x: 0, y: 0, rotation: 0 };

function counter() {
  let next = 0;

  return () => id("copy-" + String(next++));
}

it("keeps each copy with its own contents when the move reorders the originals", () => {
  const frame = newLayer(id("frame"), "Frame", { ...box, width: 300 });
  const line = newLayer(id("line"), "Rectangle", box);
  const card = newLayer(id("card"), "Frame", box, frame.id);
  const label = newLayer(id("label"), "Text", box, card.id);
  const doc = { version: 1, name: "Copies", layers: [frame, line, card, label] } as const;

  const moving = new Map<LayerId, Layer>([
    [card.id, card],
    [line.id, line],
  ]);

  const copy = prepareCopies(doc, moving, counter()).place({
    kind: "reparent",
    parent: null,
    placements: new Map([...moving.keys()].map((item) => [item, at])),
  });

  if (copy === null) throw new Error("Expected copies");
  const copies = apply(doc, copy.command).layers.filter((layer) => layer.id.startsWith("copy"));
  const kinds = new Map(copies.map((layer) => [layer.id, layer.kind]));
  assert.deepEqual([...kinds.values()].toSorted(), ["Frame", "Rectangle", "Text"]);
  const text = copies.find((layer) => layer.kind === "Text");
  assert.equal(text?.parent == null ? undefined : kinds.get(text.parent), "Frame");

  if (copy.command.kind !== "duplicate") throw new Error("Expected a duplicate");

  for (const [root, source] of copy.command.sources)
    assert.equal(kinds.get(root), doc.layers.find((layer) => layer.id === source)?.kind);
});

it("a drawn frame freezes a child that filled its parent and leaves changed siblings alone", () => {
  const page = newLayer(id("page"), "Frame", { ...box, width: 400, height: 400 });

  const filled: Layer = {
    ...newLayer(id("filled"), "Rectangle", { x: 0, y: 50, width: 400, height: 40 }, page.id),
    widthSizing: { mode: "fill", min: null, max: null },
  };

  const other = newLayer(id("other"), "Rectangle", { ...box, x: 100, y: 100 }, page.id);
  const doc = { version: 1, name: "Frames", layers: [page, filled, other] } as const;

  const drawn = newLayer(id("drawn"), "Frame", { x: -10, y: 0, width: 420, height: 300 }, page.id);

  const live = { ...doc, layers: [page, filled, { ...other, locked: true }] };
  const command = adoptEnclosed(indexScene(doc), live, { kind: "add", layers: [drawn] });
  const next = apply(live, command).layers;
  const child = next.find((layer) => layer.id === filled.id);
  assert.deepInclude(child, { parent: drawn.id, x: 10, y: 50, width: 400 });
  assert.equal(child?.widthSizing?.mode, "fixed");
  assert.equal(next.find((layer) => layer.id === other.id)?.parent, page.id);
});

it("places a drag copy dropped into a stack into flow at the requested slot", () => {
  const stack: Layer = {
    ...newLayer(id("stack"), "Frame", { ...box, width: 300, height: 120 }),
    layout: { direction: "row", gap: 10, padding: 10, align: "start", justify: "start" },
  };

  const first = newLayer(id("first"), "Rectangle", box, stack.id);
  const second = newLayer(id("second"), "Rectangle", { ...box, x: 60 }, stack.id);
  const loose = newLayer(id("loose"), "Ellipse", { ...box, y: 200 });
  const doc = { version: 1, name: "Stack copy", layers: [stack, first, second, loose] } as const;

  const copy = prepareCopies(doc, new Map([[loose.id, loose]]), counter()).place({
    kind: "reparent",
    parent: stack.id,
    before: second.id,
    placements: new Map([[loose.id, at]]),
  });

  if (copy === null) throw new Error("Expected stack copy");
  assert.equal(copy.command.kind, "add");
  const next = apply(doc, copy.command);
  const children = next.layers.filter((layer) => layer.parent === stack.id);
  assert.deepEqual(
    children.map((layer) => layer.id),
    [first.id, id("copy-0"), second.id],
  );
  assert.isNull(children[1]?.pins);
});
