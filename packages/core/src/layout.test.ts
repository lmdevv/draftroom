import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  applyPatch,
  ClientId,
  commit,
  decodeLayers,
  designToReplica,
  diffReplica,
  encodeLayers,
  frameStyle,
  fromSheet,
  InvalidStyle,
  LayerId,
  newLayer,
  OperationSeq,
  parseCssColor,
  readDesign,
  readSheet,
  replicaToDesign,
  savedStyles,
  savedSpacing,
  setLayoutAlign,
  setLayoutDirection,
  stylePatch,
  withSheet,
  writeDesign,
  type FrameLayout,
  type Layer,
  type OpId,
  type Sheet,
} from "./index.ts";

const box = { x: 0, y: 0, width: 320, height: 120 };

const rowLayout: FrameLayout = {
  direction: "row",
  gap: 12,
  padding: 16,
  align: "baseline",
  justify: "start",
};

const lastBaselineRow: FrameLayout = {
  ...rowLayout,
  align: "last baseline",
};

const gridLayout: FrameLayout = {
  direction: "grid",
  gap: 12,
  padding: 16,
  align: "last baseline",
  justify: "start",
  grid: {
    columns: "repeat(2, 1fr)",
    rows: "auto",
    rowGap: 12,
    autoFlow: "row",
  },
};

const baseFrame = newLayer(LayerId.make("row"), "Frame", box);

const sheetOf = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Baseline", layers });

const opId = (client: string, seq = 1): OpId => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(seq),
});

const cssOf = (layer: Layer) =>
  savedStyles(layer, undefined, undefined, {
    shader: () => ({
      backgroundImage: "none",
      backgroundSize: "auto",
      backgroundOrigin: "border-box",
    }),
    fontFamily: (family) => family,
  });

it.effect(
  "round trips baseline alignment on rows and grids through files, clipboard and rooms",
  () =>
    Effect.gen(function* () {
      const first: Layer = { ...baseFrame, layout: rowLayout };
      const last: Layer = { ...baseFrame, id: LayerId.make("last"), layout: lastBaselineRow };
      const grid: Layer = { ...baseFrame, id: LayerId.make("grid"), layout: gridLayout };

      const dormant: Layer = {
        ...baseFrame,
        id: LayerId.make("dormant"),
        layout: setLayoutDirection(lastBaselineRow, "column"),
      };

      const design = fromSheet(sheetOf([first, last, grid, dormant]));
      assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
      assert.deepEqual(yield* decodeLayers(yield* encodeLayers([first, last, grid, dormant])), [
        first,
        last,
        grid,
        dormant,
      ]);

      const start = fromSheet(
        sheetOf([{ ...baseFrame, layout: { ...rowLayout, align: "start" } }]),
      );

      const replica = designToReplica(start);
      const updated = withSheet(start, sheetOf([last]));
      const patch = diffReplica(replica, updated, opId("ada"));
      const merged = applyPatch(replica, patch);
      const rebuilt = replicaToDesign(merged, start.activePageId);
      assert.deepEqual(activePage(rebuilt).layers[0]?.layout, lastBaselineRow);

      const switched = withSheet(start, sheetOf([dormant]));
      const switchPatch = diffReplica(merged, switched, opId("ada", 2));
      const afterSwitch = replicaToDesign(applyPatch(merged, switchPatch), start.activePageId);
      assert.deepEqual(activePage(afterSwitch).layers[0]?.layout, dormant.layout);
    }),
);

it.effect("leaves older files without baseline fields unchanged", () =>
  Effect.gen(function* () {
    const legacyRow: Layer = {
      ...baseFrame,
      layout: { direction: "row", gap: 8, padding: 12, align: "center", justify: "space-between" },
    };

    const legacyColumn: Layer = {
      ...baseFrame,
      id: LayerId.make("col"),
      layout: { direction: "column", gap: 8, padding: 12, align: "end", justify: "start" },
    };

    const legacyFree: Layer = {
      ...baseFrame,
      id: LayerId.make("free"),
      layout: { direction: "free", gap: 8, padding: 12, align: "start", justify: "start" },
    };

    const design = fromSheet(sheetOf([legacyRow, legacyColumn, legacyFree]));
    const saved = yield* writeDesign(design);
    assert.notInclude(saved, "baseline");
    assert.deepEqual(yield* readDesign(saved), design);
    // Exported HTML carries the saved flow settings of a free frame, so they survive a round trip.
    assert.include(frameStyle(legacyFree), {
      alignItems: "start",
      gap: 8,
      justifyContent: "start",
    });
  }),
);

it.effect(
  "rejects baseline alignment on columns and free frames and contradictory dormant state",
  () =>
    Effect.gen(function* () {
      const invalidLayouts = [
        { direction: "column", gap: 8, padding: 8, align: "baseline", justify: "start" },
        { direction: "column", gap: 8, padding: 8, align: "last baseline", justify: "start" },
        { direction: "free", gap: 8, padding: 8, align: "baseline", justify: "start" },
        { direction: "free", gap: 8, padding: 8, align: "last baseline", justify: "start" },
        {
          direction: "column",
          gap: 8,
          padding: 8,
          align: "center",
          baseline: "baseline",
          justify: "start",
        },
        {
          direction: "free",
          gap: 8,
          padding: 8,
          align: "end",
          baseline: "last baseline",
          justify: "start",
        },
        { direction: "row", gap: 8, padding: 8, align: "first baseline", justify: "start" },
      ];

      for (const layout of invalidLayouts) {
        const json = JSON.stringify({ ...sheetOf([]), layers: [{ ...baseFrame, layout }] });
        assert.isTrue(Schema.isSchemaError(yield* Effect.flip(readSheet(json))));
      }
    }),
);

it("preserves baseline across direction switches until alignment is explicitly changed", () => {
  const column = setLayoutDirection(rowLayout, "column");
  assert.deepEqual(column, {
    ...rowLayout,
    direction: "column",
    align: "start",
    baseline: "baseline",
  });

  const restoredFromColumn = setLayoutDirection(column, "row");
  assert.deepEqual(restoredFromColumn, rowLayout);

  const free = setLayoutDirection(lastBaselineRow, "free");
  assert.deepEqual(free, {
    ...lastBaselineRow,
    direction: "free",
    align: "start",
    baseline: "last baseline",
  });
  assert.deepEqual(setLayoutDirection(free, "row"), lastBaselineRow);

  const grid = setLayoutDirection(lastBaselineRow, "grid");
  assert.strictEqual(grid.direction, "grid");
  assert.strictEqual(grid.align, "last baseline");
  const backToRow = setLayoutDirection(grid, "row");
  assert.strictEqual(backToRow.direction, "row");
  assert.strictEqual(backToRow.align, "last baseline");

  const editedInColumn = setLayoutAlign(column, "center");
  assert.isDefined(editedInColumn);
  assert.strictEqual(editedInColumn.align, "center");
  assert.isFalse("baseline" in editedInColumn);
  const afterExplicitEdit = setLayoutDirection(editedInColumn, "row");
  assert.strictEqual(afterExplicitEdit.align, "center");

  assert.isUndefined(setLayoutAlign(column, "baseline"));
  assert.isUndefined(setLayoutAlign(column, "last baseline"));
  assert.isUndefined(setLayoutAlign(free, "start"));
});

it.effect(
  "emits align-items CSS and applies stylePatch consistently for rows, columns and grids",
  () =>
    Effect.gen(function* () {
      const row: Layer = { ...baseFrame, layout: rowLayout };
      const lastRow: Layer = { ...baseFrame, layout: lastBaselineRow };
      const col: Layer = { ...baseFrame, layout: setLayoutDirection(rowLayout, "column") };
      const free: Layer = { ...baseFrame, layout: setLayoutDirection(rowLayout, "free") };
      const grid: Layer = { ...baseFrame, layout: gridLayout };
      const rect = newLayer(LayerId.make("rect"), "Rectangle", box);

      assert.strictEqual(cssOf(row).get("align-items"), "baseline");
      assert.strictEqual(cssOf(lastRow).get("align-items"), "last baseline");
      assert.strictEqual(cssOf(col).get("align-items"), "start");
      assert.strictEqual(cssOf(grid).get("align-items"), "last baseline");
      assert.strictEqual(cssOf(free).get("align-items"), "start");

      const toLast = yield* stylePatch(row, { alignItems: "last baseline" }, parseCssColor);

      const updated = yield* commit(sheetOf([row]), {
        kind: "change",
        edits: new Map([[row.id, toLast]]),
      });

      assert.strictEqual(updated.layers[0]?.layout?.align, "last baseline");

      const fromFirst = yield* stylePatch(
        lastRow,
        { "align-items": "first baseline" },
        parseCssColor,
      );

      assert.strictEqual(fromFirst.layout?.align, "baseline");

      const onGrid = yield* stylePatch(grid, { alignItems: "baseline" }, parseCssColor);
      assert.strictEqual(onGrid.layout?.align, "baseline");

      const onColValid = yield* stylePatch(col, { alignItems: "flex-end" }, parseCssColor);
      assert.strictEqual(onColValid.layout?.align, "end");
      assert.isFalse("baseline" in (onColValid.layout ?? {}));

      for (const [target, styles] of [
        [col, { alignItems: "baseline" }],
        [col, { alignItems: "last baseline" }],
        [free, { alignItems: "baseline" }],
        [free, { alignItems: "start" }],
        [rect, { alignItems: "baseline" }],
        [row, { alignItems: "stretch" }],
      ] as const) {
        const error = yield* Effect.flip(stylePatch(target, styles, parseCssColor));
        assert.instanceOf(error, InvalidStyle);
        assert.strictEqual(error.property, "alignItems");
      }
    }),
);

it.effect("reads and writes a gap below zero as CSS, except in a grid", () =>
  Effect.gen(function* () {
    const layer: Layer = {
      ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 200, height: 40 }),
      layout: { direction: "row", gap: 8, padding: 4, align: "start", justify: "start" },
    };

    const patched = (styles: Parameters<typeof stylePatch>[1]) =>
      stylePatch(layer, styles, parseCssColor).pipe(Effect.map(({ layout }) => layout));

    assert.strictEqual((yield* patched({ gap: "-12px" }))?.gap, -12);
    assert.strictEqual((yield* patched({ columnGap: -3 }))?.gap, -3);
    const lines = yield* patched({ flexWrap: "wrap", gap: "-6px -12px" });
    assert.strictEqual(lines?.gap, -12);
    assert.strictEqual(lines?.wrap?.gap, -6);
    const grid = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "-4px" };

    for (const styles of [{ padding: "-4px" }, { gap: "-10001px" }, grid])
      assert.instanceOf(yield* Effect.flip(patched(styles)), InvalidStyle);

    assert.deepEqual(savedSpacing(lines ? { layout: lines } : {}), {
      gap: "-6px -12px",
      rowGap: "-6px",
      columnGap: "-12px",
      padding: "4px",
    });
  }),
);
