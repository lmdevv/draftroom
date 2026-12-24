import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  changePage,
  commit,
  copyLayers,
  decodeLayers,
  editableRoots,
  encodeLayers,
  encodeStyles,
  fromSheet,
  layerClipboardMarker,
  LayerId,
  newLayer,
  PageId,
  paintEdits,
  pasteStyles,
  readDesign,
  readSheet,
  swapPaints,
  withSheet,
  writeDesign,
  writeSheet,
  type Layer,
  type Sheet,
} from "./index.ts";

type GradientFill = Exclude<Layer["fill"], string>;

const box = { x: 12, y: 24, width: 160, height: 96 };

const linear: GradientFill = {
  kind: "linear",
  angle: -45.5,
  stops: [
    { position: 0, color: "#ff3366", opacity: 1 },
    { position: 50, color: "#FFAA00", opacity: 0.5 },
    { position: 50, color: "#00aa88", opacity: 0.75 },
    { position: 100, color: "#112233", opacity: 0 },
  ],
};

const radialCircle: GradientFill = {
  kind: "radial",
  contour: "circle",
  x: 0,
  y: 100,
  stops: [
    { position: 0, color: "#ffffff", opacity: 1 },
    { position: 100, color: "#202124", opacity: 0.25 },
  ],
};

const radialEllipse: GradientFill = {
  kind: "radial",
  contour: "ellipse",
  x: 50.5,
  y: 25,
  stops: [
    { position: 15, color: "#9d9bff", opacity: 1 },
    { position: 85, color: "#184f45", opacity: 1 },
  ],
};

const conic: GradientFill = {
  kind: "conic",
  angle: 405,
  x: 100,
  y: 0,
  stops: [
    { position: 0, color: "#ff0000", opacity: 1 },
    { position: 33.5, color: "#00ff00", opacity: 0.8 },
    { position: 33.5, color: "#0000ff", opacity: 0.8 },
    { position: 100, color: "#ff0000", opacity: 1 },
  ],
};

const make = (id: string, kind: Layer["kind"], patch: Partial<Layer> = {}): Layer => ({
  ...newLayer(LayerId.make(id), kind, box),
  ...patch,
});

const sheetOf = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Gradients", layers });

const setFill = (doc: Sheet, id: LayerId, fill: Layer["fill"]) =>
  commit(doc, { kind: "change", edits: new Map([[id, { fill }]]) });

const expectSchemaFailure = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(effect);
    assert.isTrue(Schema.isSchemaError(error));
  });

it.effect(
  "round-trips linear, radial, conic, hidden and legacy solid fills across storage and copies",
  () =>
    Effect.gen(function* () {
      const frame = make("frame", "Frame", { fill: linear });

      const rect = {
        ...newLayer(LayerId.make("rect"), "Rectangle", box, frame.id),
        fill: radialCircle,
      };

      const ellipse = make("ellipse", "Ellipse", { fill: radialEllipse, fillEnabled: false });

      const text = make("text", "Text", {
        fill: conic,
        textStroke: { color: "#112233", width: 1.5, enabled: true },
      });

      const legacy = make("legacy", "Rectangle", { fill: "#abcdef" });
      const group = make("group", "Frame", { group: true, fill: "#ffffff" });

      const childA = {
        ...newLayer(LayerId.make("a"), "Rectangle", box, group.id),
        fill: "#123456",
      };

      const childB = { ...newLayer(LayerId.make("b"), "Ellipse", box, group.id), fill: linear };
      const original = sheetOf([frame, rect, ellipse, text, legacy, group, childA, childB]);

      const saved = yield* writeSheet(original);
      assert.deepEqual(yield* readSheet(saved), original);

      const migrated = yield* readDesign(saved);
      assert.deepEqual(migrated, fromSheet(original));

      const second = changePage(migrated, {
        kind: "add",
        id: PageId.make("second"),
        name: "Palette",
      });

      const design = withSheet(second, {
        version: 1,
        name: "Gradients",
        layers: [make("page-two", "Text", { fill: radialCircle, fillEnabled: false })],
      });

      assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
      assert.deepEqual(yield* decodeLayers(yield* encodeLayers(original.layers)), original.layers);

      let index = 0;

      const copies = copyLayers(
        [frame, rect, ellipse, text],
        () => LayerId.make("copy-" + String(++index)),
        () => ({ parent: null, x: 0, y: 0, pins: null }),
      );

      assert.deepEqual(
        copies.layers.map((layer) => ({ fill: layer.fill, fillEnabled: layer.fillEnabled })),
        [
          { fill: linear, fillEnabled: undefined },
          { fill: radialCircle, fillEnabled: undefined },
          { fill: radialEllipse, fillEnabled: false },
          { fill: conic, fillEnabled: undefined },
        ],
      );

      const revealed = yield* commit(original, {
        kind: "change",
        edits: new Map([[ellipse.id, { fillEnabled: true }]]),
      });

      assert.deepEqual(revealed.layers[2]?.fill, radialEllipse);
      assert.strictEqual(revealed.layers[2]?.fillEnabled, true);
    }),
);

it.effect("rejects gradients on groups across commands, files and clipboard", () =>
  Effect.gen(function* () {
    const empty = sheetOf([]);
    const group = make("group", "Frame", { group: true });
    const memberA = make("member-a", "Rectangle");
    const memberB = make("member-b", "Ellipse");

    for (const fill of [linear, radialCircle, conic]) {
      const badGroup: Layer = { ...group, fill };

      yield* expectSchemaFailure(commit(empty, { kind: "add", layers: [badGroup] }));
      yield* expectSchemaFailure(setFill(sheetOf([group]), group.id, fill));
      yield* expectSchemaFailure(
        commit(sheetOf([make("frame", "Frame", { fill })]), {
          kind: "change",
          edits: new Map([[LayerId.make("frame"), { group: true }]]),
        }),
      );
      yield* expectSchemaFailure(
        commit(sheetOf([memberA, memberB]), {
          kind: "wrap",
          frame: badGroup,
          members: new Map([
            [memberA.id, { x: 0, y: 0 }],
            [memberB.id, { x: 20, y: 20 }],
          ]),
        }),
      );
      yield* expectSchemaFailure(readSheet(JSON.stringify(sheetOf([badGroup]))));
      yield* expectSchemaFailure(readDesign(JSON.stringify(sheetOf([badGroup]))));
      yield* expectSchemaFailure(encodeLayers([badGroup]));
      yield* expectSchemaFailure(
        decodeLayers(layerClipboardMarker + "1\n" + JSON.stringify([badGroup])),
      );
    }
  }),
);

it.effect(
  "rejects invalid gradient values, stop ordering, malformed payloads and gradient strokes",
  () =>
    Effect.gen(function* () {
      const rect = make("rect", "Rectangle");
      const text = make("text", "Text");
      const doc = sheetOf([rect]);

      const first = { position: 0, color: "#112233", opacity: 1 };
      const last = { position: 100, color: "#445566", opacity: 1 };

      const invalidTypedFills: readonly GradientFill[] = [
        { ...linear, angle: Number.NaN },
        { ...linear, angle: Infinity },
        { ...linear, angle: -Infinity },
        { ...linear, stops: [] },
        { ...linear, stops: [first] },
        { ...linear, stops: [last, first] },
        {
          ...linear,
          stops: [first, { ...first, position: 50 }, { ...last, position: 49.9 }, last],
        },
        { ...linear, stops: [{ ...first, position: -0.01 }, last] },
        { ...linear, stops: [first, { ...last, position: 100.01 }] },
        { ...linear, stops: [{ ...first, position: Number.NaN }, last] },
        { ...linear, stops: [{ ...first, color: "#fff" }, last] },
        { ...linear, stops: [{ ...first, color: "red" }, last] },
        { ...linear, stops: [{ ...first, opacity: -0.01 }, last] },
        { ...linear, stops: [{ ...first, opacity: 1.01 }, last] },
        { ...linear, stops: [{ ...first, opacity: Infinity }, last] },
        { ...radialCircle, x: -1 },
        { ...radialCircle, x: 101 },
        { ...radialCircle, y: Number.NaN },
        { ...radialEllipse, y: Infinity },
        { ...conic, angle: Number.NaN },
        { ...conic, x: -0.1 },
        { ...conic, y: 100.1 },
      ];

      for (const badFill of invalidTypedFills) {
        yield* expectSchemaFailure(setFill(doc, rect.id, badFill));
        yield* expectSchemaFailure(
          readSheet(JSON.stringify(sheetOf([{ ...rect, fill: badFill }]))),
        );
      }

      const malformedPayloads = [
        { kind: "diamond", angle: 0, stops: linear.stops },
        { kind: "linear", stops: linear.stops },
        { ...linear, x: 50 },
        { ...radialCircle, contour: "square" },
        { ...radialCircle, angle: 90 },
        { ...conic, contour: "circle" },
        {
          ...linear,
          stops: [{ ...first, extra: true }, last],
        },
      ];

      for (const bad of malformedPayloads) {
        const layers = [{ ...rect, fill: bad }];
        yield* expectSchemaFailure(readDesign(JSON.stringify({ version: 1, name: "Bad", layers })));
        yield* expectSchemaFailure(
          decodeLayers(layerClipboardMarker + "1\n" + JSON.stringify(layers)),
        );
      }

      const gradientBorder = [{ ...rect, border: { color: linear, width: 2 } }];
      const gradientTextStroke = [{ ...text, textStroke: { color: radialCircle, width: 2 } }];

      for (const layers of [gradientBorder, gradientTextStroke]) {
        const encoded = JSON.stringify({ version: 1, name: "Bad stroke", layers });
        yield* expectSchemaFailure(readSheet(encoded));
        yield* expectSchemaFailure(readDesign(encoded));
        yield* expectSchemaFailure(
          decodeLayers(layerClipboardMarker + "1\n" + JSON.stringify(layers)),
        );
      }
    }),
);

it.effect("transfers gradient styles to text and back while skipping groups", () =>
  Effect.gen(function* () {
    const frame = make("frame", "Frame", {
      fill: linear,
      opacity: 0.85,
      border: { color: "#112233", width: 2, enabled: true },
    });

    const rect = make("rect", "Rectangle", { fill: "#445566", radius: 8 });
    const ellipse = make("ellipse", "Ellipse", { fill: "#778899" });

    const text = make("text", "Text", {
      fill: "#22222a",
      fontSize: 32,
      bold: true,
      border: { color: "#aa0000", width: 4 },
    });

    const group = make("group", "Frame", { group: true, fill: "#ffffff" });
    const doc = sheetOf([frame, rect, ellipse, text, group]);

    const fromFrame = yield* encodeStyles(frame);
    const ontoText = yield* pasteStyles(doc, new Set([text.id, group.id]), fromFrame);
    assert.deepEqual(ontoText.layers[3]?.fill, linear);
    assert.strictEqual(ontoText.layers[3]?.opacity, 0.85);
    assert.deepEqual(ontoText.layers[3]?.textStroke, {
      color: "#112233",
      width: 2,
      enabled: true,
    });
    assert.deepEqual(ontoText.layers[3]?.border, { color: "#aa0000", width: 4 });
    assert.strictEqual(ontoText.layers[3]?.fontSize, 32);
    assert.strictEqual(ontoText.layers[3]?.bold, true);
    assert.strictEqual(ontoText.layers[4]?.fill, "#ffffff");

    const unchanged = yield* pasteStyles(ontoText, new Set([text.id]), fromFrame);
    assert.strictEqual(unchanged, ontoText);

    const hiddenGradientText = yield* commit(ontoText, {
      kind: "change",
      edits: new Map([[text.id, { fill: conic, fillEnabled: false }]]),
    });

    const source = hiddenGradientText.layers[3];
    assert.isDefined(source);
    const fromText = yield* encodeStyles(source);

    const backToTargets = yield* pasteStyles(
      hiddenGradientText,
      new Set([frame.id, rect.id, ellipse.id, group.id]),
      fromText,
    );

    assert.deepEqual(backToTargets.layers[0]?.fill, conic);
    assert.strictEqual(backToTargets.layers[0]?.fillEnabled, false);
    assert.deepEqual(backToTargets.layers[0]?.border, {
      color: "#112233",
      width: 2,
      enabled: true,
    });
    assert.deepEqual(backToTargets.layers[1]?.fill, conic);
    assert.strictEqual(backToTargets.layers[1]?.fillEnabled, false);
    assert.strictEqual(backToTargets.layers[1]?.radius, 8);
    assert.deepEqual(backToTargets.layers[2]?.fill, conic);
    assert.strictEqual(backToTargets.layers[2]?.fillEnabled, false);
    assert.strictEqual(backToTargets.layers[4]?.fill, "#ffffff");

    const badStyle =
      "Draftroom styles v1\n" +
      JSON.stringify({
        kind: "Rectangle",
        fill: { kind: "linear", angle: 0, stops: [{ position: 0, color: "#112233", opacity: 1 }] },
        opacity: 1,
        radius: 0,
      });

    yield* expectSchemaFailure(pasteStyles(doc, new Set([rect.id]), badStyle));
  }),
);

it.effect("preserves gradients during solid fill/stroke swaps without losing data", () =>
  Effect.gen(function* () {
    const visibleGradient = make("grad-visible", "Rectangle", {
      fill: linear,
      border: { color: "#112233", width: 2, enabled: true },
    });

    const hiddenGradient = make("grad-hidden", "Frame", {
      fill: radialEllipse,
      fillEnabled: false,
      border: { color: "#00aa88", width: 3, enabled: true },
    });

    const gradientText = make("grad-text", "Text", {
      fill: conic,
      textStroke: { color: "#f0e0d0", width: 2, enabled: true },
    });

    const solid = make("solid", "Ellipse", {
      fill: "#111111",
      border: { color: "#eeeeee", width: 2, enabled: true },
    });

    const start = sheetOf([visibleGradient, hiddenGradient, gradientText, solid]);
    const selection = new Set(start.layers.map((layer) => layer.id));
    const edits = swapPaints(editableRoots(start.layers, selection));

    assert.deepEqual([...edits.keys()], [solid.id]);

    const after = yield* commit(start, { kind: "change", edits });
    const byId = new Map(after.layers.map((layer) => [layer.id, layer]));

    assert.deepEqual(byId.get(visibleGradient.id), visibleGradient);
    assert.deepEqual(byId.get(hiddenGradient.id), hiddenGradient);
    assert.deepEqual(byId.get(gradientText.id), gradientText);
    assert.strictEqual(byId.get(solid.id)?.fill, "#eeeeee");
    assert.deepEqual(byId.get(solid.id)?.border, {
      color: "#111111",
      width: 2,
      enabled: true,
    });
  }),
);

it.effect(
  "replaces visible and hidden gradients on solid fill edits while keeping stroke edits solid",
  () =>
    Effect.gen(function* () {
      const visibleGrad = make("visible", "Rectangle", {
        fill: linear,
        border: { color: "#223344", width: 2, enabled: true },
      });

      const hiddenGrad = make("hidden-paint", "Frame", {
        fill: radialCircle,
        fillEnabled: false,
      });

      const textGrad = make("text", "Text", {
        fill: conic,
        fillEnabled: false,
        textStroke: { color: "#102030", width: 3, enabled: false },
      });

      const lockedGrad = make("locked", "Ellipse", { fill: radialEllipse, locked: true });
      const hiddenLayerGrad = make("hidden-layer", "Rectangle", { fill: linear, hidden: true });

      const start = sheetOf([visibleGrad, hiddenGrad, textGrad, lockedGrad, hiddenLayerGrad]);

      const strokeEdits = paintEdits(start.layers, "stroke", "#aa5500");
      assert.deepEqual([...strokeEdits.keys()], [visibleGrad.id, hiddenGrad.id, textGrad.id]);

      const afterStroke = yield* commit(start, { kind: "change", edits: strokeEdits });
      const byIdStroke = new Map(afterStroke.layers.map((layer) => [layer.id, layer]));

      assert.deepEqual(byIdStroke.get(visibleGrad.id)?.fill, linear);
      assert.deepEqual(byIdStroke.get(visibleGrad.id)?.border, { color: "#aa5500", width: 2 });
      assert.deepEqual(byIdStroke.get(hiddenGrad.id)?.fill, radialCircle);
      assert.strictEqual(byIdStroke.get(hiddenGrad.id)?.fillEnabled, false);
      assert.deepEqual(byIdStroke.get(hiddenGrad.id)?.border, { color: "#aa5500", width: 1 });
      assert.deepEqual(byIdStroke.get(textGrad.id)?.fill, conic);
      assert.strictEqual(byIdStroke.get(textGrad.id)?.fillEnabled, false);
      assert.deepEqual(byIdStroke.get(textGrad.id)?.textStroke, { color: "#aa5500", width: 3 });

      const fillEdits = paintEdits(afterStroke.layers, "fill", "#12ab34");
      assert.deepEqual([...fillEdits.keys()], [visibleGrad.id, hiddenGrad.id, textGrad.id]);

      const afterFill = yield* commit(afterStroke, { kind: "change", edits: fillEdits });
      const byIdFill = new Map(afterFill.layers.map((layer) => [layer.id, layer]));

      assert.strictEqual(byIdFill.get(visibleGrad.id)?.fill, "#12ab34");
      assert.strictEqual(byIdFill.get(visibleGrad.id)?.fillEnabled, true);
      assert.strictEqual(byIdFill.get(hiddenGrad.id)?.fill, "#12ab34");
      assert.strictEqual(byIdFill.get(hiddenGrad.id)?.fillEnabled, true);
      assert.strictEqual(byIdFill.get(textGrad.id)?.fill, "#12ab34");
      assert.strictEqual(byIdFill.get(textGrad.id)?.fillEnabled, true);
      assert.deepEqual(byIdFill.get(lockedGrad.id)?.fill, radialEllipse);
      assert.deepEqual(byIdFill.get(hiddenLayerGrad.id)?.fill, linear);
    }),
);
