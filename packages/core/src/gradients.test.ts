import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  changePage,
  commit,
  copyLayers,
  cropStops,
  decodeLayers,
  editableRoots,
  encodeLayers,
  encodeStyles,
  flattenGradientStops,
  fromSheet,
  gradientCss,
  hintFactor,
  layerClipboardMarker,
  LayerId,
  newLayer,
  PageId,
  paintEdits,
  parseCssColor,
  parseGradientCss,
  pasteStyles,
  readDesign,
  readSheet,
  sampleGradientAt,
  swapPaints,
  withSheet,
  writeDesign,
  writeSheet,
  type Gradient,
  type Layer,
  type Sheet,
} from "./index.ts";
import { srgbChannelsOf } from "./color.ts";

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
        { ...linear, stops: [{ ...first, position: -1_000_001 }, last] },
        { ...linear, stops: [first, { ...last, position: 1_000_001 }] },
        { ...linear, stops: [{ ...first, position: Number.NaN }, last] },
        { ...linear, stops: [{ ...first, color: "#fff" }, last] },
        { ...linear, stops: [{ ...first, color: "red" }, last] },
        { ...linear, stops: [{ ...first, opacity: -0.01 }, last] },
        { ...linear, stops: [{ ...first, opacity: 1.01 }, last] },
        { ...linear, stops: [{ ...first, opacity: Infinity }, last] },
        { ...radialCircle, x: -1_000_001 },
        { ...radialCircle, x: 1_000_001 },
        { ...radialCircle, y: Number.NaN },
        { ...radialEllipse, y: Infinity },
        { ...conic, angle: Number.NaN },
        { ...conic, x: -1_000_001 },
        { ...conic, y: 1_000_001 },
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

it.effect(
  "round-trips mix, hints, and explicit radial radii and rejects invalid combinations",
  () =>
    Effect.gen(function* () {
      const oklabLinear: Gradient = {
        kind: "linear",
        angle: 180,
        mix: "oklab",
        stops: [
          { position: 0, color: "#112233", opacity: 1, hint: 28.91 },
          { position: 100, color: "#ffd680", opacity: 0.75 },
        ],
      };

      const sizedRadial: Gradient = {
        kind: "radial",
        radius: { x: 33.335, y: 50 },
        x: 50,
        y: 18.75,
        mix: "oklch",
        stops: [
          { position: 0, color: "color(display-p3 1 0.2 0.1)", opacity: 1, hint: 0 },
          { position: 50, color: "oklch(0.7 0.2 150)", opacity: 0.5, hint: 50 },
          { position: 50, color: "#00aa88", opacity: 0.5, hint: 100 },
          { position: 100, color: "#112233", opacity: 0 },
        ],
      };

      const zeroWidthRadial: Gradient = {
        kind: "radial",
        radius: { x: 0, y: 120 },
        x: 50,
        y: 50,
        stops: [
          { position: 0, color: "#ff0000", opacity: 1 },
          { position: 100, color: "#0000ff", opacity: 1 },
        ],
      };

      const oklabConic: Gradient = {
        kind: "conic",
        angle: 180,
        x: 40,
        y: 60,
        mix: "oklab",
        stops: [
          { position: 0, color: "#ff0000", opacity: 1, hint: 15 },
          { position: 100, color: "#0000ff", opacity: 1 },
        ],
      };

      const original = sheetOf([
        make("lin", "Rectangle", { fill: oklabLinear }),
        make("rad", "Rectangle", { fill: sizedRadial }),
        make("zero", "Ellipse", { fill: zeroWidthRadial }),
        make("con", "Frame", { fill: oklabConic }),
      ]);

      assert.deepEqual(yield* readSheet(yield* writeSheet(original)), original);
      const design = fromSheet(original);
      assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
      assert.deepEqual(yield* decodeLayers(yield* encodeLayers(original.layers)), original.layers);

      const rect = make("rect", "Rectangle");
      const first = { position: 0, color: "#112233", opacity: 1 };
      const mid = { position: 50, color: "#8899aa", opacity: 1 };
      const last = { position: 100, color: "#445566", opacity: 1 };

      const invalidPayloads = [
        { ...oklabLinear, mix: "srgb" },
        { ...oklabLinear, mix: "lab" },
        { ...oklabLinear, stops: [first, { ...last, hint: 100 }] },
        { ...oklabLinear, stops: [{ ...first, position: 20, hint: 19.9 }, last] },
        { ...oklabLinear, stops: [{ ...first, hint: 50.1 }, mid, last] },
        { ...oklabLinear, stops: [{ ...first, hint: -1 }, last] },
        { ...oklabLinear, stops: [{ ...first, hint: Number.NaN }, last] },
        {
          kind: "radial",
          contour: "circle",
          radius: { x: 50, y: 50 },
          x: 50,
          y: 50,
          stops: [first, last],
        },
        { kind: "radial", x: 50, y: 50, stops: [first, last] },
        { kind: "radial", radius: { x: -1, y: 50 }, x: 50, y: 50, stops: [first, last] },
        { kind: "radial", radius: { x: 50, y: Infinity }, x: 50, y: 50, stops: [first, last] },
      ];

      for (const bad of invalidPayloads) {
        const layers = [{ ...rect, fill: bad }];
        yield* expectSchemaFailure(readDesign(JSON.stringify({ version: 1, name: "Bad", layers })));
        yield* expectSchemaFailure(
          decodeLayers(layerClipboardMarker + "1\n" + JSON.stringify(layers)),
        );
      }
    }),
);

it("formats and parses gradient CSS with mixing, hints, and percent or pixel radial sizes", () => {
  const linearWithHint: Gradient = {
    kind: "linear",
    angle: 180,
    mix: "oklab",
    stops: [
      { position: 0, color: "#112233", opacity: 1, hint: 28.91 },
      { position: 100, color: "#445566", opacity: 1 },
    ],
  };

  const linearExactMiddle: Gradient = {
    kind: "linear",
    angle: 90,
    mix: "oklch",
    stops: [
      { position: 0, color: "#112233", opacity: 1, hint: 50 },
      { position: 100, color: "#445566", opacity: 1 },
    ],
  };

  assert.strictEqual(
    gradientCss(linearWithHint),
    "linear-gradient(180deg in oklab, #112233 0%, 28.91%, #445566 100%)",
  );
  assert.strictEqual(
    gradientCss(linearExactMiddle),
    "linear-gradient(90deg in oklch, #112233 0%, #445566 100%)",
  );
  assert.deepEqual(parseGradientCss(gradientCss(linearWithHint), parseCssColor), linearWithHint);
  assert.deepEqual(
    parseGradientCss("linear-gradient(in oklab, #112233 0%, 28.91%, #445566 100%)", parseCssColor),
    linearWithHint,
  );
  assert.deepEqual(
    parseGradientCss(
      "linear-gradient(in oklch shorter hue 90deg, #112233 0%, 50%, #445566 100%)",
      parseCssColor,
    ),
    {
      kind: "linear",
      angle: 90,
      mix: "oklch",
      stops: [
        { position: 0, color: "#112233", opacity: 1 },
        { position: 100, color: "#445566", opacity: 1 },
      ],
    },
  );

  const radialSized: Gradient = {
    kind: "radial",
    radius: { x: 33.335, y: 50 },
    x: 50,
    y: 18.75,
    mix: "oklab",
    stops: [
      { position: 0, color: "#ff0000", opacity: 1, hint: 20 },
      { position: 100, color: "#0000ff", opacity: 1 },
    ],
  };

  assert.strictEqual(
    gradientCss(radialSized),
    "radial-gradient(33.335% 50% at 50% 18.75% in oklab, #ff0000 0%, 20%, #0000ff 100%)",
  );
  assert.deepEqual(parseGradientCss(gradientCss(radialSized), parseCssColor), radialSized);

  // Explicit radial sizes in px convert using the box size.
  const fromPx = parseGradientCss(
    "radial-gradient(40px 40px at 60px 20px in oklab, #ff0000 0%, #0000ff 100%)",
    parseCssColor,
    { width: 120, height: 80 },
  );

  assert.isDefined(fromPx);
  assert.strictEqual(fromPx.kind, "radial");
  assert.isTrue(fromPx.kind === "radial" && "radius" in fromPx);

  if (fromPx.kind === "radial" && "radius" in fromPx) {
    assert.isTrue(Math.abs(fromPx.radius.x - (40 / 120) * 100) < 1e-6);
    assert.strictEqual(fromPx.radius.y, 50);
    assert.strictEqual(fromPx.x, 50);
    assert.strictEqual(fromPx.y, 25);
    assert.strictEqual(fromPx.mix, "oklab");
  }

  // Single circle px radius also converts using the box size.
  const circlePx = parseGradientCss(
    "radial-gradient(circle 40px in oklch, #ff0000, #0000ff)",
    parseCssColor,
    { width: 120, height: 80 },
  );

  assert.isTrue(circlePx?.kind === "radial" && "radius" in circlePx);

  if (circlePx?.kind === "radial" && "radius" in circlePx) {
    assert.isTrue(Math.abs(circlePx.radius.x - (40 / 120) * 100) < 1e-6);
    assert.strictEqual(circlePx.radius.y, 50);
  }

  // Zero radius works even without box dimensions.
  assert.deepEqual(parseGradientCss("radial-gradient(0% 50%, #ff0000, #0000ff)", parseCssColor), {
    kind: "radial",
    radius: { x: 0, y: 50 },
    x: 50,
    y: 50,
    stops: [
      { position: 0, color: "#ff0000", opacity: 1 },
      { position: 100, color: "#0000ff", opacity: 1 },
    ],
  });

  // Conic with mix and hint round-trips cleanly.
  const conicHint: Gradient = {
    kind: "conic",
    angle: 180,
    x: 50,
    y: 50,
    mix: "oklab",
    stops: [
      { position: 0, color: "#ff0000", opacity: 1, hint: 25 },
      { position: 100, color: "#0000ff", opacity: 1 },
    ],
  };

  assert.deepEqual(parseGradientCss(gradientCss(conicHint), parseCssColor), conicHint);

  // Unsupported mixing methods, invalid hints, and missing box sizes for px fail cleanly.
  const rejected = [
    "linear-gradient(in lab, #ff0000, #0000ff)",
    "linear-gradient(in lch, #ff0000, #0000ff)",
    "linear-gradient(in hsl, #ff0000, #0000ff)",
    "linear-gradient(in hwb, #ff0000, #0000ff)",
    "linear-gradient(in srgb-linear, #ff0000, #0000ff)",
    "linear-gradient(in display-p3, #ff0000, #0000ff)",
    "linear-gradient(in oklch longer hue, #ff0000, #0000ff)",
    "linear-gradient(in oklch increasing hue, #ff0000, #0000ff)",
    "linear-gradient(in oklch decreasing hue, #ff0000, #0000ff)",
    "linear-gradient(in oklab in oklch, #ff0000, #0000ff)",
    "linear-gradient(25%, #ff0000, #0000ff)",
    "linear-gradient(#ff0000, #0000ff, 75%)",
    "linear-gradient(#ff0000, 25%, 50%, #0000ff)",
    "linear-gradient(#ff0000 30%, 20%, #0000ff 80%)",
    "radial-gradient(40px 40px, #ff0000, #0000ff)",
    "radial-gradient(50%, #ff0000, #0000ff)",
    "radial-gradient(circle 50% 50%, #ff0000, #0000ff)",
    "radial-gradient(closest-side, #ff0000, #0000ff)",
  ];

  for (const css of rejected) {
    assert.isUndefined(parseGradientCss(css, parseCssColor), css);
  }
});

it("keeps stops outside the box, and cuts them only where a format cannot", () => {
  const turned: Gradient = {
    kind: "linear",
    angle: 90,
    mix: "oklab",
    stops: [
      { position: -25, color: "#dddddd", opacity: 1, hint: 60 },
      { position: 125, color: "#a4a4a4", opacity: 1 },
    ],
  };

  const css = "linear-gradient(90deg in oklab, #dddddd -25%, 60%, #a4a4a4 125%)";
  assert.strictEqual(gradientCss(turned), css);
  assert.deepEqual(parseGradientCss(css, parseCssColor), turned);

  const outside = parseGradientCss(
    "radial-gradient(12.5% 8.335% at 50% -50%, #ff0000 1e-7%, #0000ff)",
    parseCssColor,
  );

  assert.strictEqual(outside?.kind === "radial" ? outside.y : undefined, -50);
  assert.strictEqual(outside?.stops[0]?.position, 1e-7);
  assert.isUndefined(
    parseGradientCss("linear-gradient(#ff0000 -2000000%, #0000ff)", parseCssColor),
  );

  const cut = cropStops([
    { position: -100, color: "#000000", opacity: 0 },
    { position: 100, color: "#ffffff", opacity: 1 },
    { position: 300, color: "#000000", opacity: 1 },
  ]);

  assert.deepEqual(cut, [
    { position: 0, color: "#808080", opacity: 0.5 },
    { position: 100, color: "#ffffff", opacity: 1 },
    { position: 100, color: "#ffffff", opacity: 1 },
  ]);

  const beyond = [
    { position: 120, color: "#ff0000", opacity: 1 },
    { position: 160, color: "#0000ff", opacity: 1 },
  ];

  assert.deepEqual(cropStops(beyond), [{ position: 0, color: "#ff0000", opacity: 1 }]);
});

it("reads the mixing space that a browser leaves out for wide colors", () => {
  const p3 = "color(display-p3 1 0.1 0.2)";
  const plain = parseGradientCss("linear-gradient(" + p3 + ", #0000ff)", parseCssColor);
  assert.strictEqual(plain?.mix, "oklab");
  assert.isUndefined(
    parseGradientCss("linear-gradient(in srgb, " + p3 + ", #0000ff)", parseCssColor),
  );
  const legacy = parseGradientCss("linear-gradient(in srgb, #ff0000, #0000ff)", parseCssColor);
  assert.isDefined(legacy);
  assert.isUndefined(legacy.mix);
});

/** What a renderer shows, as color times alpha. SVG blends color apart from alpha, CSS with it. */
function evalSvgStopsAt(
  svgStops: ReturnType<typeof flattenGradientStops>,
  position: number,
  weighted: boolean,
): readonly [number, number, number, number] {
  for (let i = 0; i < svgStops.length - 1; i++) {
    const a = svgStops[i];
    const b = svgStops[i + 1];

    if (a === undefined || b === undefined) continue;

    if (position < a.position) continue;

    if (position === a.position && b.position === a.position) continue;

    if (position <= b.position) {
      const span = b.position - a.position;
      const t = span <= 0 ? 1 : (position - a.position) / span;
      const [r0, g0, b0] = srgbChannelsOf(a.color);
      const [r1, g1, b1] = srgbChannelsOf(b.color);
      const alpha = a.opacity + (b.opacity - a.opacity) * t;

      if (!weighted)
        return [
          (r0 * (1 - t) + r1 * t) * alpha,
          (g0 * (1 - t) + g1 * t) * alpha,
          (b0 * (1 - t) + b1 * t) * alpha,
          alpha,
        ];

      return [
        r0 * a.opacity * (1 - t) + r1 * b.opacity * t,
        g0 * a.opacity * (1 - t) + g1 * b.opacity * t,
        b0 * a.opacity * (1 - t) + b1 * b.opacity * t,
        alpha,
      ];
    }
  }

  const last = svgStops.at(-1);
  const [r, g, b] = srgbChannelsOf(last?.color ?? "#000000");
  const alpha = last?.opacity ?? 1;

  return [r * alpha, g * alpha, b * alpha, alpha];
}

it("samples SVG stops within 2/255 per channel for OKLAB, OKLCH, hints, alpha, and wide gamut", () => {
  // Legacy sRGB without hints produces no extra stops.
  const plain = flattenGradientStops([
    { position: 0, color: "#ea6d51", opacity: 1 },
    { position: 100, color: "#f8cf72", opacity: 1 },
  ]);

  assert.strictEqual(plain.length, 2);
  assert.strictEqual(hintFactor(0.2891, 0.2891), 0.5);

  const cases: readonly {
    readonly name: string;
    readonly mix: Gradient["mix"];
    readonly stops: Gradient["stops"];
  }[] = [
    {
      name: "oklab red-to-blue",
      mix: "oklab",
      stops: [
        { position: 0, color: "#ff0000", opacity: 1 },
        { position: 100, color: "#0000ff", opacity: 1 },
      ],
    },
    {
      name: "oklch red-to-cyan with hint",
      mix: "oklch",
      stops: [
        { position: 0, color: "#ff2244", opacity: 1, hint: 28.91 },
        { position: 100, color: "#00d4ff", opacity: 1 },
      ],
    },
    {
      name: "steep hint near start",
      mix: "oklab",
      stops: [
        { position: 0, color: "#183644", opacity: 1, hint: 4 },
        { position: 100, color: "#ffd680", opacity: 1 },
      ],
    },
    {
      name: "hint equal to left stop and right stop",
      mix: "oklab",
      stops: [
        { position: 0, color: "#ff0000", opacity: 1, hint: 0 },
        { position: 50, color: "#00ff00", opacity: 1, hint: 100 },
        { position: 100, color: "#0000ff", opacity: 1 },
      ],
    },
    {
      name: "transparent stop premultiplication in oklab",
      mix: "oklab",
      stops: [
        { position: 0, color: "#ff0000", opacity: 1, hint: 30 },
        { position: 100, color: "#0000ff", opacity: 0 },
      ],
    },
    {
      name: "see-through sRGB stops",
      mix: undefined,
      stops: [
        { position: 0, color: "#ff0000", opacity: 1 },
        { position: 40, color: "#0000ff", opacity: 0 },
        { position: 100, color: "#00ff00", opacity: 0.6 },
      ],
    },
    {
      name: "see-through hue sweep",
      mix: "oklch",
      stops: [
        { position: 0, color: "#ff0000", opacity: 0 },
        { position: 100, color: "#0060ff", opacity: 1 },
      ],
    },
    {
      name: "wide colors without a stated space",
      mix: undefined,
      stops: [
        { position: 0, color: "color(display-p3 1 0.1 0.2)", opacity: 1 },
        { position: 50, color: "#22cc55", opacity: 1 },
        { position: 100, color: "#0000ff", opacity: 1 },
      ],
    },
    {
      name: "P3 and OKLCH stops with coincident hard edge",
      mix: "oklch",
      stops: [
        { position: 0, color: "color(display-p3 1 0.1 0.2)", opacity: 1, hint: 15 },
        { position: 40, color: "oklch(0.75 0.2 140)", opacity: 0.8 },
        { position: 40, color: "#112233", opacity: 1 },
        { position: 100, color: "oklch(0.6 0.15 280)", opacity: 0.4 },
      ],
    },
  ];

  for (const item of cases) {
    const svgStops = cropStops(flattenGradientStops(item.stops, item.mix));

    if (item.name !== "see-through sRGB stops")
      assert.isTrue(svgStops.length > item.stops.length, item.name);

    for (const weighted of [false, true])
      for (let step = 1; step < 500; step++) {
        const pos = (step / 500) * 100;

        // Skip exact step discontinuities where left and right limits differ.
        if (item.stops.some((s) => Math.abs(s.position - pos) < 0.05)) continue;
        const expected = sampleGradientAt(item.stops, pos, item.mix);
        const [er, eg, eb] = srgbChannelsOf(expected.color);
        const ea = expected.opacity;
        const expectedPremul = [er * ea, eg * ea, eb * ea, ea] as const;
        const actualPremul = evalSvgStopsAt(svgStops, pos, weighted);

        for (let channel = 0; channel < 4; channel++) {
          const diff =
            Math.abs((actualPremul[channel] ?? 0) - (expectedPremul[channel] ?? 0)) * 255;

          assert.isAtMost(
            diff,
            2,
            item.name +
              " at " +
              String(pos) +
              "% channel " +
              String(channel) +
              " diff=" +
              String(diff),
          );
        }
      }
  }
});
