import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  LayerId,
  ComponentLink,
  ComponentPropId,
  PageId,
  newLayer,
  apply,
  activePage,
  changePage,
  withSheet,
  fromSheet,
  changeComponent,
  readDesign,
  writeDesign,
  readSheet,
  writeSheet,
  indexBranches,
  copyLayers,
  propagateComponents,
  type DesignFile,
  type Command,
  type Layer,
  type Sheet,
} from "./index.ts";

const box = { x: 20, y: 10, width: 180, height: 80 };

const card = newLayer(LayerId.make("card"), "Frame", box);

const title = newLayer(LayerId.make("title"), "Text", box, card.id);

const board = newLayer(LayerId.make("board"), "Frame", box);

const first = LayerId.make("one");

const second = LayerId.make("two");

const sheet: Sheet = { name: "Cards", version: 1, layers: [card, title, board] };

const start = fromSheet(sheet);

function edit(file: DesignFile, command: Command) {
  return withSheet(file, apply({ ...sheet, layers: activePage(file).layers }, command));
}

function get(file: DesignFile, id: LayerId, slot?: LayerId): Layer {
  const branch = indexBranches(file)(id);
  const layer = slot ? branch?.find((item) => item.sourceNodeId === slot) : branch?.[0];
  assert.isDefined(layer);

  return layer;
}

const promote = changeComponent(start, { kind: "promote", id: card.id });

function place(file: DesignFile, id: LayerId, source = card.id, parent: LayerId | null = null) {
  return changeComponent(file, { kind: "instantiate", id, source, parent, x: 200, y: 40 });
}

it.effect(
  "propagates insertion, moves, paint, order and removal across pages and nested instances",
  () =>
    Effect.gen(function* () {
      const base = yield* place(yield* promote, first, card.id, board.id);
      const outer = yield* changeComponent(base, { kind: "promote", id: board.id });
      const page = PageId.make("other");

      const other = yield* place(
        changePage(outer, { kind: "add", name: "Other", id: page }),
        second,
        board.id,
      );

      const source = changePage(other, { kind: "select", id: start.activePageId });
      const added = newLayer(LayerId.make("tag"), "Rectangle", box, card.id);
      const withTag = edit(source, { kind: "add", layers: [added], before: title.id });
      const child = get(withTag, first, added.id);
      const copy = get(withTag, second, child.id);
      assert.equal(copy.parent, get(withTag, second, first).id);
      assert.equal(indexBranches(withTag)(second)?.[2]?.id, copy.id);

      const moved = edit(withTag, {
        kind: "change",
        edits: new Map([[added.id, { x: 63, fill: "#eeaaaa" }]]),
      });

      assert.equal(get(moved, second, child.id).id, copy.id);
      assert.equal(get(moved, second, child.id).x, 63);
      assert.equal(get(moved, second, child.id).fill, "#eeaaaa");
      const removed = edit(moved, { kind: "remove", ids: new Set([added.id]) });
      assert.isUndefined(indexBranches(removed)(copy.id));
      assert.deepEqual(yield* readDesign(yield* writeDesign(removed)), removed);
      const deleted = changePage(removed, { kind: "delete", id: start.activePageId });
      assert.isUndefined(get(deleted, second).instanceOf);
      assert.deepEqual(yield* readDesign(yield* writeDesign(deleted)), deleted);
    }),
);

it.effect(
  "captures only explicit changes and resets individual values to the latest inherited style",
  () =>
    Effect.gen(function* () {
      const pair = yield* place(yield* place(yield* promote, first), second);
      const child = get(pair, first, title.id);

      const custom = edit(pair, {
        kind: "change",
        edits: new Map([
          [child.id, { text: "Custom", fontSize: 70, hidden: true, fill: "#224455" }],
        ]),
      });

      const stored = yield* readDesign(yield* writeDesign(custom));
      assert.deepEqual(stored, custom);

      const updated = edit(stored, {
        kind: "change",
        edits: new Map([[title.id, { text: "New", fontSize: 20, fill: "#ab1234", opacity: 0.3 }]]),
      });

      assert.equal(get(updated, second, title.id).text, "New");
      assert.equal(get(updated, first, title.id).text, "Custom");
      assert.equal(get(updated, first, title.id).hidden, true);
      assert.equal(get(updated, first, title.id).fontSize, 70);
      assert.equal(get(updated, first, title.id).opacity, 0.3);

      const reset = yield* changeComponent(updated, {
        kind: "reset",
        id: first,
        field: { slot: title.id, key: "text" },
      });

      assert.equal(get(reset, first, title.id).text, "New");
      assert.equal(get(reset, first, title.id).fill, "#224455");
      const restored = yield* changeComponent(reset, { kind: "reset", id: first });
      assert.deepEqual(get(restored, first, title.id), {
        ...get(restored, title.id),
        id: child.id,
        parent: first,
        sourceNodeId: title.id,
      });
      assert.deepEqual(propagateComponents(restored, restored), restored);
    }),
);

it.effect("keeps range-only edits with the instance text until the text override resets", () =>
  Effect.gen(function* () {
    const pair = yield* place(yield* promote, first);
    const child = get(pair, first, title.id);
    const runs = [{ start: 1, end: 4, italic: true }];

    const custom = edit(pair, {
      kind: "change",
      edits: new Map([[child.id, { runs }]]),
    });

    assert.deepEqual(get(custom, first, title.id).runs, runs);

    const changed = yield* changeComponent(custom, {
      kind: "override",
      id: first,
      slot: title.id,
      value: { text: "Te" },
    });

    const stored = yield* readDesign(yield* writeDesign(changed));
    assert.deepEqual(get(stored, first, title.id).runs, [{ start: 1, end: 2, italic: true }]);
    assert.isUndefined(get(stored, title.id).runs);

    const reset = yield* changeComponent(stored, {
      kind: "reset",
      id: first,
      field: { slot: title.id, key: "text" },
    });

    assert.equal(get(reset, first, title.id).text, title.text);
    assert.isUndefined(get(reset, first, title.id).runs);
  }),
);

it.effect(
  "switches frame structure by named axes, preserving text and visibility slots across renames",
  () =>
    Effect.gen(function* () {
      const small = LayerId.make("small");

      const base = yield* changeComponent(yield* promote, {
        kind: "property",
        id: card.id,
        property: {
          kind: "text",
          id: ComponentPropId.make("label"),
          name: "Label",
          slot: title.id,
        },
      });

      const variants = yield* changeComponent(base, {
        kind: "variant",
        id: small,
        source: card.id,
        axis: "Size",
        defaultValue: "Large",
        option: "Small",
      });

      const badge = newLayer(LayerId.make("badge"), "Ellipse", box, small);
      const extra = edit(variants, { kind: "add", layers: [badge] });

      const next = edit(extra, {
        kind: "change",
        edits: new Map([[small, { width: 90, fill: "#aaaaaa" }]]),
      });

      const custom = yield* changeComponent(yield* place(next, first), {
        kind: "override",
        id: first,
        slot: title.id,
        value: { text: "Hello", hidden: true },
      });

      const switched = yield* changeComponent(custom, { kind: "switch", id: first, frame: small });
      assert.equal(get(switched, first).width, 90);
      assert.equal(get(switched, first, title.id).text, "Hello");
      assert.isTrue(get(switched, first, title.id).hidden);
      assert.isDefined(get(switched, first, badge.id));

      const renamed = yield* changeComponent(switched, {
        kind: "option",
        id: small,
        axis: ComponentPropId.make(small),
        value: "Compact",
      });

      assert.deepEqual(yield* readDesign(yield* writeDesign(renamed)), renamed);
      const back = yield* changeComponent(renamed, { kind: "switch", id: first, frame: card.id });
      assert.equal(get(back, first).width, 180);
      assert.equal(get(back, first, title.id).text, "Hello");
      assert.lengthOf(indexBranches(back)(first) ?? [], 2);
    }),
);

it.effect("rejects direct and indirect cycles, duplicate options and broken saved references", () =>
  Effect.gen(function* () {
    const base = yield* promote;
    assert.isTrue(yield* Effect.isFailure(place(base, first, card.id, card.id)));

    const nested = yield* place(
      yield* changeComponent(base, { kind: "promote", id: board.id }),
      first,
      card.id,
      board.id,
    );

    assert.isTrue(yield* Effect.isFailure(place(nested, second, board.id, card.id)));
    assert.isTrue(
      yield* Effect.isFailure(
        changeComponent(base, {
          kind: "variant",
          source: card.id,
          id: first,
          axis: "Size",
          option: "S",
          defaultValue: "S",
        }),
      ),
    );
    assert.isTrue(
      yield* Effect.isFailure(
        readDesign(JSON.stringify({ ...sheet, layers: [{ ...board, instanceOf: "missing" }] })),
      ),
    );

    const slot = get(nested, first, title.id);
    const corrupted = [...activePage(nested).layers];
    corrupted.splice(corrupted.indexOf(slot), 1, {
      ...slot,
      sourceNodeId: LayerId.make("unknown"),
    });

    assert.isTrue(
      yield* Effect.isFailure(readDesign(JSON.stringify({ ...sheet, layers: corrupted }))),
    );
    assert.deepEqual(yield* readDesign(JSON.stringify(sheet)), start);
    assert.deepEqual(yield* readDesign(JSON.stringify(start)), start);
  }),
);

it.effect(
  "detachment and main deletion preserve appearance and immutable undo and redo snapshots",
  () =>
    Effect.gen(function* () {
      const live = yield* place(yield* place(yield* promote, first), second);

      const before = yield* changeComponent(live, {
        kind: "override",
        id: first,
        slot: title.id,
        value: { text: "Local" },
      });

      const detached = yield* changeComponent(before, { kind: "detach", id: first });
      const child = get(before, first, title.id);
      assert.isUndefined(get(detached, child.id).sourceNodeId);
      assert.equal(get(detached, child.id).text, "Local");

      const changed = edit(detached, {
        kind: "change",
        edits: new Map([[title.id, { text: "Main" }]]),
      });

      assert.equal(get(changed, child.id).text, "Local");
      const removed = edit(changed, { kind: "remove", ids: new Set([card.id]) });
      assert.isUndefined(get(removed, second).instanceOf);
      assert.equal(get(removed, get(changed, second, title.id).id).text, "Main");
      assert.deepEqual(yield* readDesign(yield* writeDesign(removed)), removed);
      assert.isDefined(get(before, first).instanceOf);
      const replay = edit(changed, { kind: "remove", ids: new Set([card.id]) });
      assert.deepEqual(replay, removed);
      const snapshot = { ...sheet, layers: activePage(before).layers };
      assert.deepEqual(yield* readSheet(yield* writeSheet(snapshot)), snapshot);
    }),
);

it.effect("a copied main becomes a linked sibling and a copied slot is independent", () =>
  Effect.gen(function* () {
    const base = yield* promote;
    const branch = indexBranches(base)(card.id) ?? [];
    let serial = 0;
    const fresh = () => LayerId.make("copy-" + String(++serial));
    const copies = copyLayers(branch, fresh, () => ({ parent: null, x: 44, y: 88 }));
    const copy = edit(base, { kind: "add", layers: copies.layers });
    const instance = LayerId.make("copy-1");
    assert.equal(get(copy, instance).instanceOf, get(base, card.id).componentId);
    const child = get(copy, instance, title.id);
    const separate = copyLayers([child], fresh, () => ({ parent: null, x: 0, y: 0 }));
    assert.isUndefined(separate.layers[0]?.sourceNodeId);

    const updated = edit(copy, {
      kind: "change",
      edits: new Map([[title.id, { text: "New name" }]]),
    });

    assert.equal(get(updated, instance, title.id).text, "New name");
  }),
);

it.effect("independent nested overrides survive ancestor edits and freeze when detached", () =>
  Effect.gen(function* () {
    const inner = yield* place(yield* promote, first, card.id, board.id);

    const outer = yield* place(
      yield* changeComponent(inner, { kind: "promote", id: board.id }),
      second,
      board.id,
    );

    const innerSlot = get(outer, first, title.id);

    const local = yield* changeComponent(outer, {
      kind: "override",
      id: first,
      slot: title.id,
      value: { text: "Inner" },
    });

    assert.equal(get(local, second, innerSlot.id).text, "Inner");

    const nested = yield* changeComponent(local, {
      kind: "override",
      id: second,
      slot: innerSlot.id,
      value: { text: "Outer" },
    });

    const styled = edit(nested, {
      kind: "change",
      edits: new Map([[title.id, { text: "Main", fontSize: 33 }]]),
    });

    assert.equal(get(styled, second, innerSlot.id).fontSize, 33);
    assert.equal(get(styled, second, innerSlot.id).text, "Outer");
    assert.equal(get(styled, first, title.id).text, "Inner");
    const resolved = get(styled, second, innerSlot.id);
    const detached = yield* changeComponent(styled, { kind: "detach", id: second });

    const edited = edit(detached, {
      kind: "change",
      edits: new Map([[title.id, { fontSize: 46 }]]),
    });

    assert.equal(get(edited, resolved.id).fontSize, 33);
    assert.equal(get(edited, resolved.id).text, "Outer");
    assert.equal(get(edited, first, title.id).fontSize, 46);
  }),
);

it.effect("validates, persists and clears component links and resets targeted override slots", () =>
  Effect.gen(function* () {
    const base = yield* promote;

    const linked = yield* changeComponent(base, {
      kind: "link",
      id: card.id,
      link: { importPath: "@acme/ui/card", exportName: "Card" },
    });

    assert.deepEqual(get(linked, card.id).componentLink, {
      importPath: "@acme/ui/card",
      exportName: "Card",
    });
    assert.deepEqual(yield* readDesign(yield* writeDesign(linked)), linked);

    const paired = yield* place(linked, first);
    assert.isUndefined(get(paired, first).componentLink);

    const overridden = yield* changeComponent(
      yield* changeComponent(paired, {
        kind: "override",
        id: first,
        slot: title.id,
        value: { text: "Custom", hidden: true },
      }),
      {
        kind: "override",
        id: first,
        slot: card.id,
        value: { opacity: 0.5 },
      },
    );

    const partial = yield* changeComponent(overridden, {
      kind: "resetSlots",
      id: first,
      slots: [title.id],
      keys: ["text"],
    });

    assert.equal(get(partial, first, title.id).text, title.text);
    assert.isTrue(get(partial, first, title.id).hidden);
    assert.equal(get(partial, first).opacity, 0.5);

    const clearedSlot = yield* changeComponent(partial, {
      kind: "resetSlots",
      id: first,
      slots: [title.id],
    });

    assert.isFalse(get(clearedSlot, first, title.id).hidden);
    assert.equal(get(clearedSlot, first).opacity, 0.5);

    assert.isTrue(
      yield* Effect.isFailure(
        changeComponent(clearedSlot, {
          kind: "resetSlots",
          id: first,
          slots: [LayerId.make("absent")],
        }),
      ),
    );

    const unlinked = yield* changeComponent(clearedSlot, {
      kind: "link",
      id: card.id,
      link: null,
    });

    assert.isUndefined(get(unlinked, card.id).componentLink);
    assert.isTrue(
      yield* Effect.isFailure(
        changeComponent(unlinked, {
          kind: "link",
          id: first,
          link: { importPath: "./Card", exportName: "Card" },
        }),
      ),
    );

    assert.isTrue(
      yield* Effect.isFailure(
        readDesign(
          JSON.stringify({
            ...sheet,
            layers: [
              card,
              title,
              { ...board, componentLink: { importPath: "./Board", exportName: "Board" } },
            ],
          }),
        ),
      ),
    );

    assert.isFalse(Schema.is(ComponentLink)({ importPath: "./card", exportName: "lowercase" }));
    assert.isFalse(
      Schema.is(ComponentLink)({ importPath: "javascript:alert(1)", exportName: "X" }),
    );
    assert.isFalse(Schema.is(ComponentLink)({ importPath: "./bad path", exportName: "Card" }));
    assert.isTrue(
      Schema.is(ComponentLink)({
        importPath: "@/components/Card.tsx",
        exportName: "Card",
        isDefault: true,
      }),
    );
  }),
);
