import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  apply,
  applyPatch,
  changeComponent,
  changeNumberVariable,
  ClientId,
  commit,
  designToReplica,
  diffReplica,
  formatSignedPercent,
  fromSheet,
  LayerId,
  layerStyle,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  numberValue,
  OperationSeq,
  PageId,
  parseCssColor,
  propagateComponents,
  readDesign,
  readSheet,
  savedStyles,
  ServerSeq,
  stretchPercent,
  stylePatch,
  writeDesign,
  writeSheet,
  type DesignFile,
  type Layer,
  type Patch,
  type Sheet,
  type StyleHost,
} from "./index.ts";
import { roundHalf, scalePinInsets } from "./stretch.ts";

const id = (name: string) => LayerId.make(name);

const noShader: StyleHost["shader"] = () => ({
  backgroundImage: "",
  backgroundSize: "100% 100%",
  backgroundOrigin: "border-box",
});

const styleHost: StyleHost = {
  shader: noShader,
  fontFamily: (family) => family,
};

const board: Layer = {
  ...newLayer(id("board"), "Frame", { x: 0, y: 0, width: 200, height: 160 }),
  name: "Board",
};

const child: Layer = {
  ...newLayer(id("child"), "Rectangle", { x: 20, y: 32, width: 60, height: 48 }, board.id),
  name: "Child",
  pins: { horizontal: "scale", vertical: "scale" },
};

describe("proportional scale pins", () => {
  it.effect("round-trips scale pins and keeps legacy stretch pins unchanged", () =>
    Effect.gen(function* () {
      const legacy: Layer = {
        ...newLayer(id("legacy"), "Rectangle", { x: 20, y: 20, width: 60, height: 40 }, board.id),
        name: "Legacy",
        pins: { horizontal: "stretch", vertical: "stretch" },
      };

      const sheet: Sheet = {
        version: 1,
        name: "Pins",
        layers: [board, child, legacy],
      };

      const decodedSheet = yield* readSheet(yield* writeSheet(sheet));
      assert.deepEqual(decodedSheet, sheet);

      const file: DesignFile = fromSheet(sheet);
      const decodedDesign = yield* readDesign(yield* writeDesign(file));
      assert.deepEqual(decodedDesign, file);

      // Legacy "stretch" keeps fixed pixel insets on resize (200 -> 300 grows width by +100).
      const resized = apply(sheet, {
        kind: "change",
        edits: new Map([[board.id, { width: 300 }]]),
      });

      const resizedLegacy = resized.layers.find((item) => item.id === legacy.id);
      assert.equal(resizedLegacy?.x, 20);
      assert.equal(resizedLegacy?.width, 160);

      // Unknown pin values and root-level pins are rejected at the file boundary.
      const badPin = JSON.stringify({
        version: 2,
        name: "BadPin",
        activePageId: PageId.make("p1"),
        pages: [
          {
            id: PageId.make("p1"),
            name: "Canvas",
            layers: [board, { ...child, pins: { horizontal: "proportional", vertical: "start" } }],
          },
        ],
      });

      assert.isTrue(yield* Effect.isFailure(readDesign(badPin)));
    }),
  );

  it("matches Paper's measured CSS, half-pixel rounding, resize, and 1px nudge math", () => {
    assert.equal(roundHalf(31.4), 31.5);
    assert.equal(roundHalf(31.24), 31);
    assert.equal(formatSignedPercent(10.5), "10.5%");
    assert.equal(formatSignedPercent(-5), "-5%");

    const insets = scalePinInsets(20, 60, 200);
    assert.deepEqual(insets, { start: 10, end: 60 });
    assert.equal(stretchPercent(child, "horizontal", board), 30);

    // Canvas CSS uses round(..., 0.5px), omits width, and preserves minWidth: 1.
    const canvasCss = layerStyle(child, board, noShader, { canvas: true });
    assert.equal(canvasCss.left, "round(10%, 0.5px)");
    assert.equal(canvasCss.right, "round(60%, 0.5px)");
    assert.equal(canvasCss.width, undefined);
    assert.equal(canvasCss.minWidth, 1);
    assert.equal(canvasCss.top, "round(20%, 0.5px)");
    assert.equal(canvasCss.bottom, "round(50%, 0.5px)");
    assert.equal(canvasCss.height, undefined);
    assert.equal(canvasCss.minHeight, 1);

    // Export CSS and savedStyles emit plain percentages without round().
    const exportCss = layerStyle(child, board, noShader, { canvas: false });
    assert.equal(exportCss.left, "10%");
    assert.equal(exportCss.right, "60%");
    assert.equal(exportCss.width, undefined);
    assert.equal(exportCss.top, "20%");
    assert.equal(exportCss.bottom, "50%");
    assert.equal(exportCss.height, undefined);

    const saved = savedStyles(child, board, [], styleHost);
    assert.equal(saved.get("left"), "10%");
    assert.equal(saved.get("right"), "60%");
    assert.equal(saved.has("width"), false);

    // At parent width 300: x = 30, width = 90.
    const sheet: Sheet = { version: 1, name: "Scale", layers: [board, child] };

    const at300 = apply(sheet, {
      kind: "change",
      edits: new Map([[board.id, { width: 300 }]]),
    });

    assert.equal(at300.layers[1]?.x, 30);
    assert.equal(at300.layers[1]?.width, 90);

    // Nudge 1px -> x = 21 -> shares 10.5% and 59.5%. At parent width 300: x = 31.5, width = 90.
    const nudged = apply(sheet, {
      kind: "change",
      edits: new Map([[child.id, { x: 21 }]]),
    });

    const nudgedChild = nudged.layers[1];
    assert.isDefined(nudgedChild);
    const nudgedCss = layerStyle(nudgedChild, board, noShader, { canvas: false });
    assert.equal(nudgedCss.left, "10.5%");
    assert.equal(nudgedCss.right, "59.5%");

    const nudgedAt300 = apply(nudged, {
      kind: "change",
      edits: new Map([[board.id, { width: 300 }]]),
    });

    assert.equal(nudgedAt300.layers[1]?.x, 31.5);
    assert.equal(nudgedAt300.layers[1]?.width, 90);
  });

  it("scales proportionally across nested frames and rotated parents", () => {
    const outer: Layer = {
      ...newLayer(id("outer"), "Frame", { x: 0, y: 0, width: 200, height: 200 }),
      rotation: 30,
    };

    const middle: Layer = {
      ...newLayer(id("middle"), "Frame", { x: 20, y: 40, width: 100, height: 100 }, outer.id),
      rotation: -15,
      pins: { horizontal: "scale", vertical: "scale" },
    };

    const inner: Layer = {
      ...newLayer(id("inner"), "Rectangle", { x: 10, y: 20, width: 50, height: 40 }, middle.id),
      pins: { horizontal: "scale", vertical: "scale" },
    };

    const sheet: Sheet = { version: 1, name: "Nested", layers: [outer, middle, inner] };

    const resized = apply(sheet, {
      kind: "change",
      edits: new Map([[outer.id, { width: 300, height: 250 }]]),
    });

    // Middle: x 20->30, w 100->150; y 40->50, h 100->125.
    assert.equal(resized.layers[1]?.x, 30);
    assert.equal(resized.layers[1]?.width, 150);
    assert.equal(resized.layers[1]?.y, 50);
    assert.equal(resized.layers[1]?.height, 125);

    // Inner inside middle (100->150, 100->125): x 10->15, w 50->75; y 20->25, h 40->50.
    assert.equal(resized.layers[2]?.x, 15);
    assert.equal(resized.layers[2]?.width, 75);
    assert.equal(resized.layers[2]?.y, 25);
    assert.equal(resized.layers[2]?.height, 50);
  });

  it.effect("detaches width/height number variables when an axis uses a scale pin", () =>
    Effect.gen(function* () {
      const varId = NumberVariableId.make("wvar");
      const plain: Layer = { ...child, pins: { horizontal: "start", vertical: "start" } };
      const initial = fromSheet({ version: 1, name: "Vars", layers: [board, plain] });

      const withVar = yield* changeNumberVariable(initial, {
        kind: "create",
        id: varId,
        name: "BoxW",
        layerId: plain.id,
        property: "width",
      });

      assert.equal(withVar.pages[0].layers[1]?.numberBindings?.width, varId);
      assert.equal(numberValue(child, "width"), undefined);
      assert.equal(numberValue(child, "height"), undefined);
    }),
  );

  it.effect("propagates scale pins in components and converges across shared-room replicas", () =>
    Effect.gen(function* () {
      const initial = fromSheet({ version: 1, name: "Comp", layers: [board, child] });
      const promoted = yield* changeComponent(initial, { kind: "promote", id: board.id });

      const instantiated = yield* changeComponent(promoted, {
        kind: "instantiate",
        id: id("inst"),
        source: board.id,
        parent: null,
        x: 300,
        y: 0,
      });

      const instChild = instantiated.pages[0].layers.find((item) => item.parent === id("inst"));
      assert.deepEqual(instChild?.pins, { horizontal: "scale", vertical: "scale" });

      // Resizing the main component propagates the resized child and keeps scale pins.
      const nextSheet = yield* commit(
        { version: 1, name: instantiated.name, layers: instantiated.pages[0].layers },
        { kind: "change", edits: new Map([[board.id, { width: 300 }]]) },
      );

      const propagated = propagateComponents(
        { ...instantiated, pages: [{ ...instantiated.pages[0], layers: nextSheet.layers }] },
        instantiated,
      );

      const updatedInstChild = propagated.pages[0].layers.find(
        (item) => item.parent === id("inst"),
      );

      assert.equal(updatedInstChild?.x, 30);
      assert.equal(updatedInstChild?.width, 90);
      assert.deepEqual(updatedInstChild?.pins, {
        horizontal: "scale",
        vertical: "scale",
        shares: { horizontal: { start: 10, end: 60 }, vertical: { start: 20, end: 50 } },
      });

      // Shared room replica round-trip & convergence.
      const baseDoc = fromSheet({
        version: 1,
        name: "Collab",
        layers: [board, { ...child, pins: { horizontal: "start", vertical: "start" } }],
      });

      const rA = designToReplica(baseDoc);
      const rB = designToReplica(baseDoc);
      const editedDoc = fromSheet({ version: 1, name: "Collab", layers: [board, child] });

      const patch = diffReplica(rA, editedDoc, {
        clientId: ClientId.make("a"),
        seq: OperationSeq.make(1),
      });

      const converged = normalizeReplica(applyPatch(rB, patch, ServerSeq.make(1)));
      assert.deepEqual(converged.pages[0].layers[1]?.pins, {
        horizontal: "scale",
        vertical: "scale",
      });
    }),
  );

  it.effect("parses left/right and top/bottom percentages into scale pins in MCP stylePatch", () =>
    Effect.gen(function* () {
      const startChild: Layer = {
        ...newLayer(id("c"), "Rectangle", { x: 0, y: 0, width: 50, height: 40 }, board.id),
        pins: { horizontal: "start", vertical: "start" },
      };

      const patch = yield* stylePatch(
        startChild,
        { left: "10%", right: "60%", top: "20%", bottom: "50%" },
        parseCssColor,
        board,
      );

      // The patch holds the exact percentages. Saving it adds the box they draw in the parent.
      const styled = (layer: Layer, edit: Patch): Layer | undefined =>
        apply(
          { version: 1, name: "Styled", layers: [board, layer] },
          { kind: "change", edits: new Map([[layer.id, edit]]) },
        ).layers[1];

      const scaledLayer = styled(startChild, patch);
      assert.isDefined(scaledLayer);
      assert.equal(scaledLayer.x, 20);
      assert.equal(scaledLayer.width, 60);
      assert.equal(scaledLayer.y, 32);
      assert.equal(scaledLayer.height, 48);
      assert.deepEqual(scaledLayer.pins, {
        horizontal: "scale",
        vertical: "scale",
        shares: { horizontal: { start: 10, end: 60 }, vertical: { start: 20, end: 50 } },
      });

      // Typing pixel width on a scale-pinned child keeps the scale pin.

      const widthPatch = yield* stylePatch(scaledLayer, { width: 80 }, parseCssColor, board);

      assert.equal(widthPatch.width, 80);
      assert.equal(widthPatch.pins, undefined);

      // Updating just left% on a scale-pinned child updates x while keeping right inset.
      const leftOnly = yield* stylePatch(scaledLayer, { left: "15%" }, parseCssColor, board);

      const shifted = styled(scaledLayer, leftOnly);
      assert.equal(shifted?.x, 30);
      assert.equal(shifted?.width, 50);

      // Invalid cases: top-level layer, lone right on non-scale layer, and left+right >= 100%.
      assert.isTrue(
        yield* Effect.isFailure(stylePatch(board, { left: "10%", right: "60%" }, parseCssColor)),
      );
      assert.isTrue(
        yield* Effect.isFailure(stylePatch(startChild, { right: "60%" }, parseCssColor, board)),
      );
      assert.isTrue(
        yield* Effect.isFailure(
          stylePatch(startChild, { left: "60%", right: "40%" }, parseCssColor, board),
        ),
      );
    }),
  );
});
