import {
  ClientId,
  LayerId,
  OperationSeq,
  ServerSeq,
  SyncPatch,
  applyPatch,
  buildUndoPatch,
  canonicalDesignJson,
  captureUndoEntry,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  newLayer,
  normalizeReplica,
  orderedFills,
  rebasePending,
  type DesignFile,
  type FillPaint,
  type Layer,
  type OpId,
  type Patch,
  type Replica,
} from "@draftroom/core";
import { Schema, Struct } from "effect";
import { assert, describe, it } from "vitest";
import { changeStack, paintPatch } from "./fill-stack.ts";

const rect = LayerId.make("rect");

const codec = Schema.fromJsonString(SyncPatch);

const encode = Schema.encodeSync(codec);

const decode = Schema.decodeSync(codec, { onExcessProperty: "error" });

/** Patches travel as JSON, and the other side refuses keys it does not know. */
const send = (patch: SyncPatch) => decode(encode(patch));

const opId = (client: string, seq: number): OpId => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(seq),
});

const paint = (fill: string, fillOpacity = 1): FillPaint => ({
  fill,
  fillEnabled: true,
  fillOpacity,
});

function withLayer(design: DesignFile, change: (layer: Layer) => Layer): DesignFile {
  const [page, ...rest] = design.pages;

  return {
    ...design,
    pages: [
      { ...page, layers: page.layers.map((layer) => (layer.id === rect ? change(layer) : layer)) },
      ...rest,
    ],
  };
}

function layerOf(design: DesignFile): Layer {
  const layer = design.pages[0].layers.find((item) => item.id === rect);
  assert.isDefined(layer);

  return layer;
}

function roomOf(rows: readonly FillPaint[], primary: number): DesignFile {
  const layer = newLayer(rect, "Rectangle", { x: 0, y: 0, width: 80, height: 60 });

  return withLayer(fromSheet({ version: 1, name: "Fills", layers: [layer] }), (item) => ({
    ...item,
    ...rows[primary],
    fillStack: { above: rows.slice(0, primary), below: rows.slice(primary + 1) },
  }));
}

type Edit = (layer: Layer) => Patch;

const move =
  (from: number, to: number): Edit =>
  (layer) =>
    changeStack(layer, { kind: "move", from, to })?.patch ?? {};

const remove =
  (index: number): Edit =>
  (layer) =>
    changeStack(layer, { kind: "remove", index })?.patch ?? {};

const add: Edit = (layer) => changeStack(layer, { kind: "add" })?.patch ?? {};

const recolor =
  (index: number, fill: string): Edit =>
  (layer) =>
    paintPatch(layer, index, { fill });

function edited(design: DesignFile, edit: Edit): DesignFile {
  return withLayer(design, (layer) => {
    const next = { ...layer, ...edit(layer) };

    return next.fillBlendMode === "normal" ? Struct.omit(next, ["fillBlendMode"]) : next;
  });
}

const patchFor = (replica: Replica, edit: Edit, id: OpId) =>
  send(diffReplica(replica, edited(normalizeReplica(replica), edit), id));

const colors = (replica: Replica) =>
  orderedFills(layerOf(normalizeReplica(replica))).map((row) => row.fill);

/** Two people edit the same version. Returns the room after each delivery order, and undoes A's. */
function race(start: DesignFile, a: Edit, b: Edit) {
  const replica = designToReplica(start);
  const first = patchFor(replica, a, opId("a", 1));
  const second = patchFor(replica, b, opId("b", 1));
  const undo = captureUndoEntry(replica, first);

  const deliver = (patches: readonly SyncPatch[]) => rebasePending(replica, patches);

  const undone = (room: Replica) =>
    applyPatch(room, send(buildUndoPatch(room, undo, opId("a", 2)).patch), ServerSeq.make(3));

  const rooms = [deliver([first, second]), deliver([second, first])];

  return { rooms, undone: rooms.map(undone) };
}

const abc = () =>
  roomOf([paint("#000001"), ...["#00000a", "#00000b", "#00000c"].map((fill) => paint(fill))], 0);

describe("fills that two people edit at once", () => {
  it("keeps every paint once when both reorder", () => {
    for (const room of race(abc(), move(1, 2), move(2, 3)).rooms)
      assert.sameMembers(colors(room), ["#000001", "#00000a", "#00000b", "#00000c"]);
  });

  it("recolors the moved fill, not the one that took its place", () => {
    for (const room of race(abc(), move(1, 2), recolor(1, "#ff0000")).rooms)
      assert.deepEqual(colors(room), ["#000001", "#00000b", "#ff0000", "#00000c"]);
  });

  it("recolors the right fill after a delete above it", () => {
    for (const room of race(abc(), remove(1), recolor(2, "#ff0000")).rooms)
      assert.deepEqual(colors(room), ["#000001", "#ff0000", "#00000c"]);
  });

  it("recolors the old top fill when a new one repeats its color", () => {
    const start = roomOf([paint("#00000a"), paint("#000001")], 1);

    for (const room of race(start, add, recolor(0, "#ff0000")).rooms)
      assert.deepEqual(colors(room), ["#00000a", "#ff0000", "#000001"]);
  });

  it("keeps the fills that both people add to a plain layer", () => {
    const start = withLayer(roomOf([paint("#000001")], 0), (layer) =>
      Struct.omit(layer, ["fillStack"]),
    );

    const { rooms, undone } = race(start, add, add);

    for (const room of rooms) assert.lengthOf(colors(room), 3);

    for (const room of undone) assert.lengthOf(colors(room), 2);
  });

  it("gives an edit of a deleted primary fill to that fill, also after an undo", () => {
    const { rooms, undone } = race(abc(), remove(0), recolor(0, "#ff0000"));

    for (const room of rooms) assert.deepEqual(colors(room), ["#00000a", "#00000b", "#00000c"]);

    for (const room of undone) {
      assert.deepEqual(colors(room), ["#ff0000", "#00000a", "#00000b", "#00000c"]);
      assert.strictEqual(layerOf(normalizeReplica(room)).fill, "#ff0000");
    }
  });

  it("does not undo over a newer edit of the same fill", () => {
    const { rooms, undone } = race(abc(), recolor(2, "#00ff00"), recolor(2, "#ff0000"));

    assert.deepEqual(
      rooms.map((room) => colors(room)[2]),
      ["#ff0000", "#00ff00"],
    );
    assert.deepEqual(
      undone.map((room) => colors(room)[2]),
      ["#ff0000", "#00000b"],
    );
  });

  it("keeps the names of the fills when an older version writes the whole stack", () => {
    const replica = designToReplica(abc());
    const late = patchFor(replica, recolor(3, "#ff0000"), opId("b", 1));

    const whole: SyncPatch = {
      opId: opId("old", 1),
      ops: [
        {
          op: "layer.set",
          id: rect,
          set: {
            field: "fillStack",
            value: { above: [], below: [paint("#00000c"), paint("#00000d")] },
          },
        },
      ],
    };

    assert.deepEqual(colors(rebasePending(replica, [whole, late])), [
      "#000001",
      "#ff0000",
      "#00000d",
    ]);
  });
});

/** A small seeded generator, so a failure repeats. */
function numbers(seed: number) {
  let state = seed;

  return (limit: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;

    return (state >>> 8) % limit;
  };
}

/** One change to the paint with this opacity, which no edit in the model changes. */
type Intent =
  | { readonly kind: "add" | "remove" | "move"; readonly tag: number }
  | { readonly kind: "recolor"; readonly tag: number; readonly fill: string };

type Sent = { readonly patch: SyncPatch; readonly intent: Intent };

class Model {
  private readonly pick: (limit: number) => number;
  private nextTag = 100;
  private removals = 0;

  constructor(pick: (limit: number) => number) {
    this.pick = pick;
  }

  start(): DesignFile {
    const size = 4 + this.pick(2);

    const rows = Array.from({ length: size }, (_, index) =>
      paint("#0000" + String(10 + index), (index + 1) / 1000),
    );

    return roomOf(rows, this.pick(size));
  }

  edit(replica: Replica, id: OpId): Sent {
    const design = normalizeReplica(replica);
    const rows = orderedFills(layerOf(design));
    const index = this.pick(rows.length);
    const tag = Math.round((rows[index]?.fillOpacity ?? 0) * 1000);
    const kind = this.pick(6);

    if (kind === 0) {
      const added = this.nextTag++;

      const tagged: Edit = (layer) => {
        const grown = { ...layer, ...add(layer) };

        return { ...add(layer), ...paintPatch(grown, 0, { fillOpacity: added / 1000 }) };
      };

      return { patch: patchFor(replica, tagged, id), intent: { kind: "add", tag: added } };
    }

    // The last fill cannot be removed, so leave enough of them.
    if (kind === 1 && this.removals < 3) {
      this.removals += 1;

      return { patch: patchFor(replica, remove(index), id), intent: { kind: "remove", tag } };
    }

    if (kind <= 3) {
      const fill = "#" + (0x100000 + this.pick(0xefffff)).toString(16);

      return {
        patch: patchFor(replica, recolor(index, fill), id),
        intent: { kind: "recolor", tag, fill },
      };
    }

    const to = this.pick(rows.length);

    return { patch: patchFor(replica, move(index, to), id), intent: { kind: "move", tag } };
  }
}

/** Colors by paint after the edits took effect in this order. A removed paint stays removed. */
function expected(start: DesignFile, sent: readonly Intent[]): ReadonlyMap<number, unknown> {
  const paints = new Map<number, unknown>(
    orderedFills(layerOf(start)).map((row) => [Math.round(row.fillOpacity * 1000), row.fill]),
  );

  const removed = new Set<number>();

  for (const intent of sent) {
    if (intent.kind === "add") paints.set(intent.tag, undefined);
    else if (intent.kind === "recolor") paints.set(intent.tag, intent.fill);
    else if (intent.kind === "remove") removed.add(intent.tag);
  }

  return new Map([...paints].filter(([tag]) => !removed.has(tag)));
}

function assertPaints(design: DesignFile, wanted: ReadonlyMap<number, unknown>, trial: number) {
  const rows = orderedFills(layerOf(design));
  const tags = rows.map((row) => Math.round(row.fillOpacity * 1000));
  const label = "trial " + String(trial);

  assert.isTrue(isDesign(design), label);
  assert.sameMembers(tags, [...wanted.keys()], label);

  for (const [index, row] of rows.entries()) {
    const color = wanted.get(tags[index] ?? 0);

    // A new fill repeats the color below it, which another edit may just have changed.
    if (color !== undefined) assert.strictEqual(row.fill, color, label);
  }
}

it("leaves a fill where someone else moved it when you undo your own move", () => {
  const start = designToReplica(
    roomOf([paint("#aa0000"), paint("#00bb00"), paint("#0000cc"), paint("#dddddd")], 3),
  );

  const mine = patchFor(start, move(0, 1), opId("a", 1));
  const undo = captureUndoEntry(start, mine);
  const moved = applyPatch(start, mine);
  const room = applyPatch(moved, patchFor(moved, move(0, 2), opId("b", 1)));
  const theirs = patchFor(room, move(0, 1), opId("b", 2));
  const latest = applyPatch(room, theirs);
  const before = orderedFills(layerOf(normalizeReplica(latest))).map((row) => row.fill);
  const { patch } = buildUndoPatch(latest, undo, opId("a", 2));

  const after = orderedFills(layerOf(normalizeReplica(applyPatch(latest, send(patch))))).map(
    (row) => row.fill,
  );

  assert.deepEqual(after, before);
});

// Several short tests, because one long test can pass the time limit on a busy computer.
describe("random edits of one fill stack", () => {
  it.each([27, 28, 29, 30])("keeps each paint once for three offline people, seed %i", (seed) => {
    const pick = numbers(20261200 + seed);

    for (let trial = 0; trial < 100; trial++) {
      const model = new Model(pick);
      const start = model.start();
      const log: Sent[] = [];
      const base = designToReplica(start);

      const people = ["a", "b", "c"].map((name) => ({
        name,
        seq: 0,
        confirmed: base,
        seen: 0,
        pending: new Array<Sent>(),
      }));

      type Person = (typeof people)[number];

      const catchUp = (person: Person) => {
        for (const { patch } of log.slice(person.seen))
          person.confirmed = applyPatch(person.confirmed, patch, ServerSeq.make(1));
        person.seen = log.length;
      };

      const deliver = (person: Person) => {
        log.push(...person.pending.splice(0, 1));
        catchUp(person);
      };

      for (let step = 0; step < 14; step++) {
        const person = people[pick(people.length)];

        if (person === undefined) continue;
        const action = pick(4);

        if (action === 0) catchUp(person);
        else if (action === 1) deliver(person);
        else {
          person.seq += 1;

          const view = rebasePending(
            person.confirmed,
            person.pending.map(({ patch }) => patch),
          );

          person.pending.push(model.edit(view, opId(person.name, person.seq)));
        }
      }

      for (const person of people) while (person.pending.length > 0) deliver(person);

      for (const person of people) catchUp(person);

      const designs = people.map((person) => normalizeReplica(person.confirmed));

      for (const design of designs) {
        assert.strictEqual(canonicalDesignJson(design), canonicalDesignJson(designs[0] ?? design));

        assertPaints(
          design,
          expected(
            start,
            log.map(({ intent }) => intent),
          ),
          trial,
        );
      }
    }
  });

  it.each([7, 8, 9, 10, 11])("undoes only your own edit, seed %i", (seed) => {
    const pick = numbers(seed);

    for (let trial = 0; trial < 300; trial++) {
      const model = new Model(pick);
      const start = model.start();
      const replica = designToReplica(start);
      const mine = model.edit(replica, opId("a", 1));
      const theirs = model.edit(replica, opId("b", 1));
      const undo = captureUndoEntry(replica, mine.patch);
      const alone = applyPatch(replica, mine.patch);
      const back = buildUndoPatch(alone, undo, opId("a", 2));
      const restored = applyPatch(alone, back.patch);

      assert.strictEqual(
        canonicalDesignJson(normalizeReplica(restored)),
        canonicalDesignJson(start),
        "alone, trial " + String(trial),
      );

      const again = buildUndoPatch(restored, back.inverse, opId("a", 3)).patch;

      assert.strictEqual(
        canonicalDesignJson(normalizeReplica(applyPatch(restored, again))),
        canonicalDesignJson(normalizeReplica(alone)),
        "redo, trial " + String(trial),
      );

      const room = rebasePending(replica, [mine.patch, theirs.patch]);
      const after = applyPatch(room, send(buildUndoPatch(room, undo, opId("a", 2)).patch));

      // When both removed the same fill, an undo brings it back. Layers do the same.
      const both =
        mine.intent.kind === "remove" &&
        theirs.intent.kind === "remove" &&
        mine.intent.tag === theirs.intent.tag;

      const wanted = expected(start, both ? [] : [theirs.intent]);
      assertPaints(normalizeReplica(after), wanted, trial);
    }
  });
});
