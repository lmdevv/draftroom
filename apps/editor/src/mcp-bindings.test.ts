import { assert, describe, it } from "vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  changeColorToken,
  changeNumberVariable,
  changePage,
  changeTheme,
  changeTypographyToken,
  ColorTokenId,
  fromSheet,
  LayerId,
  newLayer,
  NumberVariableId,
  PageId,
  readDesign,
  ThemeModeId,
  typeStyleOf,
  TypographyTokenId,
  writeDesign,
  type DesignFile,
  type Layer,
  type Typography,
  type TypographyToken,
} from "@draftroom/core";
import { bindingReader } from "./mcp-bindings.ts";
import { describePages } from "./mcp-search.ts";

const night = ThemeModeId.make("night");

const fog = ThemeModeId.make("fog");

const brandColor = ColorTokenId.make("brand");

const semanticColor = ColorTokenId.make("semantic");

const ctaColor = ColorTokenId.make("cta");

const bodyType = TypographyTokenId.make("body");

const labelType = TypographyTokenId.make("label");

const spaceBase = NumberVariableId.make("space-base");

const spaceAlias = NumberVariableId.make("space-alias");

const spaceCard = NumberVariableId.make("space-card");

const cornerVar = NumberVariableId.make("corner-var");

const sizeVar = NumberVariableId.make("size-var");

const box = { x: 0, y: 0, width: 120, height: 80 };

const baseTypography: Typography = {
  family: "Inter Variable",
  weight: 500,
  italic: false,
  lineHeight: "1.4",
  letterSpacing: "0px",
  align: "left",
  transform: "none",
  decoration: "none",
  overflow: "visible",
  lines: 2,
};

const nightTypography: Typography = {
  family: "serif",
  weight: 700,
  italic: true,
  lineHeight: "1.2",
  letterSpacing: "1px",
  align: "center",
  transform: "uppercase",
  decoration: "underline",
  overflow: "clip",
  lines: 4,
};

const baseTypeValue: TypographyToken["value"] = {
  fontSize: 16,
  typography: baseTypography,
};

const nightTypeValue: TypographyToken["value"] = {
  fontSize: 22,
  typography: nightTypography,
};

function validateFile(file: DesignFile): DesignFile {
  return Effect.runSync(
    Effect.gen(function* () {
      const encoded = yield* writeDesign(file);

      return yield* readDesign(encoded);
    }),
  );
}

function layerById(file: DesignFile, id: LayerId): Layer {
  for (const page of file.pages) {
    const found = page.layers.find((layer) => layer.id === id);

    if (found !== undefined) return found;
  }

  throw new Error("Missing layer " + id);
}

function buildMultiPageThemedFile(): DesignFile {
  const pageOneFrameId = LayerId.make("p1-fog-frame");
  const pageOneChildFrameId = LayerId.make("p1-inherited-frame");
  const pageOneBaseFrameId = LayerId.make("p1-base-frame");
  const pageOneNightFrameId = LayerId.make("p1-night-frame");
  const pageOneRootTextId = LayerId.make("p1-root-text");
  const pageOneFogLeafId = LayerId.make("p1-fog-leaf");
  const pageOneBaseLeafId = LayerId.make("p1-base-leaf");
  const pageOneNightTextId = LayerId.make("p1-night-text");
  const pageOneGroupId = LayerId.make("p1-group");
  const pageOneGroupChildId = LayerId.make("p1-group-child");
  const pageTwoRootRectId = LayerId.make("p2-root-rect");
  const pageTwoBaseFrameId = LayerId.make("p2-base-frame");
  const pageTwoBaseTextId = LayerId.make("p2-base-text");
  const pageTwoFogFrameId = LayerId.make("p2-fog-frame");
  const pageTwoFogRectId = LayerId.make("p2-fog-rect");

  const pageOneFogFrame = newLayer(pageOneFrameId, "Frame", box);
  const pageOneInheritedFrame = newLayer(pageOneChildFrameId, "Frame", box, pageOneFrameId);
  const pageOneBaseFrame = newLayer(pageOneBaseFrameId, "Frame", box, pageOneChildFrameId);
  const pageOneNightFrame = newLayer(pageOneNightFrameId, "Frame", box, pageOneBaseFrameId);

  const pageOneRootText: Layer = {
    ...newLayer(pageOneRootTextId, "Text", { x: 0, y: 0, width: 120, height: 80 }),
    fill: "#112233",
    fillToken: brandColor,
    fontSize: baseTypeValue.fontSize,
    typography: baseTypeValue.typography,
    typographyToken: bodyType,
    numberBindings: { width: sizeVar },
  };

  const pageOneFogLeaf: Layer = {
    ...newLayer(
      pageOneFogLeafId,
      "Rectangle",
      { x: 0, y: 0, width: 120, height: 80 },
      pageOneChildFrameId,
    ),
    fill: "#112233",
    fillToken: semanticColor,
    radius: 16,
    numberBindings: { radius: spaceAlias },
  };

  const pageOneBaseLeaf: Layer = {
    ...newLayer(
      pageOneBaseLeafId,
      "Rectangle",
      { x: 0, y: 0, width: 120, height: 80 },
      pageOneBaseFrameId,
    ),
    fill: "#112233",
    fillToken: ctaColor,
    radius: 16,
    numberBindings: { radius: spaceCard },
  };

  const pageOneNightText: Layer = {
    ...newLayer(
      pageOneNightTextId,
      "Text",
      { x: 0, y: 0, width: 120, height: 80 },
      pageOneNightFrameId,
    ),
    fill: "#112233",
    fillToken: ctaColor,
    fontSize: baseTypeValue.fontSize,
    typography: baseTypeValue.typography,
    typographyToken: labelType,
    numberBindings: { width: sizeVar },
  };

  const pageOneGroup: Layer = {
    ...newLayer(pageOneGroupId, "Frame", box, pageOneFrameId),
    group: true,
  };

  const pageOneGroupChild = newLayer(pageOneGroupChildId, "Ellipse", box, pageOneGroupId);

  const pageTwoRootRect: Layer = {
    ...newLayer(pageTwoRootRectId, "Rectangle", { x: 0, y: 0, width: 120, height: 80 }),
    fill: "#112233",
    fillToken: brandColor,
    radius: 16,
    numberBindings: { width: sizeVar, radius: spaceCard },
    locked: true,
    hidden: true,
  };

  const pageTwoBaseFrame = newLayer(pageTwoBaseFrameId, "Frame", box);

  const pageTwoBaseText: Layer = {
    ...newLayer(
      pageTwoBaseTextId,
      "Text",
      { x: 0, y: 0, width: 120, height: 80 },
      pageTwoBaseFrameId,
    ),
    fill: "#112233",
    fillToken: semanticColor,
    fontSize: baseTypeValue.fontSize,
    typography: baseTypeValue.typography,
    typographyToken: labelType,
  };

  const pageTwoFogFrame = newLayer(pageTwoFogFrameId, "Frame", box);

  const pageTwoFogRect: Layer = {
    ...newLayer(
      pageTwoFogRectId,
      "Rectangle",
      { x: 0, y: 0, width: 120, height: 80 },
      pageTwoFogFrameId,
    ),
    fill: "#112233",
    fillToken: brandColor,
    radius: 16,
    numberBindings: { radius: spaceBase },
  };

  const sheet = fromSheet({ version: 1, name: "Bindings Fixture", layers: [] });
  const firstPage = sheet.pages[0];
  const secondPageId = PageId.make("second");

  const initial: DesignFile = {
    ...sheet,
    colorTokens: [
      { id: brandColor, name: "Brand", value: "#112233" },
      { id: semanticColor, name: "Semantic", alias: brandColor, value: "#112233" },
      { id: ctaColor, name: "CTA", alias: semanticColor, value: "#112233" },
    ],
    typographyTokens: [
      { id: bodyType, name: "Body", value: baseTypeValue },
      { id: labelType, name: "Label", alias: bodyType, value: baseTypeValue },
    ],
    numberVariables: [
      { id: spaceBase, name: "Space Base", value: 16 },
      { id: spaceAlias, name: "Space Alias", alias: spaceBase, value: 16 },
      { id: spaceCard, name: "Space Card", alias: spaceAlias, value: 16 },
      { id: sizeVar, name: "Control Width", value: 120 },
    ],
    pages: [
      {
        ...firstPage,
        layers: [
          pageOneFogFrame,
          pageOneInheritedFrame,
          pageOneBaseFrame,
          pageOneNightFrame,
          pageOneRootText,
          pageOneFogLeaf,
          pageOneBaseLeaf,
          pageOneNightText,
          pageOneGroup,
          pageOneGroupChild,
        ],
      },
      {
        id: secondPageId,
        name: "Second",
        layers: [
          pageTwoRootRect,
          pageTwoBaseFrame,
          pageTwoBaseText,
          pageTwoFogFrame,
          pageTwoFogRect,
        ],
      },
    ],
  };

  return Effect.runSync(
    Effect.gen(function* () {
      const withNight = yield* changeTheme(initial, {
        kind: "create",
        id: night,
        name: "Night",
      });

      const withFog = yield* changeTheme(withNight, {
        kind: "create",
        id: fog,
        name: "Fog",
        frameId: pageOneFrameId,
      });

      const withBaseReset = yield* changeTheme(withFog, {
        kind: "frame",
        frameId: pageOneBaseFrameId,
        mode: null,
      });

      const withNestedNight = yield* changeTheme(withBaseReset, {
        kind: "frame",
        frameId: pageOneNightFrameId,
        mode: night,
      });

      const onSecondPage = changePage(withNestedNight, { kind: "select", id: secondPageId });

      const withSecondBase = yield* changeTheme(onSecondPage, {
        kind: "frame",
        frameId: pageTwoBaseFrameId,
        mode: null,
      });

      const withSecondFog = yield* changeTheme(withSecondBase, {
        kind: "frame",
        frameId: pageTwoFogFrameId,
        mode: fog,
      });

      const backOnFirst = changePage(withSecondFog, { kind: "select", id: firstPage.id });

      const withNightColor = yield* changeColorToken(backOnFirst, {
        kind: "edit",
        id: brandColor,
        name: "Brand",
        modeId: night,
        value: "#aabbcc",
      });

      const withNightType = yield* changeTypographyToken(withNightColor, {
        kind: "edit",
        id: bodyType,
        name: "Body",
        modeId: night,
        value: nightTypeValue,
      });

      const withNightSpace = yield* changeNumberVariable(withNightType, {
        kind: "edit",
        id: spaceBase,
        name: "Space Base",
        modeId: night,
        value: 32,
      });

      const withNightSize = yield* changeNumberVariable(withNightSpace, {
        kind: "edit",
        id: sizeVar,
        name: "Control Width",
        modeId: night,
        value: 240,
      });

      return validateFile(withNightSize);
    }),
  );
}

describe("bindingReader", () => {
  it("resolves effective theme modes across pages, inheritance, Base resets, overrides and fallbacks", () => {
    const file = buildMultiPageThemedFile();
    const snapshot = structuredClone(file);
    const read = bindingReader(file);

    const p1Root = read(layerById(file, LayerId.make("p1-root-text")));
    assert.strictEqual(p1Root.effectiveModeId, night);
    assert.deepEqual(p1Root.bindings, {
      fill: { kind: "color", id: brandColor, name: "Brand", alias: null, value: "#aabbcc" },
      typography: {
        kind: "typography",
        id: bodyType,
        name: "Body",
        alias: null,
        value: nightTypeValue,
      },
      width: { kind: "number", id: sizeVar, name: "Control Width", alias: null, value: 240 },
    });

    const p1FogLeaf = read(layerById(file, LayerId.make("p1-fog-leaf")));
    assert.strictEqual(p1FogLeaf.effectiveModeId, fog);
    assert.deepEqual(p1FogLeaf.bindings, {
      fill: {
        kind: "color",
        id: semanticColor,
        name: "Semantic",
        alias: brandColor,
        value: "#112233",
      },
      radius: {
        kind: "number",
        id: spaceAlias,
        name: "Space Alias",
        alias: spaceBase,
        value: 16,
      },
    });

    const p1BaseFrame = read(layerById(file, LayerId.make("p1-base-frame")));
    assert.strictEqual(p1BaseFrame.effectiveModeId, null);
    assert.deepEqual(p1BaseFrame.bindings, {});

    const p1BaseLeaf = read(layerById(file, LayerId.make("p1-base-leaf")));
    assert.strictEqual(p1BaseLeaf.effectiveModeId, null);
    assert.deepEqual(p1BaseLeaf.bindings, {
      fill: {
        kind: "color",
        id: ctaColor,
        name: "CTA",
        alias: semanticColor,
        value: "#112233",
      },
      radius: {
        kind: "number",
        id: spaceCard,
        name: "Space Card",
        alias: spaceAlias,
        value: 16,
      },
    });

    const p1NightText = read(layerById(file, LayerId.make("p1-night-text")));
    assert.strictEqual(p1NightText.effectiveModeId, night);
    assert.deepEqual(p1NightText.bindings, {
      fill: {
        kind: "color",
        id: ctaColor,
        name: "CTA",
        alias: semanticColor,
        value: "#aabbcc",
      },
      typography: {
        kind: "typography",
        id: labelType,
        name: "Label",
        alias: bodyType,
        value: nightTypeValue,
      },
      width: { kind: "number", id: sizeVar, name: "Control Width", alias: null, value: 240 },
    });

    const p1GroupChild = read(layerById(file, LayerId.make("p1-group-child")));
    assert.strictEqual(p1GroupChild.effectiveModeId, fog);
    assert.deepEqual(p1GroupChild.bindings, {});

    const p2RootRect = read(layerById(file, LayerId.make("p2-root-rect")));
    assert.strictEqual(p2RootRect.effectiveModeId, night);
    assert.deepEqual(p2RootRect.bindings, {
      fill: { kind: "color", id: brandColor, name: "Brand", alias: null, value: "#aabbcc" },
      width: { kind: "number", id: sizeVar, name: "Control Width", alias: null, value: 240 },
      radius: {
        kind: "number",
        id: spaceCard,
        name: "Space Card",
        alias: spaceAlias,
        value: 32,
      },
    });

    const p2BaseText = read(layerById(file, LayerId.make("p2-base-text")));
    assert.strictEqual(p2BaseText.effectiveModeId, null);
    assert.deepEqual(p2BaseText.bindings, {
      fill: {
        kind: "color",
        id: semanticColor,
        name: "Semantic",
        alias: brandColor,
        value: "#112233",
      },
      typography: {
        kind: "typography",
        id: labelType,
        name: "Label",
        alias: bodyType,
        value: baseTypeValue,
      },
    });

    const p2FogRect = read(layerById(file, LayerId.make("p2-fog-rect")));
    assert.strictEqual(p2FogRect.effectiveModeId, fog);
    assert.deepEqual(p2FogRect.bindings, {
      fill: { kind: "color", id: brandColor, name: "Brand", alias: null, value: "#112233" },
      radius: { kind: "number", id: spaceBase, name: "Space Base", alias: null, value: 16 },
    });

    assert.deepEqual(file, snapshot);
  });

  it("exposes every bound NumberProperty directly and omits all unbound properties", () => {
    const flexFrameId = LayerId.make("flex-frame");
    const gridFrameId = LayerId.make("grid-frame");
    const textLayerId = LayerId.make("styled-text");
    const plainRectId = LayerId.make("plain-rect");

    const flexFrame: Layer = {
      ...newLayer(flexFrameId, "Frame", { x: 0, y: 0, width: 120, height: 120 }),
      fill: "#112233",
      fillToken: brandColor,
      radius: 8,
      layout: {
        direction: "row",
        gap: 16,
        padding: 16,
        align: "start",
        justify: "start",
        wrap: { enabled: true, gap: 16, align: "start" },
      },
      numberBindings: {
        width: sizeVar,
        height: sizeVar,
        gap: spaceBase,
        lineGap: spaceAlias,
        padding: spaceCard,
        radius: cornerVar,
      },
    };

    const gridFrame: Layer = {
      ...newLayer(gridFrameId, "Frame", { x: 160, y: 0, width: 200, height: 150 }),
      radius: { topLeft: 8, topRight: 8, bottomRight: 16, bottomLeft: 16 },
      layout: {
        direction: "grid",
        gap: 16,
        padding: 16,
        align: "start",
        justify: "start",
        grid: {
          columns: "1fr",
          rows: "auto",
          rowGap: 16,
          autoFlow: "row",
        },
      },
      numberBindings: {
        gap: spaceBase,
        lineGap: spaceCard,
        padding: spaceAlias,
        topLeft: cornerVar,
        topRight: cornerVar,
        bottomRight: spaceBase,
        bottomLeft: spaceAlias,
      },
    };

    const textLayer: Layer = {
      ...newLayer(textLayerId, "Text", { x: 0, y: 0, width: 120, height: 120 }),
      fill: "#112233",
      fillToken: semanticColor,
      fontSize: baseTypeValue.fontSize,
      typography: baseTypeValue.typography,
      typographyToken: bodyType,
      numberBindings: { width: sizeVar, height: sizeVar },
    };

    const plainRect = newLayer(plainRectId, "Rectangle", box);

    const sheet = fromSheet({ version: 1, name: "All Number Properties", layers: [] });

    const file = validateFile({
      ...sheet,
      pages: [{ ...sheet.pages[0], layers: [flexFrame, gridFrame, textLayer, plainRect] }],
      colorTokens: [
        { id: brandColor, name: "Brand", value: "#112233" },
        { id: semanticColor, name: "Semantic", alias: brandColor, value: "#112233" },
      ],
      typographyTokens: [{ id: bodyType, name: "Body", value: baseTypeValue }],
      numberVariables: [
        { id: spaceBase, name: "Space Base", value: 16 },
        { id: spaceAlias, name: "Space Alias", alias: spaceBase, value: 16 },
        { id: spaceCard, name: "Space Card", alias: spaceAlias, value: 16 },
        { id: cornerVar, name: "Corner", value: 8 },
        { id: sizeVar, name: "Size", value: 120 },
      ],
    });

    const read = bindingReader(file);

    const size = { kind: "number" as const, id: sizeVar, name: "Size", alias: null, value: 120 };

    const corner = {
      kind: "number" as const,
      id: cornerVar,
      name: "Corner",
      alias: null,
      value: 8,
    };

    const space = {
      kind: "number" as const,
      id: spaceBase,
      name: "Space Base",
      alias: null,
      value: 16,
    };

    const alias = { ...space, id: spaceAlias, name: "Space Alias", alias: spaceBase };
    const card = { ...space, id: spaceCard, name: "Space Card", alias: spaceAlias };

    const brand = {
      kind: "color" as const,
      id: brandColor,
      name: "Brand",
      alias: null,
      value: "#112233",
    };

    assert.deepEqual(read(layerById(file, flexFrameId)), {
      effectiveModeId: null,
      bindings: {
        fill: brand,
        width: size,
        height: size,
        gap: space,
        lineGap: alias,
        padding: card,
        radius: corner,
      },
    });
    assert.deepEqual(read(layerById(file, gridFrameId)), {
      effectiveModeId: null,
      bindings: {
        gap: space,
        lineGap: card,
        padding: alias,
        topLeft: corner,
        topRight: corner,
        bottomRight: space,
        bottomLeft: alias,
      },
    });
    assert.deepEqual(read(layerById(file, textLayerId)), {
      effectiveModeId: null,
      bindings: {
        width: size,
        height: size,
        fill: { ...brand, id: semanticColor, name: "Semantic", alias: brandColor },
        typography: {
          kind: "typography",
          id: bodyType,
          name: "Body",
          alias: null,
          value: baseTypeValue,
        },
      },
    });
    assert.deepEqual(read(layerById(file, plainRectId)), { effectiveModeId: null, bindings: {} });
  });

  it("handles document Base mode with scoped frame overrides and produces JSON-compatible typed results", () => {
    const frameId = LayerId.make("scoped-frame");
    const childTextId = LayerId.make("scoped-text");
    const siblingTextId = LayerId.make("base-text");

    const frame = newLayer(frameId, "Frame", box);
    const baseText = newLayer(childTextId, "Text", box, frameId);
    const defaultStyle = typeStyleOf(baseText);

    const childText: Layer = {
      ...baseText,
      fill: "#22222a",
      fillToken: brandColor,
      typographyToken: bodyType,
    };

    const siblingText: Layer = {
      ...newLayer(siblingTextId, "Text", box),
      fill: "#22222a",
      fillToken: brandColor,
      typographyToken: bodyType,
    };

    const sheet = fromSheet({ version: 1, name: "Base Document", layers: [] });

    const initial: DesignFile = {
      ...sheet,
      pages: [{ ...sheet.pages[0], layers: [frame, childText, siblingText] }],
      colorTokens: [{ id: brandColor, name: "Brand", value: "#22222a" }],
      typographyTokens: [{ id: bodyType, name: "Body", value: defaultStyle }],
    };

    const file = Effect.runSync(
      Effect.gen(function* () {
        const withFrameNight = yield* changeTheme(initial, {
          kind: "create",
          id: night,
          name: "Night",
          frameId,
        });

        const withNightColor = yield* changeColorToken(withFrameNight, {
          kind: "edit",
          id: brandColor,
          name: "Brand",
          modeId: night,
          value: "#f0f4ff",
        });

        const withNightType = yield* changeTypographyToken(withNightColor, {
          kind: "edit",
          id: bodyType,
          name: "Body",
          modeId: night,
          value: { ...defaultStyle, fontSize: 36 },
        });

        return validateFile(withNightType);
      }),
    );

    const read = bindingReader(file);
    const [scopedFrame, scopedChild, baseSibling] = activePage(file).layers;

    if (scopedFrame === undefined || scopedChild === undefined || baseSibling === undefined)
      assert.fail("Missing test layers");

    const scopedResult = read(scopedChild);
    const siblingResult = read(baseSibling);

    assert.strictEqual(read(scopedFrame).effectiveModeId, night);
    assert.strictEqual(scopedResult.effectiveModeId, night);
    assert.strictEqual(scopedResult.bindings.fill?.value, "#f0f4ff");
    assert.strictEqual(scopedResult.bindings.typography?.kind, "typography");

    if (scopedResult.bindings.typography?.kind === "typography") {
      assert.strictEqual(scopedResult.bindings.typography.value.fontSize, 36);
      assert.deepEqual(scopedResult.bindings.typography.value.typography, defaultStyle.typography);
    }

    assert.strictEqual(siblingResult.effectiveModeId, null);
    assert.strictEqual(siblingResult.bindings.fill?.value, "#22222a");
    assert.strictEqual(siblingResult.bindings.typography?.kind, "typography");

    if (siblingResult.bindings.typography?.kind === "typography") {
      assert.strictEqual(siblingResult.bindings.typography.value.fontSize, defaultStyle.fontSize);
    }

    // Compile-time and runtime verification of JSON compatibility without casts.
    const jsonResult: Schema.JsonObject = scopedResult;
    const jsonBindings: Schema.JsonObject = scopedResult.bindings;
    assert.isTrue(Schema.is(Schema.JsonObject)(jsonResult));
    assert.isTrue(Schema.is(Schema.JsonObject)(jsonBindings));
    assert.deepEqual(JSON.parse(JSON.stringify(scopedResult)), scopedResult);
    assert.deepEqual(JSON.parse(JSON.stringify(siblingResult)), siblingResult);
  });

  it("reports color token bindings across every layer color site and page fill", () => {
    const base = fromSheet({ version: 1, name: "All Colors", layers: [] });

    const card: Layer = {
      ...newLayer(LayerId.make("card"), "Frame", box),
      fill: "#112233",
      fillToken: brandColor,
      fillStack: {
        above: [
          { fill: "#112233", fillToken: semanticColor, fillEnabled: true, fillOpacity: 1 },
          {
            fill: {
              kind: "linear",
              angle: 90,
              stops: [
                { color: "#112233", colorToken: brandColor, opacity: 1, position: 0 },
                { color: "#112233", colorToken: ctaColor, opacity: 1, position: 100 },
              ],
            },
            fillEnabled: true,
            fillOpacity: 1,
          },
        ],
        below: [],
      },
      border: {
        width: 2,
        color: "#112233",
        colorToken: brandColor,
        sides: {
          right: { width: 2, color: "#112233", colorToken: semanticColor },
          bottom: { width: 0, color: "#112233" },
          left: { width: 2, color: "#112233", colorToken: ctaColor },
        },
      },
      outline: { width: 1, color: "#112233", colorToken: ctaColor },
      shadows: [
        {
          x: 0,
          y: 2,
          blur: 4,
          spread: 0,
          inset: false,
          visible: true,
          color: "#112233",
          colorToken: brandColor,
          opacity: 0.5,
        },
      ],
    };

    const textLayer: Layer = {
      ...newLayer(LayerId.make("title"), "Text", box),
      text: "Hello world",
      fill: "#112233",
      fillToken: brandColor,
      textStroke: { width: 1, color: "#112233", colorToken: semanticColor, enabled: true },
      typography: {
        ...baseTypography,
        decoration: "underline",
        underline: { color: "#112233", colorToken: ctaColor },
      },
      runs: [{ start: 0, end: 5, color: "#112233", colorToken: semanticColor }],
    };

    const file: DesignFile = {
      ...base,
      colorTokens: [
        { id: brandColor, name: "Brand", value: "#112233" },
        { id: semanticColor, name: "Semantic", value: "#112233", alias: brandColor },
        { id: ctaColor, name: "CTA", value: "#112233", alias: semanticColor },
      ],
      pages: [
        {
          ...base.pages[0],
          fill: { color: "#112233", colorToken: brandColor, opacity: 1 },
          layers: [card, textLayer],
        },
      ],
    };

    const read = bindingReader(file);
    const cardBindings = read(card).bindings;
    assert.strictEqual(cardBindings.fill?.id, brandColor);
    assert.strictEqual(cardBindings["fillStack.above[0]"]?.id, semanticColor);
    assert.strictEqual(cardBindings["fillStack.above[1].stops[0]"]?.id, brandColor);
    assert.strictEqual(cardBindings["fillStack.above[1].stops[1]"]?.id, ctaColor);
    assert.strictEqual(cardBindings["border.top"]?.id, brandColor);
    assert.strictEqual(cardBindings["border.right"]?.id, semanticColor);
    assert.strictEqual(cardBindings["border.left"]?.id, ctaColor);
    assert.strictEqual(cardBindings.outline?.id, ctaColor);
    assert.strictEqual(cardBindings["shadows[0]"]?.id, brandColor);

    const textBindings = read(textLayer).bindings;
    assert.strictEqual(textBindings.textStroke?.id, semanticColor);
    assert.strictEqual(textBindings.underline?.id, ctaColor);
    assert.strictEqual(textBindings["runs[0]"]?.id, semanticColor);

    const pages = describePages(file);
    const firstPage = pages[0];
    assert.isTrue(firstPage?.type === "page");

    if (firstPage?.type === "page") {
      assert.strictEqual(firstPage.fill?.colorToken, brandColor);
      assert.strictEqual(firstPage.fillBinding?.id, brandColor);
      assert.strictEqual(firstPage.fillBinding?.name, "Brand");
    }
  });
});
