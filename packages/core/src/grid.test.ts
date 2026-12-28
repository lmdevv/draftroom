import { assert, it } from "@effect/vitest";
import { Effect, Struct } from "effect";
import {
  activePage,
  changeNumberVariable,
  commit,
  decodeLayers,
  encodeLayers,
  fromSheet,
  layerClipboardMarker,
  LayerId,
  newLayer,
  numberValue,
  NumberVariableId,
  readDesign,
  readSheet,
  reconcileTokens,
  withSheet,
  writeDesign,
  writeSheet,
  type DesignFile,
  type Layer,
  type Sheet,
} from "./index.ts";

const box = { x: 0, y: 0, width: 320, height: 240 };

const grid = {
  columns: "repeat(3, minmax(120px, 1fr))",
  rows: "auto fit-content(240px) minmax(0, 1fr)",
  rowGap: 8,
  autoFlow: "row dense",
  packColumns: "space-around",
  packRows: "center",
  autoRows: "48px auto",
  autoColumns: "minmax(0, 1fr)",
} as const;

const layout = {
  direction: "grid",
  gap: 16,
  padding: 24,
  align: "start",
  justify: "space-between",
  grid,
} as const;

const frameId = LayerId.make("grid-frame");

const gridFrame: Layer = { ...newLayer(frameId, "Frame", box), layout };

const spanCard: Layer = {
  ...newLayer(
    LayerId.make("span-card"),
    "Rectangle",
    { x: 0, y: 0, width: 100, height: 60 },
    frameId,
  ),
  gridCell: { column: "span 2", row: "span 3" },
};

const rangeCard: Layer = {
  ...newLayer(LayerId.make("range-card"), "Text", { x: 0, y: 0, width: 100, height: 40 }, frameId),
  gridCell: { column: "1 / -1", row: "2 / span 2" },
};

const legacyRow: Layer = {
  ...newLayer(LayerId.make("legacy-row"), "Frame", box),
  layout: {
    direction: "row",
    gap: 12,
    padding: 16,
    align: "center",
    justify: "start",
  },
};

const dormantFree: Layer = {
  ...newLayer(LayerId.make("dormant-free"), "Frame", box),
  layout: {
    direction: "free",
    gap: 10,
    padding: 8,
    align: "start",
    justify: "start",
    grid: { ...grid, rows: "none", rowGap: 0, autoFlow: "column" },
  },
};

const baseSheet: Sheet = {
  version: 1,
  name: "Grid",
  layers: [gridFrame, spanCard, rangeCard, legacyRow, dormantFree],
};

it.effect(
  "round trips grid tracks, independent gaps, cell placements and old layouts across documents and clipboard",
  () =>
    Effect.gen(function* () {
      const design = fromSheet(baseSheet);
      assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
      assert.deepEqual(yield* readSheet(yield* writeSheet(baseSheet)), baseSheet);
      assert.deepEqual(yield* readDesign(JSON.stringify(baseSheet)), design);

      const subtree = [gridFrame, spanCard, rangeCard];
      assert.deepEqual(yield* decodeLayers(yield* encodeLayers(subtree)), subtree);

      const standaloneChild: Layer = { ...spanCard, parent: null };
      assert.deepEqual(yield* decodeLayers(yield* encodeLayers([standaloneChild])), [
        standaloneChild,
      ]);

      const trackSamples = [
        "none",
        "0 100px 50% 1.5rem .5em 10vh 20vw min-content max-content auto 1fr",
        "repeat(2, 1rem 2fr)",
        "repeat(auto-fit, minmax(160px, 1fr))",
        "repeat(2, 100px) repeat(auto-fill, minmax(auto, 80px))",
        "repeat(1000, 1fr)",
      ] as const;

      const autoFlows = ["row", "column", "dense", "row dense", "column dense"] as const;

      const placements = [
        "auto",
        "1",
        "-1",
        "1000",
        "-1000",
        "span 2",
        "span 1000",
        "1 / 3",
        "1 / -1",
        "1 / span 2",
        "span 2 / 4",
        "span 2 / -1",
        "auto / span 2",
        "2 / auto",
      ] as const;

      for (const [index, columns] of trackSamples.entries()) {
        const autoFlow = autoFlows[index % autoFlows.length] ?? "row";

        const sampleFrame: Layer = {
          ...gridFrame,
          layout: {
            ...layout,
            gap: index === 0 ? 0 : 20,
            grid: { ...grid, columns, rows: "none", rowGap: 0, autoFlow },
          },
        };

        const sampleSheet: Sheet = { version: 1, name: "Tracks", layers: [sampleFrame] };
        const sampleDesign = fromSheet(sampleSheet);
        assert.deepEqual(yield* readDesign(yield* writeDesign(sampleDesign)), sampleDesign);
        assert.deepEqual(yield* decodeLayers(yield* encodeLayers([sampleFrame])), [sampleFrame]);
      }

      for (const placement of placements) {
        const placed: Layer = {
          ...spanCard,
          gridCell: { column: placement, row: placement },
        };

        const sampleSheet: Sheet = { version: 1, name: "Placement", layers: [gridFrame, placed] };
        const sampleDesign = fromSheet(sampleSheet);
        assert.deepEqual(yield* readDesign(yield* writeDesign(sampleDesign)), sampleDesign);
        assert.deepEqual(yield* decodeLayers(yield* encodeLayers([gridFrame, placed])), [
          gridFrame,
          placed,
        ]);
      }

      const oldOnly: Sheet = {
        version: 1,
        name: "Legacy",
        layers: [
          legacyRow,
          {
            ...newLayer(LayerId.make("legacy-col"), "Frame", box),
            layout: {
              direction: "column",
              gap: 8,
              padding: 12,
              align: "end",
              justify: "center",
            },
          },
        ],
      };

      const migrated = yield* readDesign(JSON.stringify(oldOnly));
      assert.deepEqual(migrated, fromSheet(oldOnly));
      assert.isFalse("grid" in (migrated.pages[0].layers[0]?.layout ?? {}));

      const committed = yield* commit(oldOnly, {
        kind: "change",
        edits: new Map([[legacyRow.id, { layout: layout }]]),
      });

      assert.strictEqual(committed.layers[0]?.layout?.direction, "grid");
    }),
);

it.effect(
  "rejects malformed tracks, unsafe CSS, invalid placements and missing or invalid grid fields",
  () =>
    Effect.gen(function* () {
      const badTracks = [
        "",
        "   ",
        "none 1fr",
        " none ",
        "10",
        "-10px",
        "10vmin",
        "10.",
        "minmax(1fr, 200px)",
        "minmax(100px)",
        "minmax(100px, minmax(50px, 1fr))",
        "fit-content(1fr)",
        "fit-content(auto)",
        "repeat(0, 1fr)",
        "repeat(-2, 1fr)",
        "repeat(1.5, 1fr)",
        "repeat(2, )",
        "repeat(1001, 1fr)",
        "repeat(500, 1fr 1fr 1fr)",
        "repeat(2, repeat(2, 1fr))",
        "repeat(auto-fit, 1fr)",
        "repeat(auto-fill, auto)",
        "repeat(auto-fit, fit-content(100px))",
        "repeat(auto-fit, minmax(min-content, max-content))",
        "repeat(auto-fit, minmax(100px, 1fr) 1fr)",
        "repeat(auto-fit, 100px) repeat(auto-fill, 100px)",
        "1fr repeat(auto-fit, 100px)",
        "repeat(2, 1fr) repeat(auto-fit, 100px)",
        "repeat(auto-fill, 100px) repeat(2, auto)",
        "repeat(2, 1fr",
        "1fr; color: red",
        "1fr} body { display: none",
        "url(https://example.invalid/x)",
        "var(--cols)",
        "calc(100% - 20px)",
        "expression(alert(1))",
      ];

      for (const bad of badTracks) {
        for (const invalid of [
          { ...grid, columns: bad },
          { ...grid, rows: bad },
        ]) {
          yield* reject([{ ...gridFrame, layout: { ...layout, grid: invalid } }]);
        }
      }

      const badPlacements = [
        "",
        "0",
        "-0",
        "span 0",
        "span -2",
        "span",
        "+1",
        "1.5",
        "1001",
        "-1001",
        "span 1001",
        "span 2 / span 3",
        "1 / 2 / 3",
        "1 /",
        "/ 2",
        "header",
        "1 / 2; position: fixed",
        "1 / url(x)",
        "var(--col)",
      ];

      for (const bad of badPlacements) {
        for (const gridCell of [
          { column: bad, row: "1" },
          { column: "1", row: bad },
        ]) {
          yield* reject([gridFrame, { ...spanCard, gridCell }]);
        }
      }

      for (const gridCell of [
        { column: "1" },
        { row: "1" },
        { column: "1", row: "1", extra: true },
      ]) {
        yield* reject([gridFrame, { ...spanCard, gridCell }]);
      }

      for (const invalid of [
        Struct.omit(grid, ["rows"]),
        Struct.omit(grid, ["columns"]),
        Struct.omit(grid, ["rowGap"]),
        Struct.omit(grid, ["autoFlow"]),
        { ...grid, rowGap: -10_001 },
        { ...grid, autoFlow: "dense row" },
        { ...grid, packColumns: "left" },
        { ...grid, packRows: "none" },
        { ...grid, extra: true },
        { ...grid, autoColumns: "repeat(2, 1fr)" },
        { ...grid, autoRows: "none" },
      ])
        yield* reject([{ ...gridFrame, layout: { ...layout, grid: invalid } }]);
      yield* reject([{ ...gridFrame, layout: Struct.omit(layout, ["grid"]) }]);
      yield* reject([
        {
          ...legacyRow,
          layout: { ...legacyRow.layout, grid: { ...grid, columns: "repeat(0, 1fr)" } },
        },
      ]);
      yield* reject([{ ...newLayer(LayerId.make("rect"), "Rectangle", box), layout }]);
    }),
);

function reject(layers: readonly object[]) {
  return Effect.gen(function* () {
    const encoded = JSON.stringify(layers);
    const clip = layerClipboardMarker + "1\n" + encoded;
    assert.isTrue(
      yield* Effect.isFailure(readDesign(JSON.stringify({ ...baseSheet, layers }))),
      encoded,
    );
    assert.isTrue(yield* Effect.isFailure(decodeLayers(clip)), encoded);
  });
}

it.effect("maps numberValue gap and lineGap for grid while ignoring dormant wrap", () =>
  Effect.gen(function* () {
    const wrap = { enabled: true, gap: 99, align: "start" } as const;
    const wrappedGrid = { ...layout, gap: 18, grid: { ...grid, rowGap: 10 }, wrap };
    const withDormantWrap: Layer = { ...gridFrame, layout: wrappedGrid };

    const withDisabledWrap: Layer = {
      ...gridFrame,
      layout: { ...wrappedGrid, wrap: { ...wrap, enabled: false } },
    };

    const row = { ...layout, direction: "row", wrap: { ...wrap, gap: 44 } } as const;

    const rowWithDormantGrid: Layer = {
      ...legacyRow,
      layout: { ...row, wrap: { ...row.wrap, enabled: false } },
    };

    const wrappedRowWithDormantGrid: Layer = { ...legacyRow, layout: row };

    const groupWithGrid: Layer = {
      ...gridFrame,
      id: LayerId.make("grid-group"),
      group: true,
    };

    assert.strictEqual(numberValue(gridFrame, "gap"), 16);
    assert.strictEqual(numberValue(gridFrame, "lineGap"), 8);
    assert.strictEqual(numberValue(gridFrame, "padding"), 24);

    assert.strictEqual(numberValue(withDormantWrap, "gap"), 18);
    assert.strictEqual(numberValue(withDormantWrap, "lineGap"), 10);
    assert.strictEqual(numberValue(withDisabledWrap, "lineGap"), 10);

    assert.isUndefined(numberValue(rowWithDormantGrid, "lineGap"));
    assert.strictEqual(numberValue(wrappedRowWithDormantGrid, "lineGap"), 44);
    assert.isUndefined(numberValue(dormantFree, "gap"));
    assert.isUndefined(numberValue(dormantFree, "lineGap"));
    assert.isUndefined(numberValue(dormantFree, "padding"));
    assert.isUndefined(numberValue(groupWithGrid, "gap"));
    assert.isUndefined(numberValue(groupWithGrid, "lineGap"));

    const colGapVar = NumberVariableId.make("col-gap");
    const rowGapVar = NumberVariableId.make("row-gap");
    const file = fromSheet({ version: 1, name: "GridVars", layers: [withDormantWrap] });

    const withCol = yield* changeNumberVariable(file, {
      kind: "create",
      id: colGapVar,
      name: "Col Gap",
      layerId: withDormantWrap.id,
      property: "gap",
    });

    const withBoth = yield* changeNumberVariable(withCol, {
      kind: "create",
      id: rowGapVar,
      name: "Row Gap",
      layerId: withDormantWrap.id,
      property: "lineGap",
    });

    assert.deepEqual(withBoth.numberVariables, [
      { id: colGapVar, name: "Col Gap", value: 18 },
      { id: rowGapVar, name: "Row Gap", value: 10 },
    ]);

    const updated = yield* changeNumberVariable(withBoth, {
      kind: "edit",
      id: rowGapVar,
      name: "Row Gap",
      value: 26,
    });

    const editedLayer = activePage(updated).layers[0];
    assert.strictEqual(editedLayer?.layout?.gap, 18);
    assert.strictEqual(
      editedLayer?.layout?.direction === "grid" ? editedLayer.layout.grid.rowGap : undefined,
      26,
    );
    assert.strictEqual(editedLayer?.layout?.wrap?.gap, 99);
    assert.deepEqual(yield* readDesign(yield* writeDesign(updated)), updated);

    const editedSheet: Sheet = {
      version: 1,
      name: updated.name,
      layers: activePage(updated).layers,
    };

    const detachedRowGap = yield* commit(editedSheet, {
      kind: "change",
      edits: new Map([
        [
          withDormantWrap.id,
          {
            layout: { ...wrappedGrid, grid: { ...grid, rowGap: 30 } },
          },
        ],
      ]),
    });

    const reconciled = reconcileTokens(withSheet(updated, detachedRowGap), updated);
    assert.deepEqual(activePage(reconciled).layers[0]?.numberBindings, { gap: colGapVar });

    const wrapMatchVar = NumberVariableId.make("wrap-match");

    const mismatched: DesignFile = {
      ...file,
      numberVariables: [{ id: wrapMatchVar, name: "Wrap Match", value: 99 }],
      pages: [
        {
          ...file.pages[0],
          layers: [{ ...withDormantWrap, numberBindings: { lineGap: wrapMatchVar } }],
        },
      ],
    };

    assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify(mismatched))));
  }),
);
