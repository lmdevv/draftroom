import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { LayerOverrideFieldSet } from "./collab-schema.ts";
import {
  applyShaderPreset,
  changeColorToken,
  clearShaderImage,
  ColorTokenId,
  ComponentId,
  decodeLayers,
  defaultShaderFill,
  encodeLayers,
  encodeStyles,
  Fill,
  fromSheet,
  isClearedShaderImage,
  isShaderFill,
  isShaderKind,
  LayerFieldSet,
  LayerId,
  legacyShaderDefaultFit,
  migrateLegacyShaderFill,
  newLayer,
  PageId,
  pasteStyles,
  patchShaderFill,
  readDesign,
  reconcileTokens,
  shaderDefinition,
  ShaderFill,
  shaderGroups,
  shaderImageSrc,
  shaderKinds,
  shaderPrimaryColors,
  shaderRegistry,
  ThemeModeId,
  validShaderFill,
  withShaderColorToken,
  writeDesign,
  type DesignFile,
  type LegacyShaderFill,
  type ShaderKind,
  type Sheet,
  isFillEnabled,
} from "./index.ts";
import oldDocument from "./fixtures/shaders-before-presets.json" with { type: "json" };

const samplePng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** A fill as the version before the presets saved it: cff2662 wrote the whole document. */
function oldFill(kind: ShaderKind) {
  const layer = oldDocument.pages[0]?.layers.find(({ name }) => name === kind + " · new");
  assert.isDefined(layer);

  return layer.fill;
}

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

    const keptImage = applyShaderPreset(filtered, "Waves");
    assert.strictEqual(keptImage.image, samplePng);
    assert.strictEqual(keptImage.params.shape, "wave");
    assert.strictEqual(keptImage.scale, 1.2);
    assert.strictEqual(keptImage.fit, "cover");

    // Verify a preset sets everything it names: colors, params, speed, scale, rotation, offset and fit.
    const meshInk = applyShaderPreset(defaultShaderFill("mesh-gradient"), "Ink");
    assert.deepEqual(meshInk.colors, ["#ffffff", "#000000"]);
    assert.strictEqual(meshInk.rotation, 90);
    assert.strictEqual(meshInk.speed, 1);

    const rays = defaultShaderFill("god-rays");
    assert.strictEqual(rays.offsetY, -0.55);
    assert.strictEqual(rays.speed, 0.75);
    assert.strictEqual(rays.fit, "contain");

    const staticMesh = defaultShaderFill("static-mesh-gradient");
    assert.strictEqual(staticMesh.rotation, 270);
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
      { ...mesh, speed: -11 },
      { ...mesh, speed: 21 },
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
  assert.isTrue(isClearedShaderImage(cleared.image));
  assert.isUndefined(shaderImageSrc(cleared.image));
  assert.isUndefined(glass.image);
  assert.isFalse(isClearedShaderImage(glass.image));

  const clearedDirect = clearShaderImage(withImage);
  assert.isTrue(isClearedShaderImage(clearedDirect.image));
  assert.isTrue(isClearedShaderImage(applyShaderPreset(clearedDirect, "Waves").image));

  const optionalWithImage = defaultShaderFill("paper-texture", { image: samplePng });
  const clearedOptional = clearShaderImage(optionalWithImage);
  assert.isUndefined(clearedOptional.image);
  assert.isFalse(isClearedShaderImage(clearedOptional.image));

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

    // A group that is no SVG keeps a shader without drawing it.
    const groupSheet = { version: 1, name: "Group", layers: [group] };
    const kept = yield* readDesign(JSON.stringify(groupSheet));
    assert.deepStrictEqual(kept.pages[0].layers[0]?.fill, meshFill);
    assert.isFalse(isFillEnabled(group));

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

it.effect(
  "preserves omitted old defaults on files, clipboards, instance overrides, and shared rooms",
  () =>
    Effect.gen(function* () {
      // Old fills saved before Paper defaults omitted scale, rotation, offsetX, offsetY, and fit.
      const oldPaper = oldFill("paper-texture");
      const oldDithering = oldFill("dithering");
      const oldStaticMesh = oldFill("static-mesh-gradient");
      const oldGodRays = oldFill("god-rays");

      const oldDotOrbit = {
        ...oldFill("dot-orbit"),
        params: { ...oldFill("dot-orbit").params, spreading: -1.5 },
      };

      const pageId = PageId.make("p1");
      const compId = ComponentId.make("card");
      const mainId = LayerId.make("main");
      const slotId = LayerId.make("slot");
      const instId = LayerId.make("inst");
      const instChildId = LayerId.make("inst-child");

      const oldFile = {
        version: 2,
        name: "Old Modern Shaders",
        activePageId: pageId,
        pages: [
          {
            id: pageId,
            name: "Canvas",
            layers: [
              { ...newLayer(LayerId.make("paper"), "Rectangle", box), fill: oldPaper },
              { ...newLayer(LayerId.make("dither"), "Rectangle", box), fill: oldDithering },
              { ...newLayer(LayerId.make("smesh"), "Rectangle", box), fill: oldStaticMesh },
              { ...newLayer(LayerId.make("rays"), "Rectangle", box), fill: oldGodRays },
              { ...newLayer(LayerId.make("orbit"), "Rectangle", box), fill: oldDotOrbit },
              {
                ...newLayer(mainId, "Frame", box),
                componentId: compId,
                fill: "#ffffff",
              },
              {
                ...newLayer(slotId, "Rectangle", box, mainId),
                fill: "#111111",
              },
              {
                ...newLayer(instId, "Frame", box),
                instanceOf: compId,
                overrides: { [slotId]: { fill: { fill: oldPaper } } },
                fill: "#ffffff",
              },
              {
                ...newLayer(instChildId, "Rectangle", box, instId),
                sourceNodeId: slotId,
                fill: oldPaper,
              },
            ],
          },
        ],
      };

      // 1. Design file read materializes the exact old implicit defaults and round-trips identically.
      const decoded = yield* readDesign(JSON.stringify(oldFile));
      const [paperL, ditherL, smeshL, raysL, orbitL, , , instL] = decoded.pages[0].layers;

      assert.isDefined(paperL);
      assert.isDefined(ditherL);
      assert.isDefined(smeshL);
      assert.isDefined(raysL);
      assert.isDefined(orbitL);
      assert.isDefined(instL);

      assert.isTrue(isShaderFill(paperL.fill));

      if (isShaderFill(paperL.fill)) {
        assert.strictEqual(paperL.fill.scale, 1);
        assert.strictEqual(paperL.fill.rotation, 0);
        assert.strictEqual(paperL.fill.offsetX, 0);
        assert.strictEqual(paperL.fill.offsetY, 0);
        assert.strictEqual(paperL.fill.fit, "cover");
      }

      if (isShaderFill(ditherL.fill)) {
        assert.strictEqual(ditherL.fill.scale, 1);
        assert.strictEqual(ditherL.fill.fit, "contain");
      }

      if (isShaderFill(smeshL.fill)) {
        assert.strictEqual(smeshL.fill.rotation, 0);
      }

      if (isShaderFill(raysL.fill)) {
        assert.strictEqual(raysL.fill.offsetY, 0);
      }

      if (isShaderFill(orbitL.fill)) {
        assert.strictEqual(orbitL.fill.params.spreading, -1.5);
      }

      // 2. Instance override fill also materializes the old defaults.
      const overrideFill = instL.overrides?.[slotId]?.fill?.fill;
      assert.isDefined(overrideFill);
      assert.isTrue(isShaderFill(overrideFill));

      if (isShaderFill(overrideFill)) {
        assert.strictEqual(overrideFill.scale, 1);
        assert.strictEqual(overrideFill.fit, "cover");
      }

      // Round-trip is idempotent.
      const saved = yield* writeDesign(decoded);
      assert.deepEqual(yield* readDesign(saved), decoded);

      // 3. Layer clipboard payload without sizing preserves old defaults.
      const rawClipboard =
        "Draftroom layers v1\n" +
        JSON.stringify([{ ...newLayer(LayerId.make("clip"), "Rectangle", box), fill: oldPaper }]);

      const pastedLayers = yield* decodeLayers(rawClipboard);
      const clipped = pastedLayers[0]?.fill;
      assert.isTrue(clipped !== undefined && isShaderFill(clipped));

      if (clipped !== undefined && isShaderFill(clipped)) {
        assert.strictEqual(clipped.scale, 1);
        assert.strictEqual(clipped.fit, legacyShaderDefaultFit("paper-texture"));
      }

      // 4. Style clipboard payload without sizing preserves old defaults.
      const rawStyle =
        "Draftroom styles v1\n" +
        JSON.stringify({
          kind: "Rectangle",
          fill: oldGodRays,
          opacity: 1,
          radius: 0,
        });

      const target = newLayer(LayerId.make("t"), "Rectangle", box);

      const styled = yield* pasteStyles(
        { version: 1, name: "S", layers: [target] },
        new Set([target.id]),
        rawStyle,
      );

      const pastedFill = styled.layers[0]?.fill;
      assert.isTrue(pastedFill !== undefined && isShaderFill(pastedFill));

      if (pastedFill !== undefined && isShaderFill(pastedFill)) {
        assert.strictEqual(pastedFill.offsetY, 0);
        assert.strictEqual(pastedFill.scale, 1);
      }

      // 5. Shared room sync ops (LayerFieldSet and LayerOverrideFieldSet) materialize old defaults.
      const decodeFieldSet = Schema.decodeUnknownEffect(LayerFieldSet);
      const decodeOverrideSet = Schema.decodeUnknownEffect(LayerOverrideFieldSet);
      const roomField = yield* decodeFieldSet({ field: "fill", value: oldPaper });

      const roomOverride = yield* decodeOverrideSet({
        field: "fill",
        value: { fill: oldStaticMesh },
      });

      if (roomField.field === "fill" && isShaderFill(roomField.value)) {
        assert.strictEqual(roomField.value.scale, 1);
        assert.strictEqual(roomField.value.fit, "cover");
      }

      if (roomOverride.field === "fill" && isShaderFill(roomOverride.value.fill)) {
        assert.strictEqual(roomOverride.value.fill.rotation, 0);
      }
    }),
);

it.effect("links shader colors to color tokens across theme modes, edits, and deletion", () =>
  Effect.gen(function* () {
    const pageId = PageId.make("p1");
    const darkId = ThemeModeId.make("dark");
    const brandId = ColorTokenId.make("brand");

    const baseFill = withShaderColorToken(
      {
        ...defaultShaderFill("mesh-gradient"),
        colors: ["#ff0000", "#0000ff"],
      },
      "colors.0",
      brandId,
    );

    const layer = {
      ...newLayer(LayerId.make("mesh"), "Rectangle", box),
      fill: baseFill,
    };

    const file: DesignFile = {
      version: 2,
      name: "Shader Tokens",
      activePageId: pageId,
      themeModes: [{ id: darkId, name: "Dark" }],
      colorTokens: [
        {
          id: brandId,
          name: "Brand",
          value: "#ff0000",
          overrides: [{ modeId: darkId, value: "#00ff00" }],
        },
      ],
      pages: [{ id: pageId, name: "Canvas", layers: [layer] }],
    };

    // Round-trip with token link.
    assert.deepEqual(yield* readDesign(yield* writeDesign(file)), file);

    // Switching theme mode reconciles the linked shader color.
    const darkFile = reconcileTokens({ ...file, themeMode: darkId }, file);
    const darkFill = darkFile.pages[0].layers[0]?.fill;
    assert.isTrue(darkFill !== undefined && isShaderFill(darkFill));

    if (darkFill !== undefined && isShaderFill(darkFill)) {
      assert.strictEqual(darkFill.colors?.[0], "#00ff00");
      assert.strictEqual(darkFill.colorTokens?.["colors.0"], brandId);
    }

    // Editing the token updates the linked shader color.
    const edited = yield* changeColorToken(file, {
      kind: "edit",
      id: brandId,
      name: "Brand",
      value: "#123456",
    });

    const editedFill = edited.pages[0].layers[0]?.fill;

    if (editedFill !== undefined && isShaderFill(editedFill)) {
      assert.strictEqual(editedFill.colors?.[0], "#123456");
    }

    // Deleting the token detaches the shader color token link while keeping the last color.
    const deleted = yield* changeColorToken(edited, { kind: "delete", id: brandId });
    const detachedFill = deleted.pages[0].layers[0]?.fill;

    if (detachedFill !== undefined && isShaderFill(detachedFill)) {
      assert.strictEqual(detachedFill.colors?.[0], "#123456");
      assert.isUndefined(detachedFill.colorTokens);
    }
  }),
);

it.effect("opens shaders from the version before the presets with every value they had", () =>
  Effect.gen(function* () {
    const [page] = (yield* readDesign(JSON.stringify(oldDocument))).pages;
    const saved = oldDocument.pages[0]?.layers ?? [];
    const covers = ["paper-texture", "fluted-glass", "water", "image-dithering"];
    covers.push("halftone-dots", "halftone-cmyk", "lens-distortion");
    assert.strictEqual(new Set(saved.map(({ fill }) => fill.kind)).size, shaderKinds.length);
    assert.lengthOf(page.layers, saved.length);

    for (const [index, { fill, name }] of saved.entries()) {
      const opened = page.layers[index]?.fill;
      assert.isTrue(opened !== undefined && isShaderFill(opened), name);

      if (opened === undefined || !isShaderFill(opened)) continue;
      const { scale, rotation, offsetX, offsetY, fit, ...rest } = opened;
      assert.deepEqual<unknown>(rest, fill, name);
      assert.deepEqual([scale, rotation, offsetX, offsetY], [1, 0, 0, 0], name);
      assert.strictEqual(fit === "cover", covers.includes(fill.kind), name);
    }
  }),
);
