import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  activePage,
  apply,
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  changeColorToken,
  changeComponent,
  changePage,
  changeThemeToken,
  ClientId,
  ColorTokenId,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  isInstanceModified,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  orderedFills,
  PageId,
  readDesign,
  ServerSeq,
  ThemeTokenId,
  withSheet,
  writeDesign,
  type Command,
  type DesignFile,
  type Layer,
  type RegisterDelta,
  type SyncPatch,
} from "./index.ts";

const card = LayerId.make("card");

const title = LayerId.make("title");

const chip = LayerId.make("chip");

const word = LayerId.make("word");

/** The instance of the chip inside the card. */
const nested = LayerId.make("nested");

/** The word inside that instance, which is also its slot in every instance of the card. */
const nestedWord = LayerId.make("nested/word");

const hover = LayerId.make("hover");

const plain = LayerId.make("plain");

const other = LayerId.make("other");

const hovered = LayerId.make("hovered");

const home = PageId.make("canvas");

const away = PageId.make("away");

function layer(id: LayerId, kind: Layer["kind"], parent: LayerId | null, x = 0): Layer {
  return { ...newLayer(id, kind, { x, y: 0, width: 200, height: 100 }, parent), name: id };
}

function find(file: DesignFile, id: LayerId): Layer {
  const found = file.pages.flatMap((page) => page.layers).find((item) => item.id === id);
  assert.isDefined(found, id);

  return found;
}

/** The layer that fills a slot of an instance. */
function slotOf(file: DesignFile, instance: LayerId, slot: LayerId): Layer {
  return find(file, LayerId.make(instance + "/" + slot));
}

function edit(file: DesignFile, command: Command): DesignFile {
  return withSheet(
    file,
    apply({ version: 1, name: file.name, layers: activePage(file).layers }, command),
  );
}

function change(file: DesignFile, id: LayerId, patch: Partial<Layer>): DesignFile {
  return edit(file, { kind: "change", edits: new Map([[id, patch]]) });
}

/** A card with a chip inside, a Hover variant of the card, and instances of both on another page. */
const start = Effect.gen(function* () {
  let file = fromSheet({
    version: 1,
    name: "Cards",
    layers: [
      layer(card, "Frame", null),
      { ...layer(title, "Text", card), text: "Title" },
      layer(chip, "Frame", null, 300),
      { ...layer(word, "Text", chip), text: "Chip" },
    ],
  });

  file = yield* changeComponent(file, { kind: "promote", id: card });
  file = yield* changeComponent(file, { kind: "promote", id: chip });
  file = yield* changeComponent(file, {
    kind: "instantiate",
    id: nested,
    source: chip,
    parent: card,
    x: 10,
    y: 40,
  });
  file = yield* changeComponent(file, {
    kind: "variant",
    id: hover,
    source: card,
    axis: "State",
    option: "Hover",
    defaultValue: "Default",
  });
  file = changePage(file, { kind: "add", id: away, name: "Away" });

  for (const [id, source] of [
    [plain, card],
    [other, card],
    [hovered, hover],
  ] as const)
    file = yield* changeComponent(file, {
      kind: "instantiate",
      id,
      source,
      parent: null,
      x: 0,
      y: 0,
    });

  file = yield* changeComponent(file, {
    kind: "override",
    id: hovered,
    slot: nestedWord,
    value: { text: "Typed by hand" },
  });

  return changePage(file, { kind: "select", id: home });
});

const removals: readonly (readonly [
  string,
  (file: DesignFile) => ReturnType<typeof changeComponent>,
])[] = [
  ["its component is deleted", (file) => changeComponent(file, { kind: "demote", id: chip })],
  [
    "its main frame is deleted",
    (file) => Effect.succeed(edit(file, { kind: "remove", ids: new Set([chip]) })),
  ],
  [
    "it is detached in the variant",
    (file) => changeComponent(file, { kind: "detach", id: LayerId.make("hover/nested") }),
  ],
];

for (const [name, remove] of removals)
  it.effect("keeps text typed inside a nested component of a variant when " + name, () =>
    Effect.gen(function* () {
      const removed = yield* remove(yield* start);
      assert.isTrue(isDesign(removed));
      assert.isUndefined(find(removed, LayerId.make("hover/nested")).instanceOf);
      assert.isDefined(find(removed, hovered).instanceOf);
      assert.equal(slotOf(removed, hovered, nestedWord).text, "Typed by hand");

      const reopened = yield* readDesign(yield* writeDesign(removed));
      assert.deepEqual(reopened, removed);

      // The instance still follows the variant everywhere else.
      const styled = change(reopened, LayerId.make("hover/nested/word"), {
        text: "Variant",
        opacity: 0.5,
      });

      assert.equal(slotOf(styled, hovered, nestedWord).text, "Typed by hand");
      assert.equal(slotOf(styled, hovered, nestedWord).opacity, 0.5);
    }),
  );

it.effect("deletes a component and the component nested in it together", () =>
  Effect.gen(function* () {
    const removed = edit(yield* start, { kind: "remove", ids: new Set([card, chip]) });
    assert.isTrue(isDesign(removed));
    assert.isFalse(activePage(removed).layers.some((item) => item.id === chip));

    for (const item of removed.pages.flatMap((page) => page.layers)) {
      assert.isUndefined(item.instanceOf);
      assert.isUndefined(item.variantOf);
      assert.isUndefined(item.slotId);
    }

    assert.equal(slotOf(removed, hovered, nestedWord).text, "Typed by hand");
  }),
);

it.effect("keeps overrides of a frame in a variant that was a component for a while", () =>
  Effect.gen(function* () {
    const box = LayerId.make("box");
    const copy = LayerId.make("hover/box");

    const base = fromSheet({
      version: 1,
      name: "Box",
      layers: [layer(card, "Frame", null), layer(box, "Frame", card)],
    });

    let file = yield* changeComponent(base, { kind: "promote", id: card });
    file = yield* changeComponent(file, {
      kind: "variant",
      id: hover,
      source: card,
      axis: "State",
      option: "Hover",
      defaultValue: "Default",
    });
    file = yield* changeComponent(file, {
      kind: "instantiate",
      id: hovered,
      source: hover,
      parent: null,
      x: 0,
      y: 0,
    });
    file = yield* changeComponent(file, {
      kind: "override",
      id: hovered,
      slot: box,
      value: { opacity: 0.3 },
    });
    file = yield* changeComponent(file, { kind: "promote", id: copy });
    file = yield* changeComponent(file, { kind: "demote", id: copy });
    assert.equal(slotOf(file, hovered, box).opacity, 0.3);
  }),
);

const ann = ClientId.make("ann");

const bob = ClientId.make("bob");

/** A shared room, where every edit is one numbered patch. */
function openRoom(design: DesignFile) {
  let replica = designToReplica(design);
  let seq = 0;

  function send(patch: SyncPatch) {
    replica = applyPatch(replica, patch, ServerSeq.make(seq));
  }

  function next(clientId: ClientId) {
    seq += 1;

    return { clientId, seq: OperationSeq.make(seq) };
  }

  return {
    design: () => normalizeReplica(replica),
    /** Returns what this person can undo. */
    edit: (person: ClientId, to: DesignFile) => {
      const patch = diffReplica(replica, to, next(person));
      const undo = captureUndoEntry(replica, patch);
      send(patch);

      return undo;
    },
    /** Returns what this person can redo. */
    undo: (person: ClientId, deltas: readonly RegisterDelta[]) => {
      const { patch, inverse } = buildUndoPatch(replica, deltas, next(person));
      send(patch);

      return inverse;
    },
  };
}

const unlinks = [
  ["deleting a component", { kind: "demote", id: card }],
  ["detaching an instance", { kind: "detach", id: plain }],
] as const;

for (const [name, command] of unlinks)
  it.effect("undo of " + name + " links the instance again with what someone else typed", () =>
    Effect.gen(function* () {
      const base = yield* changeComponent(yield* start, {
        kind: "override",
        id: plain,
        slot: title,
        value: { text: "Before", opacity: 0.4 },
      });

      const room = openRoom(changePage(base, { kind: "select", id: away }));
      const undo = room.edit(ann, yield* changeComponent(room.design(), command));
      assert.isUndefined(find(room.design(), plain).instanceOf);

      const typed = slotOf(room.design(), plain, title).id;

      const onAway = () => changePage(room.design(), { kind: "select", id: away });
      room.edit(bob, change(onAway(), typed, { text: "Typed by Bob" }));
      room.edit(bob, change(onAway(), plain, { x: 70, fill: "#ff0000" }));

      const redo = room.undo(ann, undo);
      const undone = room.design();
      assert.isTrue(isDesign(undone));
      assert.isDefined(find(undone, plain).instanceOf);
      assert.equal(slotOf(undone, plain, title).text, "Typed by Bob");
      assert.equal(slotOf(undone, plain, title).opacity, 0.4);
      assert.equal(find(undone, plain).fill, "#ff0000");
      assert.equal(find(undone, plain).x, 70);
      assert.isFalse(isInstanceModified(find(undone, other)));

      // The main component drives everything that nobody changed.
      const main = change(changePage(undone, { kind: "select", id: home }), title, {
        text: "New title",
        fontSize: 33,
      });

      room.edit(bob, main);
      assert.equal(slotOf(room.design(), plain, title).text, "Typed by Bob");
      assert.equal(slotOf(room.design(), plain, title).fontSize, 33);
      assert.equal(slotOf(room.design(), other, title).text, "New title");

      const again = room.undo(ann, redo);
      assert.isUndefined(find(room.design(), plain).instanceOf);
      assert.equal(slotOf(room.design(), plain, title).text, "Typed by Bob");

      room.undo(ann, again);
      assert.isDefined(find(room.design(), plain).instanceOf);
      assert.equal(slotOf(room.design(), plain, title).text, "Typed by Bob");
      assert.equal(slotOf(room.design(), other, title).text, "New title");
    }),
  );

it.effect("undo leaves an instance independent when it cannot hold what someone else did", () =>
  Effect.gen(function* () {
    const room = openRoom(changePage(yield* start, { kind: "select", id: away }));

    const undo = room.edit(
      ann,
      yield* changeComponent(room.design(), { kind: "demote", id: card }),
    );

    const onAway = () => changePage(room.design(), { kind: "select", id: away });
    const added = { ...layer(LayerId.make("added"), "Text", plain), text: "Bob's note" };
    room.edit(bob, edit(onAway(), { kind: "add", layers: [added] }));
    room.edit(bob, change(onAway(), slotOf(room.design(), other, title).id, { x: 44 }));

    const before = room.design();
    room.undo(ann, undo);
    const undone = room.design();
    assert.isTrue(isDesign(undone));
    assert.isDefined(find(undone, card).componentId);
    assert.isDefined(find(undone, hovered).instanceOf);

    for (const id of [plain, other]) {
      assert.isUndefined(find(undone, id).instanceOf);

      const branch = (file: DesignFile) =>
        file.pages[1]?.layers.filter((item) => item.id.startsWith(id));

      assert.deepEqual(branch(undone), branch(before));
    }

    assert.equal(find(undone, added.id).parent, plain);
    assert.equal(slotOf(undone, other, title).x, 44);
  }),
);

for (const [name, command] of unlinks)
  it.effect("undo of " + name + " keeps the fills and links that someone else set", () =>
    Effect.gen(function* () {
      const half = ThemeTokenId.make("half");

      const base = yield* changeThemeToken(yield* start, {
        kind: "define",
        tokenKind: "opacity",
        id: half,
        name: "Half",
        value: 50,
      });

      const room = openRoom(changePage(base, { kind: "select", id: away }));
      const undo = room.edit(ann, yield* changeComponent(room.design(), command));
      const onAway = () => changePage(room.design(), { kind: "select", id: away });
      const { id } = slotOf(room.design(), plain, title);
      const blue = { fill: "#0000aa", fillEnabled: true, fillOpacity: 0.7 };

      const list = {
        fill: "#aa0000",
        fillEnabled: true,
        fillOpacity: 1,
        fillStack: { above: [], below: [blue] },
      };

      for (const layerId of [plain, id]) {
        room.edit(bob, change(onAway(), layerId, list));

        const linked = yield* changeThemeToken(onAway(), {
          kind: "bind",
          id: half,
          layerId,
          property: "fillOpacity",
        });

        room.edit(bob, linked);
      }

      const looks = () =>
        [find(room.design(), plain), slotOf(room.design(), plain, title)].map((item) => ({
          fills: orderedFills(item),
          link: item.tokenBindings?.fillOpacity,
        }));

      const before = looks();
      assert.deepEqual(
        before.map(({ link }) => link),
        [half, half],
      );

      const redo = room.undo(ann, undo);
      assert.isTrue(isDesign(room.design()));
      assert.isDefined(find(room.design(), plain).instanceOf);
      assert.deepEqual(looks(), before);

      room.undo(ann, redo);
      assert.isUndefined(find(room.design(), plain).instanceOf);
      assert.deepEqual(looks(), before);
    }),
  );

it.effect("undo does not take a changed token for an edit of the instance", () =>
  Effect.gen(function* () {
    const ink = ColorTokenId.make("ink");

    const colored = change(yield* start, title, { fill: "#112233" });

    const linked = yield* changeColorToken(colored, {
      kind: "create",
      id: ink,
      name: "Ink",
      layerId: title,
    });

    const room = openRoom(linked);

    const undo = room.edit(
      ann,
      yield* changeComponent(room.design(), { kind: "demote", id: card }),
    );

    room.edit(
      bob,
      yield* changeColorToken(room.design(), {
        kind: "edit",
        id: ink,
        name: "Ink",
        value: "#aabbcc",
      }),
    );
    room.undo(ann, undo);
    assert.isDefined(find(room.design(), plain).instanceOf);
    assert.isFalse(isInstanceModified(find(room.design(), plain)));
    assert.equal(slotOf(room.design(), plain, title).fill, "#aabbcc");
  }),
);

it.effect("undo links a text again that took its name from the words someone typed", () =>
  Effect.gen(function* () {
    const named = change(yield* start, title, { name: "Title" });
    const room = openRoom(changePage(named, { kind: "select", id: away }));

    const undo = room.edit(
      ann,
      yield* changeComponent(room.design(), { kind: "demote", id: card }),
    );

    const { id } = slotOf(room.design(), plain, title);

    room.edit(
      bob,
      change(changePage(room.design(), { kind: "select", id: away }), id, { text: "Hello" }),
    );

    assert.equal(find(room.design(), id).name, "Hello");
    room.undo(ann, undo);
    assert.isDefined(find(room.design(), plain).instanceOf);
    assert.equal(find(room.design(), id).text, "Hello");
  }),
);
