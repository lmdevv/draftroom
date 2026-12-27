import { assert, it } from "@effect/vitest";
import { Array as Arr, Effect, Schema } from "effect";
import { validComponents } from "./components.ts";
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
  isInstanceModified,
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

it.effect(
  "overrides border, radius, outline, shadows, filters and layout independently per layer and root",
  () =>
    Effect.gen(function* () {
      const inner = newLayer(LayerId.make("inner"), "Frame", box, card.id);

      const styledCard: Layer = {
        ...card,
        border: { width: 2, color: "#1f2937", placement: "inside" },
        radius: 12,
        outline: { width: 1, color: "#334155", style: "solid", enabled: true },
        shadows: [
          {
            inset: false,
            visible: true,
            x: 0,
            y: 2,
            blur: 6,
            spread: 0,
            color: "#000000",
            opacity: 0.2,
          },
        ],
        filters: [{ kind: "blur", target: "layer", visible: true, value: 1, unit: "px" }],
        layout: {
          direction: "row",
          gap: 8,
          padding: 10,
          align: "start",
          justify: "start",
        },
      };

      const styledInner: Layer = {
        ...inner,
        border: { width: 1, color: "#475569" },
        radius: 4,
        layout: {
          direction: "column",
          gap: 4,
          padding: 6,
          align: "center",
          justify: "start",
        },
      };

      const baseFile = fromSheet({
        version: 1,
        name: "Rich Overrides",
        layers: [styledCard, styledInner, title],
      });

      const promoted = yield* changeComponent(baseFile, { kind: "promote", id: card.id });
      const pair = yield* place(yield* place(promoted, first), second);
      const firstInner = get(pair, first, inner.id);

      const perSideBorder = {
        width: 3,
        color: "#dc2626",
        style: "dashed" as const,
        placement: "outside" as const,
        enabled: true,
        sides: {
          right: { width: 1, color: "#2563eb", style: "dotted" as const },
          bottom: { width: 4, color: "#16a34a" },
          left: { width: 0, color: "#000000" },
        },
      };

      const customCorners = { topLeft: 24, topRight: 8, bottomRight: 16, bottomLeft: 0 };

      const customOutline = {
        width: 2,
        style: "dashed" as const,
        color: "#2563eb",
        offset: 3,
        enabled: true,
      };

      const customShadows = [
        {
          inset: false,
          visible: true,
          x: 0,
          y: 6,
          blur: 16,
          spread: 0,
          color: "#000000",
          opacity: 0.4,
        },
        {
          inset: true,
          visible: true,
          x: 0,
          y: 1,
          blur: 3,
          spread: 0,
          color: "#ffffff",
          opacity: 0.5,
        },
      ];

      const customFilters = [
        {
          kind: "blur" as const,
          target: "layer" as const,
          visible: true,
          value: 3,
          unit: "px" as const,
        },
        {
          kind: "contrast" as const,
          target: "backdrop" as const,
          visible: true,
          value: 120,
          unit: "%" as const,
        },
      ];

      // Override only border, radius, outline, shadows, filters and padding on root;
      // override per-side padding, direction, align (baseline), wrap and grid on inner frame.
      const overridden = edit(pair, {
        kind: "change",
        edits: new Map([
          [
            first,
            {
              border: perSideBorder,
              radius: customCorners,
              outline: customOutline,
              shadows: customShadows,
              shadowType: "drop",
              filters: customFilters,
              layout: {
                direction: "row",
                gap: 8,
                padding: 16,
                paddingSides: { right: 24, bottom: 16, left: 24 },
                align: "start",
                justify: "start",
              },
            },
          ],
          [
            firstInner.id,
            {
              radius: 20,
              layout: {
                direction: "row",
                gap: 4,
                padding: 6,
                align: "baseline",
                justify: "space-between",
                wrap: { enabled: true, gap: 12, align: "space-around" },
              },
            },
          ],
        ]),
      });

      // Round-trip through JSON serialization.
      const stored = yield* readDesign(yield* writeDesign(overridden));
      assert.deepEqual(stored, overridden);

      // Update main component: overridden properties stay on `first`, non-overridden ones follow!
      const updatedMain = edit(stored, {
        kind: "change",
        edits: new Map([
          [
            card.id,
            {
              border: { width: 5, color: "#00aa00" },
              radius: 2,
              outline: { width: 4, color: "#ff00ff", enabled: true },
              shadows: [
                {
                  inset: false,
                  visible: true,
                  x: 2,
                  y: 4,
                  blur: 8,
                  spread: 1,
                  color: "#111111",
                  opacity: 0.5,
                },
              ],
              filters: [{ kind: "sepia", target: "layer", visible: true, value: 80, unit: "%" }],
              layout: {
                direction: "row",
                gap: 32,
                padding: 4,
                align: "last baseline",
                justify: "end",
              },
            },
          ],
          [
            inner.id,
            {
              border: { width: 4, color: "#aa00aa" },
              radius: 9,
              layout: {
                direction: "column",
                gap: 18,
                padding: 14,
                align: "end",
                justify: "center",
              },
            },
          ],
        ]),
      });

      // Sibling `second` follows every main component change.
      assert.deepEqual(get(updatedMain, second).border, { width: 5, color: "#00aa00" });
      assert.equal(get(updatedMain, second).radius, 2);
      assert.equal(get(updatedMain, second).layout?.gap, 32);
      assert.equal(get(updatedMain, second).layout?.padding, 4);
      assert.equal(get(updatedMain, second).layout?.align, "last baseline");
      assert.equal(get(updatedMain, second).layout?.justify, "end");

      // `first` kept its overridden values AND followed main's unedited layout properties (gap, align, justify)!
      assert.deepEqual(get(updatedMain, first).border, perSideBorder);
      assert.deepEqual(get(updatedMain, first).radius, customCorners);
      assert.deepEqual(get(updatedMain, first).outline, customOutline);
      assert.deepEqual(get(updatedMain, first).shadows, customShadows);
      assert.equal(get(updatedMain, first).shadowType, "drop");
      assert.deepEqual(get(updatedMain, first).filters, customFilters);
      assert.equal(get(updatedMain, first).layout?.padding, 16);
      assert.deepEqual(get(updatedMain, first).layout?.paddingSides, {
        right: 24,
        bottom: 16,
        left: 24,
      });
      assert.equal(get(updatedMain, first).layout?.gap, 32);
      assert.equal(get(updatedMain, first).layout?.align, "last baseline");
      assert.equal(get(updatedMain, first).layout?.justify, "end");

      // `first`'s inner slot kept radius, direction, baseline align, justify, wrap AND followed main's border, gap, padding!
      const resolvedInner = get(updatedMain, first, inner.id);
      assert.deepEqual(resolvedInner.border, { width: 4, color: "#aa00aa" });
      assert.equal(resolvedInner.radius, 20);
      assert.equal(resolvedInner.layout?.direction, "row");
      assert.equal(resolvedInner.layout?.align, "baseline");
      assert.equal(resolvedInner.layout?.justify, "space-between");
      assert.deepEqual(resolvedInner.layout?.wrap, {
        enabled: true,
        gap: 12,
        align: "space-around",
      });
      assert.equal(resolvedInner.layout?.gap, 18);
      assert.equal(resolvedInner.layout?.padding, 14);

      // Grid layout override on `first` preserves tracks across main updates.
      const gridDef = {
        columns: "1fr 2fr",
        rows: "auto 40px",
        rowGap: 14,
        autoFlow: "column" as const,
        packColumns: "center" as const,
        packRows: "space-between" as const,
        autoColumns: "80px",
        autoRows: "40px",
      };

      const withGrid = edit(updatedMain, {
        kind: "change",
        edits: new Map([
          [
            first,
            {
              layout: {
                direction: "grid",
                gap: 32,
                padding: 16,
                paddingSides: { right: 24, bottom: 16, left: 24 },
                align: "last baseline",
                justify: "end",
                grid: gridDef,
              },
            },
          ],
        ]),
      });

      assert.equal(get(withGrid, first).layout?.direction, "grid");
      assert.deepEqual(get(withGrid, first).layout?.grid, gridDef);

      // Individual field resets restore only that field.
      const resetBorder = yield* changeComponent(withGrid, {
        kind: "reset",
        id: first,
        field: { slot: card.id, key: "border" },
      });

      assert.deepEqual(get(resetBorder, first).border, { width: 5, color: "#00aa00" });
      assert.deepEqual(get(resetBorder, first).radius, customCorners);

      // Full reset restores every overridden field on root and child.
      const fullyReset = yield* changeComponent(resetBorder, { kind: "reset", id: first });
      assert.isUndefined(get(fullyReset, first).overrides);
      assert.deepEqual(get(fullyReset, first).border, get(fullyReset, card.id).border);
      assert.deepEqual(get(fullyReset, first).radius, get(fullyReset, card.id).radius);
      assert.deepEqual(get(fullyReset, first).outline, get(fullyReset, card.id).outline);
      assert.deepEqual(get(fullyReset, first).shadows, get(fullyReset, card.id).shadows);
      assert.deepEqual(get(fullyReset, first).filters, get(fullyReset, card.id).filters);
      assert.deepEqual(get(fullyReset, first).layout, get(fullyReset, card.id).layout);
      assert.deepEqual(get(fullyReset, first, inner.id).layout, get(fullyReset, inner.id).layout);
    }),
);

it.effect(
  "setting a property back to main removes its override, and removed overrides survive save/reload",
  () =>
    Effect.gen(function* () {
      const styledCard: Layer = {
        ...card,
        border: { width: 2, color: "#1f2937" },
        radius: 12,
        outline: { width: 2, color: "#2563eb", enabled: true },
        shadows: [
          {
            inset: false,
            visible: true,
            x: 0,
            y: 4,
            blur: 10,
            spread: 0,
            color: "#000000",
            opacity: 0.25,
          },
        ],
        filters: [{ kind: "blur", target: "layer", visible: true, value: 2, unit: "px" }],
        layout: {
          direction: "row",
          gap: 10,
          padding: 12,
          align: "start",
          justify: "start",
          wrap: { enabled: true, gap: 8, align: "start" },
        },
      };

      const base = yield* changeComponent(
        fromSheet({ version: 1, name: "Removals", layers: [styledCard, title] }),
        { kind: "promote", id: card.id },
      );

      const paired = yield* place(yield* place(base, first), second);

      // Edit radius 12 -> 24 -> 12: override is removed and radius follows subsequent main edits.
      const changedRadius = edit(paired, {
        kind: "change",
        edits: new Map([[first, { radius: 24 }]]),
      });

      assert.equal(get(changedRadius, first).overrides?.[card.id]?.radius, 24);

      const revertedRadius = edit(changedRadius, {
        kind: "change",
        edits: new Map([[first, { radius: 12 }]]),
      });

      assert.isUndefined(get(revertedRadius, first).overrides);

      // Explicitly remove border (null), outline (null), shadows ([]), filters ([]), and wrap (disabled).
      const removed = yield* changeComponent(revertedRadius, {
        kind: "override",
        id: first,
        slot: card.id,
        value: {
          border: null,
          outline: null,
          shadows: { shadows: [] },
          filters: [],
          layout: { wrap: null },
        },
      });

      assert.isUndefined(get(removed, first).border);
      assert.isUndefined(get(removed, first).outline);
      assert.deepEqual(get(removed, first).shadows, []);
      assert.deepEqual(get(removed, first).filters, []);
      assert.isUndefined(get(removed, first).layout?.wrap);
      assert.strictEqual(get(removed, first).overrides?.[card.id]?.border, null);
      assert.strictEqual(get(removed, first).overrides?.[card.id]?.outline, null);

      // Survives JSON save/reload.
      const reopened = yield* readDesign(yield* writeDesign(removed));
      assert.deepEqual(reopened, removed);
      assert.strictEqual(get(reopened, first).overrides?.[card.id]?.border, null);
      assert.strictEqual(get(reopened, first).overrides?.[card.id]?.outline, null);

      // Main edits border/outline/shadows/filters/radius:
      // `first` keeps removals AND follows radius (whose override was cleared); `second` follows all.
      const mainUpdated = edit(reopened, {
        kind: "change",
        edits: new Map([
          [
            card.id,
            {
              border: { width: 4, color: "#991b1b" },
              radius: 30,
              outline: { width: 3, color: "#059669", enabled: true },
              shadows: [
                {
                  inset: false,
                  visible: true,
                  x: 1,
                  y: 1,
                  blur: 2,
                  spread: 0,
                  color: "#000000",
                  opacity: 0.5,
                },
              ],
              filters: [
                { kind: "grayscale", target: "layer", visible: true, value: 100, unit: "%" },
              ],
            },
          ],
        ]),
      });

      assert.isUndefined(get(mainUpdated, first).border);
      assert.isUndefined(get(mainUpdated, first).outline);
      assert.deepEqual(get(mainUpdated, first).shadows, []);
      assert.deepEqual(get(mainUpdated, first).filters, []);
      assert.equal(get(mainUpdated, first).radius, 30);
      assert.deepEqual(get(mainUpdated, second).border, { width: 4, color: "#991b1b" });

      // Resetting restores main's latest values.
      const resetAll = yield* changeComponent(mainUpdated, { kind: "reset", id: first });
      assert.deepEqual(get(resetAll, first).border, { width: 4, color: "#991b1b" });
      assert.deepEqual(get(resetAll, first).outline, { width: 3, color: "#059669", enabled: true });
      assert.lengthOf(get(resetAll, first).shadows ?? [], 1);
      assert.lengthOf(get(resetAll, first).filters ?? [], 1);
    }),
);

it.effect(
  "preserves new overrides across variant switches, copy/paste, nested instances and rejects bad data",
  () =>
    Effect.gen(function* () {
      const compact = LayerId.make("compact");

      const styledCard: Layer = {
        ...card,
        border: { width: 2, color: "#111827" },
        radius: 8,
        layout: { direction: "row", gap: 6, padding: 8, align: "start", justify: "start" },
      };

      const base = yield* changeComponent(
        fromSheet({ version: 1, name: "Variants", layers: [styledCard, title, board] }),
        { kind: "promote", id: card.id },
      );

      const withVariant = yield* changeComponent(base, {
        kind: "variant",
        id: compact,
        source: card.id,
        axis: "Size",
        defaultValue: "Default",
        option: "Compact",
      });

      const styledVariant = edit(withVariant, {
        kind: "change",
        edits: new Map([
          [
            compact,
            {
              width: 120,
              border: { width: 1, color: "#94a3b8" },
              layout: { direction: "row", gap: 4, padding: 4, align: "center", justify: "start" },
            },
          ],
        ]),
      });

      const inst = yield* place(styledVariant, first);

      const custom = yield* changeComponent(inst, {
        kind: "override",
        id: first,
        slot: card.id,
        value: { border: null, radius: 20, layout: { padding: { padding: 18 } } },
      });

      // Switch to Compact variant: overrides stay, non-overridden width/gap/align come from Compact.
      const switched = yield* changeComponent(custom, {
        kind: "switch",
        id: first,
        frame: compact,
      });

      assert.equal(get(switched, first).width, 120);
      assert.isUndefined(get(switched, first).border);
      assert.equal(get(switched, first).radius, 20);
      assert.equal(get(switched, first).layout?.padding, 18);
      assert.equal(get(switched, first).layout?.gap, 4);
      assert.equal(get(switched, first).layout?.align, "center");

      // Copy/duplicate preserves overrides independently.
      const branch = indexBranches(switched)(first) ?? [];
      let serial = 0;
      const fresh = () => LayerId.make("dup-" + String(++serial));
      const copied = copyLayers(branch, fresh, () => ({ parent: null, x: 400, y: 40 }));
      const withCopy = edit(switched, { kind: "add", layers: copied.layers });
      const dupId = LayerId.make("dup-1");
      assert.isUndefined(get(withCopy, dupId).border);
      assert.equal(get(withCopy, dupId).radius, 20);
      assert.equal(get(withCopy, dupId).layout?.padding, 18);

      // Legacy saved file with only old override keys opens unchanged.
      const legacyJson = JSON.stringify({
        version: 2,
        name: "Legacy",
        activePageId: "canvas",
        pages: [
          {
            id: "canvas",
            name: "Canvas",
            layers: [
              { ...card, componentId: card.id },
              title,
              {
                ...card,
                id: first,
                x: 220,
                instanceOf: card.id,
                overrides: { [title.id]: { text: "Legacy text", opacity: 0.7 } },
              },
              {
                ...title,
                id: LayerId.make("one/title"),
                parent: first,
                sourceNodeId: title.id,
                text: "Legacy text",
                opacity: 0.7,
              },
            ],
          },
        ],
      });

      const legacyOpened = yield* readDesign(legacyJson);
      assert.equal(get(legacyOpened, first, title.id).text, "Legacy text");

      // Reject malformed override payloads with typed SchemaError (never silently drop).
      const badPayloads = [
        { [card.id]: { border: { width: -2, color: "#000000" } } },
        { [card.id]: { radius: -5 } },
        { [card.id]: { outline: { width: -1, color: "#000000" } } },
        { [card.id]: { layout: {} } },
        { [card.id]: { layout: { direction: "diagonal" } } },
        { [card.id]: { unknownField: 123 } },
        // Layout override on a Text slot is invalid.
        { [title.id]: { layout: { gap: 8 } } },
      ];

      for (const badOverrides of badPayloads) {
        const corrupted = JSON.stringify({
          version: 2,
          name: "Bad",
          activePageId: "canvas",
          pages: [
            {
              id: "canvas",
              name: "Canvas",
              layers: [
                { ...card, componentId: card.id },
                title,
                { ...card, id: first, x: 220, instanceOf: card.id, overrides: badOverrides },
                { ...title, id: LayerId.make("one/title"), parent: first, sourceNodeId: title.id },
              ],
            },
          ],
        });

        assert.isTrue(yield* Effect.isFailure(readDesign(corrupted)));
      }
    }),
);

it.effect(
  "instantiate inserts before a sibling in a stack while preserving parent-before-child order",
  () =>
    Effect.gen(function* () {
      const stack = {
        ...newLayer(LayerId.make("stack"), "Frame", { x: 260, y: 0, width: 320, height: 120 }),
        name: "Stack",
        layout: {
          direction: "row" as const,
          gap: 12,
          padding: 12,
          align: "center" as const,
          justify: "start" as const,
        },
      };

      const firstChild = {
        ...newLayer(
          LayerId.make("first-child"),
          "Rectangle",
          { x: 0, y: 0, width: 40, height: 40 },
          stack.id,
        ),
        name: "First",
      };

      const secondChild = {
        ...newLayer(
          LayerId.make("second-child"),
          "Rectangle",
          { x: 0, y: 0, width: 40, height: 40 },
          stack.id,
        ),
        name: "Second",
      };

      const base = fromSheet({
        version: 1,
        name: "StackDrop",
        layers: [card, title, stack, firstChild, secondChild],
      });

      const promoted = yield* changeComponent(base, { kind: "promote", id: card.id });
      const placed = LayerId.make("placed");

      const inserted = yield* changeComponent(promoted, {
        kind: "instantiate",
        id: placed,
        source: card.id,
        parent: stack.id,
        x: 0,
        y: 0,
        before: secondChild.id,
      });

      const children = activePage(inserted)
        .layers.filter((layer) => layer.parent === stack.id)
        .map((layer) => layer.id);

      assert.deepEqual(children, [firstChild.id, placed, secondChild.id]);
      assert.isTrue(validComponents(inserted.pages));
    }),
);

it.effect(
  "rename updates matching instances across pages while leaving custom instance names untouched",
  () =>
    Effect.gen(function* () {
      const secondPage = PageId.make("page-2");
      let file = fromSheet({ version: 1, name: "Rename", layers: [card, title] });
      file = yield* changeComponent(file, { kind: "promote", id: card.id });
      const defaultInst = LayerId.make("inst-default");
      const customInst = LayerId.make("inst-custom");
      const exactInst = LayerId.make("inst-exact");

      file = yield* changeComponent(file, {
        kind: "instantiate",
        id: defaultInst,
        source: card.id,
        parent: null,
        x: 240,
        y: 0,
      });

      file = yield* changeComponent(file, {
        kind: "instantiate",
        id: customInst,
        source: card.id,
        parent: null,
        x: 480,
        y: 0,
      });

      file = changePage(file, { kind: "add", id: secondPage, name: "Page 2" });
      file = yield* changeComponent(file, {
        kind: "instantiate",
        id: exactInst,
        source: card.id,
        parent: null,
        x: 0,
        y: 0,
      });

      // Give customInst a custom name and exactInst the bare component name.
      file = {
        ...file,
        pages: Arr.map(file.pages, (page) => ({
          ...page,
          layers: page.layers.map((layer) =>
            layer.id === customInst
              ? { ...layer, name: "Hero CTA" }
              : layer.id === exactInst
                ? { ...layer, name: card.name }
                : layer,
          ),
        })),
      };

      const renamed = yield* changeComponent(file, {
        kind: "rename",
        id: card.id,
        name: "  Primary Card  ",
      });

      const allLayers = renamed.pages.flatMap((page) => page.layers);
      assert.equal(allLayers.find((layer) => layer.id === card.id)?.name, "Primary Card");
      assert.equal(
        allLayers.find((layer) => layer.id === defaultInst)?.name,
        "Primary Card instance",
      );
      assert.equal(allLayers.find((layer) => layer.id === customInst)?.name, "Hero CTA");
      assert.equal(allLayers.find((layer) => layer.id === exactInst)?.name, "Primary Card");
      assert.isTrue(validComponents(renamed.pages));

      // Same name is an idempotent no-op.
      const unchanged = yield* changeComponent(renamed, {
        kind: "rename",
        id: card.id,
        name: "Primary Card",
      });

      assert.equal(unchanged, renamed);

      // Blank name fails cleanly.
      assert.isTrue(
        yield* Effect.isFailure(
          changeComponent(renamed, { kind: "rename", id: card.id, name: "   " }),
        ),
      );
    }),
);

it.effect(
  "demote turns the main component into an ordinary frame and detaches instances and nested uses while keeping visuals",
  () =>
    Effect.gen(function* () {
      const outer = {
        ...newLayer(LayerId.make("outer"), "Frame", { x: 300, y: 0, width: 260, height: 140 }),
        name: "Outer",
        fill: "#223344",
      };

      let file = fromSheet({ version: 1, name: "Demote", layers: [card, title, outer] });
      file = yield* changeComponent(file, { kind: "promote", id: card.id });
      file = yield* changeComponent(file, { kind: "promote", id: outer.id });

      const standalone = LayerId.make("standalone");
      const nested = LayerId.make("nested");
      const outerInst = LayerId.make("outer-inst");

      file = yield* changeComponent(file, {
        kind: "instantiate",
        id: standalone,
        source: card.id,
        parent: null,
        x: 0,
        y: 160,
      });

      const freshStandalone = activePage(file).layers.find((layer) => layer.id === standalone);
      assert.isDefined(freshStandalone);
      assert.isFalse(isInstanceModified(freshStandalone));

      file = yield* changeComponent(file, {
        kind: "override",
        id: standalone,
        slot: title.id,
        value: { text: "Kept override" },
      });

      const editedStandalone = activePage(file).layers.find((layer) => layer.id === standalone);
      assert.isDefined(editedStandalone);
      assert.isTrue(isInstanceModified(editedStandalone));

      file = yield* changeComponent(file, {
        kind: "instantiate",
        id: nested,
        source: card.id,
        parent: outer.id,
        x: 12,
        y: 12,
      });

      file = yield* changeComponent(file, {
        kind: "instantiate",
        id: outerInst,
        source: outer.id,
        parent: null,
        x: 300,
        y: 180,
      });

      const demoted = yield* changeComponent(file, { kind: "demote", id: card.id });
      const layers = activePage(demoted).layers;

      const mainFrame = layers.find((layer) => layer.id === card.id);
      assert.isDefined(mainFrame);
      assert.isUndefined(mainFrame.componentId);

      const standaloneFrame = layers.find((layer) => layer.id === standalone);
      assert.isDefined(standaloneFrame);
      assert.isUndefined(standaloneFrame.instanceOf);
      assert.isUndefined(standaloneFrame.overrides);

      const standaloneText = layers.find(
        (layer) => layer.parent === standalone && layer.kind === "Text",
      );

      assert.equal(standaloneText?.text, "Kept override");
      assert.isUndefined(standaloneText?.sourceNodeId);

      // Outer component remains a valid component and its instance stays linked and drawn.
      const outerMain = layers.find((layer) => layer.id === outer.id);
      const outerCopy = layers.find((layer) => layer.id === outerInst);
      assert.isDefined(outerMain?.componentId);
      assert.equal(outerCopy?.instanceOf, outerMain.componentId);
      assert.isTrue(validComponents(demoted.pages));
    }),
);

it.effect("keeps the fill blend mode an instance chose, also when it chose Normal", () =>
  Effect.gen(function* () {
    const blended = edit(start, {
      kind: "change",
      edits: new Map([[title.id, { fillBlendMode: "overlay" }]]),
    });

    const main = yield* changeComponent(blended, { kind: "promote", id: card.id });
    const pair = yield* place(yield* place(main, first), second);

    const custom = edit(pair, {
      kind: "change",
      edits: new Map([
        [get(pair, first, title.id).id, { fillBlendMode: "screen" }],
        [get(pair, second, title.id).id, { fillBlendMode: "normal" }],
      ]),
    });

    const stored = yield* readDesign(yield* writeDesign(custom));

    const updated = edit(stored, {
      kind: "change",
      edits: new Map([[title.id, { fillBlendMode: "darken", fontSize: 30 }]]),
    });

    assert.equal(get(updated, first, title.id).fillBlendMode, "screen");
    assert.isUndefined(get(updated, second, title.id).fillBlendMode);
    assert.equal(get(updated, second, title.id).fontSize, 30);
  }),
);
