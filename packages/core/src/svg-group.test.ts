import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Predicate, Struct } from "effect";
import {
  apply,
  applyPatch,
  buildUndoPatch,
  canReadPatch,
  canStyleLayer,
  canonicalDesignJson,
  captureUndoEntry,
  changeColorToken,
  changeComponent,
  changeNumberVariable,
  changeTheme,
  changeThemeToken,
  ClientId,
  collectSelectionColors,
  ColorTokenId,
  commit,
  defaultShaderFill,
  deleteTokens,
  designToReplica,
  diffReplica,
  drawnLayer,
  encodeStyles,
  explicitPatch,
  fromSheet,
  hasSvgGroupStylesInReplica,
  isDesign,
  isFillEnabled,
  LayerId,
  layerStyle,
  namesSvgGroupStyles,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  paintEdits,
  pasteStyles,
  readDesign,
  replaceSelectionColor,
  ROOM_VERSION,
  RoomVersion,
  savedStyles,
  ServerSeq,
  settleEdit,
  stylePatch,
  svgGroupIds,
  svgPanelsVersion,
  swapPaints,
  ThemeModeId,
  ThemeTokenId,
  tokenValue,
  writeDesign,
  type Border,
  type Color,
  type DesignFile,
  type Layer,
  type Outline,
  type Replica,
  type Shadow,
  type Sheet,
  type SyncPatch,
} from "./index.ts";
import { randomFrom } from "./random-layers.ts";

const id = (name: string) => LayerId.make(name);

const colorId = (name: string) => ColorTokenId.make(name);

const modeId = (name: string) => ThemeModeId.make(name);

const box = { x: 10, y: 20, width: 120, height: 80 };

/** The stored layers without the note of ended links, which only an undo of a deletion reads. */
const storedLayers = (room: Replica) =>
  JSON.stringify(
    Object.values(room.layers).map((record) => Struct.omit(record, ["ended", "kept"])),
  );

function pathLayer(name: string, parent: LayerId | null, extra: Partial<Layer> = {}): Layer {
  return {
    ...newLayer(id(name), "Path", { x: 4, y: 4, width: 40, height: 30 }, parent),
    name,
    fill: "#224466",
    fillEnabled: true,
    path: {
      width: 40,
      height: 30,
      closed: true,
      nodes: [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 20, y: 30 },
      ],
    },
    ...extra,
  };
}

function svgGroup(name: string, parent: LayerId | null = null, extra: Partial<Layer> = {}): Layer {
  return {
    ...newLayer(id(name), "Frame", box, parent),
    name,
    group: true,
    fillEnabled: false,
    overflow: "hidden",
    ...extra,
  };
}

function sheetOf(layers: readonly Layer[], name = "SVG Panels"): Sheet {
  return { version: 1, name, layers };
}

function designOf(layers: readonly Layer[], extra: Partial<DesignFile> = {}): DesignFile {
  const base = fromSheet(sheetOf([]));

  return { ...base, pages: [{ ...base.pages[0], layers }], ...extra };
}

const sampleBorder: Border = { width: 3, color: "#cc3300", placement: "outside", enabled: true };

const sampleOutline: Outline = { width: 2, color: "#0066cc", offset: 4, enabled: true };

const sampleShadow: Shadow = {
  x: 0,
  y: 6,
  blur: 12,
  spread: 2,
  color: "#111111",
  opacity: 0.35,
  inset: false,
  visible: true,
};

const noShader = () => ({
  backgroundImage: "",
  backgroundSize: "",
  backgroundOrigin: "border-box" as const,
});

const parseHex = (raw: string) =>
  /^#[0-9a-f]{6}$/i.test(raw) ? { color: raw, opacity: 1 } : undefined;

function reviseLayerInFile(
  file: DesignFile,
  target: LayerId,
  fn: (layer: Layer) => Layer,
): DesignFile {
  const [first, ...rest] = file.pages;

  return settleEdit(
    file,
    {
      ...file,
      pages: [
        { ...first, layers: first.layers.map((l) => (l.id === target ? fn(l) : l)) },
        ...rest,
      ],
    },
    false,
  );
}

function findLayer(layers: readonly Layer[], match: (layer: Layer) => boolean): Layer {
  const found = layers.find(match);
  assert.isDefined(found);

  return found;
}

let seq = 0;

function nextOp(client = "alice") {
  seq += 1;

  return { clientId: ClientId.make(client), seq: OperationSeq.make(seq) };
}

describe("which groups are SVGs", () => {
  it("identifies groups whose descendants are exclusively paths and nested groups of paths", () => {
    const flatSvg = svgGroup("flat");
    const flatPath = pathLayer("flat-p", flatSvg.id);

    const outerSvg = svgGroup("outer");
    const innerSvg = svgGroup("inner", outerSvg.id);
    const deepPath = pathLayer("deep-p", innerSvg.id);

    const emptyGroup = svgGroup("empty");

    const mixedGroup = svgGroup("mixed");
    const mixedPath = pathLayer("mixed-p", mixedGroup.id);
    const mixedRect = newLayer(id("mixed-r"), "Rectangle", box, mixedGroup.id);

    const nestedPlainFrameGroup = svgGroup("with-frame");
    const plainFrame = newLayer(id("plain-frame"), "Frame", box, nestedPlainFrameGroup.id);
    const framePath = pathLayer("frame-p", plainFrame.id);

    const nestedEmptyGroup = svgGroup("with-empty");
    const childEmpty = svgGroup("child-empty", nestedEmptyGroup.id);
    const emptyInSvg = svgGroup("empty-in-svg", outerSvg.id);
    const emptyInMixed = svgGroup("empty-in-mixed", mixedGroup.id);

    // Intentionally shuffled order (children before parents) to verify order-independence.
    const layers: readonly Layer[] = [
      deepPath,
      innerSvg,
      outerSvg,
      flatPath,
      flatSvg,
      emptyGroup,
      mixedRect,
      mixedPath,
      mixedGroup,
      framePath,
      plainFrame,
      nestedPlainFrameGroup,
      childEmpty,
      nestedEmptyGroup,
      emptyInSvg,
      emptyInMixed,
    ];

    const ids = svgGroupIds(layers);
    assert.isTrue(ids.has(flatSvg.id));
    assert.isTrue(ids.has(outerSvg.id));
    assert.isTrue(ids.has(innerSvg.id));
    assert.isFalse(ids.has(emptyGroup.id));
    assert.isFalse(ids.has(mixedGroup.id));
    assert.isFalse(ids.has(nestedPlainFrameGroup.id));
    assert.isFalse(ids.has(nestedEmptyGroup.id));
    assert.isFalse(ids.has(childEmpty.id));

    assert.isFalse(ids.has(emptyInSvg.id));
    assert.isFalse(ids.has(emptyInMixed.id));
    assert.isTrue(canStyleLayer(flatSvg, ids));
    assert.isFalse(canStyleLayer(mixedGroup, ids));
  });

  it("handles 5,000 layers with 500 SVG groups quickly in O(N)", () => {
    const layers: Layer[] = [];

    for (let i = 0; i < 500; i += 1) {
      const root = svgGroup("svg-" + String(i));
      layers.push(root);

      for (let j = 0; j < 4; j += 1) {
        layers.push(pathLayer("p-" + String(i) + "-" + String(j), root.id));
      }
    }

    for (let i = 0; i < 2500; i += 1) {
      layers.push(newLayer(id("rect-" + String(i)), "Rectangle", box));
    }

    assert.strictEqual(layers.length, 5000);
    const start = performance.now();
    const ids = svgGroupIds(layers);
    const elapsed = performance.now() - start;

    assert.strictEqual(ids.size, 500);
    assert.isBelow(elapsed, 200);
  });
});

describe("legacy files and rooms from main (eb63f17) and 2c4352ae", () => {
  it.effect(
    "treats omitted fillEnabled on legacy groups as disabled and never asks older apps to update",
    () =>
      Effect.gen(function* () {
        // Fixture written by eb63f17 / 2c4352ae import-svg.ts:
        // root <svg> and clipped <g> carry newLayer's placeholder fill "#ffffff" and omitted fillEnabled.
        const legacyRoot: Layer = {
          ...newLayer(id("legacy-svg"), "Frame", box),
          name: "Legacy Icon",
          group: true,
          overflow: "hidden",
        };

        const legacyClip: Layer = {
          ...newLayer(id("legacy-clip"), "Frame", box, legacyRoot.id),
          name: "Clipped Group",
          group: true,
          radius: 8,
          overflow: "hidden",
        };

        const legacyPath = pathLayer("legacy-path", legacyClip.id);

        // Ordinary group with disabled border and leftover numeric radius (valid in eb63f17 / 2c4352ae).
        const ordinaryGroup: Layer = {
          ...newLayer(id("ordinary"), "Frame", box),
          name: "Plain Group",
          group: true,
          radius: 6,
          border: { width: 2, color: "#000000", enabled: false },
        };

        const ordinaryChild = newLayer(id("ordinary-rect"), "Rectangle", box, ordinaryGroup.id);

        const design = designOf([legacyRoot, legacyClip, legacyPath, ordinaryGroup, ordinaryChild]);

        const decoded = yield* readDesign(yield* writeDesign(design));
        const layers = decoded.pages[0].layers;
        const groups = svgGroupIds(layers);

        assert.isTrue(groups.has(legacyRoot.id));
        assert.isTrue(groups.has(legacyClip.id));
        assert.isFalse(groups.has(ordinaryGroup.id));

        // Omitted fillEnabled on a group MUST be inactive so old files render identically.
        assert.isFalse(isFillEnabled(legacyRoot));
        assert.isFalse(isFillEnabled(legacyClip));
        assert.isFalse(isFillEnabled(ordinaryGroup));

        const rootCss = layerStyle(legacyRoot, undefined, noShader);
        assert.isUndefined("backgroundColor" in rootCss ? rootCss.backgroundColor : undefined);
        assert.isUndefined("backgroundImage" in rootCss ? rootCss.backgroundImage : undefined);

        // Room built from an older version's file must NOT ask older apps (v7 / v8) to update.
        const baseReplica = designToReplica(decoded);
        assert.isFalse(hasSvgGroupStylesInReplica(baseReplica));

        // Leftover bindings that no older app reads on a group, and a hidden border, ask nobody to
        // update. Normalization keeps stripping the bindings and keeps the border.
        const ordinaryRecord = baseReplica.layers[ordinaryGroup.id];
        const legacyRecord = baseReplica.layers[legacyRoot.id];
        assert.isDefined(ordinaryRecord);
        assert.isDefined(legacyRecord);
        const legacyVar = NumberVariableId.make("v-old");

        const dirtyOldReplica: Replica = {
          ...baseReplica,
          layers: {
            ...baseReplica.layers,
            [ordinaryGroup.id]: {
              ...ordinaryRecord,
              fields: {
                ...ordinaryRecord.fields,
                border: { width: 2, color: "#cc3300", enabled: true },
                numberBindings: { width: legacyVar },
                fill: "#ffffff",
              },
            },
            [legacyRoot.id]: {
              ...legacyRecord,
              fields: {
                ...legacyRecord.fields,
                numberBindings: { width: legacyVar, radius: legacyVar },
              },
            },
          },
        };

        assert.isFalse(hasSvgGroupStylesInReplica(dirtyOldReplica));
        const v7 = RoomVersion.make(7);

        const movePatch: SyncPatch = {
          opId: nextOp(),
          ops: [{ op: "layer.set", id: legacyRoot.id, set: { field: "x", value: 40 } }],
        };

        assert.isTrue(canReadPatch(v7, movePatch, () => applyPatch(dirtyOldReplica, movePatch)));

        const normalized = normalizeReplica(dirtyOldReplica);

        const normOrdinary = findLayer(
          normalized.pages[0].layers,
          (l) => l.id === ordinaryGroup.id,
        );

        const normLegacy = findLayer(normalized.pages[0].layers, (l) => l.id === legacyRoot.id);
        assert.strictEqual(normOrdinary.border?.color, "#cc3300");
        assert.isUndefined(normOrdinary.numberBindings);
        assert.isFalse(isFillEnabled(normLegacy));
      }),
  );
});

/** A group with a path, and with a rectangle unless it is an SVG. */
function mixedFile(extra: Partial<Layer>, child: "Rectangle" | "Path" = "Rectangle") {
  const group = svgGroup("mixed", null, extra);
  const last = newLayer(id("last"), "Rectangle", box, group.id);

  return designOf([group, pathLayer("glyph", group.id), ...(child === "Path" ? [] : [last])]);
}

describe("hidden styles and older apps", () => {
  const older = RoomVersion.make(8);

  it("lets them stay while a border, an outline or a fill that they keep is hidden", () => {
    for (const extra of [
      { border: sampleBorder },
      { outline: sampleOutline },
      { fill: "#ffeecc", fillEnabled: true },
    ]) {
      const room = designToReplica(mixedFile(extra));
      assert.isFalse(hasSvgGroupStylesInReplica(room));

      // Removing the last other layer makes the style show, and they would draw the SVG without it.
      const patch = diffReplica(room, mixedFile(extra, "Path"), nextOp());
      const after = applyPatch(room, patch);
      assert.isTrue(hasSvgGroupStylesInReplica(after));
      assert.isFalse(canReadPatch(older, patch, () => after));
    }
  });

  it("asks them to update for hidden styles that they would take off", () => {
    for (const extra of [
      { shadows: [sampleShadow] },
      { radius: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 } },
      { fill: defaultShaderFill("mesh-gradient") },
      { drawing: false as const },
    ])
      assert.isTrue(hasSvgGroupStylesInReplica(designToReplica(mixedFile(extra))));
  });
});

describe("SVG group styling, tools, tokens, components, and MCP", () => {
  it.effect(
    "accepts full surface styles, corners, and bindings on SVG groups while rejecting them on ordinary groups",
    () =>
      Effect.gen(function* () {
        const ink = colorId("ink");
        const cornerVar = NumberVariableId.make("corner-var");
        const opacityTok = ThemeTokenId.make("fill-op");

        const root = svgGroup("icon", null, {
          fillEnabled: true,
          fill: "#112233",
          fillToken: ink,
          fillOpacity: 0.8,
          fillBlendMode: "multiply",
          fillStack: {
            above: [
              {
                fill: {
                  kind: "linear",
                  angle: 90,
                  stops: [
                    { position: 0, color: "#112233", colorToken: ink, opacity: 1 },
                    { position: 100, color: "#ffffff", opacity: 0.5 },
                  ],
                },
                fillEnabled: true,
                fillOpacity: 0.6,
              },
            ],
            below: [
              {
                fill: defaultShaderFill("mesh-gradient"),
                fillEnabled: true,
                fillOpacity: 1,
              },
            ],
          },
          border: {
            ...sampleBorder,
            colorToken: ink,
            color: "#112233",
            sides: {
              right: { width: 2, color: "#112233", colorToken: ink },
              bottom: { width: 4, color: "#445566" },
              left: { width: 2, color: "#112233", colorToken: ink },
            },
          },
          outline: { ...sampleOutline, color: "#112233", colorToken: ink },
          shadows: [{ ...sampleShadow, color: "#112233", colorToken: ink }],
          shadowType: "drop",
          radius: { topLeft: 12, topRight: 8, bottomRight: 4, bottomLeft: 0 },
          numberBindings: { topLeft: cornerVar },
          tokenBindings: { fillOpacity: opacityTok },
        });

        const child = pathLayer("glyph", root.id);

        const design = designOf([root, child], {
          colorTokens: [{ id: ink, name: "Ink", value: "#112233" }],
          numberVariables: [{ id: cornerVar, name: "Corner", value: 12 }],
          themeTokens: [{ id: opacityTok, name: "Fill Op", kind: "opacity", value: 80 }],
        });

        assert.isTrue(isDesign(design));
        const roundTripped = yield* readDesign(yield* writeDesign(design));
        assert.deepStrictEqual(roundTripped, design);

        // A group keeps its styles while they are hidden, and shows them again as an SVG.
        const emptied = yield* commit(sheetOf([root, child]), {
          kind: "remove",
          ids: new Set([child.id]),
        });

        assert.deepStrictEqual(emptied.layers, [root]);
        assert.isFalse(canStyleLayer(root, svgGroupIds(emptied.layers)));

        const strayRect = newLayer(id("stray"), "Rectangle", box);

        const mixed = yield* commit(sheetOf([root, child, strayRect]), {
          kind: "reparent",
          parent: root.id,
          placements: new Map([[strayRect.id, { x: 0, y: 0, width: 20, height: 20, rotation: 0 }]]),
        });

        assert.deepStrictEqual(
          findLayer(mixed.layers, (l) => l.id === root.id),
          root,
        );
        assert.isFalse(canStyleLayer(root, svgGroupIds(mixed.layers)));

        const again = yield* commit(mixed, { kind: "remove", ids: new Set([strayRect.id]) });
        assert.isTrue(canStyleLayer(root, svgGroupIds(again.layers)));
        assert.strictEqual(drawnLayer(root, svgGroupIds(again.layers)), root);
      }),
  );

  it.effect(
    "supports selection colors, paint swap, style transfer, tokens, components, and MCP styles",
    () =>
      Effect.gen(function* () {
        const ink = colorId("ink");
        const night = modeId("night");

        const icon = svgGroup("icon", null, {
          fillEnabled: true,
          fill: "#112233",
          border: sampleBorder,
          outline: sampleOutline,
          shadows: [sampleShadow],
        });

        const glyph = pathLayer("glyph", icon.id, { fill: "#22aa44" });
        const frame = newLayer(id("frame"), "Frame", box);
        const plainGroup: Layer = { ...newLayer(id("plain"), "Frame", box), group: true };
        const plainChild = newLayer(id("plain-c"), "Rectangle", box, plainGroup.id);

        const sheet = sheetOf([icon, glyph, frame, plainGroup, plainChild]);
        const groups = svgGroupIds(sheet.layers);

        // Selection colors includes SVG group fill, border, outline, shadow AND path fill.
        const summary = collectSelectionColors([icon, glyph], undefined, undefined, groups);
        const colors = summary.map((entry) => entry.color);
        assert.include(colors, "#112233");
        assert.include(colors, "#cc3300");
        assert.include(colors, "#0066cc");
        assert.include(colors, "#111111");
        assert.include(colors, "#22aa44");

        const recolored = replaceSelectionColor(
          [icon, glyph],
          "#112233",
          "#556677",
          undefined,
          groups,
        );

        assert.strictEqual(recolored.get(icon.id)?.fill, "#556677");

        // Swap fill & stroke on SVG group.
        const swapped = swapPaints([icon], groups);
        assert.strictEqual(swapped.get(icon.id)?.fill, "#cc3300");
        assert.strictEqual(swapped.get(icon.id)?.border?.color, "#112233");

        // Paint edits apply to SVG group and skip ordinary group.
        const painted = paintEdits([icon, plainGroup], "fill", "#998877", groups);
        assert.strictEqual(painted.get(icon.id)?.fill, "#998877");
        assert.isUndefined(painted.get(plainGroup.id));

        // Style transfer copies from Frame to SVG group (setting fillEnabled: true) and skips ordinary group.
        const styledFrame: Layer = {
          ...frame,
          fill: "#aa22bb",
          border: sampleBorder,
          radius: 10,
        };

        const unstyledIcon = svgGroup("fresh-svg");
        const unstyledGlyph = pathLayer("fresh-glyph", unstyledIcon.id);

        const transferSheet = sheetOf([
          styledFrame,
          unstyledIcon,
          unstyledGlyph,
          plainGroup,
          plainChild,
        ]);

        const copied = yield* encodeStyles(styledFrame);

        const pasted = yield* pasteStyles(
          transferSheet,
          new Set([unstyledIcon.id, plainGroup.id]),
          copied,
        );

        const pastedSvg = findLayer(pasted.layers, (l) => l.id === unstyledIcon.id);
        const pastedPlain = findLayer(pasted.layers, (l) => l.id === plainGroup.id);
        assert.strictEqual(pastedSvg.fill, "#aa22bb");
        assert.strictEqual(pastedSvg.fillEnabled, true);
        assert.strictEqual(pastedSvg.radius, 10);
        assert.isUndefined(pastedPlain.fillEnabled);

        // MCP stylePatch & savedStyles accept surface styles on SVG group and reject on ordinary group.
        const patchResult = yield* stylePatch(
          unstyledIcon,
          {
            backgroundColor: "#334455",
            border: "2px solid #ff0000",
            outline: "2px solid #00ff00",
            borderRadius: "8px 4px 2px 0px",
            boxShadow: "0px 4px 8px 0px #000000",
          },
          parseHex,
          undefined,
          true,
        );

        const mcpUpdated = apply(transferSheet, {
          kind: "change",
          edits: new Map([[unstyledIcon.id, patchResult]]),
        });

        const styledViaMcp = findLayer(mcpUpdated.layers, (l) => l.id === unstyledIcon.id);
        assert.strictEqual(styledViaMcp.fillEnabled, true);
        assert.strictEqual(styledViaMcp.fill, "#334455");

        const readBack = savedStyles(styledViaMcp, undefined, undefined, {
          shader: noShader,
          fontFamily: (name) => name,
        });

        assert.strictEqual(readBack.get("background-color"), "#334455");

        assert.isTrue(
          yield* Effect.isFailure(
            stylePatch(plainGroup, { backgroundColor: "#334455" }, parseHex, undefined, false),
          ),
        );

        // Number variable & typed token binding on SVG group corners & fillOpacity.
        const rVar = NumberVariableId.make("r-var");
        const opTok = ThemeTokenId.make("op-tok");

        const withBindings = designOf([
          { ...unstyledIcon, radius: 12, fillEnabled: true, fill: "#112233", fillOpacity: 0.75 },
          unstyledGlyph,
        ]);

        const withVar = yield* changeNumberVariable(withBindings, {
          kind: "create",
          id: rVar,
          name: "Radius",
          layerId: unstyledIcon.id,
          property: "radius",
        });

        assert.strictEqual(withVar.pages[0].layers[0]?.numberBindings?.radius, rVar);

        const withTok = yield* changeThemeToken(withVar, {
          kind: "create",
          id: opTok,
          name: "FillOp",
          layerId: unstyledIcon.id,
          property: "fillOpacity",
        });

        assert.strictEqual(withTok.pages[0].layers[0]?.tokenBindings?.fillOpacity, opTok);

        // Component with SVG group slot -> instance override + theme mode switch + reset.
        const card = newLayer(id("card"), "Frame", { x: 0, y: 0, width: 200, height: 140 });

        const slotIcon = svgGroup("slot-icon", card.id, {
          fillEnabled: true,
          fill: "#112233",
          fillToken: ink,
          border: { ...sampleBorder, color: "#112233", colorToken: ink },
        });

        const slotGlyph = pathLayer("slot-glyph", slotIcon.id);
        const host = newLayer(id("host"), "Frame", { x: 260, y: 0, width: 240, height: 180 });

        const compBase = designOf([card, slotIcon, slotGlyph, host], {
          themeModes: [{ id: night, name: "Night" }],
          colorTokens: [
            {
              id: ink,
              name: "Ink",
              value: "#112233",
              overrides: [{ modeId: night, value: "#eeddcc" }],
            },
          ],
        });

        const promoted = yield* changeComponent(compBase, { kind: "promote", id: card.id });

        const inst = yield* changeComponent(promoted, {
          kind: "instantiate",
          id: id("inst"),
          source: card.id,
          parent: host.id,
          x: 10,
          y: 10,
        });

        const instIcon = findLayer(inst.pages[0].layers, (l) => l.sourceNodeId === slotIcon.id);
        assert.strictEqual(instIcon.fill, "#112233");

        const overridden = yield* changeComponent(inst, {
          kind: "override",
          id: id("inst"),
          slot: slotIcon.id,
          value: {
            fill: { fill: "#ff0055", fillEnabled: true, fillOpacity: 1 },
            border: { width: 4, color: "#00aa88", placement: "outside", enabled: true },
            outline: sampleOutline,
            shadows: { shadows: [sampleShadow] },
          },
        });

        const afterOverride = findLayer(overridden.pages[0].layers, (l) => l.id === instIcon.id);
        assert.strictEqual(afterOverride.fill, "#ff0055");
        assert.strictEqual(afterOverride.border?.width, 4);
        assert.strictEqual(afterOverride.outline?.width, 2);
        assert.strictEqual(afterOverride.shadows?.length, 1);

        const reset = yield* changeComponent(overridden, {
          kind: "reset",
          id: id("inst"),
        });

        const afterReset = findLayer(reset.pages[0].layers, (l) => l.id === instIcon.id);
        assert.strictEqual(afterReset.fill, "#112233");
        assert.isUndefined(afterReset.outline);
      }),
  );
});

describe("SVG groups in shared rooms and lost color links", () => {
  it.effect(
    "recolors, switches theme modes, deletes tokens, detaches, and undoes cleanly on SVG groups and instances",
    () =>
      Effect.gen(function* () {
        const ink = colorId("ink");
        const night = modeId("night");

        const card = newLayer(id("card"), "Frame", { x: 0, y: 0, width: 200, height: 140 });

        const slotIcon = svgGroup("slot-icon", card.id, {
          fillEnabled: true,
          fill: "#112233",
          fillToken: ink,
          border: { width: 2, color: "#112233", colorToken: ink, enabled: true },
          outline: { width: 2, color: "#112233", colorToken: ink, offset: 2, enabled: true },
          shadows: [{ ...sampleShadow, color: "#112233", colorToken: ink }],
        });

        const slotGlyph = pathLayer("slot-glyph", slotIcon.id);

        const host = {
          ...newLayer(id("host"), "Frame", { x: 240, y: 0, width: 240, height: 180 }),
          themeMode: night,
        };

        const base = designOf([card, slotIcon, slotGlyph, host], {
          themeModes: [{ id: night, name: "Night" }],
          colorTokens: [
            {
              id: ink,
              name: "Ink",
              value: "#112233",
              overrides: [{ modeId: night, value: "#fbbf24" }],
            },
          ],
        });

        const promoted = yield* changeComponent(base, { kind: "promote", id: card.id });

        const start = yield* changeComponent(promoted, {
          kind: "instantiate",
          id: id("copy"),
          source: card.id,
          parent: host.id,
          x: 10,
          y: 10,
        });

        let room = designToReplica(start);
        assert.strictEqual(ROOM_VERSION, svgPanelsVersion);
        assert.isTrue(hasSvgGroupStylesInReplica(room));
        assert.isFalse(
          canReadPatch(
            RoomVersion.make(8),
            diffReplica(designToReplica(designOf([])), start, nextOp()),
            () => room,
          ),
        );

        // 1. Alice recolors Ink to #e11d48 (stored color beside link stays old, resolved shows new!).
        const recolored = yield* changeColorToken(normalizeReplica(room), {
          kind: "edit",
          id: ink,
          name: "Ink",
          value: "#e11d48",
        });

        const patchRecolor = diffReplica(room, recolored, nextOp("alice"));
        room = applyPatch(room, patchRecolor, ServerSeq.make(1));

        const shownAfterRecolor = normalizeReplica(room);

        const mainAfterRecolor = findLayer(
          shownAfterRecolor.pages[0].layers,
          (l) => l.id === slotIcon.id,
        );

        const instAfterRecolor = findLayer(
          shownAfterRecolor.pages[0].layers,
          (l) => l.sourceNodeId === slotIcon.id,
        );

        assert.strictEqual(mainAfterRecolor.fill, "#e11d48");
        assert.strictEqual(mainAfterRecolor.border?.color, "#e11d48");
        assert.strictEqual(mainAfterRecolor.outline?.color, "#e11d48");
        assert.strictEqual(mainAfterRecolor.shadows?.[0]?.color, "#e11d48");
        // Instance is inside Night host -> resolves to #fbbf24!
        assert.strictEqual(instAfterRecolor.fill, "#fbbf24");

        // 2. Bob deletes Ink token -> applyPatch ends links on SVG group AND creates Night override on instance!
        const afterDelete = deleteTokens(normalizeReplica(room), [{ family: "color", id: ink }]);
        const patchDelete = diffReplica(room, afterDelete, nextOp("bob"));
        const undoDelete = captureUndoEntry(room, patchDelete);
        const explicit = explicitPatch(room, patchDelete);
        const roomAfterDelete = applyPatch(room, patchDelete, ServerSeq.make(2));
        const roomExplicit = applyPatch(room, explicit, ServerSeq.make(2));

        assert.strictEqual(
          canonicalDesignJson(normalizeReplica(roomAfterDelete)),
          canonicalDesignJson(normalizeReplica(roomExplicit)),
        );
        assert.strictEqual(
          canonicalDesignJson(normalizeReplica(roomAfterDelete)),
          canonicalDesignJson(afterDelete),
        );

        // Replica must store ZERO dangling links to the deleted token.
        assert.isFalse(storedLayers(roomAfterDelete).includes(`"${ink}"`));

        const mainAfterDelete = findLayer(
          normalizeReplica(roomAfterDelete).pages[0].layers,
          (l) => l.id === slotIcon.id,
        );

        const instAfterDelete = findLayer(
          normalizeReplica(roomAfterDelete).pages[0].layers,
          (l) => l.sourceNodeId === slotIcon.id,
        );

        assert.strictEqual(mainAfterDelete.fill, "#e11d48");
        assert.strictEqual(mainAfterDelete.border?.color, "#e11d48");
        assert.strictEqual(mainAfterDelete.outline?.color, "#e11d48");
        assert.strictEqual(mainAfterDelete.shadows?.[0]?.color, "#e11d48");
        assert.isUndefined(mainAfterDelete.fillToken);
        assert.strictEqual(instAfterDelete.fill, "#fbbf24");

        // 3. Bob undoes the deletion -> links come back cleanly!
        const { patch: undoPatch } = buildUndoPatch(roomAfterDelete, undoDelete, nextOp("bob"));
        const roomRestored = applyPatch(roomAfterDelete, undoPatch, ServerSeq.make(3));

        const mainRestored = findLayer(
          normalizeReplica(roomRestored).pages[0].layers,
          (l) => l.id === slotIcon.id,
        );

        assert.strictEqual(mainRestored.fillToken, ink);
        assert.strictEqual(mainRestored.border?.colorToken, ink);
        assert.strictEqual(mainRestored.outline?.colorToken, ink);
        assert.strictEqual(mainRestored.shadows?.[0]?.colorToken, ink);
      }),
  );

  it("converges random concurrent SVG-group color-token edits across 16 seeded 2-person rooms", () => {
    const ink = colorId("ink");
    const rose = colorId("rose");
    const night = modeId("night");
    const palette: readonly Color[] = ["#112233", "#e11d48", "#0f9d7a", "#f59e0b", "#6346ed"];

    function buildStart(): DesignFile {
      const card = newLayer(id("card"), "Frame", { x: 0, y: 0, width: 220, height: 160 });

      const icon = svgGroup("icon", card.id, {
        fillEnabled: true,
        fill: "#112233",
        fillToken: ink,
        fillStack: {
          above: [{ fill: "#cc3366", fillToken: rose, fillEnabled: true, fillOpacity: 0.5 }],
          below: [],
        },
        border: { width: 2, color: "#112233", colorToken: ink, enabled: true },
        outline: { width: 2, color: "#cc3366", colorToken: rose, offset: 2, enabled: true },
        shadows: [{ ...sampleShadow, color: "#112233", colorToken: ink }],
      });

      const glyph = pathLayer("glyph", icon.id);

      const host = {
        ...newLayer(id("host"), "Frame", { x: 260, y: 0, width: 240, height: 180 }),
        themeMode: night,
      };

      const solo = svgGroup("solo", null, {
        fillEnabled: true,
        fill: "#cc3366",
        fillToken: rose,
        border: { width: 3, color: "#112233", colorToken: ink, enabled: true },
      });

      const soloPath = pathLayer("solo-p", solo.id);

      const base = designOf([card, icon, glyph, host, solo, soloPath], {
        themeModes: [{ id: night, name: "Night" }],
        colorTokens: [
          {
            id: ink,
            name: "Ink",
            value: "#112233",
            overrides: [{ modeId: night, value: "#eeddcc" }],
          },
          {
            id: rose,
            name: "Rose",
            value: "#cc3366",
            overrides: [{ modeId: night, value: "#ff99bb" }],
          },
        ],
      });

      const promoted = Effect.runSync(changeComponent(base, { kind: "promote", id: card.id }));

      return Effect.runSync(
        changeComponent(promoted, {
          kind: "instantiate",
          id: id("inst"),
          source: card.id,
          parent: host.id,
          x: 8,
          y: 8,
        }),
      );
    }

    for (let seed = 1; seed <= 16; seed += 1) {
      const rand = randomFrom(seed * 97 + 13);
      let local = buildStart();
      let server = designToReplica(local);
      let alice = server;
      let bob = server;
      let rev = 0;

      const instIcon = findLayer(local.pages[0].layers, (l) => l.sourceNodeId === id("icon"));
      const targets = [id("icon"), id("solo"), instIcon.id];

      for (let step = 0; step < 25; step += 1) {
        const actor = rand.chance(0.5) ? "alice" : "bob";
        const current = normalizeReplica(actor === "alice" ? alice : bob);
        const tokens = current.colorTokens ?? [];
        const target = rand.pick(targets) ?? id("icon");
        const color = rand.pick(palette) ?? "#112233";
        const token = rand.pick(tokens);
        const action = rand.below(7);

        let next: DesignFile | undefined;

        if (action === 0 && token !== undefined) {
          next = Option.getOrUndefined(
            Effect.runSync(
              Effect.option(
                changeColorToken(current, {
                  kind: "edit",
                  id: token.id,
                  name: token.name,
                  value: color,
                }),
              ),
            ),
          );
        } else if (action === 1) {
          next = Option.getOrUndefined(
            Effect.runSync(
              Effect.option(
                changeTheme(current, {
                  kind: "document",
                  mode: current.themeMode === night ? null : night,
                }),
              ),
            ),
          );
        } else if (action === 2 && token !== undefined) {
          next = reviseLayerInFile(current, target, (layer) => {
            if (layer.fillToken !== undefined) return Struct.omit(layer, ["fillToken"]);
            const mode = layer.id === targets[2] ? night : (current.themeMode ?? null);

            return {
              ...layer,
              fillEnabled: true,
              fill: tokenValue(token, mode),
              fillToken: token.id,
            };
          });
        } else if (action === 3 && token !== undefined) {
          next = reviseLayerInFile(current, target, (layer) => {
            if (layer.border === undefined) return layer;

            if (layer.border.colorToken !== undefined)
              return { ...layer, border: Struct.omit(layer.border, ["colorToken"]) };

            return {
              ...layer,
              border: {
                ...layer.border,
                color: tokenValue(token, current.themeMode ?? null),
                colorToken: token.id,
              },
            };
          });
        } else if (action === 4 && token !== undefined) {
          next = reviseLayerInFile(current, target, (layer) => {
            if (layer.outline === undefined) return layer;

            if (layer.outline.colorToken !== undefined)
              return { ...layer, outline: Struct.omit(layer.outline, ["colorToken"]) };

            return {
              ...layer,
              outline: {
                ...layer.outline,
                color: tokenValue(token, current.themeMode ?? null),
                colorToken: token.id,
              },
            };
          });
        } else if (action === 5 && token !== undefined && rand.chance(0.25)) {
          next = deleteTokens(current, [{ family: "color", id: token.id }]);
        } else {
          next = reviseLayerInFile(current, target, (layer) => ({
            ...Struct.omit(layer, ["fillToken"]),
            fillEnabled: true,
            fill: color,
          }));
        }

        if (next === undefined || canonicalDesignJson(next) === canonicalDesignJson(current))
          continue;

        const patch = diffReplica(actor === "alice" ? alice : bob, next, nextOp(actor));
        const before = server;
        rev += 1;
        const serverSeq = ServerSeq.make(rev);
        server = applyPatch(before, patch, serverSeq);
        alice = applyPatch(alice, patch, serverSeq);
        bob = applyPatch(bob, patch, serverSeq);
        local = next;

        const shown = normalizeReplica(server);
        assert.isTrue(isDesign(shown), "seed " + String(seed) + " step " + String(step));
        assert.strictEqual(
          canonicalDesignJson(shown),
          canonicalDesignJson(local),
          "room diverged from local at seed " + String(seed) + " step " + String(step),
        );
        assert.strictEqual(
          canonicalDesignJson(normalizeReplica(alice)),
          canonicalDesignJson(normalizeReplica(bob)),
        );

        const explicit = explicitPatch(before, patch);
        assert.strictEqual(
          canonicalDesignJson(normalizeReplica(applyPatch(before, explicit, serverSeq))),
          canonicalDesignJson(shown),
        );

        for (const match of storedLayers(server).matchAll(
          /"(?:colorToken|fillToken)":"([^"]+)"/g,
        )) {
          const tokId = colorId(match[1] ?? "");
          assert.isTrue(
            server.colorTokens[tokId]?.alive === true,
            "dangling token link " + tokId + " at seed " + String(seed),
          );
        }
      }
    }
  });

  it("gates older apps cleanly on SVG group styles and unblocks once cleared", () => {
    const icon = svgGroup("icon", null, { fillEnabled: true, fill: "#112233" });
    const glyph = pathLayer("glyph", icon.id);
    const replica = designToReplica(designOf([icon, glyph]));
    assert.isTrue(hasSvgGroupStylesInReplica(replica));

    const clearPatch = diffReplica(
      replica,
      designOf([svgGroup("icon", null, { fillEnabled: false, fill: "#ffffff" }), glyph]),
      nextOp(),
    );

    const cleared = applyPatch(replica, clearPatch, ServerSeq.make(1));
    assert.isFalse(hasSvgGroupStylesInReplica(cleared));
    assert.isFalse(namesSvgGroupStyles(clearPatch, () => cleared));
    assert.isTrue(Predicate.isBoolean(hasSvgGroupStylesInReplica(cleared)));
  });
});
