import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  activePage,
  apply,
  applyPatch,
  buildUndoPatch,
  canReadPatch,
  captureUndoEntry,
  changeComponent,
  ClientId,
  ComponentId,
  ComponentPropId,
  contentSlotProblem,
  designToReplica,
  diffReplica,
  fromSheet,
  hasContentSlots,
  isDesign,
  LayerId,
  newLayer,
  OperationSeq,
  PageId,
  readDesign,
  replicaToDesign,
  ROOM_VERSION,
  RoomVersion,
  ServerSeq,
  settleEdit,
  withoutDeletedSlots,
  writeDesign,
  type Command,
  type ComponentCommand,
  type DesignFile,
  type Layer,
  type Replica,
  type Shown,
} from "./index.ts";

const id = (value: string) => LayerId.make(value);

const frame = (
  name: string,
  [x, y, width, height]: readonly [number, number, number, number],
  parent?: string,
  extra: Partial<Layer> = {},
): Layer => ({
  ...newLayer(id(name), "Frame", { x, y, width, height }, parent === undefined ? null : id(parent)),
  name,
  ...extra,
});

const mark = (name: string, parent: string, extra: Partial<Layer> = {}): Layer => ({
  ...newLayer(id(name), "Rectangle", { x: 10, y: 20, width: 40, height: 30 }, id(parent)),
  name,
  ...extra,
});

function edit(file: DesignFile, command: Command, shown?: Shown): DesignFile {
  const page = activePage(file);
  const next = apply({ version: 1, name: file.name, layers: page.layers }, command, shown);

  const design: DesignFile = {
    ...file,
    pages: [{ ...file.pages[0], layers: next.layers }, ...file.pages.slice(1)],
  };

  return settleEdit(file, design, false, shown);
}

const add = (...layers: readonly Layer[]): Command => ({ kind: "add", layers });

const remove = (...names: readonly string[]): Command => ({
  kind: "remove",
  ids: new Set(names.map(id)),
});

const change = (file: DesignFile, command: ComponentCommand) =>
  Effect.runSync(changeComponent(file, command));

const refusal = (file: DesignFile, command: ComponentCommand): string =>
  Effect.runSync(
    Effect.match(changeComponent(file, command), {
      onFailure: ({ reason }) => reason,
      onSuccess: () => "accepted",
    }),
  );

const find = (file: DesignFile, name: string): Layer | undefined =>
  file.pages.flatMap(({ layers }) => layers).find((layer) => layer.id === name);

function get(file: DesignFile, name: string): Layer {
  const layer = find(file, name);
  assert.isDefined(layer, name + " is in the file");

  return layer;
}

/** The place on the page, for files in which nothing is turned. */
function placeOf(file: DesignFile, name: string): readonly [number, number] {
  let layer = get(file, name);
  let { x, y } = layer;

  while (layer.parent !== null) {
    layer = get(file, layer.parent);
    x += layer.x;
    y += layer.y;
  }

  return [x, y];
}

const instantiate = (name: string, source: string, parent: string | null, x: number, y: number) =>
  ({
    kind: "instantiate",
    id: id(name),
    source: id(source),
    parent: parent === null ? null : id(parent),
    x,
    y,
  }) as const;

/**
 * A card with a slot `body` at 16,64 and a button below it. The card comes first, so its instances
 * settle before those of the button.
 */
function cards(extra: readonly Layer[] = [], parent: string | null = null): DesignFile {
  const layers = [
    frame("card", [0, 0, 280, 200]),
    frame("body", [16, 64, 248, 120], "card"),
    { ...newLayer(id("default"), "Text", { x: 4, y: 4, width: 90, height: 20 }, id("body")) },
    frame("button", [0, 400, 80, 30]),
    { ...newLayer(id("label"), "Text", { x: 4, y: 4, width: 60, height: 20 }, id("button")) },
    ...extra,
  ];

  const commands: readonly ComponentCommand[] = [
    { kind: "promote", id: id("card") },
    { kind: "promote", id: id("button") },
    { kind: "setContentSlot", id: id("body"), name: "children" },
    instantiate("one", "card", parent, 340, 0),
  ];

  return commands.reduce(change, fromSheet({ version: 1, name: "Cards", layers }));
}

const slot = "one/body";

const deleteSlot = (file: DesignFile) => edit(file, remove("body"));

const stopSlot = (file: DesignFile) =>
  change(file, { kind: "setContentSlot", id: id("body"), name: null });

type Edit = (file: DesignFile) => DesignFile;

let sequence = 0;

const opId = (person: string) => ({
  clientId: ClientId.make(person),
  seq: OperationSeq.make((sequence += 1)),
});

/** Everybody edits the same start. The patches arrive one person after the other. */
function together(start: Replica, people: readonly (readonly Edit[])[]): Replica {
  let revision = 1;

  const patches = people.map((edits, person) => {
    let mine = start;

    return edits.map((step) => {
      const patch = diffReplica(
        mine,
        step(replicaToDesign(mine)),
        opId("person-" + String(person)),
      );

      mine = applyPatch(mine, patch);

      return patch;
    });
  });

  return patches.flat().reduce((server, patch) => {
    revision += 1;
    const next = applyPatch(server, patch, ServerSeq.make(revision));
    assert.isTrue(isDesign(replicaToDesign(next)), "the server accepts every edit");

    return next;
  }, start);
}

/** The result for both orders of arrival. */
const inBothOrders = (file: DesignFile, first: readonly Edit[], second: readonly Edit[]) => {
  const start = designToReplica(file);

  return [together(start, [first, second]), together(start, [second, first])] as const;
};

const saved = (file: DesignFile) =>
  Effect.runSync(writeDesign(file).pipe(Effect.flatMap(readDesign)));

describe("content of a slot that disappears", () => {
  const losses: readonly (readonly [string, Edit])[] = [
    ["deleted", deleteSlot],
    ["no slot any more", stopSlot],
    [
      "ungrouped",
      (file) => {
        const placements = new Map([[id("default"), { x: 20, y: 68, rotation: 0 }]]);

        return edit(file, { kind: "ungroup", ids: new Set([id("body")]), placements });
      },
    ],
    [
      "missing in the chosen variant",
      (file) => {
        const varied = change(file, {
          kind: "variant",
          id: id("plain"),
          source: id("card"),
          axis: "Look",
          option: "Plain",
          defaultValue: "Full",
        });

        return change(edit(varied, remove("plain/body")), {
          kind: "switch",
          id: id("one"),
          frame: id("plain"),
        });
      },
    ],
  ];

  it.each(losses)("keeps an instance linked and in place when its slot is %s", (_, lose) => {
    const filled = change(cards(), instantiate("nested", "button", slot, 10, 20));
    const after = saved(lose(filled));

    assert.deepEqual(placeOf(after, "nested"), [366, 84]);
    assert.strictEqual(get(after, "nested").parent, null);
    assert.strictEqual(get(after, "nested").instanceOf, get(filled, "nested").instanceOf);

    // The next edit works, and still reaches the rescued instance.
    const renamed = edit(after, {
      kind: "change",
      edits: new Map([[id("label"), { text: "Buy" }]]),
    });

    assert.strictEqual(get(renamed, "nested/label").text, "Buy");
  });

  it("starts from the place on screen inside a stack", () => {
    const stack = frame("stack", [1000, 0, 400, 600], undefined, {
      layout: { direction: "column", gap: 10, padding: 12, align: "start", justify: "start" },
    });

    const filled = edit(cards([stack], "stack"), add(mark("mine", slot)));

    // The stack draws the instance at its padding, whatever position was saved.
    const shown: Shown = () => new Map([[id("one"), { ...get(filled, "one"), x: 12, y: 12 }]]);
    const after = edit(filled, remove("body"), shown);

    assert.strictEqual(get(after, "mine").parent, id("stack"));
    assert.deepEqual([get(after, "mine").x, get(after, "mine").y], [38, 96]);
    assert.deepEqual(get(after, "mine").pins, { horizontal: "start", vertical: "start" });
  });

  it("follows its slot name to another part of the variant", () => {
    const start = edit(cards(), add(frame("header", [16, 10, 200, 40], "card")));

    const varied = change(start, {
      kind: "variant",
      id: id("plain"),
      source: id("card"),
      axis: "Look",
      option: "Plain",
      defaultValue: "Full",
    });

    const unmarked = change(varied, {
      kind: "setContentSlot",
      id: id("plain/body"),
      name: null,
    });

    const renamed = change(unmarked, {
      kind: "setContentSlot",
      id: id("plain/header"),
      name: "children",
    });

    const filled = edit(renamed, add(mark("mine", slot)));

    const switched = saved(change(filled, { kind: "switch", id: id("one"), frame: id("plain") }));

    assert.strictEqual(get(switched, "mine").parent, get(filled, "one/header").id);
    assert.strictEqual(get(switched, slot).contentSlot, undefined);
    assert.strictEqual(get(switched, slot).sourceNodeId, "body");
  });

  it("stays invisible when its instance was hidden", () => {
    const filled = edit(cards(), add(mark("mine", slot)));

    const hidden = edit(filled, {
      kind: "change",
      edits: new Map([[id("one"), { hidden: true }]]),
    });

    assert.isTrue(get(deleteSlot(hidden), "mine").hidden);
    assert.isFalse(get(deleteSlot(filled), "mine").hidden);
  });

  it("leaves a turned and scaled layer as it was", () => {
    const pins = { horizontal: "scale", vertical: "scale" } as const;
    const filled = edit(cards(), add(mark("mine", slot, { rotation: 30, pins })));
    const after = get(deleteSlot(filled), "mine");

    assert.deepEqual([after.x, after.y, after.width, after.height], [366, 84, 40, 30]);
    assert.strictEqual(after.rotation, 30);
    assert.isUndefined(after.pins);
  });
});

describe("a slot frame that moves", () => {
  it("becomes a plain frame outside its component", () => {
    const filled = edit(cards(), add(mark("mine", slot)));
    const placements = new Map([[id("body"), { x: 700, y: 300, rotation: 0 }]]);
    const after = saved(edit(filled, { kind: "reparent", parent: null, placements }));

    assert.deepEqual(placeOf(after, "body"), [700, 300]);
    assert.isUndefined(get(after, "body").contentSlot);
    assert.deepEqual(placeOf(after, "mine"), [366, 84]);
  });

  it("does not stand for two parts after a drag from a variant to the main component", () => {
    const varied = change(edit(cards(), add(mark("header", "card"))), {
      kind: "variant",
      id: id("plain"),
      source: id("card"),
      axis: "Look",
      option: "Plain",
      defaultValue: "Full",
    });

    const placements = new Map([[id("plain/header"), { x: 5, y: 5, rotation: 0 }]]);
    const after = saved(edit(varied, { kind: "reparent", parent: id("card"), placements }));

    assert.isDefined(find(after, "one/header"));
    assert.isDefined(find(after, "one/plain/header"));
  });
});

const newCard: Edit = (file) => change(file, instantiate("two", "card", null, 700, 0));

const nested: Edit = (file) => change(file, instantiate("nested", "button", "two/body", 10, 20));

const fillSlot: Edit = (file) => edit(file, add(mark("mine", slot)));

const fillPlain: Edit = (file) => edit(file, add(mark("mine", "plain")));

describe("a shared room with content slots", () => {
  it.each([
    ["deletes", deleteSlot],
    ["stops using", stopSlot],
  ])("keeps a new instance when another person %s its slot", (_, lose) => {
    const file = cards();

    for (const room of inBothOrders(file, [lose], [newCard, nested])) {
      const after = saved(replicaToDesign(room));
      assert.deepEqual(placeOf(after, "nested"), [726, 84]);
      assert.strictEqual(get(after, "nested").instanceOf, get(file, "button").componentId);
      assert.strictEqual(get(after, "one").instanceOf, get(file, "card").componentId);
      assert.strictEqual(get(after, "two").instanceOf, get(file, "card").componentId);
    }
  });

  it.each<readonly [string, Edit]>([
    ["the slot", deleteSlot],
    ["the slot mark", stopSlot],
    ["the main component", (file) => edit(file, remove("card"))],
    ["the instance", (file) => edit(file, remove("one"))],
  ])("keeps a new layer in place when another person removes %s", (_, lose) => {
    for (const room of inBothOrders(
      cards(),
      [lose],
      [(file) => edit(file, add(mark("mine", slot)))],
    )) {
      assert.deepEqual(placeOf(saved(replicaToDesign(room)), "mine"), [366, 84]);
    }
  });

  it("keeps a rescued layer in place when someone moves the instance later", () => {
    for (const room of inBothOrders(cards(), [deleteSlot], [fillSlot])) {
      const design = saved(replicaToDesign(room));

      const moved = edit(design, {
        kind: "change",
        edits: new Map([[id("one"), { x: 440, y: 50 }]]),
      });

      const patch = diffReplica(room, moved, opId("late"));
      const after = saved(replicaToDesign(applyPatch(room, patch)));
      assert.deepEqual(placeOf(after, "one"), [440, 50]);
      assert.deepEqual(placeOf(after, "mine"), [366, 84]);
    }
  });

  it("puts late layers where the stack drew them, after the ones rescued before", () => {
    const column = {
      layout: { direction: "column", gap: 10, padding: 12, align: "start", justify: "start" },
    } as const;

    const stack = frame("stack", [1000, 0, 400, 600], undefined, column);

    const stacked = edit(cards([stack], "stack"), {
      kind: "change",
      edits: new Map([
        [id("card"), column],
        [id("body"), column],
      ]),
    });

    const header: Command = {
      kind: "add",
      layers: [frame("header", [0, 0, 200, 40], "card")],
      before: id("body"),
    };

    const file = edit(edit(stacked, header), add(mark("first", slot)));

    // What a browser draws: 12 px of padding three times, and the header with its gap.
    const shown: Shown = () =>
      new Map(
        [
          { ...get(file, "one"), x: 12, y: 12 },
          { ...get(file, slot), x: 12, y: 62 },
          { ...get(file, "first"), x: 12, y: 12 },
        ].map((layer) => [layer.id, layer]),
      );

    for (const room of inBothOrders(
      file,
      [(start) => edit(start, remove("body"), shown)],
      [(start) => edit(start, add(mark("second", slot), mark("third", slot)))],
    )) {
      const after = saved(replicaToDesign(room));
      assert.deepEqual(placeOf(after, "first"), [1036, 86]);
      assert.deepEqual(placeOf(after, "second"), [1036, 126]);
      assert.deepEqual(placeOf(after, "third"), [1036, 166]);

      assert.deepEqual(
        after.pages[0].layers.filter(({ parent }) => parent === "stack").map(({ name }) => name),
        [get(after, "one").name, "first", "second", "third"],
      );
    }
  });

  it("keeps instances linked when two people move a part and its copy to one component", () => {
    const placements = (name: string) => new Map([[id(name), { x: 2, y: 2, rotation: 0 }]]);

    // The copy goes to the front of the list, so it is found before the part itself.
    const moveTo =
      (name: string, before: string | null): Edit =>
      (file) =>
        edit(file, {
          kind: "reparent",
          parent: id("button"),
          placements: placements(name),
          before: before === null ? null : id(before),
        });

    const varied = change(edit(cards(), add(mark("header", "card"))), {
      kind: "variant",
      id: id("plain"),
      source: id("card"),
      axis: "Look",
      option: "Plain",
      defaultValue: "Full",
    });

    const file = change(varied, instantiate("save", "button", null, 0, 600));

    for (const room of inBothOrders(
      file,
      [moveTo("plain/header", "label")],
      [moveTo("header", null)],
    )) {
      const after = saved(replicaToDesign(room));
      assert.strictEqual(get(after, "save").instanceOf, get(file, "button").componentId);
      assert.strictEqual(get(after, "one").instanceOf, get(file, "card").componentId);
      assert.strictEqual(get(after, "header").parent, "button");
      assert.strictEqual(get(after, "plain/header").parent, "button");
    }
  });

  it("keeps a new layer in place when another person deletes the plain frame around it", () => {
    const file = cards([frame("plain", [500, 500, 100, 100])]);

    for (const room of inBothOrders(file, [(start) => edit(start, remove("plain"))], [fillPlain])) {
      assert.deepEqual(placeOf(replicaToDesign(room), "mine"), [510, 520]);
    }
  });

  it("stays empty after two people each delete one of its last two layers", () => {
    const filled = edit(cards(), add(mark("first", slot), mark("second", slot)));

    const rooms = inBothOrders(
      filled,
      [(file) => edit(file, remove("first"))],
      [(file) => edit(file, remove("second"))],
    );

    for (const room of rooms) {
      const after = saved(replicaToDesign(room));
      assert.isTrue(get(after, slot).contentSlotCleared);
      assert.isUndefined(find(after, "one/default"));
    }
  });

  it("links an instance again when its main component returns with a filled slot", () => {
    const file = cards();
    const start = designToReplica(file);
    const removal = diffReplica(start, edit(file, remove("card")), opId("ana"));
    const undo = captureUndoEntry(start, removal);
    const fill = diffReplica(start, edit(file, add(mark("mine", slot))), opId("ben"));

    const between = applyPatch(
      applyPatch(start, removal, ServerSeq.make(2)),
      fill,
      ServerSeq.make(3),
    );

    const { patch } = buildUndoPatch(between, undo, opId("ana"));
    const after = saved(replicaToDesign(applyPatch(between, patch, ServerSeq.make(4))));

    assert.strictEqual(get(after, "one").instanceOf, get(file, "card").componentId);
    assert.strictEqual(get(after, "mine").parent, slot);
    assert.isUndefined(find(after, "one/default"));
  });

  it("lets content follow an instance that another person moves to another page", () => {
    const file = cards();
    const second = PageId.make("second");
    const [first] = file.pages;

    const moveOne: Edit = (start) => {
      const inOne = new Set([id("one"), id(slot), id("one/default")]);
      const [page] = start.pages;

      return {
        ...start,
        pages: [
          { ...page, layers: page.layers.filter((layer) => !inOne.has(layer.id)) },
          {
            id: second,
            name: "Second",
            layers: page.layers.filter(({ id: key }) => inOne.has(key)),
          },
        ],
      };
    };

    const withPage: DesignFile = {
      ...file,
      pages: [first, { id: second, name: "Second", layers: [] }],
    };

    for (const room of inBothOrders(withPage, [moveOne], [fillSlot])) {
      const after = saved(replicaToDesign(room));
      assert.strictEqual(get(after, "mine").parent, slot);
      assert.isTrue(after.pages[1]?.layers.some((layer) => layer.id === "mine"));
    }
  });

  it("opens for an older app again once its last slot is gone", () => {
    const start = designToReplica(cards());
    const none = together(start, [[(file) => edit(file, remove("card", "one"))]]);

    assert.isTrue(hasContentSlots(start));
    assert.isFalse(hasContentSlots(none));
    assert.isFalse(hasContentSlots(withoutDeletedSlots(none)));
  });

  it("holds an edit back from an older server only when it names a slot", () => {
    const older = RoomVersion.make(5);
    const start = designToReplica(cards());
    const edited = (step: Edit) => diffReplica(start, step(replicaToDesign(start)), opId("me"));

    assert.isFalse(canReadPatch(older, edited(stopSlot), () => start));
    assert.isTrue(canReadPatch(ROOM_VERSION, edited(stopSlot), () => start));
    assert.isTrue(
      canReadPatch(
        older,
        edited((file) => edit(file, add(mark("mine", "card")))),
        () => start,
      ),
    );
  });
});

describe("slots of a component written at once", () => {
  const root = frame("root", [0, 0, 200, 200], undefined, {
    componentProps: [
      { kind: "text", id: ComponentPropId.make("t"), name: "Title", slot: id("text") },
    ],
  });

  const slotFrame = (name: string, contentSlot: string, parent = "root", extra = {}) =>
    frame(name, [0, 0, 50, 50], parent, { contentSlot, ...extra });

  const button = { instanceOf: ComponentId.make("button") };

  it.each<readonly [string, readonly Layer[], string]>([
    ["on the root", [{ ...root, contentSlot: "children" }], "The outermost element"],
    ["in a slot", [root, slotFrame("a", "a"), slotFrame("b", "b", "a")], "another slot"],
    ["with one name", [root, slotFrame("a", "a"), slotFrame("b", "A")], "a slot with that name"],
    ["named like a property", [root, slotFrame("a", "title")], "a property with that name"],
    [
      "in an instance",
      [root, frame("i", [0, 0, 9, 9], "root", button), slotFrame("a", "a", "i")],
      "inside an instance",
    ],
  ])("explains why a slot cannot be %s", (_, branch, reason) => {
    assert.include(contentSlotProblem(branch), reason);
  });

  it("accepts slots side by side", () => {
    assert.isUndefined(contentSlotProblem([root, slotFrame("a", "a"), slotFrame("b", "b")]));
  });
});

const title = (name: string): ComponentCommand => ({
  kind: "property",
  id: id("card"),
  property: { kind: "text", id: ComponentPropId.make("title"), name, slot: id("default") },
});

describe("names of slots", () => {
  it.each(["key", "ref", "constructor", "__proto__", "prototype", "toString", "hasOwnProperty"])(
    "refuses %s, which code cannot pass as a property",
    (name) => {
      const file = cards();
      const reason = refusal(file, { kind: "setContentSlot", id: id("body"), name });

      assert.include(reason, "name");
      assert.strictEqual(get(file, "body").contentSlot, "children");
    },
  );

  it("refuses the name of a property of the component", () => {
    const file = change(cards(), title("Title"));
    const reason = refusal(file, { kind: "setContentSlot", id: id("body"), name: "title" });

    assert.include(reason, "already has a property");
  });

  it("refuses a property with the name of a slot", () => {
    assert.include(refusal(cards(), title("Children")), "already has a slot");
  });
});
