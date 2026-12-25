import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  decodeLayers,
  defaultShaderFill,
  encodeLayers,
  encodeStyles,
  Fill,
  fromSheet,
  isShaderFill,
  LayerId,
  newLayer,
  pasteStyles,
  readDesign,
  ShaderFill,
  shaderKinds,
  writeDesign,
  type Sheet,
} from "./index.ts";

const meshFill = ShaderFill.make({
  kind: "mesh",
  colors: ["#6346ed", "#f472b6", "#38bdf8"],
  scale: 1.5,
  intensity: 0.8,
  seed: 42,
  speed: 0.75,
  paused: false,
});

const grainFill = ShaderFill.make({
  kind: "grain",
  colors: ["#1f2430", "#f4e8c1"],
  scale: 2,
  intensity: 0.55,
  seed: 7,
  speed: 1.25,
  paused: true,
});

const halftoneFill = ShaderFill.make({
  kind: "halftone",
  colors: ["#faf6ec", "#232136", "#ea580c", "#0ea5e9"],
  scale: 3.25,
  intensity: 0.9,
  seed: 1024,
  speed: 0,
  paused: true,
});

const box = { x: 0, y: 0, width: 120, height: 80 };

it.effect("validates mesh, grain, and halftone shader fills and defaults", () =>
  Effect.gen(function* () {
    const decodeShader = Schema.decodeUnknownEffect(ShaderFill);
    const decodeFill = Schema.decodeUnknownEffect(Fill);

    for (const kind of shaderKinds) {
      const created = defaultShaderFill(kind);
      assert.isTrue(isShaderFill(created));
      assert.deepEqual(yield* decodeShader(created), created);
      assert.deepEqual(yield* decodeFill(created), created);
    }

    assert.isFalse(isShaderFill("#6346ed"));
    assert.isFalse(
      isShaderFill({
        kind: "linear",
        angle: 90,
        stops: [
          { position: 0, color: "#111111", opacity: 1 },
          { position: 100, color: "#ffffff", opacity: 1 },
        ],
      }),
    );

    const custom = defaultShaderFill("mesh", ["#112233", "#445566", "#778899"]);
    assert.deepEqual(custom.colors, ["#112233", "#445566", "#778899"]);
  }),
);

it.effect(
  "rejects invalid shader kinds, colors, scale, intensity, seed, speed, and pause flags",
  () =>
    Effect.gen(function* () {
      const decodeShader = Schema.decodeUnknownEffect(ShaderFill);

      for (const invalid of [
        { kind: "plasma" },
        { colors: ["#112233"] },
        { colors: ["#112233", "#445566", "#778899", "#aabbcc", "#ddeeff"] },
        { colors: ["#112233", "red"] },
        { colors: ["#123", "#456789"] },
        { scale: 0 },
        { scale: -1 },
        { scale: 10.5 },
        { scale: Number.NaN },
        { intensity: -0.1 },
        { intensity: 1.01 },
        { seed: -1 },
        { seed: 1.5 },
        { seed: 1_000_000 },
        { speed: -0.1 },
        { speed: 2.1 },
        { paused: "yes" },
      ]) {
        assert.isTrue(yield* Effect.isFailure(decodeShader({ ...meshFill, ...invalid })));
      }
    }),
);

it.effect(
  "round-trips shader fills across design files, layer clipboards, and style transfers",
  () =>
    Effect.gen(function* () {
      const meshLayer = {
        ...newLayer(LayerId.make("mesh"), "Rectangle", box),
        fill: meshFill,
        fillOpacity: 0.85,
        radius: 20,
      };

      const stackedLayer = {
        ...newLayer(LayerId.make("stacked"), "Frame", box),
        fill: grainFill,
        fillStack: {
          above: [{ fill: halftoneFill, fillEnabled: true, fillOpacity: 0.4 }],
          below: [{ fill: "#111827", fillEnabled: true, fillOpacity: 1 }],
        },
      };

      const target = newLayer(LayerId.make("target"), "Rectangle", box);
      const textTarget = newLayer(LayerId.make("label"), "Text", box);

      const sheet: Sheet = {
        version: 1,
        name: "Shaders",
        layers: [meshLayer, stackedLayer, target, textTarget],
      };

      const design = fromSheet(sheet);
      assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
      assert.deepEqual(yield* decodeLayers(yield* encodeLayers(sheet.layers)), sheet.layers);

      const styled = yield* pasteStyles(
        sheet,
        new Set([target.id, textTarget.id]),
        yield* encodeStyles(meshLayer),
      );

      assert.deepEqual(styled.layers[2]?.fill, meshFill);
      assert.strictEqual(styled.layers[2]?.fillOpacity, 0.85);
      assert.strictEqual(styled.layers[2]?.radius, 20);
      assert.deepEqual(styled.layers[3]?.fill, meshFill);
      assert.strictEqual(styled.layers[3]?.fillOpacity, 0.85);
    }),
);

it.effect("keeps group constraints and backward compatibility with existing fill kinds", () =>
  Effect.gen(function* () {
    const group = {
      ...newLayer(LayerId.make("group"), "Frame", box),
      group: true as const,
      fill: meshFill,
    };

    const invalidGroupSheet = { version: 1, name: "Invalid", layers: [group] };
    assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify(invalidGroupSheet))));

    const legacy = {
      version: 1,
      name: "Legacy",
      layers: [
        newLayer(LayerId.make("solid"), "Rectangle", box),
        {
          ...newLayer(LayerId.make("grad"), "Rectangle", box),
          fill: {
            kind: "linear" as const,
            angle: 45,
            stops: [
              { position: 0, color: "#112233", opacity: 1 },
              { position: 100, color: "#445566", opacity: 1 },
            ],
          },
        },
      ],
    };

    const decoded = yield* readDesign(JSON.stringify(legacy));
    assert.strictEqual(decoded.pages[0].layers.length, 2);
  }),
);
