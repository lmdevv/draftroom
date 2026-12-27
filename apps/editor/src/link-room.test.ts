import {
  activePage,
  apply,
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  changeComponent,
  changeNumberVariable,
  changeThemeToken,
  ClientId,
  designToReplica,
  diffReplica,
  fromSheet,
  LayerId,
  mergeUndoEntries,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  orderedFills,
  rebasePending,
  settleEdit,
  SyncPatch,
  ThemeTokenId,
  withSheet,
  type DesignFile,
  type Layer,
  type OpId,
  type Patch,
  type RegisterDelta,
  type Replica,
} from "@draftroom/core";
import { Effect, Predicate, Schema } from "effect";
import { assert, describe, it } from "vitest";
import { changeStack, paintPatch } from "./fill-stack.ts";

const rect = LayerId.make("rect");

const card = LayerId.make("card");

const inst = LayerId.make("inst");

const half = ThemeTokenId.make("half");

const round = ThemeTokenId.make("round");

const gapSize = NumberVariableId.make("gap-size");

const wide = NumberVariableId.make("wide");

const codec = Schema.fromJsonString(SyncPatch);

const send = (patch: SyncPatch) =>
  Schema.decodeSync(codec, { onExcessProperty: "error" })(Schema.encodeSync(codec)(patch));

const opId = (client: string, seq: number): OpId => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(seq),
});

const paint = (fill: string, fillOpacity: number) => ({ fill, fillEnabled: true, fillOpacity });

type Edit = (file: DesignFile) => DesignFile;

/** Finishes an edit like the editor does, which unlinks tokens whose value someone replaced. */
const commit = (file: DesignFile, edit: Edit) => settleEdit(file, edit(file), false);

type TokenEdit = Parameters<typeof changeThemeToken>[1];

const token =
  (command: TokenEdit): Edit =>
  (file) =>
    Effect.runSync(changeThemeToken(file, command));

const link = (id: LayerId, property: "fillOpacity" | "opacity" | "radius"): Edit =>
  token({ kind: "bind", id: property === "radius" ? round : half, layerId: id, property });

const number =
  (id: NumberVariableId, property: "gap" | "width"): Edit =>
  (file) =>
    Effect.runSync(changeNumberVariable(file, { kind: "bind", id, layerId: card, property }));

function layerOf(file: DesignFile, id: LayerId): Layer {
  const layer = activePage(file).layers.find((item) => item.id === id);
  assert.isDefined(layer);

  return layer;
}

/** Changes one layer like the editor does, which also updates component instances. */
const change =
  (id: LayerId, edit: (layer: Layer) => Patch): Edit =>
  (file) =>
    withSheet(
      file,
      apply(
        { version: 1, name: file.name, layers: activePage(file).layers },
        { kind: "change", edits: new Map([[id, edit(layerOf(file, id))]]) },
      ),
    );

const removeFill = (id: LayerId, index: number) =>
  change(id, (layer) => changeStack(layer, { kind: "remove", index })?.patch ?? {});

const recolor = (id: LayerId, index: number, fill: string) =>
  change(id, (layer) => paintPatch(layer, index, { fill }));

const fade = (id: LayerId, fillOpacity: number) => change(id, () => ({ fillOpacity }));

/** A card with a rectangle whose own fill is at 100% and whose next fill is at 80%. */
function start(...edits: readonly Edit[]): DesignFile {
  const frame = newLayer(card, "Frame", { x: 0, y: 0, width: 200, height: 100 });

  const box: Layer = {
    ...newLayer(rect, "Rectangle", { x: 0, y: 0, width: 80, height: 60 }, card),
    ...paint("#000001", 1),
    fillStack: { above: [], below: [paint("#00000a", 0.8), paint("#00000b", 0.9)] },
  };

  const layout = {
    direction: "row",
    gap: 6,
    padding: 10,
    align: "start",
    justify: "start",
  } as const;

  const file: DesignFile = {
    ...fromSheet({ version: 1, name: "Links", layers: [{ ...frame, layout }, box] }),
    numberVariables: [
      { id: gapSize, name: "Gap", value: 12 },
      { id: wide, name: "Wide", value: 300 },
    ],
  };

  return [
    token({ kind: "define", tokenKind: "opacity", id: half, name: "half", value: 50 }),
    token({ kind: "define", tokenKind: "radius", id: round, name: "round", value: 8 }),
    ...edits,
  ].reduce(commit, file);
}

const withInstance: Edit = (file) =>
  Effect.runSync(
    changeComponent(file, { kind: "promote", id: card }).pipe(
      Effect.flatMap((promoted) =>
        changeComponent(promoted, {
          kind: "instantiate",
          id: inst,
          source: card,
          parent: null,
          x: 300,
          y: 0,
        }),
      ),
    ),
  );

function slotOf(file: DesignFile): LayerId {
  const slot = activePage(file).layers.find((layer) => layer.sourceNodeId === rect);
  assert.isDefined(slot);

  return slot.id;
}

/** One person's copy of the room, with their undo history. */
class Person {
  readonly name: string;
  private seq = 0;
  private entry: readonly RegisterDelta[] = [];

  constructor(name: string) {
    this.name = name;
  }

  edit(room: Replica, edit: Edit): SyncPatch {
    this.seq += 1;

    const patch = diffReplica(
      room,
      commit(normalizeReplica(room), edit),
      opId(this.name, this.seq),
    );

    this.entry = captureUndoEntry(room, patch);

    return send(patch);
  }

  undo(room: Replica): Replica {
    this.seq += 1;

    return applyPatch(
      room,
      send(buildUndoPatch(room, this.entry, opId(this.name, this.seq)).patch),
    );
  }
}

/** Two people edit the same version. Returns the room after each order of their edits. */
function race(file: DesignFile, first: Edit, second: Edit) {
  const room = designToReplica(file);

  return [true, false].map((inOrder) => {
    const a = new Person("a");
    const b = new Person("b");
    const patches = [a.edit(room, first), b.edit(room, second)];

    return { a, b, room: rebasePending(room, inOrder ? patches : patches.toReversed()) };
  });
}

const fillsOf = (room: Replica, id = rect) => {
  const layer = layerOf(normalizeReplica(room), id);

  return {
    fills: orderedFills(layer).map(
      (row) => `${Predicate.isString(row.fill) ? row.fill : "paint"} ${row.fillOpacity}`,
    ),
    link: layer.tokenBindings?.fillOpacity,
  };
};

const original = ["#000001 1", "#00000a 0.8", "#00000b 0.9"];

const linked = ["#000001 0.5", "#00000a 0.8", "#00000b 0.9"];

const heirs = ["#00000a 0.8", "#00000b 0.9"];

describe("the opacity token of a fill in a shared room", () => {
  it("stays with its fill when someone else removes that fill", () => {
    for (const { a, room } of race(start(), removeFill(rect, 0), link(rect, "fillOpacity"))) {
      assert.deepEqual(fillsOf(room), { fills: heirs, link: undefined });
      assert.deepEqual(fillsOf(a.undo(room)), { fills: linked, link: half });
    }
  });

  it("does not come back on another fill when a token deletion is undone", () => {
    const deletion = token({ kind: "delete", id: half });
    const base = start(link(rect, "fillOpacity"));

    for (const { a, b, room } of race(base, deletion, removeFill(rect, 0))) {
      assert.deepEqual(fillsOf(room), { fills: heirs, link: undefined });
      const restored = a.undo(room);
      assert.deepEqual(fillsOf(restored), { fills: heirs, link: undefined });
      assert.deepEqual(fillsOf(b.undo(restored)), { fills: linked, link: half });
    }
  });

  it("is not restored over an opacity that someone set since", () => {
    const room = designToReplica(start(link(rect, "fillOpacity")));
    const a = new Person("a");
    const typed = applyPatch(room, a.edit(room, fade(rect, 0.3)));
    const theirs = applyPatch(typed, new Person("b").edit(typed, fade(rect, 0.6)));

    assert.deepEqual(fillsOf(a.undo(typed)), { fills: linked, link: half });
    assert.deepEqual(fillsOf(a.undo(theirs)).fills[0], "#000001 0.6");
  });

  it("is not restored on a list of fills that someone pasted since", () => {
    const room = designToReplica(start(link(rect, "fillOpacity")));
    const a = new Person("a");

    const detached = applyPatch(
      room,
      a.edit(room, token({ kind: "detach", layerId: rect, property: "fillOpacity" })),
    );

    const pasted = applyPatch(
      detached,
      new Person("b").edit(
        detached,
        change(rect, () => ({
          ...paint("#aa0000", 0.5),
          fillStack: { above: [], below: [paint("#bb0000", 0.7)] },
        })),
      ),
    );

    assert.deepEqual(fillsOf(a.undo(pasted)), {
      fills: ["#aa0000 0.5", "#bb0000 0.7"],
      link: undefined,
    });
  });

  it("belongs to the first fill when an older version writes every link at once", () => {
    const room = designToReplica(start());
    const removed = applyPatch(room, new Person("a").edit(room, removeFill(rect, 0)));

    const whole: SyncPatch = {
      opId: opId("old", 1),
      ops: [
        {
          op: "layer.set",
          id: rect,
          set: { field: "tokenBindings", value: { fillOpacity: half, radius: round } },
        },
      ],
    };

    const after = applyPatch(removed, whole);
    assert.deepEqual(fillsOf(after), { fills: heirs, link: undefined });
    assert.strictEqual(layerOf(normalizeReplica(after), rect).tokenBindings?.radius, round);
  });

  it("goes away with its fill in a document of one person", () => {
    const same = change(rect, () => ({
      fillStack: { above: [], below: [paint("#00000a", 0.5)] },
    }));

    const file = commit(start(same, link(rect, "fillOpacity")), removeFill(rect, 0));
    assert.strictEqual(layerOf(file, rect).fill, "#00000a");
    assert.isUndefined(layerOf(file, rect).tokenBindings);
  });
});

describe("the opacity token of a fill in a component instance", () => {
  it("never lands on the fill that took its place", () => {
    const file = start(withInstance);
    const slot = slotOf(file);
    const [removedFirst, linkedFirst] = race(file, removeFill(slot, 0), link(slot, "fillOpacity"));
    assert.isDefined(removedFirst);
    assert.isDefined(linkedFirst);

    assert.deepEqual(fillsOf(removedFirst.room, slot), { fills: linked, link: half });
    assert.deepEqual(fillsOf(linkedFirst.room, slot), { fills: heirs, link: undefined });
    assert.deepEqual(fillsOf(removedFirst.b.undo(removedFirst.room), slot).fills, original);
  });

  it("does not come back on another fill when a token deletion is undone", () => {
    const file = start(withInstance);
    const slot = slotOf(file);
    const room = designToReplica(commit(file, link(slot, "fillOpacity")));
    const a = new Person("a");
    const deleted = applyPatch(room, a.edit(room, token({ kind: "delete", id: half })));
    const removed = applyPatch(deleted, new Person("b").edit(deleted, removeFill(slot, 0)));
    assert.deepEqual(fillsOf(a.undo(removed), slot), { fills: heirs, link: undefined });
  });

  it("does not overwrite a new color when someone deletes the token", () => {
    const file = start(withInstance);
    const slot = slotOf(file);
    const base = commit(file, link(slot, "fillOpacity"));

    for (const { room } of race(
      base,
      token({ kind: "delete", id: half }),
      recolor(slot, 1, "#ff0000"),
    ))
      assert.deepEqual(fillsOf(room, slot), {
        fills: ["#000001 0.5", "#ff0000 0.8", "#00000b 0.9"],
        link: undefined,
      });
  });
});

describe("token links that two people make on one layer at once", () => {
  it("keeps links of different properties, and undoes only your own", () => {
    for (const { a, room } of race(start(), link(rect, "opacity"), link(rect, "radius"))) {
      const layer = layerOf(normalizeReplica(room), rect);
      assert.deepEqual(layer.tokenBindings, { opacity: half, radius: round });
      assert.deepEqual([layer.opacity, layer.radius], [0.5, 8]);

      const undone = layerOf(normalizeReplica(a.undo(room)), rect);
      assert.deepEqual(undone.tokenBindings, { radius: round });
      assert.deepEqual([undone.opacity, undone.radius], [1, 8]);
    }
  });

  it("keeps a new link while someone else removes another one", () => {
    const detach = token({ kind: "detach", layerId: rect, property: "opacity" });

    for (const { a, room } of race(start(link(rect, "opacity")), detach, link(rect, "radius"))) {
      assert.deepEqual(layerOf(normalizeReplica(room), rect).tokenBindings, { radius: round });
      assert.deepEqual(layerOf(normalizeReplica(a.undo(room)), rect).tokenBindings, {
        opacity: half,
        radius: round,
      });
    }
  });

  it("keeps number variables of different properties", () => {
    for (const { b, room } of race(start(), number(gapSize, "gap"), number(wide, "width"))) {
      const layer = layerOf(normalizeReplica(room), card);
      assert.deepEqual(layer.numberBindings, { gap: gapSize, width: wide });
      assert.deepEqual([layer.layout?.gap, layer.width], [12, 300]);
      assert.deepEqual(layerOf(normalizeReplica(b.undo(room)), card).numberBindings, {
        gap: gapSize,
      });
    }
  });

  it("does not restore a link over a value that someone set since", () => {
    const room = designToReplica(start(link(rect, "radius")));
    const a = new Person("a");

    const typed = applyPatch(
      room,
      a.edit(
        room,
        change(rect, () => ({ radius: 20 })),
      ),
    );

    const theirs = applyPatch(
      typed,
      new Person("b").edit(
        typed,
        change(rect, () => ({ radius: 30 })),
      ),
    );

    const undone = layerOf(normalizeReplica(a.undo(theirs)), rect);
    assert.deepEqual([undone.radius, undone.tokenBindings], [30, undefined]);
  });

  it("still reads the links that an older version writes at once", () => {
    const room = designToReplica(start(link(rect, "radius")));

    const whole: SyncPatch = {
      opId: opId("old", 1),
      ops: [
        { op: "layer.set", id: rect, set: { field: "tokenBindings", value: { opacity: half } } },
      ],
    };

    const layer = layerOf(normalizeReplica(applyPatch(room, whole)), rect);
    assert.deepEqual(layer.tokenBindings, { opacity: half });
  });
});

it("undoes one scrub of a linked opacity in one step", () => {
  const before = designToReplica(start(link(rect, "fillOpacity"), link(rect, "radius")));

  const step = (from: Replica, seq: number) => {
    const fillOpacity = 0.5 + seq / 10;
    const edit = change(rect, () => ({ fillOpacity, radius: 8 + seq }));
    const patch = diffReplica(from, commit(normalizeReplica(from), edit), opId("a", seq));

    return { room: applyPatch(from, patch), entry: captureUndoEntry(from, patch) };
  };

  const first = step(before, 1);
  const second = step(first.room, 2);
  const joined = mergeUndoEntries(first.entry, second.entry, second.room);
  assert.isDefined(joined);
  const undone = applyPatch(second.room, buildUndoPatch(second.room, joined, opId("a", 3)).patch);

  assert.deepEqual(
    layerOf(normalizeReplica(undone), rect),
    layerOf(normalizeReplica(before), rect),
  );
});
