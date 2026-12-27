import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  applyPatch,
  canonicalDesignJson,
  changeComponent,
  changeNumberVariable,
  ClientId,
  commit,
  designToReplica,
  diffReplica,
  fixedDimensions,
  fixedSizing,
  formatPercent,
  freezeFill,
  fromSheet,
  LayerId,
  layerStyle,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  numberValue,
  OperationSeq,
  PageId,
  parentContentBox,
  parseCssColor,
  propagateComponents,
  readDesign,
  readSheet,
  reconcileTokens,
  relativePercent,
  relativeSizing,
  resizeArtboardToWidth,
  savedStyles,
  ServerSeq,
  sizingLimits,
  stylePatch,
  writeDesign,
  writeSheet,
  type DesignFile,
  type Layer,
  type Sheet,
  type StyleHost,
} from "./index.ts";

const id = (value: string) => LayerId.make(value);

const noShader: StyleHost["shader"] = () => ({
  backgroundImage: "",
  backgroundSize: "100% 100%",
  backgroundOrigin: "border-box",
});

const host: StyleHost = {
  shader: noShader,
  fontFamily: (family) => family,
};

const board: Layer = {
  ...newLayer(id("board"), "Frame", { x: 0, y: 0, width: 300, height: 200 }),
  name: "Board",
};

const child: Layer = {
  ...newLayer(id("child"), "Rectangle", { x: 10, y: 20, width: 120, height: 80 }, board.id),
  name: "Child",
};

describe("relative sizing storage and conversions", () => {
  it.effect("round-trips relative sizing and preserves legacy v1/v2 documents unchanged", () =>
    Effect.gen(function* () {
      const relativeChild: Layer = {
        ...child,
        widthSizing: relativeSizing(33.5, { mode: "fixed", min: 40, max: 240 }),
        heightSizing: relativeSizing(0),
      };

      const overChild: Layer = {
        ...newLayer(id("over"), "Rectangle", { x: 0, y: 0, width: 100, height: 50 }, board.id),
        widthSizing: relativeSizing(150),
        heightSizing: relativeSizing(100),
      };

      const sheet: Sheet = {
        version: 1,
        name: "Relative sheet",
        layers: [board, relativeChild, overChild],
      };

      const encodedSheet = yield* writeSheet(sheet);
      const decodedSheet = yield* readSheet(encodedSheet);
      assert.deepEqual(decodedSheet, sheet);

      const file: DesignFile = fromSheet(sheet);
      const encodedDesign = yield* writeDesign(file);
      const decodedDesign = yield* readDesign(encodedDesign);
      assert.deepEqual(decodedDesign, file);

      // Legacy v2 file with fixed/hug/fill and omitted sizing reads identically.
      const legacyJson = JSON.stringify({
        version: 2,
        name: "Legacy",
        activePageId: PageId.make("p1"),
        pages: [
          {
            id: PageId.make("p1"),
            name: "Canvas",
            layers: [
              {
                ...board,
                widthSizing: { mode: "fixed", min: null, max: null },
                heightSizing: { mode: "hug", min: 20, max: null },
              },
              {
                ...child,
                widthSizing: { mode: "fill", min: null, max: 250 },
              },
            ],
          },
        ],
      });

      const parsedLegacy = yield* readDesign(legacyJson);
      assert.equal(parsedLegacy.pages[0].layers[0]?.widthSizing?.mode, "fixed");
      assert.equal(parsedLegacy.pages[0].layers[0]?.heightSizing?.mode, "hug");
      assert.equal(parsedLegacy.pages[0].layers[1]?.widthSizing?.mode, "fill");
      assert.deepEqual(yield* readDesign(yield* writeDesign(parsedLegacy)), parsedLegacy);
      assert.deepEqual(JSON.parse(yield* writeDesign(parsedLegacy)), JSON.parse(legacyJson));
    }),
  );

  it.effect("rejects invalid relative sizing payloads at the file boundary", () =>
    Effect.gen(function* () {
      const cases = [
        // Missing percent on relative
        { mode: "relative", min: null, max: null },
        // Negative percent
        { mode: "relative", percent: -5, min: null, max: null },
        // Stray percent on fixed
        { mode: "fixed", percent: 50, min: null, max: null },
        // Stray percent on fill
        { mode: "fill", percent: 100, min: null, max: null },
        // Inverted min/max on relative
        { mode: "relative", percent: 50, min: 200, max: 100 },
      ];

      for (const bad of cases) {
        const raw = JSON.stringify({
          version: 2,
          name: "Bad",
          activePageId: PageId.make("p1"),
          pages: [
            {
              id: PageId.make("p1"),
              name: "Canvas",
              layers: [board, { ...child, widthSizing: bad }],
            },
          ],
        });

        assert.isTrue(yield* Effect.isFailure(readDesign(raw)));
      }

      // Root-level layers (parent: null) cannot store relative sizing.
      const rootRelative = JSON.stringify({
        version: 2,
        name: "RootRelative",
        activePageId: PageId.make("p1"),
        pages: [
          {
            id: PageId.make("p1"),
            name: "Canvas",
            layers: [{ ...board, widthSizing: relativeSizing(50) }],
          },
        ],
      });

      assert.isTrue(yield* Effect.isFailure(readDesign(rootRelative)));
    }),
  );

  it("computes percentages against the parent content box for flow, padding, and borders", () => {
    assert.equal(relativePercent(120, board, "width", false), 40);
    assert.equal(formatPercent(33.5), "33.5%");
    assert.equal(formatPercent(0), "0%");
    assert.equal(formatPercent(150), "150%");

    const paddedStack: Layer = {
      ...board,
      layout: { direction: "row", gap: 0, padding: 20, align: "start", justify: "start" },
    };

    assert.deepEqual(parentContentBox(paddedStack, true), { width: 260, height: 160 });
    assert.equal(relativePercent(130, paddedStack, "width", true), 50);
    // Absolute child in a padded stack resolves against the padding box, not the content box.
    assert.deepEqual(parentContentBox(paddedStack, false), { width: 300, height: 200 });
    assert.equal(relativePercent(150, paddedStack, "width", false), 50);

    const insideBordered: Layer = {
      ...paddedStack,
      border: { width: 5, color: "#000000", placement: "inside" },
    };

    assert.deepEqual(parentContentBox(insideBordered, true), { width: 250, height: 150 });

    const outsideBordered: Layer = {
      ...paddedStack,
      border: { width: 5, color: "#000000", placement: "outside" },
    };

    assert.deepEqual(parentContentBox(outsideBordered, true), { width: 260, height: 160 });

    const collapsed: Layer = {
      ...paddedStack,
      width: 30,
      layout: { direction: "row", gap: 0, padding: 20, align: "start", justify: "start" },
    };

    assert.equal(relativePercent(50, collapsed, "width", true), 0);
  });

  it("preserves limits through sizingLimits and strips percent on fixedDimensions/freezeFill", () => {
    const rel = relativeSizing(40, { mode: "fixed", min: 50, max: 200 });
    assert.deepEqual(sizingLimits(rel, { min: 60 }), {
      mode: "relative",
      percent: 40,
      min: 60,
      max: 200,
    });
    assert.deepEqual(fixedSizing(rel), { mode: "fixed", min: 50, max: 200 });

    const relChild: Layer = { ...child, widthSizing: rel, heightSizing: relativeSizing(25) };
    assert.deepEqual(fixedDimensions(relChild, 150, undefined), {
      width: 150,
      widthSizing: { mode: "fixed", min: 50, max: 200 },
    });
    assert.deepEqual(freezeFill(relChild), {
      width: 120,
      widthSizing: { mode: "fixed", min: 50, max: 200 },
      height: 80,
      heightSizing: { mode: "fixed", min: null, max: null },
    });
  });
});

describe("relative sizing CSS, layout, components, variables, collab, and MCP", () => {
  it("emits round(X%, 1px) on canvas, 100% for 100, flex none in stacks, and plain X% for export", () => {
    const stack: Layer = {
      ...board,
      layout: { direction: "row", gap: 8, padding: 20, align: "start", justify: "start" },
    };

    const half: Layer = {
      ...child,
      widthSizing: relativeSizing(33.5, { mode: "fixed", min: 20, max: 250 }),
      heightSizing: relativeSizing(100),
    };

    const canvasStyle = layerStyle(half, stack, noShader, { canvas: true });
    assert.equal(canvasStyle.width, "round(33.5%, 1px)");
    assert.equal(canvasStyle.height, "100%");
    assert.equal(canvasStyle.flex, "none");
    assert.equal(canvasStyle.minWidth, 20);
    assert.equal(canvasStyle.maxWidth, 250);

    const exportStyle = layerStyle(half, stack, noShader);
    assert.equal(exportStyle.width, "33.5%");
    assert.equal(exportStyle.height, "100%");
    assert.equal(exportStyle.flex, "none");

    const imageStyle = layerStyle(half, stack, noShader, { roundRelative: true });
    assert.equal(imageStyle.width, "round(33.5%, 1px)");

    // Top-level layer ignores relative sizing and uses its pixel size.
    const orphan: Layer = { ...board, widthSizing: relativeSizing(50) };
    assert.equal(layerStyle(orphan, undefined, noShader, { canvas: true }).width, 300);

    // savedStyles reports clean percentages for find_nodes.
    const styles = savedStyles(half, stack, undefined, host);
    assert.equal(styles.get("width"), "33.5%");
    assert.equal(styles.get("height"), "100%");
  });

  it("reflows pinned relative children accurately during breakpoint previews", () => {
    const pinnedRight: Layer = {
      ...child,
      x: 80,
      width: 100,
      pins: { horizontal: "end", vertical: "start" },
      widthSizing: relativeSizing(50),
    };

    const pinnedCenter: Layer = {
      ...newLayer(id("center"), "Rectangle", { x: 50, y: 20, width: 100, height: 40 }, board.id),
      pins: { horizontal: "center", vertical: "start" },
      widthSizing: relativeSizing(50),
    };

    const sheet: Sheet = {
      version: 1,
      name: "BP",
      layers: [{ ...board, width: 200 }, pinnedRight, pinnedCenter],
    };

    const resized = resizeArtboardToWidth(sheet, board.id, 300);
    // At 200px, 50% width is 100px; x=80 leaves 20px on the right. At 300px, width is 150px, so x=130 keeps 20px.
    assert.equal(resized.layers[1]?.x, 130);
    assert.deepEqual(resized.layers[1]?.widthSizing, relativeSizing(50));
    // At 200px, center is 100 (x=50 + 50). At 300px, center is 150 (x=75 + 75).
    assert.equal(resized.layers[2]?.x, 75);
  });

  it.effect("propagates relative sizing across component instances", () =>
    Effect.gen(function* () {
      const base = fromSheet({
        version: 1,
        name: "Components",
        layers: [board, { ...child, widthSizing: relativeSizing(50) }],
      });

      const promoted = yield* changeComponent(base, { kind: "promote", id: board.id });

      const instantiated = yield* changeComponent(promoted, {
        kind: "instantiate",
        id: id("inst"),
        source: board.id,
        parent: null,
        x: 400,
        y: 0,
      });

      const instanceChild = instantiated.pages[0].layers.find(
        (layer) => layer.parent === id("inst"),
      );

      assert.deepEqual(instanceChild?.widthSizing, relativeSizing(50));

      const editedMain: DesignFile = {
        ...instantiated,
        pages: [
          {
            ...instantiated.pages[0],
            layers: instantiated.pages[0].layers.map((layer) =>
              layer.id === child.id ? { ...layer, widthSizing: relativeSizing(75) } : layer,
            ),
          },
        ],
      };

      const propagated = propagateComponents(editedMain, instantiated);

      const updatedInstanceChild = propagated.pages[0].layers.find(
        (layer) => layer.parent === id("inst"),
      );

      assert.deepEqual(updatedInstanceChild?.widthSizing, relativeSizing(75));
    }),
  );

  it.effect("detaches width/height number variable bindings when switching to relative", () =>
    Effect.gen(function* () {
      const varId = NumberVariableId.make("w");
      const base = fromSheet({ version: 1, name: "Vars", layers: [board, child] });

      const bound = yield* changeNumberVariable(base, {
        kind: "create",
        id: varId,
        name: "Card width",
        layerId: child.id,
        property: "width",
      });

      const boundChild = bound.pages[0].layers.find((layer) => layer.id === child.id);
      assert.equal(boundChild?.numberBindings?.width, varId);
      assert.equal(numberValue({ ...child, widthSizing: relativeSizing(50) }, "width"), undefined);

      const switched: DesignFile = {
        ...bound,
        pages: [
          {
            ...bound.pages[0],
            layers: bound.pages[0].layers.map((layer) =>
              layer.id === child.id ? { ...layer, widthSizing: relativeSizing(50) } : layer,
            ),
          },
        ],
      };

      const reconciled = reconcileTokens(switched, bound);
      const finalChild = reconciled.pages[0].layers.find((layer) => layer.id === child.id);
      assert.deepEqual(finalChild?.widthSizing, relativeSizing(50));
      assert.equal(finalChild?.numberBindings, undefined);
    }),
  );

  it("syncs and converges relative sizing in shared collab replicas", () => {
    const initial = fromSheet({ version: 1, name: "Room", layers: [board, child] });
    const replicaA = designToReplica(initial);
    const replicaB = designToReplica(initial);

    const editedA: DesignFile = {
      ...initial,
      pages: [
        {
          ...initial.pages[0],
          layers: [
            board,
            {
              ...child,
              widthSizing: relativeSizing(33.5, { mode: "fixed", min: 40, max: 200 }),
            },
          ],
        },
      ],
    };

    const editedB: DesignFile = {
      ...initial,
      pages: [
        {
          ...initial.pages[0],
          layers: [board, { ...child, heightSizing: relativeSizing(50) }],
        },
      ],
    };

    const patchA = diffReplica(replicaA, editedA, {
      clientId: ClientId.make("a"),
      seq: OperationSeq.make(1),
    });

    const patchB = diffReplica(replicaB, editedB, {
      clientId: ClientId.make("b"),
      seq: OperationSeq.make(1),
    });

    const mergedAB = applyPatch(
      applyPatch(replicaA, patchA, ServerSeq.make(1)),
      patchB,
      ServerSeq.make(2),
    );

    const mergedBA = applyPatch(
      applyPatch(replicaB, patchB, ServerSeq.make(1)),
      patchA,
      ServerSeq.make(2),
    );

    const docAB = normalizeReplica(mergedAB);
    const docBA = normalizeReplica(mergedBA);
    assert.equal(canonicalDesignJson(docAB), canonicalDesignJson(docBA));

    const syncedChild = docAB.pages[0].layers.find((layer) => layer.id === child.id);
    assert.deepEqual(syncedChild?.widthSizing, {
      mode: "relative",
      percent: 33.5,
      min: 40,
      max: 200,
    });
    assert.deepEqual(syncedChild?.heightSizing, {
      mode: "relative",
      percent: 50,
      min: null,
      max: null,
    });
  });

  it.effect("applies and validates percentage width/height in MCP stylePatch", () =>
    Effect.gen(function* () {
      const limitedChild: Layer = {
        ...child,
        widthSizing: { mode: "fixed", min: 50, max: 250 },
      };

      const pctPatch = yield* stylePatch(
        limitedChild,
        { width: "33.5%", height: "0%" },
        parseCssColor,
      );

      assert.deepEqual(pctPatch, {
        widthSizing: { mode: "relative", percent: 33.5, min: 50, max: 250 },
        heightSizing: { mode: "relative", percent: 0, min: null, max: null },
      });

      const applied = yield* commit(
        { version: 1, name: "MCP", layers: [board, limitedChild] },
        { kind: "change", edits: new Map([[limitedChild.id, pctPatch]]) },
      );

      const relLayer = applied.layers[1];
      assert.isDefined(relLayer);

      // Switching back to pixels strips percent and keeps limits.
      const backToPx = yield* stylePatch(relLayer, { width: "120px" }, parseCssColor);
      assert.deepEqual(backToPx, {
        width: 120,
        widthSizing: { mode: "fixed", min: 50, max: 250 },
      });

      // Top-level layer rejects percentage width/height.
      assert.isTrue(yield* Effect.isFailure(stylePatch(board, { width: "50%" }, parseCssColor)));

      // Negative percentage rejects.
      assert.isTrue(yield* Effect.isFailure(stylePatch(child, { width: "-10%" }, parseCssColor)));
    }),
  );
});
