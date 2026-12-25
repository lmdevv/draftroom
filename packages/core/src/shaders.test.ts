import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  applyShaderPreset,
  decodeLayers,
  defaultShaderFill,
  encodeLayers,
  encodeStyles,
  Fill,
  fromSheet,
  isShaderFill,
  isShaderKind,
  LayerId,
  migrateLegacyShaderFill,
  newLayer,
  pasteStyles,
  patchShaderFill,
  readDesign,
  shaderDefinition,
  ShaderFill,
  shaderGroups,
  shaderKinds,
  shaderPrimaryColors,
  shaderRegistry,
  validShaderFill,
  writeDesign,
  type LegacyShaderFill,
  type Sheet,
} from "./index.ts";

const samplePng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const box = { x: 0, y: 0, width: 120, height: 80 };

it.effect("validates all 30 registry shaders, their defaults, and every preset", () =>
  Effect.gen(function* () {
    const decodeShader = Schema.decodeUnknownEffect(ShaderFill);
    const decodeFill = Schema.decodeUnknownEffect(Fill);

    assert.strictEqual(shaderRegistry.length, 30);
    assert.strictEqual(shaderKinds.length, 30);
    assert.deepEqual(
      shaderRegistry.map((entry) => entry.kind),
      [...shaderKinds],
    );

    const groups = new Set(shaderRegistry.map((entry) => entry.group));
    assert.deepEqual([...groups], [...shaderGroups]);

    const componentNames = new Set(shaderRegistry.map((entry) => entry.componentName));
    assert.strictEqual(componentNames.size, 30);

    for (const entry of shaderRegistry) {
      assert.isTrue(isShaderKind(entry.kind));
      assert.strictEqual(shaderDefinition(entry.kind), entry);
      assert.isTrue(entry.presets.length >= 2);

      const created = defaultShaderFill(entry.kind);
      assert.isTrue(isShaderFill(created));
      assert.isTrue(validShaderFill(created));
      assert.deepEqual(yield* decodeShader(created), created);
      assert.deepEqual(yield* decodeFill(created), created);

      for (const preset of entry.presets) {
        const applied = applyShaderPreset(created, preset.name);
        assert.isTrue(validShaderFill(applied));
        assert.deepEqual(yield* decodeShader(applied), applied);
      }
    }

    assert.isFalse(isShaderKind("mesh"));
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

    const custom = defaultShaderFill("mesh-gradient", {
      colors: ["#112233", "#445566", "#778899"],
    });

    assert.deepEqual(custom.colors, ["#112233", "#445566", "#778899"]);

    const filtered = defaultShaderFill("fluted-glass", { image: samplePng });
    assert.strictEqual(filtered.image, samplePng);
    assert.deepEqual(yield* decodeShader(filtered), filtered);

    const keptImage = applyShaderPreset(filtered, "Frosted Reeds");
    assert.strictEqual(keptImage.image, samplePng);
    assert.strictEqual(keptImage.params.shape, "linesIrregular");
  }),
);

it.effect("rejects invalid shader kinds, parameters, colors, images, and sizing fields", () =>
  Effect.gen(function* () {
    const decodeShader = Schema.decodeUnknownEffect(ShaderFill);
    const mesh = defaultShaderFill("mesh-gradient");
    const dithering = defaultShaderFill("dithering");
    const fluted = defaultShaderFill("fluted-glass");

    for (const invalid of [
      { ...mesh, kind: "plasma" },
      { ...mesh, colors: [] },
      { ...mesh, colors: Array.from({ length: 11 }, () => "#112233") },
      { ...mesh, colors: ["#112233", "red"] },
      { ...mesh, colors: ["#123", "#456789"] },
      { ...mesh, image: samplePng },
      { ...mesh, params: { ...mesh.params, distortion: 2 } },
      { ...mesh, params: { ...mesh.params, unknownKey: 1 } },
      { ...mesh, params: {} },
      { ...mesh, speed: -0.1 },
      { ...mesh, speed: 5 },
      { ...mesh, scale: 0 },
      { ...mesh, scale: 11 },
      { ...mesh, rotation: 500 },
      { ...mesh, offsetX: 3 },
      { ...mesh, paused: "yes" },
      { ...dithering, colors: ["#112233", "#445566"] },
      { ...dithering, params: { ...dithering.params, ["shape"]: "nonexistent" } },
      { ...dithering, params: { ...dithering.params, size: 0 } },
      { ...fluted, image: "https://example.com/image.png" },
      {
        ...defaultShaderFill("paper-texture"),
        params: { ...defaultShaderFill("paper-texture").params, crumpleCount: 3.5 },
      },
    ]) {
      assert.isTrue(yield* Effect.isFailure(decodeShader(invalid)));
    }
  }),
);

it("patches shader fills safely and rejects invalid patches", () => {
  const mesh = defaultShaderFill("mesh-gradient");

  const patched = patchShaderFill(mesh, {
    params: { distortion: 0.42 },
    colors: ["#ff0000", "#00ff00"],
    speed: 1.5,
    paused: true,
    scale: 1.25,
  });

  assert.isDefined(patched);
  assert.strictEqual(patched.params.distortion, 0.42);
  assert.deepEqual(patched.colors, ["#ff0000", "#00ff00"]);
  assert.strictEqual(patched.speed, 1.5);
  assert.strictEqual(patched.paused, true);
  assert.strictEqual(patched.scale, 1.25);

  assert.isUndefined(patchShaderFill(mesh, { params: { distortion: 99 } }));
  assert.isUndefined(patchShaderFill(mesh, { params: { missing: 1 } }));
  assert.isUndefined(patchShaderFill(mesh, { image: samplePng }));
  assert.isUndefined(patchShaderFill(defaultShaderFill("dithering"), { colors: ["#ffffff"] }));

  const glass = defaultShaderFill("fluted-glass");
  const withImage = patchShaderFill(glass, { image: samplePng });
  assert.isDefined(withImage);
  assert.strictEqual(withImage.image, samplePng);

  const cleared = patchShaderFill(withImage, { image: null });
  assert.isDefined(cleared);
  assert.isUndefined(cleared.image);

  assert.isTrue(shaderPrimaryColors(mesh).length >= 2);
  assert.isTrue(shaderPrimaryColors(defaultShaderFill("waves")).length >= 2);
});

it.effect("migrates legacy mesh, grain, and halftone fills and round-trips old files", () =>
  Effect.gen(function* () {
    const legacyMesh: LegacyShaderFill = {
      kind: "mesh",
      colors: ["#6346ed", "#f472b6", "#38bdf8"],
      scale: 1.5,
      intensity: 0.8,
      seed: 42,
      speed: 0.75,
      paused: false,
    };

    const legacyGrain: LegacyShaderFill = {
      kind: "grain",
      colors: ["#1f2430", "#f4e8c1"],
      scale: 2,
      intensity: 0.55,
      seed: 7,
      speed: 1.25,
      paused: true,
    };

    const legacyHalftone: LegacyShaderFill = {
      kind: "halftone",
      colors: ["#faf6ec", "#232136", "#ea580c", "#0ea5e9"],
      scale: 3.25,
      intensity: 0.9,
      seed: 1024,
      speed: 0,
      paused: true,
    };

    const rawLegacyFile = JSON.stringify({
      version: 1,
      name: "Legacy Shaders",
      layers: [
        { ...newLayer(LayerId.make("m"), "Rectangle", box), fill: legacyMesh },
        { ...newLayer(LayerId.make("g"), "Rectangle", box), fill: legacyGrain },
        { ...newLayer(LayerId.make("h"), "Rectangle", box), fill: legacyHalftone },
      ],
    });

    const decoded = yield* readDesign(rawLegacyFile);
    const layers = decoded.pages[0].layers;

    const [first, second, third] = layers;
    assert.isDefined(first);
    assert.isDefined(second);
    assert.isDefined(third);

    assert.deepEqual(first.fill, migrateLegacyShaderFill(legacyMesh));
    assert.deepEqual(second.fill, migrateLegacyShaderFill(legacyGrain));
    assert.deepEqual(third.fill, migrateLegacyShaderFill(legacyHalftone));
    assert.strictEqual(isShaderFill(first.fill) ? first.fill.kind : "", "mesh-gradient");
    assert.strictEqual(isShaderFill(second.fill) ? second.fill.kind : "", "grain-gradient");
    assert.strictEqual(isShaderFill(third.fill) ? third.fill.kind : "", "dot-orbit");

    if (isShaderFill(third.fill)) {
      assert.strictEqual(shaderDefinition(third.fill.kind).image, "none");
      assert.strictEqual(third.fill.params.colorBack, "#faf6ec");
      assert.strictEqual(third.fill.params.spreading, 0);
      assert.deepEqual(third.fill.colors, ["#232136", "#ea580c", "#0ea5e9"]);
    }

    const reencoded = yield* writeDesign(decoded);
    assert.deepEqual(yield* readDesign(reencoded), decoded);
  }),
);

it.effect(
  "round-trips modern shader fills across design files, layer clipboards, and style transfers",
  () =>
    Effect.gen(function* () {
      const meshFill = defaultShaderFill("mesh-gradient", {
        colors: ["#6346ed", "#f472b6", "#38bdf8"],
      });

      const glassFill = defaultShaderFill("fluted-glass", { image: samplePng });
      const ringsFill = defaultShaderFill("smoke-ring");

      const meshLayer = {
        ...newLayer(LayerId.make("mesh"), "Rectangle", box),
        fill: meshFill,
        fillOpacity: 0.85,
        radius: 20,
      };

      const stackedLayer = {
        ...newLayer(LayerId.make("stacked"), "Frame", box),
        fill: glassFill,
        fillStack: {
          above: [{ fill: ringsFill, fillEnabled: true, fillOpacity: 0.4 }],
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
    const meshFill = defaultShaderFill("mesh-gradient");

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
