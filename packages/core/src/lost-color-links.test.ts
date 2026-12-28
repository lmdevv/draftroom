import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema, Struct } from "effect";
import { firstFill } from "./collab-fills.ts";
import {
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  changeColorToken,
  ClientId,
  ColorTokenId,
  defaultShaderFill,
  deleteTokens,
  designToReplica,
  diffReplica,
  explicitPatch,
  FillId,
  fromSheet,
  isGradient,
  isShaderFill,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  Replica,
  settleEdit,
  settleSavedLinks,
  ThemeModeId,
  withShaderColorToken,
  type DesignFile,
  type FillPaint,
  type Layer,
  type SyncPatch,
} from "./index.ts";
import { initialOrderKeys, OrderKey } from "./order-key.ts";
import { startColorRoom } from "./random-color-rooms.ts";
import { setShaderColorSlot } from "./shaders.ts";

/** The color beside a link is never read while the link exists. See docs/decisions/0002. */

const ink = ColorTokenId.make("ink");

const dark = ThemeModeId.make("dark");

const card = LayerId.make("card");

type Shadow = NonNullable<Layer["shadows"]>[number];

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

const undoOf = (room: Replica, undo: ReturnType<typeof edit>["undo"]) => {
  const { patch, inverse } = buildUndoPatch(room, undo, opId());

  return { patch, inverse, room: applyPatch(room, patch) };
};

const throughTheSavedForm = (room: Replica): Replica =>
  Schema.decodeSync(Schema.fromJsonString(Replica))(
    Schema.encodeSync(Schema.fromJsonString(Replica))(room),
  );

const shadow = (blur: number, next: Partial<Shadow> = {}): Shadow => ({
  inset: false,
  visible: true,
  x: 0,
  y: 4,
  blur,
  spread: 0,
  opacity: 0.5,
  color: "#112233",
  ...next,
});

const linkedShadow = (blur: number, next: Partial<Shadow> = {}) =>
  shadow(blur, { colorToken: ink, ...next });

describe("undo of a removed main fill", () => {
  it("keeps what someone else did to the other fills since", () => {
    const linked = extra({ fill: "#ff0000", fillToken: ink });
    const removed = withoutMain(linked);

    const faded = edit(removed.room, change(card, { fillOpacity: 0.25 }));

    const busy = edit(
      faded.room,
      change(card, { fillStack: { above: [extra({ fill: "#0000ff" })], below: [] } }),
    );

    const { room, inverse, patch } = undoOf(busy.room, removed.undo);
    assert.strictEqual(layerIn(room).fill, "#00ff00");
    assert.isUndefined(layerIn(room).fillToken);

    assert.deepStrictEqual(layerIn(room).fillStack, {
      above: [extra({ fill: "#0000ff" }), { ...linked, fillOpacity: 0.25 }],
      below: [],
    });

    // Another person can change the list while the undo is on its way.
    const late = send(busy.room, {
      ops: [
        {
          op: "layer.fill.set",
          id: card,
          fill: FillId.make("start-0"),
          write: { field: "fillOpacity", value: 0.75 },
        },
      ],
    });

    const { fillStack } = layerIn(applyPatch(late, patch));
    assert.deepStrictEqual(fillStack?.above[1], { ...linked, fillOpacity: 0.75 });

    assert.deepStrictEqual(
      normalizeReplica(undoOf(room, inverse).room),
      normalizeReplica(busy.room),
    );
  });
});

const styled: Partial<Layer> = {
  border: {
    width: 2,
    color: "#112233",
    colorToken: ink,
    sides: {
      right: { width: 1, color: "#112233", colorToken: ink },
      bottom: { width: 1, color: "#112233" },
      left: { width: 1, color: "#112233", colorToken: ink },
    },
  },
  shadows: [linkedShadow(1), shadow(2, { color: "#445566" }), linkedShadow(3)],
  fill: {
    kind: "linear",
    angle: 90,
    stops: [
      { position: 0, color: "#112233", opacity: 1, colorToken: ink },
      { position: 100, color: "#ffffff", opacity: 1 },
    ],
  },
};

const pageFill = (room: Replica) => normalizeReplica(room).pages[0].fill;

const beginDeleted = () => {
  const start = recoloredRoom(styled);

  return { start, deleted: edit(start, deleteInk) };
};

const styleOf = (room: Replica) => Struct.pick(layerIn(room), ["border", "shadows", "fill"]);

describe("undo of a deleted color token", () => {
  /** Everything that someone else can do to the values that hold a link. */
  const busy = change(card, {
    border: {
      width: 9,
      color: "#ff0000",
      sides: {
        right: { width: 5, color: "#00ff00" },
        bottom: { width: 1, color: "#ff0000" },
        left: { width: 1, color: "#ff0000" },
      },
    },
    shadows: [shadow(3, { color: "#ff0000", x: 7 }), shadow(8, { color: "#0000ff" })],
    fill: {
      kind: "linear",
      angle: 45,
      stops: [
        { position: 0, color: "#00ffff", opacity: 1 },
        { position: 20, color: "#ff0000", opacity: 1 },
        { position: 100, color: "#ffffff", opacity: 1 },
      ],
    },
  });

  const expected = {
    border: {
      width: 9,
      color: "#ff0000",
      colorToken: ink,
      sides: {
        // The color is another one now, so the link stays away.
        right: { width: 5, color: "#00ff00" },
        bottom: { width: 1, color: "#ff0000" },
        left: { width: 1, color: "#ff0000", colorToken: ink },
      },
    },
    shadows: [linkedShadow(3, { color: "#ff0000", x: 7 }), shadow(8, { color: "#0000ff" })],
    fill: {
      kind: "linear",
      angle: 45,
      stops: [
        { position: 0, color: "#00ffff", opacity: 1 },
        { position: 20, color: "#ff0000", opacity: 1, colorToken: ink },
        { position: 100, color: "#ffffff", opacity: 1 },
      ],
    },
  } satisfies Partial<Layer>;

  it("gives back only the links and keeps what others changed in the same values", () => {
    const { deleted } = beginDeleted();
    const { patch, room } = undoOf(edit(deleted.room, busy).room, deleted.undo);

    assert.deepStrictEqual(patch.ops, [
      { op: "colorToken.alive", id: ink, value: true, links: true },
    ]);

    assert.deepStrictEqual(styleOf(room), expected);
  });

  it("does the same for a change that it has not seen, whoever comes first", () => {
    const { start, deleted } = beginDeleted();
    const { patch: undo } = undoOf(deleted.room, deleted.undo);
    const seen = diffReplica(deleted.room, busy(normalizeReplica(deleted.room)), opId("ben"));
    assert.deepStrictEqual(styleOf(applyPatch(applyPatch(deleted.room, seen), undo)), expected);

    // This person was offline from before the deletion, and their values still have the links.
    const wider = change(card, { shadows: [linkedShadow(1, { color: "#ff0000", x: 5 })] });
    const offline = diffReplica(start, wider(normalizeReplica(start)), opId("ben"));

    for (const order of [
      [deleted.patch, offline, undo],
      [deleted.patch, undo, offline],
      [offline, deleted.patch, undo],
    ]) {
      const room = order.reduce((state, patch) => applyPatch(state, patch), start);

      assert.deepStrictEqual(layerIn(room).shadows, [linkedShadow(1, { color: "#ff0000", x: 5 })]);
    }
  });

  it("works after a recolor that reached the room before the deletion", () => {
    const { start, deleted } = beginDeleted();
    const { patch: undo } = undoOf(deleted.room, deleted.undo);

    const recolored = send(start, {
      ops: [{ op: "colorToken.value", id: ink, value: "#0000ff" }],
    });

    const room = [deleted.patch, undo].reduce(
      (state, patch) => applyPatch(state, patch),
      recolored,
    );

    assert.deepStrictEqual(normalizeReplica(room), normalizeReplica(recolored));
  });

  it("remembers the links in the saved form", () => {
    const { start, deleted } = beginDeleted();
    const saved = throughTheSavedForm(deleted.room);

    assert.deepStrictEqual(saved, deleted.room);

    const back = undoOf(saved, deleted.undo).room;
    assert.deepStrictEqual(normalizeReplica(back), normalizeReplica(start));
    assert.isUndefined(back.layers[card]?.ended);
  });

  it("says every link for an app that does not know this", () => {
    const { deleted } = beginDeleted();
    const { room: changed } = edit(deleted.room, busy);
    const { patch, room } = undoOf(changed, deleted.undo);
    const explicit = explicitPatch(changed, patch);
    assert.deepStrictEqual(explicit.ops[0], { op: "colorToken.alive", id: ink, value: true });
    assert.strictEqual(explicitPatch(changed, explicit), explicit);

    assert.deepStrictEqual(normalizeReplica(applyPatch(changed, explicit)), normalizeReplica(room));
  });

  it("still knows the links when a former server sends the room without them", () => {
    const { start, deleted } = beginDeleted();

    const forgetful: Replica = {
      ...deleted.room,
      layers: Object.fromEntries(
        Object.values(deleted.room.layers).map((layer) => [
          layer.id,
          Struct.omit(layer, ["ended"]),
        ]),
      ),
    };

    const { room, inverse } = undoOf(forgetful, deleted.undo);
    assert.deepStrictEqual(normalizeReplica(room), normalizeReplica(start));
    const redone = undoOf(room, inverse);
    assert.deepStrictEqual(normalizeReplica(redone.room), normalizeReplica(deleted.room));
  });

  it("gives no links to a token that someone defines again", () => {
    const { deleted } = beginDeleted();
    const again = send(deleted.room, { ops: [{ op: "colorToken.alive", id: ink, value: true }] });
    assert.deepStrictEqual(styleOf(again), styleOf(deleted.room));

    const twice = edit(again, deleteInk);
    assert.deepStrictEqual(styleOf(undoOf(twice.room, twice.undo).room), styleOf(deleted.room));
  });

  it("gives a page background its link back, unless it has another color", () => {
    const { start } = beginDeleted();
    const [page] = Object.values(start.pages);
    assert.isDefined(page);

    const linked = send(start, {
      ops: [
        { op: "page.fill", id: page.id, value: { color: "#112233", colorToken: ink, opacity: 1 } },
      ],
    });

    const deleted = edit(linked, deleteInk);

    const paint = (color: string, opacity: number) =>
      send(deleted.room, {
        ops: [{ op: "page.fill", id: page.id, value: { color, opacity } }],
      });

    assert.deepStrictEqual(pageFill(undoOf(paint("#ff0000", 0.5), deleted.undo).room), {
      color: "#ff0000",
      colorToken: ink,
      opacity: 0.5,
    });

    assert.deepStrictEqual(pageFill(undoOf(paint("#0000ff", 0.5), deleted.undo).room), {
      color: "#0000ff",
      opacity: 0.5,
    });
  });
});

/** Delete the token, let someone else write the values, and undo the deletion. */
function restore(before: Partial<Layer>, since: Partial<Layer>): Layer {
  const deleted = edit(recoloredRoom(before), deleteInk);

  return layerIn(undoOf(edit(deleted.room, change(card, since)).room, deleted.undo).room);
}

const red = { color: "#ff0000" };

const linkedBlurs = (before: readonly Shadow[], since: readonly Shadow[]) =>
  (restore({ shadows: before }, { shadows: since }).shadows ?? []).flatMap(
    ({ blur, colorToken }) => (colorToken === undefined ? [] : [blur]),
  );

/** A part of the instance `one`, whose fills are an override in the room. */
const solidInOne = (room: Replica) =>
  normalizeReplica(room).pages[0].layers.find(
    (layer) => layer.parent === LayerId.make("one") && layer.sourceNodeId === "solid",
  );

describe("the place of a link that comes back", () => {
  it("follows a shadow that moved, and skips one that is gone or never had a link", () => {
    const [one, two, three] = [shadow(1, red), shadow(20, { ...red, y: 9, x: 3 }), shadow(3, red)];
    const start = [linkedShadow(1), shadow(20, { ...red, y: 9, x: 3 }), linkedShadow(3)];

    assert.deepStrictEqual(linkedBlurs(start, [three, two, one]), [3, 1]);
    assert.deepStrictEqual(linkedBlurs(start, [two, three]), [3]);
    assert.deepStrictEqual(linkedBlurs(start, [two]), []);
    assert.deepStrictEqual(linkedBlurs(start, [shadow(7, { ...red, y: 50, x: 50 }), one]), [1]);
  });

  it("follows an edited shadow, and stays away when it could be an unlinked one", () => {
    const start = [linkedShadow(1), shadow(2, red)];

    assert.deepStrictEqual(linkedBlurs(start, [shadow(2, red), shadow(5, red)]), [5]);
    assert.deepStrictEqual(linkedBlurs(start, [shadow(5, red)]), []);
    assert.deepStrictEqual(linkedBlurs(start, [shadow(6, red), shadow(5, red)]), []);

    // Nothing is like before, but there was only one.
    const other = shadow(9, { ...red, x: 9, y: 9, spread: 9 });
    assert.deepStrictEqual(linkedBlurs([linkedShadow(1)], [other]), [9]);
  });

  it("tells equal shadows apart by their order while all of them are there", () => {
    const start = [shadow(1, red), linkedShadow(1), shadow(2, { color: "#0000ff" })];

    const links = (since: readonly Shadow[]) =>
      (restore({ shadows: start }, { shadows: since }).shadows ?? []).map(
        ({ colorToken }) => colorToken === ink,
      );

    const [one, two] = [shadow(1, red), shadow(2, { color: "#0000ff" })];
    assert.deepStrictEqual(links([two, one, one]), [false, false, true]);
    assert.deepStrictEqual(links([one, two]), [false, false]);
  });

  it("follows a text run that moved or was split", () => {
    const text = { ...newLayer(card, "Text", box), text: "Harbor lights" };
    const run = { start: 0, end: 6 };
    const start = { ...text, runs: [{ ...run, color: "#112233", colorToken: ink }] };

    const moved = restore(start, { text: "Old harbor", runs: [{ start: 4, end: 10, ...red }] });
    assert.deepStrictEqual(moved.runs, [{ start: 4, end: 10, color: "#ff0000", colorToken: ink }]);

    const split = restore(start, {
      runs: [
        { start: 0, end: 2, ...red },
        { start: 2, end: 4, ...red, bold: true },
        { start: 4, end: 6, ...red },
        { start: 9, end: 12, ...red },
      ],
    });

    assert.deepStrictEqual(
      split.runs?.map(({ colorToken }) => colorToken),
      [ink, ink, ink, undefined],
    );
  });

  it("follows the color of a shader and an extra fill", () => {
    const shader = defaultShaderFill("mesh-gradient");

    const linked = withShaderColorToken(
      setShaderColorSlot(shader, "colors.1", "#112233"),
      "colors.1",
      ink,
    );

    const paint = extra({ fill: "#112233", fillToken: ink });
    const start = { fill: linked, fillStack: { above: [paint], below: [] } };
    const deleted = edit(recoloredRoom(start), deleteInk);
    const now = layerIn(deleted.room);
    assert.isTrue(isShaderFill(now.fill));

    if (!isShaderFill(now.fill)) return;
    const added = { ...extra({ fill: "#ff0000" }), fillOpacity: 0.5 };

    const shaded = edit(
      deleted.room,
      change(card, {
        fill: { ...now.fill, speed: 0.5, colors: (now.fill.colors ?? []).slice(1) },
      }),
    );

    const since = edit(
      shaded.room,
      change(card, { fillStack: { above: [extra({ fill: "#ff0000" })], below: [added] } }),
    );

    const layer = layerIn(undoOf(since.room, deleted.undo).room);
    assert.deepStrictEqual(isShaderFill(layer.fill) && layer.fill.colorTokens, { "colors.0": ink });
    assert.isTrue(isShaderFill(layer.fill) && layer.fill.speed === 0.5);
    assert.deepStrictEqual(layer.fillStack?.above, [extra({ fill: "#ff0000", fillToken: ink })]);
    assert.deepStrictEqual(layer.fillStack?.below, [added]);
  });

  it("tells a fill above the main one from an equal one below in an override", () => {
    const base = designToReplica(startColorRoom(true));
    const target = solidInOne(base)?.id;
    assert.isDefined(target);
    const linked = extra({ fill: "#112233", fillToken: ink });
    const free = extra({ fill: "#112233" });

    const { room: start } = edit(
      base,
      change(target, { fillStack: { above: [free], below: [linked] } }),
    );

    const deleted = edit(start, deleteInk);

    // The one above gets a link of its own before the undo.
    const sea = extra({ fill: "#008899", fillToken: ColorTokenId.make("sea") });

    const since = edit(
      deleted.room,
      change(target, { fillStack: { above: [sea], below: [free] } }),
    );

    const back = solidInOne(undoOf(since.room, deleted.undo).room);

    assert.deepStrictEqual(back?.fillStack, { above: [sea], below: [linked] });
  });

  it("finds both of two equal extra fills in an override whose tokens went together", () => {
    const sea = ColorTokenId.make("sea");
    const base = designToReplica(startColorRoom(true));
    const target = solidInOne(base)?.id;
    assert.isDefined(target);

    const below = [
      extra({ fill: "#112233", fillToken: ink }),
      extra({ fill: "#008899", fillToken: sea }),
    ];

    const { room: start } = edit(base, change(target, { fillStack: { above: [], below } }));

    const deleted = edit(start, (file) =>
      deleteTokens(file, [
        { family: "color", id: ink },
        { family: "color", id: sea },
      ]),
    );

    // Ben did not see that Ann changed the list after the deletion, and writes it as it was.
    const emptied = edit(deleted.room, change(target, { fillStack: { above: [], below: [] } }));

    const unseen = diffReplica(
      deleted.room,
      change(target, { fill: "#00ff00" })(normalizeReplica(deleted.room)),
      opId("ben"),
    );

    for (const room of [deleted.room, applyPatch(emptied.room, unseen)])
      assert.deepStrictEqual(solidInOne(undoOf(room, deleted.undo).room)?.fillStack?.below, below);
  });
});

const brand = ColorTokenId.make("brand");

const leaf = ColorTokenId.make("leaf");

/** Brand follows Ink, whose color is red by now. A layer follows both of them. */
function aliasedRoom(): Replica {
  const { room } = edit(recoloredRoom(), (file) => ({
    ...file,
    colorTokens: [
      ...(file.colorTokens ?? []),
      { id: brand, name: "Brand", alias: ink, value: "#ff0000" },
      { id: leaf, name: "Leaf", value: "#00ff00" },
    ],
  }));

  return edit(
    room,
    change(card, { fillToken: brand, border: { width: 1, color: "#ff0000", colorToken: ink } }),
  ).room;
}

const tokenIn = (room: Replica, id: ColorTokenId) =>
  normalizeReplica(room).colorTokens?.find((token) => token.id === id);

function followed(room: Replica) {
  const { border, shadows } = layerIn(room);

  return [border?.colorToken, shadows?.[0]?.colorToken, pageFill(room)?.colorToken];
}

describe("a place that followed two tokens, both deleted by now", () => {
  it("only goes back to the later one, on a layer and on a page", () => {
    const { room: start } = edit(aliasedRoom(), (file) => ({
      ...file,
      colorTokens: [
        ...(file.colorTokens ?? []).filter(({ id }) => id === ink),
        { id: leaf, name: "Leaf", value: "#ff0000" },
      ],
    }));

    const [page] = Object.values(start.pages);
    assert.isDefined(page);

    /** Give a border, a shadow and the page a link to a token that has the color they show. */
    const follow = (room: Replica, token: ColorTokenId) =>
      send(room, {
        ops: [
          {
            op: "layer.set",
            id: card,
            set: { field: "border", value: { width: 1, color: "#ff0000", colorToken: token } },
          },
          {
            op: "layer.set",
            id: card,
            set: { field: "shadows", value: [shadow(4, { color: "#ff0000", colorToken: token })] },
          },
          {
            op: "page.fill",
            id: page.id,
            value: { color: "#ff0000", colorToken: token, opacity: 1 },
          },
        ],
      });

    const first = edit(follow(start, ink), deleteInk);

    const second = edit(follow(first.room, leaf), (file) =>
      deleteTokens(file, [{ family: "color", id: leaf }]),
    );

    const withInk = undoOf(second.room, first.undo).room;
    assert.deepStrictEqual(followed(withInk), [undefined, undefined, undefined]);
    assert.deepStrictEqual(followed(undoOf(withInk, second.undo).room), [leaf, leaf, leaf]);

    const withLeaf = undoOf(second.room, second.undo).room;
    assert.deepStrictEqual(followed(undoOf(withLeaf, first.undo).room), [leaf, leaf, leaf]);
  });
});

describe("a color token that follows a deleted one", () => {
  const pointAtLeaf: SyncPatch["ops"] = [{ op: "colorToken.alias", id: brand, value: leaf }];

  const paintBlue: SyncPatch["ops"] = [{ op: "colorToken.value", id: brand, value: "#0000ff" }];

  it("keeps the color it showed, and follows the token again after an undo", () => {
    const start = aliasedRoom();
    const deleted = edit(start, deleteInk);

    assert.deepStrictEqual(deleted.patch.ops, [{ op: "colorToken.alive", id: ink, value: false }]);
    assert.deepStrictEqual(tokenIn(deleted.room, brand), {
      id: brand,
      name: "Brand",
      value: "#ff0000",
    });

    const undone = undoOf(throughTheSavedForm(deleted.room), deleted.undo);
    assert.deepStrictEqual(normalizeReplica(undone.room), normalizeReplica(start));

    // A redo leaves the color that is shown now.
    const recolored = send(undone.room, {
      ops: [{ op: "colorToken.value", id: ink, value: "#0000ff" }],
    });

    const redone = undoOf(recolored, undone.inverse).room;
    assert.strictEqual(tokenIn(redone, brand)?.value, "#0000ff");
    assert.strictEqual(layerIn(redone).fill, "#0000ff");
  });

  it("keeps what someone else made of it, also when the undo has not seen that", () => {
    const deleted = edit(aliasedRoom(), deleteInk);
    const { patch: undo } = undoOf(deleted.room, deleted.undo);

    for (const ops of [pointAtLeaf, paintBlue]) {
      const changed = send(deleted.room, { ops });
      const unseen = normalizeReplica(applyPatch(changed, undo));
      const seen = normalizeReplica(undoOf(changed, deleted.undo).room);
      const kept = tokenIn(changed, brand);

      assert.deepStrictEqual(unseen, seen);
      assert.deepStrictEqual(
        unseen.colorTokens?.find(({ id }) => id === brand),
        kept,
      );
    }
  });

  it("does not take a color that someone gave the deleted token at the same time", () => {
    const start = aliasedRoom();
    const deleted = edit(start, deleteInk);

    const recolor = diffReplica(
      start,
      settleEdit(
        normalizeReplica(start),
        Effect.runSync(
          changeColorToken(normalizeReplica(start), { kind: "edit", id: ink, value: "#0000ff" }),
        ),
        false,
      ),
      opId("ben"),
    );

    assert.deepStrictEqual(recolor.ops, [{ op: "colorToken.value", id: ink, value: "#0000ff" }]);

    const colors = (order: readonly SyncPatch[]) => {
      const { fill, border } = layerIn(
        order.reduce((room, patch) => applyPatch(room, patch), start),
      );

      return [fill, border?.color];
    };

    assert.deepStrictEqual(colors([deleted.patch, recolor]), ["#ff0000", "#ff0000"]);
    assert.deepStrictEqual(colors([recolor, deleted.patch]), ["#0000ff", "#0000ff"]);
  });

  it("is spelled out for older apps, and remembered for a server that forgets it", () => {
    const start = send(aliasedRoom(), {
      ops: [{ op: "colorToken.value", id: ink, value: "#0000ff" }],
    });

    const deleted = edit(start, deleteInk);

    assert.deepStrictEqual(explicitPatch(start, deleted.patch).ops.slice(0, 3), [
      { op: "colorToken.alive", id: ink, value: false },
      { op: "colorToken.alias", id: brand, value: null },
      { op: "colorToken.value", id: brand, value: "#0000ff" },
    ]);

    const { patch } = undoOf(deleted.room, deleted.undo);

    assert.deepStrictEqual(explicitPatch(deleted.room, patch).ops.slice(0, 2), [
      { op: "colorToken.alive", id: ink, value: true },
      { op: "colorToken.alias", id: brand, value: ink },
    ]);

    const forgetful: Replica = {
      ...deleted.room,
      colorTokens: Object.fromEntries(
        Object.values(deleted.room.colorTokens).map((token) => [
          token.id,
          Struct.omit(token, ["ended"]),
        ]),
      ),
      layers: Object.fromEntries(
        Object.values(deleted.room.layers).map((layer) => [
          layer.id,
          Struct.omit(layer, ["ended"]),
        ]),
      ),
    };

    assert.deepStrictEqual(
      normalizeReplica(undoOf(forgetful, deleted.undo).room),
      normalizeReplica(start),
    );
  });

  it("gives each of two equal places its own token back when both tokens went together", () => {
    const stop = { position: 50, color: "#ff0000", opacity: 1 };

    const fill: Layer["fill"] = {
      kind: "linear",
      angle: 0,
      stops: [
        { ...stop, colorToken: brand },
        { ...stop, colorToken: ink },
      ],
    };

    const { room: start } = edit(aliasedRoom(), (file) =>
      reviseLayers(file, (layer) => ({ ...Struct.omit(layer, ["fillToken"]), fill })),
    );

    const deleted = edit(start, (file) =>
      deleteTokens(file, [
        { family: "color", id: ink },
        { family: "color", id: brand },
      ]),
    );

    const back = layerIn(undoOf(deleted.room, deleted.undo).room).fill;
    assert.isTrue(isGradient(back));

    if (isGradient(back))
      assert.deepStrictEqual(
        back.stops.map(({ colorToken }) => colorToken),
        [brand, ink],
      );
  });
});

describe("instances of a component when a deleted token returns", () => {
  const part = LayerId.make("solid");
  const host = LayerId.make("host");
  const one = LayerId.make("one");

  const beginInstance = () => {
    const start = designToReplica(
      reviseLayers(startColorRoom(true), (layer) =>
        layer.id === part
          ? { ...layer, border: { width: 2, color: "#112233", colorToken: ink } }
          : layer,
      ),
    );

    const base = send(start, {
      ops: [{ op: "layer.set", id: host, set: { field: "themeMode", value: dark } }],
    });

    return { base, deleted: edit(base, deleteInk) };
  };

  const inOne = (room: Replica) =>
    normalizeReplica(room).pages[0].layers.find(
      ({ sourceNodeId, parent }) => sourceNodeId === part && parent === one,
    )?.border;

  it("take back the override that kept the color", () => {
    const { base, deleted } = beginInstance();
    assert.deepStrictEqual(inOne(deleted.room), { width: 2, color: "#eeddcc" });
    assert.isDefined(layerIn(deleted.room, one).overrides);

    const { room } = undoOf(throughTheSavedForm(deleted.room), deleted.undo);
    assert.deepStrictEqual(normalizeReplica(room), normalizeReplica(base));

    // The instance follows its main component again, also for changes made in between.
    const wider = edit(deleted.room, change(part, { border: { width: 6, color: "#112233" } }));

    assert.deepStrictEqual(inOne(undoOf(wider.room, deleted.undo).room), {
      width: 6,
      color: "#eeddcc",
      colorToken: ink,
    });
  });

  it("keep an override that someone changed in the meantime, with its link", () => {
    const { deleted } = beginInstance();

    const changed = send(deleted.room, {
      ops: [
        {
          op: "layer.override.set",
          id: one,
          slot: part,
          set: { field: "border", value: { width: 8, color: "#eeddcc" } },
        },
      ],
    });

    assert.deepStrictEqual(inOne(undoOf(changed, deleted.undo).room), {
      width: 8,
      color: "#eeddcc",
      colorToken: ink,
    });
  });

  it("keep the colors they show now when the deletion is redone", () => {
    const { deleted } = beginInstance();
    const undone = undoOf(deleted.room, deleted.undo);

    const recolored = send(undone.room, {
      ops: [
        { op: "colorToken.value", id: ink, value: "#00ff00" },
        {
          op: "colorToken.overrides",
          id: ink,
          value: [{ modeId: dark, value: "#0000ff" }],
        },
      ],
    });

    const redone = undoOf(recolored, undone.inverse);
    assert.deepStrictEqual(redone.patch.ops, [{ op: "colorToken.alive", id: ink, value: false }]);
    assert.deepStrictEqual(inOne(redone.room), { width: 2, color: "#0000ff" });
    assert.deepStrictEqual(layerIn(redone.room, part).border, { width: 2, color: "#00ff00" });
  });
});

describe("one edit that deletes a color token and more", () => {
  it("leaves one color, also for an edit that arrives later with the link", () => {
    const { room: start } = edit(recoloredRoom(styled), (file) => ({
      ...file,
      themeModes: [{ id: dark, name: "Dark" }],
      themeMode: dark,
      colorTokens: [
        { id: ink, name: "Ink", value: "#ff0000", overrides: [{ modeId: dark, value: "#eeddcc" }] },
      ],
    }));

    const border = layerIn(start).border;
    assert.isDefined(border);
    assert.strictEqual(border.color, "#eeddcc");
    const offline = edit(start, change(card, { border: { ...border, width: 8 } })).patch;

    const deleted = edit(start, (file) =>
      Struct.omit(deleteInk(file), ["themeMode", "themeModes"]),
    ).room;

    assert.strictEqual(layerIn(deleted).border?.color, "#eeddcc");
    const late = layerIn(applyPatch(deleted, offline)).border;
    assert.deepStrictEqual([late?.width, late?.color, late?.colorToken], [8, "#eeddcc", undefined]);
  });

  it("gets its links back after a theme mode went in the same edit", () => {
    const plain = recoloredRoom({ fill: "#112233", fillToken: ink });

    const start = send(plain, {
      ops: [
        { op: "themeMode.create", id: dark, name: "Dark", order: firstKey },
        { op: "colorToken.overrides", id: ink, value: [{ modeId: dark, value: "#eeddcc" }] },
        { op: "doc.themeMode", value: dark },
      ],
    });

    const deleted = edit(start, (file) => {
      const { themeModes = [], ...rest } = Struct.omit(deleteInk(file), ["themeMode"]);

      return { ...rest, themeModes: themeModes.filter(({ id }) => id !== dark) };
    });

    assert.strictEqual(layerIn(start).fill, "#eeddcc");
    assert.strictEqual(layerIn(deleted.room).fill, "#eeddcc");
    const undone = undoOf(deleted.room, deleted.undo);
    assert.strictEqual(layerIn(undone.room).fill, "#eeddcc");
    assert.strictEqual(layerIn(undone.room).fillToken, ink);
    assert.strictEqual(layerIn(undoOf(undone.room, undone.inverse).room).fill, "#eeddcc");
  });
});

describe("redo of a deleted color token", () => {
  it("leaves the colors that are shown now, on every kind of place", () => {
    const start = recoloredRoom(styled);
    const deleted = edit(start, deleteInk);
    const undone = undoOf(deleted.room, deleted.undo);

    const recolored = send(undone.room, {
      ops: [{ op: "colorToken.value", id: ink, value: "#0000ff" }],
    });

    const { room } = undoOf(recolored, undone.inverse);
    const { border, shadows, fill } = layerIn(room);

    assert.deepStrictEqual(
      [border?.color, border?.sides?.left.color, border?.sides?.bottom.color],
      ["#0000ff", "#0000ff", "#112233"],
    );

    assert.deepStrictEqual(
      shadows?.map(({ color, colorToken }) => [color, colorToken]),
      [
        ["#0000ff", undefined],
        ["#445566", undefined],
        ["#0000ff", undefined],
      ],
    );

    assert.isTrue(isGradient(fill) && fill.stops[0]?.color === "#0000ff");
  });
});
