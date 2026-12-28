import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  addBackdropFill,
  blendModes,
  changeComponent,
  ColorTokenId,
  commit,
  decodeLayers,
  encodeLayers,
  encodeStyles,
  fillBlendModes,
  FillPaint,
  fromSheet,
  layerClipboardMarker,
  LayerId,
  layerStyle,
  newLayer,
  orderedFills,
  parseBackgroundBlendMode,
  pasteStyles,
  readDesign,
  reconcileFillNames,
  savedStyles,
  stackStyle,
  stackSurface,
  writeDesign,
  type DesignFile,
  type ImageFill,
  type Layer,
  type ShaderSurface,
  type Sheet,
} from "./index.ts";

const box = { x: 0, y: 0, width: 80, height: 48 };

const plain = newLayer(LayerId.make("plain"), "Rectangle", box);

const label = newLayer(LayerId.make("label"), "Text", box);

const group = { ...newLayer(LayerId.make("group"), "Frame", box), group: true as const };

const sheet: Sheet = { version: 1, name: "Banner", layers: [plain, label, group] };

const stops = [
  { position: 0, color: "#ffffff", opacity: 0.8 },
  { position: 100, color: "#101828", opacity: 0 },
];

const gradient = { kind: "linear" as const, angle: 135, stops };

const stack = {
  above: [
    FillPaint.make({ fill: gradient, fillEnabled: true, fillOpacity: 0.45 }),
    FillPaint.make({ fill: "#f59e0b", fillEnabled: false, fillOpacity: 0.7 }),
  ],
  below: [FillPaint.make({ fill: "#0f172a", fillEnabled: true, fillOpacity: 0.9 })],
};

it.effect("keeps stacked fills across documents, clipboard, styles and old single fills", () =>
  Effect.gen(function* () {
    const brand = { id: ColorTokenId.make("brand"), name: "Brand", value: "#2a6df4" };
    const card = newLayer(LayerId.make("card"), "Rectangle", box);
    const stacked = { ...card, fill: brand.value, fillToken: brand.id, fillStack: stack };
    const migrated = yield* readDesign(JSON.stringify(sheet));
    assert.deepEqual(migrated, fromSheet(sheet));
    assert.isFalse("fillStack" in (migrated.pages[0].layers[0] ?? {}));
    const page = { ...migrated.pages[0], layers: [stacked, plain, label] };
    const design: DesignFile = { ...migrated, colorTokens: [brand], pages: [page] };
    assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
    assert.deepEqual(yield* decodeLayers(yield* encodeLayers([stacked, plain])), [stacked, plain]);
    const targets = new Set([label.id, group.id]);
    const styled = yield* pasteStyles(sheet, targets, yield* encodeStyles(stacked));
    assert.deepEqual(styled.layers[1], { ...label, fill: brand.value, fillStack: stack });
    assert.deepEqual(styled.layers[2], group);
    const cleared = yield* pasteStyles(styled, new Set([label.id]), yield* encodeStyles(plain));
    assert.deepEqual(cleared.layers[1], { ...label, fill: plain.fill });
    assert.isFalse("fillStack" in (cleared.layers[1] ?? {}));
  }),
);

it.effect("rejects missing or invalid stack fields and keeps the fill stack of a group", () =>
  Effect.gen(function* () {
    for (const fillStack of [
      { below: [] },
      { above: [] },
      { above: [{ fill: "#112233", fillOpacity: 1 }], below: [] },
      { above: [{ fill: "#112233", fillEnabled: true }], below: [] },
      { above: [], below: [{ fillEnabled: true, fillOpacity: 1 }] },
      { above: [{ fill: "#123", fillEnabled: true, fillOpacity: 1 }], below: [] },
      { above: [{ fill: "#112233", fillEnabled: true, fillOpacity: 1.5 }], below: [] },
      { above: [{ fill: "#112233", fillEnabled: "yes", fillOpacity: 1 }], below: [] },
      { above: [], below: [], extra: true },
    ]) {
      const layers = [{ ...plain, fillStack }];
      const clip = layerClipboardMarker + "1\n" + JSON.stringify(layers);
      const style = { kind: "Rectangle", fill: "#112233", opacity: 1, radius: 0, fillStack };
      const styleClip = "Draftroom styles v1\n" + JSON.stringify(style);
      assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify({ ...sheet, layers }))));
      assert.isTrue(yield* Effect.isFailure(decodeLayers(clip)));
      assert.isTrue(yield* Effect.isFailure(pasteStyles(sheet, new Set([label.id]), styleClip)));
    }

    for (const fillStack of [{ above: [], below: [] }, stack]) {
      const layers = [{ ...group, fillStack }];
      const clip = layerClipboardMarker + "1\n" + JSON.stringify(layers);
      const edits = new Map([[group.id, { fillStack }]]);
      const file = yield* readDesign(JSON.stringify({ ...sheet, layers }));
      assert.deepEqual(file.pages[0].layers, layers);
      assert.deepEqual(yield* decodeLayers(clip), layers);
      const edited = yield* commit(sheet, { kind: "change", edits });
      assert.deepEqual(edited.layers[2]?.fillStack, fillStack);
    }
  }),
);

const stubShader: ShaderSurface = () => ({
  backgroundImage: "none",
  backgroundSize: "auto",
  backgroundOrigin: "border-box",
});

it.effect(
  "round-trips per-fill blend modes, ignores bottom mode, and normalizes normal on commit",
  () =>
    Effect.gen(function* () {
      assert.deepEqual(blendModes, [
        "normal",
        "darken",
        "multiply",
        "color-burn",
        "lighten",
        "screen",
        "plus-lighter",
        "color-dodge",
        "overlay",
        "soft-light",
        "hard-light",
        "difference",
        "exclusion",
        "hue",
        "saturation",
        "color",
        "luminosity",
      ]);

      const legacy = yield* readDesign(JSON.stringify(sheet));
      assert.isFalse("fillBlendMode" in (legacy.pages[0].layers[0] ?? {}));

      const blendedStack = {
        above: [
          FillPaint.make({
            fill: "#ff8080",
            fillEnabled: true,
            fillOpacity: 1,
            fillBlendMode: "multiply",
          }),
          FillPaint.make({
            fill: "#00aa66",
            fillEnabled: false,
            fillOpacity: 0.7,
            fillBlendMode: "screen",
          }),
        ],
        below: [
          FillPaint.make({
            fill: "#80c0ff",
            fillEnabled: true,
            fillOpacity: 1,
            fillBlendMode: "difference",
          }),
        ],
      };

      const card = {
        ...newLayer(LayerId.make("blended"), "Rectangle", box),
        fill: "#224466",
        fillBlendMode: "overlay" as const,
        fillStack: blendedStack,
      };

      const doc: DesignFile = {
        ...fromSheet(sheet),
        pages: [{ ...fromSheet(sheet).pages[0], layers: [card, label] }],
      };

      assert.deepEqual(yield* readDesign(yield* writeDesign(doc)), doc);
      assert.deepEqual(yield* decodeLayers(yield* encodeLayers([card])), [card]);

      // Visible fills are: #ff8080 (multiply), #224466 (overlay), #80c0ff (stored difference -> bottom = normal).
      const style = stackStyle(card, stubShader);
      assert.strictEqual(
        "backgroundBlendMode" in style ? style.backgroundBlendMode : undefined,
        "multiply, overlay, normal",
      );

      const layerStyles = layerStyle(card, undefined, stubShader);
      assert.strictEqual(
        "backgroundBlendMode" in layerStyles ? layerStyles.backgroundBlendMode : undefined,
        "multiply, overlay, normal",
      );

      const saved = savedStyles(card, undefined, undefined, {
        shader: stubShader,
        fontFamily: () => "sans-serif",
      });

      assert.strictEqual(saved.get("background-blend-mode"), "multiply, overlay, normal");

      // When only the bottom fill stores a blend mode, no background-blend-mode is emitted.
      const bottomOnly = stackSurface(
        [
          { fill: "#ff8080", fillEnabled: true, fillOpacity: 1 },
          { fill: "#80c0ff", fillEnabled: true, fillOpacity: 1, fillBlendMode: "multiply" },
        ],
        stubShader,
      );

      assert.isFalse("backgroundBlendMode" in bottomOnly);

      // Style transfer carries fillBlendMode and fillStack modes, and clears them on plain paste.
      const pasted = yield* pasteStyles(
        { version: 1, name: "Banner", layers: [label] },
        new Set([label.id]),
        yield* encodeStyles(card),
      );

      assert.strictEqual(pasted.layers[0]?.fillBlendMode, "overlay");
      assert.deepEqual(pasted.layers[0]?.fillStack, blendedStack);
      const textStyle = stackStyle(pasted.layers[0] ?? label, stubShader);
      assert.strictEqual(
        "backgroundBlendMode" in textStyle ? textStyle.backgroundBlendMode : undefined,
        "multiply, overlay, normal",
      );
      assert.strictEqual(
        "backgroundClip" in textStyle ? textStyle.backgroundClip : undefined,
        "text",
      );

      const cleared = yield* pasteStyles(pasted, new Set([label.id]), yield* encodeStyles(plain));
      assert.isFalse("fillBlendMode" in (cleared.layers[0] ?? {}));

      // Setting fillBlendMode to normal through commit strips the optional field cleanly.
      const committed = yield* commit(
        { version: 1, name: "Banner", layers: [card] },
        { kind: "change", edits: new Map([[card.id, { fillBlendMode: "normal" }]]) },
      );

      assert.isFalse("fillBlendMode" in (committed.layers[0] ?? {}));

      // Reject invalid fillBlendMode values. A group keeps its own.
      assert.isTrue(
        yield* Effect.isFailure(
          readDesign(JSON.stringify({ ...sheet, layers: [{ ...plain, fillBlendMode: "bogus" }] })),
        ),
      );

      const blended = yield* readDesign(
        JSON.stringify({ ...sheet, layers: [{ ...group, fillBlendMode: "multiply" }] }),
      );

      assert.strictEqual(blended.pages[0].layers[0]?.fillBlendMode, "multiply");

      // Component overrides preserve and propagate fillBlendMode.
      const mainFrame = newLayer(LayerId.make("comp"), "Frame", box);

      const compSheet: DesignFile = fromSheet({
        version: 1,
        name: "Comp",
        layers: [mainFrame, { ...card, parent: mainFrame.id }],
      });

      const promoted = yield* changeComponent(compSheet, { kind: "promote", id: mainFrame.id });

      const withInstance = yield* changeComponent(promoted, {
        kind: "instantiate",
        id: LayerId.make("inst"),
        source: mainFrame.id,
        parent: null,
        x: 120,
        y: 0,
      });

      const instanceChild = withInstance.pages[0].layers.find(
        (item) => item.sourceNodeId === card.id,
      );

      assert.strictEqual(instanceChild?.fillBlendMode, "overlay");
      assert.deepEqual(instanceChild?.fillStack, blendedStack);
    }),
);

it("leaves Plus Lighter out of the CSS of a single fill so that other fills keep their modes", () => {
  const rows = [
    { fill: "#112233", fillEnabled: true, fillOpacity: 1, fillBlendMode: "plus-lighter" },
    { fill: "#ff8080", fillEnabled: true, fillOpacity: 1, fillBlendMode: "multiply" },
    { fill: "#80c0ff", fillEnabled: true, fillOpacity: 1 },
  ] as const;

  const mixed = stackSurface(rows, stubShader);
  assert.strictEqual(
    "backgroundBlendMode" in mixed ? mixed.backgroundBlendMode : undefined,
    "normal, multiply, normal",
  );
  assert.isFalse(
    "backgroundBlendMode" in stackSurface([rows[0], rows[2]], stubShader),
    "a list of only normal modes",
  );
  assert.isUndefined(parseBackgroundBlendMode("plus-lighter, multiply"));
  assert.isFalse(fillBlendModes.includes("plus-lighter"));
});

const multiplied = (fill: string, fillEnabled = true): FillPaint => ({
  fill,
  fillEnabled,
  fillOpacity: 1,
  fillBlendMode: "multiply",
});

it("puts a backdrop behind all fills without waking the mode of the lowest visible one", () => {
  const backdrop: ImageFill = {
    kind: "image",
    src: "data:image/png;base64,AAAA",
    width: 8,
    height: 8,
    fit: "fill",
  };

  const modes = (layer: Layer) =>
    orderedFills(addBackdropFill(layer, backdrop)).map((row) => row.fillBlendMode);

  const single: Layer = { ...plain, fillBlendMode: "multiply" };
  assert.deepEqual(modes(single), [undefined, undefined]);

  const stacked: Layer = {
    ...single,
    fillStack: { above: [multiplied("#112233")], below: [multiplied("#445566")] },
  };

  assert.deepEqual(modes(stacked), ["multiply", "multiply", undefined, undefined]);

  // The lowest fill is hidden, so the primary fill is the one without anything behind it.
  const hiddenBottom: Layer = {
    ...single,
    fillStack: { above: [multiplied("#112233")], below: [multiplied("#445566", false)] },
  };

  assert.deepEqual(modes(hiddenBottom), ["multiply", undefined, "multiply", undefined]);
  assert.deepEqual(orderedFills(addBackdropFill(stacked, backdrop)).at(-1), {
    fill: backdrop,
    fillEnabled: true,
    fillOpacity: 1,
  });
});

it("reconciles local fill names with the same matching rules as shared rooms", () => {
  let seq = 0;

  const nextId = () => {
    seq += 1;

    return "f-" + String(seq);
  };

  const base: Layer = {
    ...plain,
    fill: "#00aa00",
    fillStack: {
      above: [{ fill: "#ff0000", fillEnabled: true, fillOpacity: 1 }],
      below: [{ fill: "#0000ff", fillEnabled: true, fillOpacity: 1 }],
    },
  };

  const start = reconcileFillNames(undefined, base, nextId);
  assert.equal(start.primary, "base");
  assert.deepEqual(
    start.rows.map((row) => row.id),
    ["f-1", "base", "f-2"],
  );

  // Reordering keeps each paint's name.
  const reordered: Layer = {
    ...base,
    fillStack: {
      above: [],
      below: [
        { fill: "#0000ff", fillEnabled: true, fillOpacity: 1 },
        { fill: "#ff0000", fillEnabled: true, fillOpacity: 1 },
      ],
    },
  };

  const moved = reconcileFillNames(start, reordered, nextId);
  assert.equal(moved.primary, "base");
  assert.deepEqual(
    moved.rows.map((row) => row.id),
    ["base", "f-2", "f-1"],
  );

  // Removing the primary promotes the fill directly below it and keeps its name.
  const withoutPrimary: Layer = {
    ...base,
    fill: "#0000ff",
    fillStack: {
      above: [],
      below: [{ fill: "#ff0000", fillEnabled: true, fillOpacity: 1 }],
    },
  };

  const promoted = reconcileFillNames(moved, withoutPrimary, nextId);
  assert.equal(promoted.primary, "f-2");
  assert.deepEqual(
    promoted.rows.map((row) => row.id),
    ["f-2", "f-1"],
  );
});
