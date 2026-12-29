import { assert, it } from "vitest";
import { apply, isHollow, LayerId, newLayer, type Layer } from "./index.ts";
import { layerStyle, type StyleHost } from "./layer-style.ts";

const id = (name: string) => LayerId.make(name);

const box = { x: 0, y: 0, width: 200, height: 80 };

const place = { x: 5, y: 6, rotation: 0 };

const flow = { direction: "row", gap: 0, padding: 0, align: "start", justify: "start" } as const;

const outer: Layer = { ...newLayer(id("outer"), "Frame", box), layout: flow };

const inner = newLayer(id("inner"), "Frame", box, outer.id);

const dot = newLayer(id("dot"), "Rectangle", box, inner.id);

const last = newLayer(id("last"), "Rectangle", box, outer.id);

const shader: StyleHost["shader"] = () => ({
  backgroundImage: "none",
  backgroundSize: "auto",
  backgroundOrigin: "border-box",
});

const blank = newLayer(id("blank"), "Frame", box);

it("ungroups filled, nested and empty frames, and puts children where their frame was", () => {
  // The child is stored after a sibling of its frame.
  const doc = { version: 1, name: "Frames", layers: [outer, inner, last, dot, blank] } as const;

  const next = apply(doc, {
    kind: "ungroup",
    ids: new Set([inner.id, blank.id]),
    placements: new Map([[dot.id, place]]),
  });

  assert.deepEqual(
    next.layers.map((layer) => [layer.id, layer.parent]),
    [
      [outer.id, null],
      [dot.id, outer.id],
      [last.id, outer.id],
    ],
  );
});

it("keeps an absolute child of a stack absolute in the stack around it", () => {
  const pins = { horizontal: "end", vertical: "start" } as const;
  const badge = { ...newLayer(id("badge"), "Ellipse", box, inner.id), pins };
  const placements = new Map([dot, badge].map((layer) => [layer.id, place]));

  const freed = (layout: Layer["layout"]) => {
    const frame = layout === undefined ? inner : { ...inner, layout };
    const doc = { version: 1, name: "Badge", layers: [outer, frame, dot, badge] } as const;
    const next = apply(doc, { kind: "ungroup", ids: new Set([inner.id]), placements });

    return next.layers.slice(1).map((layer) => [layer.id, layer.pins ?? null]);
  };

  assert.deepEqual(freed(flow), [
    [dot.id, null],
    [badge.id, pins],
  ]);
  // In a plain frame, pins only say how a child follows a resize.
  assert.deepEqual(freed(undefined), [
    [dot.id, null],
    [badge.id, null],
  ]);
});

it("keeps a component whole and refuses an ungroup without every position", () => {
  const doc = { version: 1, name: "Frames", layers: [outer, inner, dot] } as const;

  assert.strictEqual(
    apply(doc, { kind: "ungroup", ids: new Set([inner.id]), placements: new Map() }),
    doc,
  );
});

it("a fitted stack without a flow keeps its last size", () => {
  const hug = { mode: "hug", min: null, max: null } as const;
  const stack = { ...outer, widthSizing: hug, heightSizing: hug };
  const pinned: Layer = { ...last, pins: { horizontal: "start", vertical: "start" } };
  assert.isFalse(isHollow(stack, [last, pinned]));
  assert.isTrue(isHollow(stack, [pinned]));
  assert.isTrue(isHollow(stack, undefined));
  assert.include(layerStyle(stack, undefined, shader), { width: "max-content" });
  assert.include(layerStyle(stack, undefined, shader, { hollow: true }), {
    width: 200,
    height: 80,
  });
});

it("keeps the children of an absolute frame out of the stack around it", () => {
  const pins = { horizontal: "end", vertical: "start" } as const;
  const doc = { version: 1, name: "Pins", layers: [outer, { ...inner, pins }, dot, last] } as const;

  const next = apply(doc, {
    kind: "ungroup",
    ids: new Set([inner.id]),
    placements: new Map([[dot.id, place]]),
  });

  assert.deepInclude(
    next.layers.find((layer) => layer.id === dot.id),
    { ...place, parent: outer.id, pins },
  );
});

it("dissolves only the outer one of two nested frames", () => {
  const doc = { version: 1, name: "Nested", layers: [outer, inner, dot, last] } as const;

  const next = apply(doc, {
    kind: "ungroup",
    ids: new Set([outer.id, inner.id]),
    placements: new Map([inner.id, dot.id, last.id].map((item) => [item, place])),
  });

  assert.deepEqual(
    next.layers.map((layer) => [layer.id, layer.parent]),
    [
      [inner.id, null],
      [dot.id, inner.id],
      [last.id, null],
    ],
  );
});
