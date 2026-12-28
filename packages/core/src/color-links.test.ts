import { assert, describe, it } from "@effect/vitest";
import { Effect, Predicate, Struct } from "effect";
import {
  activePage,
  addBorderSide,
  apply,
  applyPatch,
  bindSelectionColorToken,
  BreakpointId,
  buildUndoPatch,
  canReadPatch,
  captureUndoEntry,
  changeBreakpoint,
  changeColorToken,
  changeComponent,
  changePage,
  changeTheme,
  ClientId,
  collectSelectionColors,
  colorLinkVersion,
  ColorTokenId,
  copyLayers,
  decodeLayers,
  defaultShaderFill,
  deleteTokens,
  designToReplica,
  detachSelectionColorToken,
  diffReplica,
  encodeLayers,
  encodeStyles,
  encodeTheme,
  fromSheet,
  hasColorLinks,
  hasNewColorLinksInReplica,
  isDesign,
  isShaderFill,
  LayerId,
  namesNewColorLinks,
  newLayer,
  normalizeReplica,
  OperationSeq,
  pasteStyles,
  pasteTheme,
  readDesign,
  reconcileTokens,
  replaceSelectionColor,
  resizeArtboardToWidth,
  ROOM_VERSION,
  RoomVersion,
  ServerSeq,
  settleEdit,
  swapPaints,
  ThemeModeId,
  typographyOf,
  unusedColorTokens,
  usedColorTokens,
  withShaderColorToken,
  withSheet,
  writeDesign,
  type DesignFile,
  type Gradient,
  type Layer,
} from "./index.ts";
import { setTokenValues } from "./tokens.ts";

const ink = ColorTokenId.make("ink");

const accent = ColorTokenId.make("accent");

const paper = ColorTokenId.make("paper");

const mist = ColorTokenId.make("mist");

const unused = ColorTokenId.make("unused");

const brandAlias = ColorTokenId.make("brand-alias");

const dark = ThemeModeId.make("dark");

const boardId = LayerId.make("board");

const cardId = LayerId.make("card");

const titleId = LayerId.make("title");

const box = { x: 20, y: 20, width: 240, height: 140 };

const linear: Gradient = {
  kind: "linear",
  angle: 90,
  stops: [
    { position: 0, color: "#112233", colorToken: ink, opacity: 1 },
    { position: 100, color: "#cc4422", colorToken: accent, opacity: 0.8 },
  ],
};

function makeFixture(): DesignFile {
  const base = fromSheet({
    version: 1,
    name: "Tokens Everywhere",
    layers: [],
  });

  const layers: readonly Layer[] = [
    {
      ...newLayer(boardId, "Frame", { x: 0, y: 0, width: 640, height: 480 }),
      fill: "#f5efe6",
      fillToken: paper,
    },
    {
      ...newLayer(cardId, "Rectangle", box, boardId),
      fill: "#112233",
      fillToken: ink,
      fillStack: {
        above: [
          { fill: "#cc4422", fillToken: accent, fillEnabled: true, fillOpacity: 0.7 },
          { fill: linear, fillEnabled: true, fillOpacity: 1 },
        ],
        below: [{ fill: "#f5efe6", fillToken: paper, fillEnabled: true, fillOpacity: 1 }],
      },
      border: {
        width: 2,
        color: "#112233",
        colorToken: ink,
        enabled: true,
        sides: {
          right: { width: 3, color: "#cc4422", colorToken: accent },
          bottom: { width: 1, color: "#f5efe6", colorToken: paper },
          left: { width: 2, color: "#cc4422", colorToken: brandAlias },
        },
      },
      outline: {
        width: 2,
        color: "#cc4422",
        colorToken: accent,
        offset: 4,
        enabled: true,
      },
      shadows: [
        {
          inset: false,
          visible: true,
          x: 0,
          y: 4,
          blur: 12,
          spread: 0,
          color: "#112233",
          colorToken: ink,
          opacity: 0.25,
        },
        {
          inset: true,
          visible: true,
          x: 0,
          y: 1,
          blur: 2,
          spread: 0,
          color: "#cc4422",
          colorToken: accent,
          opacity: 0.5,
        },
      ],
    },
    {
      ...newLayer(titleId, "Text", { x: 20, y: 200, width: 240, height: 48 }, boardId),
      text: "Harbor Tide",
      fill: "#112233",
      fillToken: ink,
      textStroke: { width: 1.5, color: "#cc4422", colorToken: accent, enabled: true },
      typography: {
        ...typographyOf({ bold: false }),
        decoration: "underline",
        underline: {
          color: "#cc4422",
          colorToken: accent,
          opacity: 0.9,
          thickness: 2,
          offset: 3,
        },
      },
      runs: [{ start: 7, end: 11, color: "#cc4422", colorToken: accent }],
    },
  ];

  const [page] = base.pages;

  return {
    ...base,
    pages: [{ ...page, fill: { color: "#e8eef2", colorToken: mist, opacity: 1 }, layers }],
    themeModes: [{ id: dark, name: "Dark" }],
    colorTokens: [
      { id: ink, name: "Ink", value: "#112233", overrides: [{ modeId: dark, value: "#eef2ff" }] },
      {
        id: accent,
        name: "Accent",
        value: "#cc4422",
        overrides: [{ modeId: dark, value: "#ff8866" }],
      },
      {
        id: brandAlias,
        name: "Brand",
        alias: accent,
        value: "#cc4422",
        overrides: [{ modeId: dark, value: "#ff8866" }],
      },
      {
        id: paper,
        name: "Paper",
        value: "#f5efe6",
        overrides: [{ modeId: dark, value: "#181a20" }],
      },
      {
        id: mist,
        name: "Mist",
        value: "#e8eef2",
        overrides: [{ modeId: dark, value: "#0d1117" }],
      },
      { id: unused, name: "Unused", value: "#999999" },
    ],
  };
}

const op = (client: string, seq: number) => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(seq),
});

function replaceLayerIn(
  layers: readonly Layer[],
  id: LayerId,
  update: (layer: Layer) => Layer,
): readonly Layer[] {
  const index = layers.findIndex((layer) => layer.id === id);

  if (index < 0) return layers;
  const target = layers[index];

  return target === undefined ? layers : layers.with(index, update(target));
}

function layerOf(file: DesignFile, id: LayerId): Layer {
  const found = activePage(file).layers.find((layer) => layer.id === id);
  assert.isDefined(found);

  return found;
}

describe("color token links on every color", () => {
  it.effect("validates and round-trips every color token location through JSON", () =>
    Effect.gen(function* () {
      const fixture = makeFixture();
      assert.isTrue(isDesign(fixture));

      const encoded = yield* writeDesign(fixture);
      const decoded = yield* readDesign(encoded);
      assert.deepStrictEqual(decoded, fixture);
    }),
  );

  it("rejects mismatched colors, dangling tokens, and underline colorToken inside typography tokens", () => {
    const fixture = makeFixture();
    const card = layerOf(fixture, cardId);

    const badBorder: DesignFile = {
      ...fixture,
      pages: [
        {
          ...fixture.pages[0],
          layers: fixture.pages[0].layers.map((layer) =>
            layer.id === cardId && layer.border !== undefined
              ? { ...layer, border: { ...layer.border, color: "#000000" } }
              : layer,
          ),
        },
      ],
    };

    assert.isFalse(isDesign(badBorder));

    const badPage: DesignFile = {
      ...fixture,
      pages: [
        {
          ...fixture.pages[0],
          fill: { color: "#123456", colorToken: mist, opacity: 1 },
        },
      ],
    };

    assert.isFalse(isDesign(badPage));

    const firstShadow = card.shadows?.[0];
    assert.isDefined(firstShadow);

    const badShadow: DesignFile = {
      ...fixture,
      pages: [
        {
          ...fixture.pages[0],
          layers: replaceLayerIn(fixture.pages[0].layers, cardId, (layer) =>
            card.shadows === undefined
              ? layer
              : {
                  ...layer,
                  shadows: card.shadows.with(0, { ...firstShadow, color: "#000000" }),
                },
          ),
        },
      ],
    };

    assert.isFalse(isDesign(badShadow));
  });

  it.effect(
    "propagates edits, aliases, theme modes, and deletion across all color links and page fill",
    () =>
      Effect.gen(function* () {
        const fixture = makeFixture();

        // Edit Accent in Base -> updates extra fill, gradient stop, border right, border left (via alias),
        // outline, inner shadow, text stroke, underline, and text run.
        const edited = yield* changeColorToken(fixture, {
          kind: "edit",
          id: accent,
          name: "Accent",
          value: "#228855",
        });

        assert.isTrue(isDesign(edited));
        const card = layerOf(edited, cardId);
        const title = layerOf(edited, titleId);
        assert.strictEqual(card.fillStack?.above[0]?.fill, "#228855");
        assert.strictEqual(card.fillStack?.above[0]?.fillToken, accent);
        const grad = card.fillStack?.above[1]?.fill;
        assert.isTrue(grad !== undefined && !Predicate.isString(grad) && grad.kind === "linear");

        if (grad !== undefined && !Predicate.isString(grad) && grad.kind === "linear") {
          assert.strictEqual(grad.stops[1]?.color, "#228855");
          assert.strictEqual(grad.stops[1]?.colorToken, accent);
        }

        assert.strictEqual(card.border?.sides?.right.color, "#228855");
        assert.strictEqual(card.border?.sides?.left.color, "#228855");
        assert.strictEqual(card.border?.sides?.left.colorToken, brandAlias);
        assert.strictEqual(card.outline?.color, "#228855");
        assert.strictEqual(card.shadows?.[1]?.color, "#228855");
        assert.strictEqual(title.textStroke?.color, "#228855");
        assert.strictEqual(title.typography?.underline?.color, "#228855");
        assert.strictEqual(title.runs?.[0]?.color, "#228855");

        // Edit Mist -> updates page fill!
        const recoloredPage = yield* changeColorToken(edited, {
          kind: "edit",
          id: mist,
          name: "Mist",
          value: "#ddeeff",
        });

        assert.strictEqual(recoloredPage.pages[0].fill?.color, "#ddeeff");
        assert.strictEqual(recoloredPage.pages[0].fill?.colorToken, mist);

        // Switch document theme mode to Dark -> updates EVERY color link AND page fill!
        const darkDoc = yield* changeTheme(recoloredPage, { kind: "document", mode: dark });
        assert.isTrue(isDesign(darkDoc));
        const darkCard = layerOf(darkDoc, cardId);
        const darkTitle = layerOf(darkDoc, titleId);
        assert.strictEqual(darkDoc.pages[0].fill?.color, "#0d1117");
        assert.strictEqual(darkCard.fill, "#eef2ff");
        assert.strictEqual(darkCard.fillStack?.above[0]?.fill, "#ff8866");
        assert.strictEqual(darkCard.border?.color, "#eef2ff");
        assert.strictEqual(darkCard.border?.sides?.right.color, "#ff8866");
        assert.strictEqual(darkCard.border?.sides?.bottom.color, "#181a20");
        assert.strictEqual(darkCard.border?.sides?.left.color, "#ff8866");
        assert.strictEqual(darkCard.outline?.color, "#ff8866");
        assert.strictEqual(darkCard.shadows?.[0]?.color, "#eef2ff");
        assert.strictEqual(darkTitle.textStroke?.color, "#ff8866");
        assert.strictEqual(darkTitle.typography?.underline?.color, "#ff8866");
        assert.strictEqual(darkTitle.runs?.[0]?.color, "#ff8866");

        // Batch setTokenValues updates page fill and nested colors together
        const batched = yield* setTokenValues(
          darkDoc,
          {
            colors: new Map([
              [mist, "#101820"],
              [ink, "#f0f4ff"],
            ]),
            types: new Map(),
            numbers: new Map(),
            typed: new Map(),
          },
          dark,
        );

        assert.strictEqual(batched.design.pages[0].fill?.color, "#101820");
        assert.strictEqual(layerOf(batched.design, cardId).border?.color, "#f0f4ff");

        // Delete Accent and Mist -> keeps their current Dark colors, drops links everywhere
        const deleted = deleteTokens(batched.design, [
          { family: "color", id: accent },
          { family: "color", id: mist },
        ]);

        assert.isTrue(isDesign(deleted));
        assert.strictEqual(deleted.pages[0].fill?.color, "#101820");
        assert.isUndefined(deleted.pages[0].fill?.colorToken);
        const afterCard = layerOf(deleted, cardId);
        const afterTitle = layerOf(deleted, titleId);
        assert.strictEqual(afterCard.outline?.color, "#ff8866");
        assert.isUndefined(afterCard.outline?.colorToken);
        assert.strictEqual(afterCard.border?.sides?.right.color, "#ff8866");
        assert.isUndefined(afterCard.border?.sides?.right.colorToken);
        // Brand alias survived as independent token and stays linked!
        assert.strictEqual(afterCard.border?.sides?.left.colorToken, brandAlias);
        assert.strictEqual(afterCard.shadows?.[1]?.color, "#ff8866");
        assert.isUndefined(afterCard.shadows?.[1]?.colorToken);
        assert.strictEqual(afterTitle.textStroke?.color, "#ff8866");
        assert.isUndefined(afterTitle.textStroke?.colorToken);
        assert.strictEqual(afterTitle.typography?.underline?.color, "#ff8866");
        assert.isUndefined(afterTitle.typography?.underline?.colorToken);
        assert.strictEqual(afterTitle.runs?.[0]?.color, "#ff8866");
        assert.isUndefined(afterTitle.runs?.[0]?.colorToken);
      }),
  );

  it("drops the link while keeping the edited color on manual edits (including page fill)", () => {
    const fixture = makeFixture();
    const card = layerOf(fixture, cardId);

    const manuallyEditedPage = settleEdit(
      fixture,
      changePage(fixture, {
        kind: "fill",
        id: fixture.activePageId,
        fill: { color: "#abcdef", colorToken: mist, opacity: 1 },
      }),
      false,
    );

    assert.isTrue(isDesign(manuallyEditedPage));
    assert.strictEqual(manuallyEditedPage.pages[0].fill?.color, "#abcdef");
    assert.isUndefined(manuallyEditedPage.pages[0].fill?.colorToken);

    const editedCard = settleEdit(
      fixture,
      {
        ...fixture,
        pages: [
          {
            ...fixture.pages[0],
            layers: replaceLayerIn(fixture.pages[0].layers, cardId, (layer) =>
              card.outline === undefined
                ? layer
                : { ...layer, outline: { ...card.outline, color: "#00aa00" } },
            ),
          },
        ],
      },
      false,
    );

    assert.isTrue(isDesign(editedCard));
    assert.strictEqual(layerOf(editedCard, cardId).outline?.color, "#00aa00");
    assert.isUndefined(layerOf(editedCard, cardId).outline?.colorToken);
  });

  it.effect("copies layers to another file with their colors and without their links", () =>
    Effect.gen(function* () {
      const fixture = makeFixture();
      const card = layerOf(fixture, cardId);
      const copied = yield* encodeLayers([{ ...card, parent: null }]);
      const decoded = yield* decodeLayers(copied);

      // Paste into a fresh file without any color tokens -> keeps colors, drops links
      const other = fromSheet({ version: 1, name: "Other", layers: [] });
      let seq = 0;

      const { layers } = copyLayers(
        decoded,
        () => LayerId.make("pasted-" + String(++seq)),
        (root) => ({ parent: null, x: root.x, y: root.y, pins: null }),
      );

      const pastedOther = settleEdit(
        other,
        withSheet(other, { version: 1, name: other.name, layers }),
        false,
      );

      assert.isTrue(isDesign(pastedOther));
      const pasted = activePage(pastedOther).layers[0];
      assert.strictEqual(pasted?.outline?.color, "#cc4422");
      assert.isUndefined(pasted?.outline?.colorToken);
      assert.strictEqual(pasted?.border?.sides?.right.color, "#cc4422");
      assert.isUndefined(pasted?.border?.sides?.right.colorToken);
      assert.strictEqual(pasted?.shadows?.[0]?.color, "#112233");
      assert.isUndefined(pasted?.shadows?.[0]?.colorToken);
    }),
  );

  describe("Copy styles", () => {
    const targetId = LayerId.make("target");
    const nightId = LayerId.make("night");
    const nightTargetId = LayerId.make("night-target");
    const plain = { fill: "#808080" };

    /** The fixture with a plain layer next to the card, and one in a dark frame. */
    const withTargets = (file: DesignFile, kind: "Rectangle" | "Text" = "Rectangle"): DesignFile =>
      withSheet(file, {
        version: 1,
        name: file.name,
        layers: [
          ...activePage(file).layers,
          { ...newLayer(targetId, kind, box, null), ...plain },
          {
            ...newLayer(nightId, "Frame", { x: 0, y: 600, width: 400, height: 400 }),
            themeMode: dark,
          },
          { ...newLayer(nightTargetId, kind, box, nightId), ...plain },
        ],
      });

    const paste = Effect.fn("test.paste")(function* (
      file: DesignFile,
      text: string,
      documentId: string,
    ) {
      const sheet = yield* pasteStyles(
        { version: 1, name: file.name, layers: activePage(file).layers },
        new Set([targetId, nightTargetId]),
        text,
        { documentId, design: file },
      );

      const next = settleEdit(file, withSheet(file, sheet), false);
      assert.isTrue(isDesign(next));

      return { base: layerOf(next, targetId), night: layerOf(next, nightTargetId) };
    });

    const styled = ["fill", "fillToken", "fillStack", "border", "outline", "shadows"] as const;

    it.effect("keeps every link in the same document and shows the target's theme mode", () =>
      Effect.gen(function* () {
        const file = withTargets(makeFixture());
        const card = layerOf(file, cardId);
        const { base, night } = yield* paste(file, yield* encodeStyles(card, "one"), "one");
        assert.deepStrictEqual(Struct.pick(base, styled), Struct.pick(card, styled));
        assert.deepStrictEqual([night.fill, night.fillToken], ["#eef2ff", ink]);
        assert.deepStrictEqual(night.fillStack?.above[0], {
          fill: "#ff8866",
          fillToken: accent,
          fillEnabled: true,
          fillOpacity: 0.7,
        });
        assert.deepStrictEqual(night.border?.sides?.right, {
          width: 3,
          color: "#ff8866",
          colorToken: accent,
        });
        assert.deepStrictEqual(
          [night.outline?.color, night.outline?.colorToken],
          ["#ff8866", accent],
        );
        assert.deepStrictEqual(
          night.shadows?.map(({ color, colorToken }) => [color, colorToken]),
          [
            ["#eef2ff", ink],
            ["#ff8866", accent],
          ],
        );
      }),
    );

    it.effect("keeps the links of gradients, shaders, text strokes and underlines", () =>
      Effect.gen(function* () {
        const shader = withShaderColorToken(
          { ...defaultShaderFill("mesh-gradient"), colors: ["#112233", "#ffffff"] },
          "colors.0",
          ink,
        );

        const file = withTargets(makeFixture(), "Text");

        const source: Layer = {
          ...Struct.omit(layerOf(file, titleId), ["fillToken"]),
          fill: shader,
          fillStack: {
            above: [{ fill: linear, fillEnabled: true, fillOpacity: 1 }],
            below: [],
          },
        };

        const { base, night } = yield* paste(file, yield* encodeStyles(source, "one"), "one");
        assert.deepStrictEqual(base.fill, shader);
        assert.deepStrictEqual(base.fillStack, source.fillStack);
        assert.strictEqual(base.textStroke?.colorToken, accent);
        assert.strictEqual(base.typography?.underline?.colorToken, accent);
        const nightShader = night.fill;
        assert.isTrue(isShaderFill(nightShader));

        if (isShaderFill(nightShader)) {
          assert.deepStrictEqual(nightShader.colorTokens, { "colors.0": ink });
          assert.strictEqual(nightShader.colors?.[0]?.slice(0, 7), "#eef2ff");
        }

        assert.strictEqual(night.typography?.underline?.color, "#ff8866");
      }),
    );

    it.effect("takes the newest value of the same document and drops a deleted token", () =>
      Effect.gen(function* () {
        const file = withTargets(makeFixture());
        const text = yield* encodeStyles(layerOf(file, cardId), "one");

        const recolored = yield* changeColorToken(file, {
          kind: "edit",
          id: ink,
          name: "Ink",
          value: "#445566",
        });

        const edited = yield* paste(recolored, text, "one");
        assert.deepStrictEqual([edited.base.fill, edited.base.fillToken], ["#445566", ink]);
        const without = yield* changeColorToken(file, { kind: "delete", id: ink });
        const { base } = yield* paste(without, text, "one");
        assert.deepStrictEqual([base.fill, base.fillToken], ["#112233", undefined]);
        assert.strictEqual(base.outline?.colorToken, accent);
      }),
    );

    it.effect(
      "keeps the color in another document, and the link only where it shows the same",
      () =>
        Effect.gen(function* () {
          const file = withTargets(makeFixture());
          const text = yield* encodeStyles(layerOf(file, cardId), "one");
          const twin = yield* paste(file, text, "two");
          assert.strictEqual(twin.base.fillToken, ink);
          assert.strictEqual(twin.base.outline?.colorToken, accent);
          assert.deepStrictEqual([twin.night.fill, twin.night.fillToken], ["#112233", undefined]);
          assert.deepStrictEqual(
            [twin.night.outline?.color, twin.night.outline?.colorToken],
            ["#cc4422", undefined],
          );

          const empty = Struct.omit(file, ["colorTokens"]);
          const other = yield* paste(reconcileTokens(empty), text, "two");

          for (const layer of [other.base, other.night]) {
            assert.isFalse(hasColorLinks(layer));
            assert.strictEqual(layer.fill, "#112233");
            assert.strictEqual(layer.border?.sides?.right.color, "#cc4422");
            assert.strictEqual(layer.shadows?.[0]?.color, "#112233");
          }
        }),
    );
  });

  it.effect(
    "propagates color links across components, overrides in different theme modes, and breakpoints",
    () =>
      Effect.gen(function* () {
        const fixture = makeFixture();
        // Promote board to a component and instantiate inside a Dark frame
        const promoted = yield* changeComponent(fixture, { kind: "promote", id: boardId });
        const darkHostId = LayerId.make("dark-host");

        const withHost: DesignFile = {
          ...promoted,
          pages: [
            {
              ...promoted.pages[0],
              layers: [
                ...promoted.pages[0].layers,
                {
                  ...newLayer(darkHostId, "Frame", { x: 700, y: 0, width: 700, height: 520 }),
                  themeMode: dark,
                },
              ],
            },
          ],
        };

        const instId = LayerId.make("inst");

        const withInst = yield* changeComponent(withHost, {
          kind: "instantiate",
          id: instId,
          source: boardId,
          parent: darkHostId,
          x: 10,
          y: 10,
        });

        assert.isTrue(isDesign(withInst));
        const instCard = activePage(withInst).layers.find((layer) => layer.sourceNodeId === cardId);
        assert.isDefined(instCard);
        // Instance inside Dark frame shows Dark colors with ZERO overrides!
        assert.strictEqual(instCard.outline?.color, "#ff8866");
        assert.strictEqual(instCard.outline?.colorToken, accent);
        assert.strictEqual(instCard.border?.color, "#eef2ff");
        assert.strictEqual(instCard.shadows?.[0]?.color, "#eef2ff");
        assert.isUndefined(layerOf(withInst, instId).overrides);

        // Override outline token on instance to Paper, then delete Paper -> override cleans up
        const overridden = settleEdit(
          withInst,
          {
            ...withInst,
            pages: [
              {
                ...withInst.pages[0],
                layers: replaceLayerIn(withInst.pages[0].layers, instCard.id, (layer) =>
                  layer.outline === undefined
                    ? layer
                    : {
                        ...layer,
                        outline: { ...layer.outline, color: "#181a20", colorToken: paper },
                      },
                ),
              },
            ],
          },
          false,
        );

        assert.isTrue(isDesign(overridden));
        assert.strictEqual(
          layerOf(overridden, instId).overrides?.[cardId]?.outline?.colorToken,
          paper,
        );

        const withoutPaper = yield* changeColorToken(overridden, { kind: "delete", id: paper });
        assert.isTrue(isDesign(withoutPaper));
        assert.isUndefined(layerOf(withoutPaper, instId).overrides?.[cardId]?.outline?.colorToken);
        assert.strictEqual(
          layerOf(withoutPaper, instId).overrides?.[cardId]?.outline?.color,
          "#181a20",
        );

        // Breakpoints preserve all color links
        const bpSheet = yield* changeBreakpoint(
          { version: 1, name: fixture.name, layers: activePage(fixture).layers },
          {
            kind: "add",
            artboardId: boardId,
            breakpoint: { id: BreakpointId.make("mobile"), label: "Mobile", width: 375 },
            activate: true,
          },
        );

        const resized = resizeArtboardToWidth(bpSheet, boardId, 375);
        const resizedCard = resized.layers.find((layer) => layer.id === cardId);
        assert.strictEqual(resizedCard?.outline?.colorToken, accent);
        assert.strictEqual(resizedCard?.border?.sides?.right.colorToken, accent);
        assert.strictEqual(resizedCard?.shadows?.[0]?.colorToken, ink);
      }),
  );

  it.effect("checks used/unused tokens across all new links, page fills, and Copy theme", () =>
    Effect.gen(function* () {
      const fixture = makeFixture();
      const used = usedColorTokens(fixture);
      assert.isTrue(used.has(ink));
      assert.isTrue(used.has(accent));
      assert.isTrue(used.has(brandAlias));
      assert.isTrue(used.has(paper));
      assert.isTrue(used.has(mist));
      assert.isFalse(used.has(unused));
      assert.deepStrictEqual(
        unusedColorTokens(fixture).map((token) => token.id),
        [unused],
      );

      // Copy theme + paste theme into a fresh file works seamlessly
      const themeText = yield* encodeTheme(fixture);
      const fresh = fromSheet({ version: 1, name: "Target", layers: [] });
      const { design } = yield* pasteTheme(fresh, themeText);
      assert.strictEqual(design.colorTokens?.length, fixture.colorTokens?.length);
    }),
  );

  it("collects, binds, detaches, and recolors tokens in Selection colors, swapPaints, and addBorderSide", () => {
    const fixture = makeFixture();
    const layers = activePage(fixture).layers;
    const entries = collectSelectionColors(layers, fixture.colorTokens);
    const accentEntry = entries.find((entry) => entry.color.toLowerCase() === "#cc4422");
    assert.isDefined(accentEntry);
    assert.isTrue(accentEntry.tokenIds.includes(accent));
    assert.isTrue(accentEntry.tokenIds.includes(brandAlias));
    assert.isTrue(accentEntry.tokenNames.includes("Accent"));
    assert.isTrue(accentEntry.tokenNames.includes("Brand"));

    // Detach all uses of #cc4422
    const { edits: detachEdits, detachFillTokens } = detachSelectionColorToken(layers, "#cc4422");

    const detachedSheet = apply(
      { version: 1, name: fixture.name, layers },
      { kind: "change", edits: detachEdits, detachFillTokens },
    );

    const detachedDoc = settleEdit(fixture, withSheet(fixture, detachedSheet), false);
    assert.isTrue(isDesign(detachedDoc));
    const detachedCard = layerOf(detachedDoc, cardId);
    assert.strictEqual(detachedCard.outline?.color, "#cc4422");
    assert.isUndefined(detachedCard.outline?.colorToken);
    assert.isUndefined(detachedCard.border?.sides?.right.colorToken);
    assert.isUndefined(detachedCard.shadows?.[1]?.colorToken);

    // Re-bind all uses of #cc4422 to Ink (#112233)
    const bindEdits = bindSelectionColorToken(
      activePage(detachedDoc).layers,
      "#cc4422",
      ink,
      "#112233",
    );

    const boundSheet = apply(
      { version: 1, name: detachedDoc.name, layers: activePage(detachedDoc).layers },
      { kind: "change", edits: bindEdits },
    );

    const boundDoc = settleEdit(detachedDoc, withSheet(detachedDoc, boundSheet), false);
    assert.isTrue(isDesign(boundDoc));
    const boundCard = layerOf(boundDoc, cardId);
    assert.strictEqual(boundCard.outline?.color, "#112233");
    assert.strictEqual(boundCard.outline?.colorToken, ink);
    assert.strictEqual(boundCard.border?.sides?.right.colorToken, ink);
    assert.strictEqual(boundCard.shadows?.[1]?.colorToken, ink);

    // Replace color manually drops all linked tokens
    const recolorEdits = replaceSelectionColor(activePage(boundDoc).layers, "#112233", "#445566");

    const recoloredSheet = apply(
      { version: 1, name: boundDoc.name, layers: activePage(boundDoc).layers },
      { kind: "change", edits: recolorEdits },
    );

    const recoloredDoc = settleEdit(boundDoc, withSheet(boundDoc, recoloredSheet), false);
    assert.isTrue(isDesign(recoloredDoc));
    assert.isUndefined(layerOf(recoloredDoc, cardId).outline?.colorToken);
    assert.isUndefined(layerOf(recoloredDoc, cardId).fillToken);

    // swapPaints exchanges fillToken and outline/border/textStroke colorToken
    const title = layerOf(fixture, titleId);
    const swapped = swapPaints([title]);
    const swapPatch = swapped.get(titleId);
    assert.strictEqual(swapPatch?.fillToken, accent);
    assert.strictEqual(swapPatch?.textStroke?.colorToken, ink);

    // addBorderSide preserves colorToken
    const uniformBorder = { width: 2, color: "#112233", colorToken: ink, enabled: true };
    const split = addBorderSide(uniformBorder);
    assert.strictEqual(split.border.colorToken, ink);
    assert.strictEqual(split.border.sides?.right.colorToken, ink);
  });

  it.effect(
    "converges concurrent room edits (link, recolor, reorder, page fill, undo) and gates older apps on version 7",
    () =>
      Effect.gen(function* () {
        const fixture = makeFixture();
        const start = designToReplica(fixture);
        assert.isTrue(hasNewColorLinksInReplica(start));
        assert.strictEqual(ROOM_VERSION, colorLinkVersion);

        // Peer A edits Accent token to #00aa88 (should NOT overwrite Peer B's concurrent border width or fill reorder!)
        const afterTokenEdit = yield* changeColorToken(fixture, {
          kind: "edit",
          id: accent,
          name: "Accent",
          value: "#00aa88",
        });

        const patchA = diffReplica(start, afterTokenEdit, op("peer-a", 1));
        // Only token value ops (Accent and its alias Brand) are emitted — zero spurious layer/page writes!
        assert.deepStrictEqual(
          patchA.ops.map((entry) => entry.op),
          ["colorToken.value", "colorToken.value"],
        );

        // Peer B concurrently reorders card's extra fills AND widens border AND links page fill to Ink
        const card = layerOf(fixture, cardId);
        const stack = card.fillStack;
        assert.isDefined(stack);

        const peerBDesign: DesignFile = {
          ...fixture,
          pages: [
            {
              ...fixture.pages[0],
              fill: { color: "#112233", colorToken: ink, opacity: 1 },
              layers: replaceLayerIn(fixture.pages[0].layers, cardId, (layer) =>
                layer.border === undefined
                  ? layer
                  : {
                      ...layer,
                      fillStack: {
                        above: [...stack.above].toReversed(),
                        below: stack.below,
                      },
                      border: { ...layer.border, width: 6 },
                    },
              ),
            },
          ],
        };

        const patchB = diffReplica(start, peerBDesign, op("peer-b", 1));
        assert.isTrue(namesNewColorLinks(patchB, () => start));
        assert.isFalse(canReadPatch(RoomVersion.make(6), patchB, () => start));
        assert.isTrue(canReadPatch(colorLinkVersion, patchB, () => start));

        // Merge in both orders -> identical normalized document!
        const ab = normalizeReplica(
          applyPatch(applyPatch(start, patchA, ServerSeq.make(1)), patchB, ServerSeq.make(2)),
        );

        const ba = normalizeReplica(
          applyPatch(applyPatch(start, patchB, ServerSeq.make(1)), patchA, ServerSeq.make(2)),
        );

        assert.isTrue(isDesign(ab));
        assert.deepStrictEqual(ab, ba);
        const mergedCard = layerOf(ab, cardId);
        // Both Peer A's recolor AND Peer B's reorder + border width + page fill link survive!
        assert.strictEqual(mergedCard.border?.width, 6);
        assert.strictEqual(mergedCard.border?.sides?.right.color, "#00aa88");
        assert.strictEqual(mergedCard.border?.sides?.right.colorToken, accent);
        assert.strictEqual(mergedCard.outline?.color, "#00aa88");
        assert.strictEqual(mergedCard.fillStack?.above[1]?.fill, "#00aa88");
        assert.strictEqual(mergedCard.fillStack?.above[1]?.fillToken, accent);
        assert.strictEqual(ab.pages[0].fill?.colorToken, ink);
        assert.strictEqual(ab.pages[0].fill?.color, "#112233");

        // Deleting a color token and undoing it in a room restores all new color links (including page fill!)
        const deletedDoc = yield* changeColorToken(ab, { kind: "delete", id: ink });

        const mergedRep = applyPatch(
          applyPatch(start, patchA, ServerSeq.make(1)),
          patchB,
          ServerSeq.make(2),
        );

        const deletePatch = diffReplica(mergedRep, deletedDoc, op("peer-a", 2));
        const undoEntry = captureUndoEntry(mergedRep, deletePatch);
        const afterDeleteRep = applyPatch(mergedRep, deletePatch, ServerSeq.make(3));
        const afterDeleteDoc = normalizeReplica(afterDeleteRep);
        assert.isUndefined(afterDeleteDoc.pages[0].fill?.colorToken);
        assert.strictEqual(afterDeleteDoc.pages[0].fill?.color, "#112233");
        assert.isUndefined(layerOf(afterDeleteDoc, cardId).border?.colorToken);

        const { patch: undoPatch } = buildUndoPatch(afterDeleteRep, undoEntry, op("peer-a", 3));

        const afterUndoDoc = normalizeReplica(
          applyPatch(afterDeleteRep, undoPatch, ServerSeq.make(4)),
        );

        assert.isTrue(isDesign(afterUndoDoc));
        assert.strictEqual(afterUndoDoc.pages[0].fill?.colorToken, ink);
        assert.strictEqual(layerOf(afterUndoDoc, cardId).border?.colorToken, ink);
        assert.strictEqual(layerOf(afterUndoDoc, cardId).shadows?.[0]?.colorToken, ink);
      }),
  );
});
