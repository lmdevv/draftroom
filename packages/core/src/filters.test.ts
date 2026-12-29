import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  blurFilter,
  decodeLayers,
  defaultFilter,
  nextFilter,
  encodeLayers,
  encodeStyles,
  filterKinds,
  filterTargets,
  formatFilterCss,
  fromSheet,
  hasVisibleFilters,
  LayerFilter,
  LayerId,
  newLayer,
  parseFilterCss,
  pasteStyles,
  readDesign,
  readSheet,
  totalLayerBlur,
  writeDesign,
  writeSheet,
  type Layer,
  type Sheet,
} from "./index.ts";

const box = { x: 10, y: 20, width: 160, height: 96 };

const makeLayer = (id: string, kind: Layer["kind"], patch?: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), kind, box),
  ...patch,
});

const expectSchemaError = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.flip(effect), (error) => assert.isTrue(Schema.isSchemaError(error)));

it.effect(
  "round-trips every filter kind, target, visibility flag and order through files and clipboards",
  () =>
    Effect.gen(function* () {
      const ordered: LayerFilter[] = [
        { kind: "invert", target: "layer", visible: true, value: 100, unit: "%" },
        { kind: "brightness", target: "layer", visible: true, value: 50, unit: "%" },
        { kind: "blur", target: "layer", visible: false, value: 6, unit: "px" },
        { kind: "contrast", target: "layer", visible: true, value: 140, unit: "%" },
        { kind: "grayscale", target: "layer", visible: true, value: 25, unit: "%" },
        { kind: "hue-rotate", target: "layer", visible: true, value: -45, unit: "deg" },
        { kind: "saturate", target: "layer", visible: true, value: 180, unit: "%" },
        { kind: "sepia", target: "layer", visible: true, value: 30, unit: "%" },
        { kind: "blur", target: "backdrop", visible: true, value: 14, unit: "px" },
        { kind: "saturate", target: "backdrop", visible: true, value: 160, unit: "%" },
        { kind: "hue-rotate", target: "backdrop", visible: false, value: 180, unit: "deg" },
      ];

      const frame = makeLayer("f", "Frame", { filters: ordered });

      const text = makeLayer("t", "Text", {
        parent: frame.id,
        filters: [defaultFilter("blur", "layer"), defaultFilter("sepia", "backdrop")],
      });

      const doc: Sheet = { version: 1, name: "Filters", layers: [frame, text] };
      const design = fromSheet(doc);

      const savedSheet = yield* writeSheet(doc);
      assert.isFalse(/"blur":|"backdropBlur":/.test(savedSheet));
      assert.deepEqual(yield* readSheet(savedSheet), doc);

      const savedDesign = yield* writeDesign(design);
      assert.isFalse(/"blur":|"backdropBlur":/.test(savedDesign));
      assert.deepEqual(yield* readDesign(savedDesign), design);

      const layerClip = yield* encodeLayers(doc.layers);
      assert.isFalse(/"blur":|"backdropBlur":/.test(layerClip));
      assert.deepEqual(yield* decodeLayers(layerClip), doc.layers);

      const styleClip = yield* encodeStyles(frame);
      assert.isFalse(/"blur":|"backdropBlur":/.test(styleClip));
      const target = makeLayer("dst", "Rectangle");

      const pasted = yield* pasteStyles(
        { version: 1, name: "Target", layers: [target] },
        new Set([target.id]),
        styleClip,
      );

      assert.deepEqual(pasted.layers[0]?.filters, ordered);

      assert.equal(
        formatFilterCss(ordered, "layer"),
        "invert(100%) brightness(50%) contrast(140%) grayscale(25%) hue-rotate(-45deg) saturate(180%) sepia(30%)",
      );
      assert.equal(formatFilterCss(ordered, "backdrop"), "blur(14px) saturate(160%)");
      assert.equal(totalLayerBlur(ordered), 0);
      assert.equal(
        totalLayerBlur([
          blurFilter(4, "layer"),
          blurFilter(6, "layer"),
          blurFilter(10, "backdrop"),
        ]),
        10,
      );
      assert.isTrue(hasVisibleFilters(ordered, "layer"));
      assert.isTrue(hasVisibleFilters(ordered, "backdrop"));
      assert.isFalse(hasVisibleFilters([blurFilter(4, "layer", false)], "layer"));
    }),
);

it("adds each filter kind once, in order, before starting again with blur", () => {
  const filters: LayerFilter[] = [];

  for (let count = 0; count < 9; count++) filters.push(nextFilter(filters));

  assert.deepEqual(
    filters.map((filter) => [filter.kind, filter.value]),
    [
      ["blur", 4],
      ["brightness", 150],
      ["contrast", 150],
      ["grayscale", 100],
      ["hue-rotate", 90],
      ["invert", 100],
      ["saturate", 150],
      ["sepia", 100],
      ["blur", 4],
    ],
  );
});

it.effect("enforces per-kind units and numeric ranges on LayerFilter", () =>
  Effect.gen(function* () {
    for (const kind of filterKinds) {
      for (const target of filterTargets) {
        const entry = defaultFilter(kind, target);
        assert.isTrue(Schema.is(LayerFilter)(entry));
      }
    }

    const base = makeLayer("l", "Rectangle");

    const invalidFilters: readonly unknown[] = [
      { kind: "blur", target: "layer", visible: true, value: -1, unit: "px" },
      { kind: "blur", target: "layer", visible: true, value: 4, unit: "%" },
      { kind: "brightness", target: "layer", visible: true, value: -5, unit: "%" },
      { kind: "contrast", target: "layer", visible: true, value: -0.1, unit: "%" },
      { kind: "grayscale", target: "layer", visible: true, value: 101, unit: "%" },
      { kind: "grayscale", target: "layer", visible: true, value: -1, unit: "%" },
      { kind: "invert", target: "backdrop", visible: true, value: 120, unit: "%" },
      { kind: "sepia", target: "backdrop", visible: true, value: 150, unit: "%" },
      { kind: "saturate", target: "layer", visible: true, value: -10, unit: "%" },
      { kind: "hue-rotate", target: "layer", visible: true, value: 90, unit: "px" },
      {
        kind: "hue-rotate",
        target: "layer",
        visible: true,
        value: Number.POSITIVE_INFINITY,
        unit: "deg",
      },
      { kind: "blur", target: "unknown", visible: true, value: 4, unit: "px" },
      { kind: "drop-shadow", target: "layer", visible: true, value: 4, unit: "px" },
    ];

    for (const filter of invalidFilters) {
      yield* expectSchemaError(
        readSheet(
          JSON.stringify({ version: 1, name: "Bad", layers: [{ ...base, filters: [filter] }] }),
        ),
      );
    }
  }),
);

it.effect(
  "migrates legacy blur and backdropBlur from v1 sheets, v2 designs, layer clipboards and style clipboards",
  () =>
    Effect.gen(function* () {
      const plain = makeLayer("old", "Frame");

      const legacyV1 = JSON.stringify({
        version: 1,
        name: "Legacy v1",
        layers: [
          { ...plain, blur: 6, backdropBlur: 18 },
          { ...makeLayer("zero", "Rectangle"), blur: 0, backdropBlur: 0 },
        ],
      });

      const migratedSheet = yield* readSheet(legacyV1);
      assert.deepEqual(migratedSheet.layers[0]?.filters, [
        blurFilter(6, "layer"),
        blurFilter(18, "backdrop"),
      ]);
      assert.isFalse("blur" in (migratedSheet.layers[0] ?? {}));
      assert.isFalse("backdropBlur" in (migratedSheet.layers[0] ?? {}));
      assert.isFalse("filters" in (migratedSheet.layers[1] ?? {}));

      const migratedFromV1Design = yield* readDesign(legacyV1);
      assert.deepEqual(activePage(migratedFromV1Design).layers[0]?.filters, [
        blurFilter(6, "layer"),
        blurFilter(18, "backdrop"),
      ]);

      const legacyV2 = JSON.stringify({
        version: 2,
        name: "Legacy v2",
        activePageId: "p1",
        pages: [
          {
            id: "p1",
            name: "Canvas",
            layers: [{ ...plain, backdropBlur: 12 }],
          },
        ],
      });

      const migratedV2 = yield* readDesign(legacyV2);
      assert.deepEqual(activePage(migratedV2).layers[0]?.filters, [blurFilter(12, "backdrop")]);
      const rewritten = yield* writeDesign(migratedV2);
      assert.isFalse(/"blur":|"backdropBlur":/.test(rewritten));
      assert.deepEqual(yield* readDesign(rewritten), migratedV2);

      const legacyLayerClipboard =
        "Draftroom layers v1\n" + JSON.stringify([{ ...plain, blur: 5, backdropBlur: 10 }]);

      const decodedClipboard = yield* decodeLayers(legacyLayerClipboard);
      assert.deepEqual(decodedClipboard[0]?.filters, [
        blurFilter(5, "layer"),
        blurFilter(10, "backdrop"),
      ]);

      const legacyStyleClipboard =
        "Draftroom styles v1\n" +
        JSON.stringify({
          kind: "Frame",
          fill: "#ffffff",
          opacity: 0.8,
          radius: 12,
          blur: 4,
          backdropBlur: 16,
        });

      const target = makeLayer("target", "Frame");

      const pasted = yield* pasteStyles(
        { version: 1, name: "Sheet", layers: [target] },
        new Set([target.id]),
        legacyStyleClipboard,
      );

      assert.deepEqual(pasted.layers[0]?.filters, [
        blurFilter(4, "layer"),
        blurFilter(16, "backdrop"),
      ]);

      // Reject hybrid payloads containing both filters and legacy blur fields
      yield* expectSchemaError(
        readSheet(
          JSON.stringify({
            version: 1,
            name: "Hybrid",
            layers: [{ ...plain, filters: [blurFilter(4, "layer")], blur: 4 }],
          }),
        ),
      );
      yield* expectSchemaError(
        pasteStyles(
          { version: 1, name: "Sheet", layers: [target] },
          new Set([target.id]),
          "Draftroom styles v1\n" +
            JSON.stringify({
              kind: "Frame",
              fill: "#ffffff",
              opacity: 1,
              radius: 0,
              filters: [blurFilter(4, "layer")],
              backdropBlur: 8,
            }),
        ),
      );
    }),
);

it("parses and formats CSS filter chains while preserving order and reporting unsupported functions", () => {
  const parsed = parseFilterCss(
    "invert(1) brightness(0.5) blur(4px) contrast(125%) grayscale(40%) hue-rotate(0.25turn) saturate(1.5) sepia(0.2)",
    "layer",
  );

  assert.deepEqual(parsed, {
    unsupported: false,
    filters: [
      { kind: "invert", target: "layer", visible: true, value: 100, unit: "%" },
      { kind: "brightness", target: "layer", visible: true, value: 50, unit: "%" },
      { kind: "blur", target: "layer", visible: true, value: 4, unit: "px" },
      { kind: "contrast", target: "layer", visible: true, value: 125, unit: "%" },
      { kind: "grayscale", target: "layer", visible: true, value: 40, unit: "%" },
      { kind: "hue-rotate", target: "layer", visible: true, value: 90, unit: "deg" },
      { kind: "saturate", target: "layer", visible: true, value: 150, unit: "%" },
      { kind: "sepia", target: "layer", visible: true, value: 20, unit: "%" },
    ],
  });

  assert.equal(
    formatFilterCss(parsed?.filters, "layer"),
    "invert(100%) brightness(50%) blur(4px) contrast(125%) grayscale(40%) hue-rotate(90deg) saturate(150%) sepia(20%)",
  );

  assert.deepEqual(parseFilterCss("none", "backdrop"), { filters: [], unsupported: false });
  assert.deepEqual(parseFilterCss("blur(8px) drop-shadow(0 2px 4px black)", "layer"), {
    filters: [blurFilter(8, "layer")],
    unsupported: true,
  });
  assert.deepEqual(parseFilterCss("blur(1em)", "backdrop"), { filters: [], unsupported: true });
  assert.deepEqual(parseFilterCss("grayscale(150%)", "layer", { clamp: true }), {
    filters: [{ kind: "grayscale", target: "layer", visible: true, value: 100, unit: "%" }],
    unsupported: false,
  });
  assert.isUndefined(parseFilterCss("grayscale(150%)", "layer"));
  assert.isUndefined(parseFilterCss("blur(-2px)", "layer"));
  assert.isUndefined(parseFilterCss("blur(4px", "layer"));
  assert.isUndefined(parseFilterCss("not-a-filter", "layer"));
});
