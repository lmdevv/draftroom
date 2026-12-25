import { assert, it } from "@effect/vitest";
import { Effect, Predicate, Schema } from "effect";
import {
  activeBreakpointOf,
  addBreakpoint,
  BreakpointError,
  BreakpointId,
  changeBreakpoint,
  commit,
  copyLayers,
  decodeLayers,
  defaultBreakpointPresets,
  encodeLayers,
  fromSheet,
  isBreakpointArtboard,
  layerClipboardMarker,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  readSheet,
  removeBreakpoint,
  resizeArtboardToWidth,
  selectBreakpoint,
  sortBreakpoints,
  updateBreakpoint,
  validDocumentBreakpoints,
  validLayerBreakpoints,
  writeDesign,
  writeSheet,
  type Breakpoint,
  type Layer,
  type Sheet,
} from "./index.ts";

const boardBox = { x: 0, y: 0, width: 1280, height: 720 };

const board: Layer = { ...newLayer(LayerId.make("board"), "Frame", boardBox), name: "Landing" };

const mobile: Breakpoint = { id: BreakpointId.make("mobile"), label: "Mobile", width: 375 };

const tablet: Breakpoint = { id: BreakpointId.make("tablet"), label: "Tablet", width: 768 };

const desktop: Breakpoint = { id: BreakpointId.make("desktop"), label: "Desktop", width: 1280 };

const baseSheet: Sheet = { version: 1, name: "Responsive", layers: [board] };

const expectSchemaFailure = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(effect);
    assert.isTrue(Schema.isSchemaError(error));
  });

const expectBreakpointError = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(effect);
    assert.isTrue(Predicate.isTagged(error, "BreakpointError"));
    assert.instanceOf(error, BreakpointError);
  });

it.effect("legacy v1 and v2 documents without breakpoints decode and round-trip cleanly", () =>
  Effect.gen(function* () {
    const savedV1 = yield* writeSheet(baseSheet);
    assert.isFalse(savedV1.includes("breakpoints"));
    assert.isFalse(savedV1.includes("activeBreakpoint"));
    assert.deepEqual(yield* readSheet(savedV1), baseSheet);
    const v2 = yield* readDesign(savedV1);
    assert.deepEqual(v2, fromSheet(baseSheet));
    const savedV2 = yield* writeDesign(v2);
    assert.isFalse(savedV2.includes("breakpoints"));
    assert.isFalse(savedV2.includes("activeBreakpoint"));
    assert.deepEqual(yield* readDesign(savedV2), v2);
    assert.isTrue(validDocumentBreakpoints(baseSheet));
  }),
);

it.effect("breakpoints persist across v1/v2 save, clipboard, and top-level duplication", () =>
  Effect.gen(function* () {
    const withBps = yield* addBreakpoint(baseSheet, board.id, desktop);
    const withTwo = yield* addBreakpoint(withBps, board.id, mobile, { activate: true });
    const artboard = withTwo.layers[0];
    assert.isDefined(artboard);
    assert.strictEqual(artboard.width, 375);
    assert.strictEqual(artboard.activeBreakpoint, mobile.id);
    assert.deepEqual(activeBreakpointOf(artboard), mobile);
    assert.deepEqual(sortBreakpoints(artboard.breakpoints ?? []), [mobile, desktop]);

    const savedV1 = yield* writeSheet(withTwo);
    assert.deepEqual(yield* readSheet(savedV1), withTwo);
    const v2 = yield* readDesign(savedV1);
    assert.deepEqual(yield* readDesign(yield* writeDesign(v2)), v2);
    assert.deepEqual(yield* decodeLayers(yield* encodeLayers(withTwo.layers)), withTwo.layers);

    let seq = 0;

    const topCopy = copyLayers(
      withTwo.layers,
      () => LayerId.make("top-" + String(++seq)),
      () => ({ parent: null, x: 420, y: 0, pins: null }),
    );

    assert.deepEqual(topCopy.layers[0]?.breakpoints, [desktop, mobile]);
    assert.strictEqual(topCopy.layers[0]?.activeBreakpoint, mobile.id);

    const nestedCopy = copyLayers(
      withTwo.layers,
      () => LayerId.make("nested-" + String(++seq)),
      () => ({ parent: LayerId.make("outer"), x: 20, y: 20, pins: null }),
    );

    assert.isUndefined(nestedCopy.layers[0]?.breakpoints);
    assert.isUndefined(nestedCopy.layers[0]?.activeBreakpoint);
  }),
);

it.effect("selecting and updating breakpoints reflows pinned and nested children accurately", () =>
  Effect.gen(function* () {
    const header: Layer = {
      ...newLayer(
        LayerId.make("header"),
        "Frame",
        { x: 20, y: 16, width: 1240, height: 64 },
        board.id,
      ),
      name: "Header",
      pins: { horizontal: "stretch", vertical: "start" },
    };

    const cta: Layer = {
      ...newLayer(
        LayerId.make("cta"),
        "Rectangle",
        { x: 1120, y: 12, width: 100, height: 40 },
        header.id,
      ),
      name: "CTA",
      pins: { horizontal: "end", vertical: "start" },
    };

    const badge: Layer = {
      ...newLayer(
        LayerId.make("badge"),
        "Ellipse",
        { x: 600, y: 200, width: 80, height: 80 },
        board.id,
      ),
      name: "Badge",
      pins: { horizontal: "center", vertical: "start" },
    };

    const doc: Sheet = { version: 1, name: "Layout", layers: [board, header, cta, badge] };
    const s1 = yield* addBreakpoint(doc, board.id, desktop, { activate: true });
    const s2 = yield* addBreakpoint(s1, board.id, tablet);
    const s3 = yield* addBreakpoint(s2, board.id, mobile);

    const onTablet = yield* selectBreakpoint(s3, board.id, tablet.id);
    const byId = new Map(onTablet.layers.map((layer) => [layer.id, layer]));
    assert.strictEqual(byId.get(board.id)?.width, 768);
    assert.strictEqual(byId.get(board.id)?.activeBreakpoint, tablet.id);
    // delta = 768 - 1280 = -512
    assert.strictEqual(byId.get(header.id)?.width, 728);
    assert.strictEqual(byId.get(cta.id)?.x, 608);
    assert.strictEqual(byId.get(badge.id)?.x, 344);

    // Updating the active breakpoint width resizes and reflows in one edit
    const widened = yield* updateBreakpoint(onTablet, board.id, tablet.id, {
      label: "  Tablet Landscape ",
      width: 1024,
    });

    const widenedById = new Map(widened.layers.map((layer) => [layer.id, layer]));
    assert.strictEqual(widenedById.get(board.id)?.width, 1024);
    assert.strictEqual(widenedById.get(header.id)?.width, 984);
    assert.strictEqual(widenedById.get(cta.id)?.x, 864);
    assert.strictEqual(
      activeBreakpointOf(widenedById.get(board.id) ?? board)?.label,
      "Tablet Landscape",
    );

    // Switching back to desktop restores exact original coordinates
    const restored = yield* selectBreakpoint(widened, board.id, desktop.id);
    const restoredById = new Map(restored.layers.map((layer) => [layer.id, layer]));
    assert.strictEqual(restoredById.get(board.id)?.width, 1280);
    assert.strictEqual(restoredById.get(header.id)?.width, 1240);
    assert.strictEqual(restoredById.get(cta.id)?.x, 1120);
    assert.strictEqual(restoredById.get(badge.id)?.x, 600);

    // Pure preview helper computes mobile layout without mutating source sheet
    const preview = resizeArtboardToWidth(restored, board.id, mobile.width);
    const previewById = new Map(preview.layers.map((layer) => [layer.id, layer]));
    assert.strictEqual(previewById.get(board.id)?.width, 375);
    assert.strictEqual(previewById.get(header.id)?.width, 335);
    assert.strictEqual(previewById.get(cta.id)?.x, 215);
    assert.strictEqual(restoredById.get(board.id)?.width, 1280);
  }),
);

it.effect("selecting a breakpoint converts hug width sizing to fixed so width applies", () =>
  Effect.gen(function* () {
    const hugBoard: Layer = {
      ...board,
      widthSizing: { mode: "hug", min: 200, max: null },
      breakpoints: [mobile, desktop],
    };

    const doc: Sheet = { version: 1, name: "Hug", layers: [hugBoard] };
    const next = yield* selectBreakpoint(doc, hugBoard.id, mobile.id);
    assert.strictEqual(next.layers[0]?.width, 375);
    assert.deepEqual(next.layers[0]?.widthSizing, { mode: "fixed", min: 200, max: null });
    assert.strictEqual(next.layers[0]?.activeBreakpoint, mobile.id);
  }),
);

it.effect("removing breakpoints clears active selection and omits empty breakpoint lists", () =>
  Effect.gen(function* () {
    const s1 = yield* changeBreakpoint(baseSheet, {
      kind: "add",
      artboardId: board.id,
      breakpoint: mobile,
      activate: true,
    });

    const s2 = yield* changeBreakpoint(s1, {
      kind: "add",
      artboardId: board.id,
      breakpoint: tablet,
    });

    const afterFirstRemove = yield* removeBreakpoint(s2, board.id, mobile.id);
    assert.deepEqual(afterFirstRemove.layers[0]?.breakpoints, [tablet]);
    assert.isUndefined(afterFirstRemove.layers[0]?.activeBreakpoint);
    assert.strictEqual(afterFirstRemove.layers[0]?.width, 375);

    const cleared = yield* removeBreakpoint(afterFirstRemove, board.id, tablet.id);
    assert.isUndefined(cleared.layers[0]?.breakpoints);
    assert.isUndefined(cleared.layers[0]?.activeBreakpoint);
    assert.isFalse(Object.hasOwn(cleared.layers[0] ?? {}, "breakpoints"));
    assert.isFalse(Object.hasOwn(cleared.layers[0] ?? {}, "activeBreakpoint"));

    const deselected = yield* selectBreakpoint(s2, board.id, null);
    assert.isUndefined(deselected.layers[0]?.activeBreakpoint);
    assert.deepEqual(deselected.layers[0]?.breakpoints, [mobile, tablet]);
  }),
);

it.effect("reparenting or wrapping a breakpoint artboard strips breakpoints cleanly", () =>
  Effect.gen(function* () {
    const outer = {
      ...newLayer(LayerId.make("outer"), "Frame", { x: 0, y: 0, width: 1600, height: 900 }),
    };

    const artboardWithBp: Layer = {
      ...board,
      breakpoints: defaultBreakpointPresets,
      activeBreakpoint: desktop.id,
    };

    const doc: Sheet = { version: 1, name: "Nest", layers: [outer, artboardWithBp] };

    const reparented = yield* commit(doc, {
      kind: "reparent",
      parent: outer.id,
      placements: new Map([[artboardWithBp.id, { x: 10, y: 10, rotation: 0 }]]),
    });

    const nested = reparented.layers.find((layer) => layer.id === artboardWithBp.id);
    assert.isDefined(nested);
    assert.strictEqual(nested.parent, outer.id);
    assert.isUndefined(nested.breakpoints);
    assert.isUndefined(nested.activeBreakpoint);

    const wrapper = newLayer(LayerId.make("wrapper"), "Frame", {
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
    });

    const wrapped = yield* commit(
      { version: 1, name: "Wrap", layers: [artboardWithBp] },
      {
        kind: "wrap",
        frame: wrapper,
        members: new Map([[artboardWithBp.id, { x: 0, y: 0 }]]),
      },
    );

    const wrappedBoard = wrapped.layers.find((layer) => layer.id === artboardWithBp.id);
    assert.isDefined(wrappedBoard);
    assert.strictEqual(wrappedBoard.parent, wrapper.id);
    assert.isUndefined(wrappedBoard.breakpoints);
    assert.isUndefined(wrappedBoard.activeBreakpoint);
  }),
);

it.effect("rejects invalid breakpoint operations with typed BreakpointError", () =>
  Effect.gen(function* () {
    const nested = newLayer(
      LayerId.make("nested"),
      "Frame",
      { x: 10, y: 10, width: 200, height: 200 },
      board.id,
    );

    const rect = newLayer(LayerId.make("rect"), "Rectangle", {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });

    const group: Layer = {
      ...newLayer(LayerId.make("grp"), "Frame", { x: 0, y: 0, width: 100, height: 100 }),
      group: true,
    };

    const locked: Layer = {
      ...newLayer(LayerId.make("locked"), "Frame", { x: 0, y: 0, width: 100, height: 100 }),
      locked: true,
    };

    const doc: Sheet = { version: 1, name: "Guards", layers: [board, nested, rect, group, locked] };

    assert.isTrue(isBreakpointArtboard(board));
    assert.isFalse(isBreakpointArtboard(nested));
    assert.isFalse(isBreakpointArtboard(rect));
    assert.isFalse(isBreakpointArtboard(group));

    yield* expectBreakpointError(addBreakpoint(doc, nested.id, mobile));
    yield* expectBreakpointError(addBreakpoint(doc, rect.id, mobile));
    yield* expectBreakpointError(addBreakpoint(doc, group.id, mobile));
    yield* expectBreakpointError(addBreakpoint(doc, locked.id, mobile));
    yield* expectBreakpointError(addBreakpoint(doc, board.id, { ...mobile, label: "   " }));
    yield* expectBreakpointError(addBreakpoint(doc, board.id, { ...mobile, width: 0 }));
    yield* expectBreakpointError(addBreakpoint(doc, board.id, { ...mobile, width: -100 }));
    yield* expectBreakpointError(addBreakpoint(doc, board.id, { ...mobile, width: Number.NaN }));

    const withMobile = yield* addBreakpoint(doc, board.id, mobile);
    yield* expectBreakpointError(
      addBreakpoint(withMobile, board.id, { ...mobile, label: "Phone" }),
    );
    yield* expectBreakpointError(
      addBreakpoint(withMobile, board.id, {
        id: BreakpointId.make("m2"),
        label: "MOBILE",
        width: 390,
      }),
    );
    yield* expectBreakpointError(selectBreakpoint(withMobile, board.id, tablet.id));
    yield* expectBreakpointError(removeBreakpoint(withMobile, board.id, tablet.id));
    yield* expectBreakpointError(updateBreakpoint(withMobile, board.id, tablet.id, { width: 800 }));

    const withTwo = yield* addBreakpoint(withMobile, board.id, tablet);
    yield* expectBreakpointError(
      updateBreakpoint(withTwo, board.id, tablet.id, { label: "mobile" }),
    );
  }),
);

it.effect("schema and persisted document validation reject malformed breakpoints", () =>
  Effect.gen(function* () {
    const nested = newLayer(
      LayerId.make("nested"),
      "Frame",
      { x: 0, y: 0, width: 200, height: 200 },
      board.id,
    );

    const rect = newLayer(LayerId.make("rect"), "Rectangle", {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });

    const invalidLayers: readonly unknown[] = [
      // Duplicate ID
      [{ ...board, breakpoints: [mobile, { ...mobile, label: "Small" }] }],
      // Duplicate case-insensitive label
      [
        {
          ...board,
          breakpoints: [mobile, { id: BreakpointId.make("mobile-2"), label: "MOBILE", width: 390 }],
        },
      ],
      // Unknown activeBreakpoint
      [{ ...board, breakpoints: [mobile], activeBreakpoint: tablet.id }],
      // activeBreakpoint without breakpoints
      [{ ...board, activeBreakpoint: mobile.id }],
      // Non-positive width
      [{ ...board, breakpoints: [{ id: mobile.id, label: "Zero", width: 0 }] }],
      // Empty / untrimmed label
      [{ ...board, breakpoints: [{ id: mobile.id, label: " Mobile ", width: 375 }] }],
      // Nested frame with breakpoints
      [board, { ...nested, breakpoints: [mobile] }],
      // Non-Frame layer with breakpoints
      [{ ...rect, breakpoints: [mobile] }],
      // Group frame with breakpoints
      [{ ...board, group: true, breakpoints: [mobile] }],
    ];

    for (const layers of invalidLayers) {
      const v1 = JSON.stringify({ version: 1, name: "Bad", layers });

      const v2 = JSON.stringify({
        version: 2,
        name: "Bad",
        activePageId: PageId.make("p1"),
        pages: [{ id: PageId.make("p1"), name: "Main", layers }],
      });

      yield* expectSchemaFailure(readSheet(v1));
      yield* expectSchemaFailure(readDesign(v2));
      yield* expectSchemaFailure(
        decodeLayers(layerClipboardMarker + "1\n" + JSON.stringify(layers)),
      );
    }

    assert.isFalse(
      validLayerBreakpoints({ ...board, breakpoints: [mobile], activeBreakpoint: tablet.id }),
    );
    assert.isFalse(
      validDocumentBreakpoints({
        layers: [board, { ...nested, breakpoints: [mobile] }],
      }),
    );
  }),
);
