import { assert, describe, it } from "@effect/vitest";
import { Struct } from "effect";
import { firstFill } from "./collab-fills.ts";
import {
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  ClientId,
  ColorTokenId,
  deleteTokens,
  designToReplica,
  diffReplica,
  explicitPatch,
  FillId,
  fromSheet,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  settleEdit,
  settleSavedLinks,
  ThemeModeId,
  type DesignFile,
  type FillPaint,
  type Layer,
  type Replica,
  type SyncPatch,
} from "./index.ts";
import { initialOrderKeys, OrderKey } from "./order-key.ts";
import { startColorRoom } from "./random-color-rooms.ts";

/** The color beside a link is never read while the link exists. See docs/decisions/0002. */

const ink = ColorTokenId.make("ink");

const dark = ThemeModeId.make("dark");

const card = LayerId.make("card");

const box = { x: 0, y: 0, width: 80, height: 40 };

const [firstKey = OrderKey.make("a0")] = initialOrderKeys(1);

let sequence = 0;

const opId = (client = "ann") => {
  sequence += 1;

  return { clientId: ClientId.make(client), seq: OperationSeq.make(sequence) };
};

const reviseLayers = (file: DesignFile, revise: (layer: Layer) => Layer): DesignFile => {
  const [first, ...rest] = file.pages;

  return settleEdit(
    file,
    { ...file, pages: [{ ...first, layers: first.layers.map(revise) }, ...rest] },
    false,
  );
};

const change = (target: LayerId, next: Partial<Layer>) => (file: DesignFile) =>
  reviseLayers(file, (layer) => (layer.id === target ? { ...layer, ...next } : layer));

const deleteInk = (file: DesignFile) => deleteTokens(file, [{ family: "color", id: ink }]);

/** Make an edit the way an app in the room does. */
function edit(room: Replica, next: (file: DesignFile) => DesignFile) {
  const patch = diffReplica(room, next(normalizeReplica(room)), opId());

  return { patch, room: applyPatch(room, patch), undo: captureUndoEntry(room, patch) };
}

const send = (room: Replica, patch: Omit<SyncPatch, "opId">) =>
  applyPatch(room, { ...patch, opId: opId("ben") });

const layerIn = (room: Replica, id = card): Layer => {
  const layer = normalizeReplica(room).pages[0].layers.find((item) => item.id === id);
  assert.isDefined(layer);

  return layer;
};

const extra = (paint: Pick<FillPaint, "fill" | "fillToken">): FillPaint => ({
  fillEnabled: true,
  fillOpacity: 1,
  ...paint,
});

/** A room with one linked layer whose token got a new color, so the room stores the former one. */
function recoloredRoom(style: Partial<Layer> = { fill: "#112233", fillToken: ink }): Replica {
  const layer: Layer = { ...newLayer(card, "Rectangle", box), ...style };

  const empty = fromSheet({ version: 1, name: "Links", layers: [] });

  const file: DesignFile = {
    ...empty,
    pages: [{ ...empty.pages[0], layers: [layer] }],
    colorTokens: [{ id: ink, name: "Ink", value: "#112233" }],
  };

  const room = send(designToReplica(file), {
    ops: [{ op: "colorToken.value", id: ink, value: "#ff0000" }],
  });

  assert.strictEqual(room.layers[card]?.fields.fill, layer.fill, "the room keeps the former color");

  return room;
}

describe("the color beside a link in a room", () => {
  it("does not come back on instances when the token is deleted after a recolor or a mode switch", () => {
    const start = startColorRoom(true);
    const part = LayerId.make("solid");

    const linked = reviseLayers(start, (layer) =>
      layer.id === part ? { ...layer, fill: "#112233", fillToken: ink } : layer,
    );

    const fills = (room: Replica) =>
      normalizeReplica(room).pages[0].layers.flatMap(({ id, sourceNodeId, fill }) =>
        id === part || sourceNodeId === part ? [[id, fill]] : [],
      );

    const recolored = send(designToReplica(linked), {
      ops: [
        { op: "colorToken.value", id: ink, value: "#ff0000" },
        {
          op: "layer.set",
          id: LayerId.make("host"),
          set: { field: "themeMode", value: dark },
        },
      ],
    });

    const shown = fills(recolored);
    assert.include(JSON.stringify(shown), "#ff0000");
    assert.include(JSON.stringify(shown), "#eeddcc");

    const { patch, room } = edit(recolored, deleteInk);
    assert.deepStrictEqual(patch.ops, [{ op: "colorToken.alive", id: ink, value: false }]);
    assert.deepStrictEqual(fills(room), shown);

    // The next edit of anyone settles every instance again, and nothing may move then either.
    const nudged = edit(room, change(LayerId.make("free"), { x: 9 }));
    assert.deepStrictEqual(fills(nudged.room), shown);
  });

  it("does not come back when someone detaches the color after a recolor", () => {
    const { room } = edit(recoloredRoom(), (file) =>
      reviseLayers(file, (layer) => Struct.omit(layer, ["fillToken"])),
    );

    assert.strictEqual(layerIn(room).fill, "#ff0000");
    assert.isUndefined(layerIn(room).fillToken);
  });

  it("does not come back when someone detaches an extra fill after a recolor", () => {
    const fillStack = { above: [extra({ fill: "#112233", fillToken: ink })], below: [] };

    const { room } = edit(
      recoloredRoom({ fill: "#00ff00", fillStack }),
      change(card, { fillStack: { above: [extra({ fill: "#ff0000" })], below: [] } }),
    );

    assert.deepStrictEqual(layerIn(room).fillStack?.above, [extra({ fill: "#ff0000" })]);
  });

  it("does not stand in the way of a new color once the token is gone", () => {
    const fillStack = { above: [extra({ fill: "#112233", fillToken: ink })], below: [] };
    const linked = recoloredRoom({ fill: "#112233", fillToken: ink, fillStack });
    const { room: deleted } = edit(linked, deleteInk);

    // An edit from another person who only sets the color, without knowing of a link.
    const colored = send(deleted, {
      ops: [
        { op: "layer.set", id: card, set: { field: "fill", value: "#0000ff" } },
        {
          op: "layer.fill.set",
          id: card,
          fill: FillId.make("start-0"),
          write: { field: "fill", value: "#00ffff" },
        },
      ],
    });

    assert.strictEqual(layerIn(colored).fill, "#0000ff");
    assert.strictEqual(layerIn(colored).fillStack?.above[0]?.fill, "#00ffff");

    const inDark = send(colored, {
      ops: [
        { op: "themeMode.create", id: dark, name: "Dark", order: firstKey },
        { op: "doc.themeMode", value: dark },
      ],
    });

    assert.strictEqual(layerIn(inDark).fill, "#0000ff");
  });

  it("is spelled out for apps that do not know what else ends with a token", () => {
    const room = recoloredRoom();
    const { patch } = edit(room, deleteInk);

    assert.deepStrictEqual(explicitPatch(room, patch).ops, [
      { op: "colorToken.alive", id: ink, value: false },
      { op: "layer.set", id: card, set: { field: "fill", value: "#ff0000" } },
      { op: "layer.unset", id: card, field: "fillToken" },
    ]);

    // A patch without such an end stays the same object.
    const nudge = edit(room, change(card, { x: 5 })).patch;
    assert.strictEqual(explicitPatch(room, nudge), nudge);
  });

  it("counts for a saved room from before the rule, which wrote every color", () => {
    const room = recoloredRoom();
    const token = room.colorTokens[ink];
    assert.isDefined(token);

    // Such a room kept the link, and somebody gave the layer another color since.
    const saved: Replica = {
      ...room,
      colorTokens: { [ink]: { ...token, alive: false } },
      layers: Object.fromEntries(
        Object.values(room.layers).map((layer) => [
          layer.id,
          { ...layer, fields: { ...layer.fields, fill: "#00ff00" } },
        ]),
      ),
    };

    const layer = layerIn(settleSavedLinks(saved));
    assert.strictEqual(layer.fill, "#00ff00");
    assert.isUndefined(layer.fillToken);
    assert.strictEqual(settleSavedLinks(room), room);
  });

  it("shows the same layer again while neither the layer nor the token changes", () => {
    const room = recoloredRoom();
    const [layer] = normalizeReplica(room).pages[0].layers;
    const again = normalizeReplica({ ...room, name: "Renamed" }).pages[0].layers[0];
    assert.strictEqual(again, layer);

    const other = send(room, { ops: [{ op: "colorToken.value", id: ink, value: "#0000ff" }] });
    assert.strictEqual(layerIn(other).fill, "#0000ff");
    assert.strictEqual(normalizeReplica(room).pages[0].layers[0]?.fill, layer?.fill);
  });

  it("does not make an unchanged layer look changed after a recolor or a deletion", () => {
    const room = recoloredRoom();
    let reads = 0;

    const watched = (file: DesignFile): DesignFile => {
      const [first, ...rest] = file.pages;

      const layers = first.layers.map((layer) =>
        Object.defineProperty({ ...layer }, "radius", {
          enumerable: true,
          get: () => {
            reads += 1;

            return layer.radius;
          },
        }),
      );

      return { ...file, pages: [{ ...first, layers }, ...rest] };
    };

    const recolored = watched(normalizeReplica(room));
    assert.deepStrictEqual(diffReplica(room, recolored, opId()).ops, []);
    assert.isAbove(reads, 0);
    reads = 0;
    assert.deepStrictEqual(diffReplica(room, recolored, opId()).ops, []);
    assert.strictEqual(reads, 0, "after a recolor");

    const deleted = watched(deleteInk(recolored));
    const patch = diffReplica(room, deleted, opId());
    const after = applyPatch(room, patch);
    reads = 0;
    assert.deepStrictEqual(diffReplica(after, deleted, opId()).ops, []);
    assert.strictEqual(reads, 0, "after a deletion");
  });
});

describe("undo of a color link in a room", () => {
  it("leaves the link away when someone else chose another color since", () => {
    const start = recoloredRoom();

    const detached = edit(start, (file) =>
      reviseLayers(file, (layer) => Struct.omit(layer, ["fillToken"])),
    );

    const colored = send(detached.room, {
      ops: [{ op: "layer.set", id: card, set: { field: "fill", value: "#0000ff" } }],
    });

    const { patch } = buildUndoPatch(colored, detached.undo, opId());
    assert.deepStrictEqual(patch.ops, []);
  });

  it("does not bring back a former color without its link", () => {
    const start = recoloredRoom();
    const sea = ColorTokenId.make("sea");

    const relinked = edit(start, (file) =>
      change(card, { fill: "#008899", fillToken: sea })({
        ...file,
        colorTokens: [...(file.colorTokens ?? []), { id: sea, name: "Sea", value: "#008899" }],
      }),
    );

    const detached = send(relinked.room, {
      ops: [
        { op: "layer.set", id: card, set: { field: "fill", value: "#008899" } },
        { op: "layer.unset", id: card, field: "fillToken" },
      ],
    });

    const { patch } = buildUndoPatch(detached, relinked.undo, opId());
    assert.strictEqual(layerIn(applyPatch(detached, patch)).fill, "#008899");
  });

  it("brings the links of a deleted token back, and a redo ends them again", () => {
    const start = recoloredRoom();
    const deleted = edit(start, deleteInk);
    const undo = buildUndoPatch(deleted.room, deleted.undo, opId());
    const undone = applyPatch(deleted.room, undo.patch);
    assert.deepStrictEqual(normalizeReplica(undone), normalizeReplica(start));

    const redo = buildUndoPatch(undone, undo.inverse, opId());
    const redone = applyPatch(undone, redo.patch);
    assert.deepStrictEqual(normalizeReplica(redone), normalizeReplica(deleted.room));
  });
});

/** The main fill is gone, and the other fill has its place. */
function withoutMain(paint: FillPaint) {
  const room = recoloredRoom({ fill: "#00ff00", fillStack: { above: [paint], below: [] } });

  return edit(room, (file) =>
    reviseLayers(file, (layer) => ({ ...Struct.omit(layer, ["fillStack"]), ...paint })),
  );
}

const linkedExtras = (room: Replica) => {
  const { fillStack } = layerIn(room);

  return [...(fillStack?.above ?? []), ...(fillStack?.below ?? [])].filter(
    ({ fillToken }) => fillToken !== undefined,
  );
};

describe("a removed main fill in a room", () => {
  const heir = extra({ fill: "#aabbcc" });

  it("leaves a link on the main fill, where a version 6 app can read it, when it returns", () => {
    const removed = withoutMain(heir);
    const { room: linked } = edit(removed.room, change(card, { fill: "#ff0000", fillToken: ink }));

    // What a version 6 app sends for its undo.
    const undone = send(linked, {
      ops: [{ op: "layer.fill.restore", id: card, fill: firstFill }],
    });

    assert.deepStrictEqual(linkedExtras(undone), []);
    assert.strictEqual(layerIn(undone).fillToken, ink);
  });

  it("gets its place back from a fill that was linked before", () => {
    const linked = extra({ fill: "#ff0000", fillToken: ink });
    const removed = withoutMain(linked);
    const undo = buildUndoPatch(removed.room, removed.undo, opId());
    const undone = applyPatch(removed.room, undo.patch);
    assert.strictEqual(layerIn(undone).fill, "#00ff00");
    assert.deepStrictEqual(layerIn(undone).fillStack, { above: [linked], below: [] });

    const redo = buildUndoPatch(undone, undo.inverse, opId());

    assert.deepStrictEqual(
      normalizeReplica(applyPatch(undone, redo.patch)),
      normalizeReplica(removed.room),
    );
  });
});

describe("a deletion while someone else edits", () => {
  it("keeps the color of an instance in another theme mode, whoever comes first", () => {
    const part = LayerId.make("solid");
    const host = LayerId.make("host");

    const start = designToReplica(
      reviseLayers(startColorRoom(true), (layer) =>
        layer.id === part ? { ...layer, fill: "#112233", fillToken: ink } : layer,
      ),
    );

    const base = send(start, {
      ops: [{ op: "layer.set", id: host, set: { field: "themeMode", value: dark } }],
    });

    const deletion = diffReplica(base, deleteInk(normalizeReplica(base)), opId());

    const recoloring: SyncPatch = {
      opId: opId("ben"),
      ops: [{ op: "colorToken.value", id: ink, value: "#ff0000" }],
    };

    const fillOf = (room: Replica, parent: string) =>
      normalizeReplica(room).pages[0].layers.find(
        (layer) => layer.sourceNodeId === part && layer.parent === parent,
      )?.fill;

    for (const order of [
      [deletion, recoloring],
      [recoloring, deletion],
    ]) {
      const room = order.reduce((state, patch) => applyPatch(state, patch), base);
      assert.strictEqual(fillOf(room, "one"), "#eeddcc");
      assert.strictEqual(layerIn(room, part).fill, order[0] === deletion ? "#112233" : "#ff0000");
    }
  });
});
