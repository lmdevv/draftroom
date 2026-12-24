import { assert, it } from "vitest";
import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { copies, duplicateOffset, duplicateOrigins, type DuplicateOrigins } from "./geometry.ts";

const sheet = (...layers: Layer[]): Sheet => ({ version: 1, name: "Duplicate", layers });

const poses = (layers: readonly Layer[]) =>
  layers.map((item) => [item.parent, item.x, item.y, item.rotation]);

const rect = (id: string, x: number, y: number, rotation = 0, parent: LayerId | null = null) => ({
  ...newLayer(LayerId.make(id), "Rectangle", { x, y, width: 60, height: 40 }, parent),
  rotation,
});

const frame = (id: string, x: number, y = 0, parent: LayerId | null = null) =>
  newLayer(LayerId.make(id), "Frame", { x, y, width: 60, height: 40 }, parent);

let seq = 0;

const step = (doc: Sheet, ids: readonly LayerId[], previous?: DuplicateOrigins) =>
  copies(doc, new Set(ids), () => LayerId.make(`copy-${++seq}`), previous);

it("repeats translation and accumulating rotation across two rounds while preserving fields", () => {
  const origin = { ...rect("a", 10, 20, 5), name: "Card", opacity: 0.5, fill: "#112233" };
  const dragged = { ...origin, id: LayerId.make("a1"), x: 50, y: 5, rotation: 20 };
  assert.deepEqual(poses(step(sheet(origin), [origin.id]).layers), [
    [null, 10 + duplicateOffset, 20 + duplicateOffset, 5],
  ]);

  const origins1 = duplicateOrigins([origin], [dragged.id]);
  assert.deepEqual(origins1.get(dragged.id), { parent: null, x: 10, y: 20, rotation: 5 });

  const round1 = step(sheet(origin, dragged), [dragged.id], origins1);
  const [copy1] = round1.layers;
  assert.isDefined(copy1);
  assert.deepEqual(poses(round1.layers), [[null, 90, -10, 35]]);
  assert.deepEqual([copy1.name, copy1.opacity, copy1.fill], ["Card", 0.5, "#112233"]);

  const origins2 = duplicateOrigins([dragged], round1.roots);
  const round2 = step(sheet(origin, dragged, copy1), round1.roots, origins2);
  assert.deepEqual(poses(round2.layers), [[null, 130, -25, 50]]);
});

it("preserves nested document order and descendant transforms when repeating a subtree", () => {
  const board = frame("board", 0);
  const pins = { horizontal: "end", vertical: "center" } as const;
  const sourceCard = frame("card-0", 20, 10, board.id);
  const card = { ...sourceCard, id: LayerId.make("card-1"), x: 100, y: 40, rotation: 10, pins };
  const badge = { ...rect("badge", 12, 18, -5, card.id), pins };
  const label = { ...rect("label", 30, 50, 8, card.id), name: "Label" };

  const origins = duplicateOrigins([sourceCard], [card.id]);
  const result = step(sheet(board, card, badge, label), [card.id], origins);
  const [nextCard, nextBadge, nextLabel] = result.layers;
  assert.isDefined(nextCard);
  assert.deepEqual(result.roots, [nextCard.id]);
  assert.deepEqual(poses(result.layers), [
    [board.id, 180, 70, 20],
    [nextCard.id, 12, 18, -5],
    [nextCard.id, 30, 50, 8],
  ]);
  assert.deepEqual([nextCard.pins, nextBadge?.pins, nextLabel?.name], [pins, pins, "Label"]);
});

it("steps matching multi-root sets and falls back on missing or mismatched origins", () => {
  const a0 = rect("a0", 0, 0, 0);
  const b0 = rect("b0", 10, 20, 15);
  const a1 = rect("a1", 30, 10, 5);
  const b1 = rect("b1", 40, 30, 25);
  const doc = sheet(a1, b1);
  assert.equal(duplicateOrigins([a0, b0], [a1.id]).size, 0);
  assert.equal(duplicateOrigins([a0, b0], [a1.id, a1.id]).size, 0);

  const origins = duplicateOrigins([a0, b0], [a1.id, b1.id]);
  assert.deepEqual(poses(step(doc, [b1.id, a1.id], origins).layers), [
    [null, 60, 20, 10],
    [null, 70, 40, 35],
  ]);
  assert.deepEqual(poses(step(doc, [a1.id, b1.id], duplicateOrigins([a0], [a1.id])).layers), [
    [null, 50, 30, 5],
    [null, 60, 50, 25],
  ]);
  assert.deepEqual(poses(step(doc, [a1.id], origins).layers), [[null, 50, 30, 5]]);
});

it("falls back for the whole set when any root changes parent", () => {
  const frameA = frame("frame-a", 0);
  const frameB = frame("frame-b", 240);
  const a0 = rect("a0", 0, 0, 0, frameA.id);
  const b0 = rect("b0", 10, 10, 0, frameA.id);
  const a1 = rect("a1", 40, 0, 15, frameA.id);
  const b1 = rect("b1", 50, 10, 15, frameB.id);
  const origins = duplicateOrigins([a0, b0], [a1.id, b1.id]);
  const result = step(sheet(frameA, frameB, a1, b1), [a1.id, b1.id], origins);
  assert.deepEqual(poses(result.layers), [
    [frameA.id, 60, 20, 15],
    [frameB.id, 70, 30, 15],
  ]);
});
