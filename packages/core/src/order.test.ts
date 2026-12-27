import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { apply, newLayer } from "./index.ts";
import { documentSchema, LayerId, validTree, type Layer, type Sheet } from "./model.ts";
import { orderLayers, type LayerOrder } from "./order.ts";

const box = { x: 0, y: 0, width: 40, height: 20 };

const id = (name: string) => LayerId.make(name);

const frame = (name: string, parent: LayerId | null = null, flags?: Partial<Layer>): Layer => ({
  ...newLayer(id(name), "Frame", box, parent),
  ...flags,
});

const rect = (name: string, parent: LayerId | null = null, flags?: Partial<Layer>): Layer => ({
  ...newLayer(id(name), "Rectangle", box, parent),
  ...flags,
});

const sheet = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Order", layers });

const idsOf = (doc: Sheet) => doc.layers.map((layer) => layer.id);

const dirs: readonly LayerOrder[] = ["front", "back", "forward", "backward"];

const pick = (...names: readonly string[]) => new Set(names.map(id));

it("partitions for front/back and steps runs once for forward/backward", () => {
  const flat = sheet([rect("a"), rect("b"), rect("c"), rect("d"), rect("e")]);
  const pair = pick("b", "d");
  const runs = pick("a", "b", "d");
  assert.deepEqual(idsOf(orderLayers(flat, pair, "front")), ["a", "c", "e", "b", "d"]);
  assert.deepEqual(idsOf(orderLayers(flat, pair, "back")), ["b", "d", "a", "c", "e"]);
  assert.deepEqual(idsOf(orderLayers(flat, pair, "forward")), ["a", "c", "b", "e", "d"]);
  assert.deepEqual(idsOf(orderLayers(flat, pair, "backward")), ["b", "a", "d", "c", "e"]);
  assert.deepEqual(idsOf(orderLayers(flat, runs, "forward")), ["c", "a", "b", "e", "d"]);
  assert.deepEqual(idsOf(orderLayers(flat, runs, "backward")), ["a", "b", "d", "c", "e"]);

  const three = sheet([rect("a"), rect("b"), rect("c")]);
  assert.deepEqual(idsOf(orderLayers(three, pick("a", "c"), "forward")), ["b", "a", "c"]);
  assert.deepEqual(idsOf(orderLayers(three, pick("a", "c"), "backward")), ["a", "c", "b"]);
});

it("returns the same sheet by reference for no-ops and boundaries", () => {
  const flat = sheet([rect("a"), rect("b"), rect("c"), rect("d")]);
  const single = sheet([rect("only")]);

  for (const dir of dirs) {
    assert.strictEqual(orderLayers(flat, new Set(), dir), flat);
    assert.strictEqual(orderLayers(flat, pick("missing"), dir), flat);
    assert.strictEqual(orderLayers(single, pick("only"), dir), single);
    assert.strictEqual(orderLayers(flat, pick("a", "b", "c", "d"), dir), flat);
  }

  assert.strictEqual(orderLayers(flat, pick("c", "d"), "front"), flat);
  assert.strictEqual(orderLayers(flat, pick("c", "d"), "forward"), flat);
  assert.strictEqual(orderLayers(flat, pick("a", "b"), "back"), flat);
  assert.strictEqual(orderLayers(flat, pick("a", "b"), "backward"), flat);
});

it("protects locked and hidden layers while counting unselected ones in order", () => {
  const locked = frame("locked", null, { locked: true });
  const hidden = frame("hidden", null, { hidden: true });
  const underLocked = rect("ul", locked.id);
  const underHidden = rect("uh", hidden.id);
  const doc = sheet([rect("a"), locked, underLocked, hidden, underHidden, rect("d")]);

  for (const dir of dirs)
    assert.strictEqual(orderLayers(doc, pick("locked", "hidden", "ul", "uh"), dir), doc);

  const stepped = orderLayers(doc, pick("a", "locked"), "forward");
  assert.deepEqual(idsOf(stepped), ["locked", "ul", "a", "hidden", "uh", "d"]);
  assert.strictEqual(stepped.layers[0], locked);
  assert.strictEqual(stepped.layers[1], underLocked);
  assert.strictEqual(stepped.layers[3], hidden);
  assert.isTrue(validTree(stepped));

  const fronted = orderLayers(doc, pick("a", "uh"), "front");
  assert.deepEqual(idsOf(fronted), ["locked", "ul", "hidden", "uh", "d", "a"]);
  assert.strictEqual(fronted.layers[0], locked);
  assert.strictEqual(fronted.layers[2], hidden);
});

it("suppresses selected descendants and updates multiple parents in one pass", () => {
  const f1 = frame("f1");
  const f2 = frame("f2");

  const doc = sheet([
    f1,
    rect("a1", f1.id),
    rect("a2", f1.id),
    f2,
    rect("b1", f2.id),
    rect("b2", f2.id),
  ]);

  const movedAncestor = orderLayers(doc, pick("f1", "a1"), "front");
  assert.deepEqual(idsOf(movedAncestor), ["f2", "b1", "b2", "f1", "a1", "a2"]);
  assert.isTrue(validTree(movedAncestor));
  assert.strictEqual(orderLayers(doc, pick("f2", "b1"), "front"), doc);

  const multiParent = orderLayers(doc, pick("a1", "b1"), "forward");
  assert.deepEqual(idsOf(multiParent), ["f1", "a2", "a1", "f2", "b2", "b1"]);
  assert.isTrue(validTree(multiParent));

  const mixedDepth = orderLayers(doc, pick("a1", "f1"), "back");
  assert.strictEqual(mixedDepth, doc);

  const crossBranch = orderLayers(doc, pick("a2", "f2"), "backward");
  assert.deepEqual(idsOf(crossBranch), ["f2", "b1", "b2", "f1", "a2", "a1"]);
  assert.isTrue(validTree(crossBranch));
});

it.effect("preserves parent-first validity for interleaved input", () =>
  Effect.gen(function* () {
    const f1 = frame("f1");
    const f2 = frame("f2");
    const interleaved = sheet([f1, f2, rect("a1", f1.id), rect("b1", f2.id), rect("a2", f1.id)]);
    assert.isTrue(validTree(interleaved));
    assert.strictEqual(orderLayers(interleaved, pick("f2"), "front"), interleaved);

    const movedRoot = orderLayers(interleaved, pick("f1"), "front");
    assert.deepEqual(idsOf(movedRoot), ["f2", "b1", "f1", "a1", "a2"]);
    assert.deepEqual(yield* Schema.decodeEffect(documentSchema)(movedRoot), movedRoot);

    const movedChild = orderLayers(interleaved, pick("a1"), "front");
    assert.deepEqual(idsOf(movedChild), ["f1", "a2", "a1", "f2", "b1"]);
    assert.deepEqual(yield* Schema.decodeEffect(documentSchema)(movedChild), movedChild);
  }),
);

it("handles deep nesting without recursion", () => {
  const depth = 4000;
  const root = frame("f0");
  const layers: Layer[] = [root];
  let parent: LayerId = root.id;

  for (let index = 1; index < depth; index++) {
    const node = frame("f" + String(index), parent);
    layers.push(node);
    parent = node.id;
  }

  layers.push(rect("leaf1", parent), rect("leaf2", parent));
  const deep = sheet(layers);
  const reordered = orderLayers(deep, pick("leaf1"), "forward");
  assert.isTrue(validTree(reordered));
  assert.equal(reordered.layers.at(-2)?.id, id("leaf2"));
  assert.equal(reordered.layers.at(-1)?.id, id("leaf1"));

  const lockedDeep = sheet([{ ...root, locked: true }, ...layers.slice(1)]);
  assert.strictEqual(orderLayers(lockedDeep, pick("leaf1"), "forward"), lockedDeep);
});

it("stacks children in the given order with their branches and leaves other layers alone", () => {
  const layout = {
    direction: "row",
    gap: 8,
    padding: 4,
    align: "start",
    justify: "start",
  } as const;

  const pins = { horizontal: "end", vertical: "start" } as const;

  const doc = sheet([
    rect("before"),
    frame("board"),
    frame("right", id("board"), { pins }),
    rect("leaf", id("right")),
    rect("ghost", id("board"), { hidden: true }),
    rect("left", id("board")),
    rect("after"),
  ]);

  const command = {
    kind: "stack",
    id: id("board"),
    patch: { layout },
    children: [id("left"), id("right"), id("after")],
  } as const;

  const next = apply(doc, command);
  assert.deepEqual(idsOf(next), ["before", "board", "left", "ghost", "right", "leaf", "after"]);
  assert.deepEqual(next.layers[1]?.layout, layout);
  assert.isNull(next.layers[4]?.pins);
  assert.isTrue(validTree(next));

  const held = sheet([
    frame("board"),
    rect("fixed", id("board"), { pins, locked: true }),
    rect("second", id("board")),
    rect("first", id("board")),
  ]);

  const kept = apply(held, { ...command, children: [id("first"), id("second"), id("fixed")] });
  assert.deepEqual(idsOf(kept), ["board", "fixed", "first", "second"]);
  assert.deepEqual(kept.layers[1], held.layers[1]);

  const locked = sheet([frame("board", null, { locked: true })]);
  assert.strictEqual(apply(locked, command), locked);
});

it("steps only past the siblings that flow in a stack", () => {
  const stack = newLayer(LayerId.make("steps"), "Frame", { x: 0, y: 0, width: 90, height: 30 });
  const child = (name: string) => newLayer(LayerId.make(name), "Rectangle", stack, stack.id);
  const [a, b, c] = [child("a"), child("b"), child("c")];
  const pins = { horizontal: "start", vertical: "start" } as const;
  const doc = { version: 1, name: "Steps", layers: [stack, a, { ...b, pins }, c] } as const;

  const step = (moved: LayerId, direction: "forward" | "backward") =>
    apply(doc, { kind: "order", ids: new Set([moved]), direction, flow: true });

  assert.strictEqual(step(c.id, "forward"), doc);
  assert.deepEqual(
    step(a.id, "forward").layers.map((layer) => layer.id),
    [stack.id, c.id, b.id, a.id],
  );
});
