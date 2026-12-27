import { assert, describe, it } from "vitest";
import { ComponentId, LayerId, newLayer, setLayoutDirection, type Layer } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import {
  firstVisibleSelectedRow,
  flattenLayerTree,
  horizontalRevealScrollLeft,
  isAbsoluteStackChild,
  LAYER_ROW_HEIGHT,
  LAYER_VIRTUAL_OVERSCAN,
  LAYER_VIRTUAL_THRESHOLD,
  verticalRevealScrollTop,
  visibleLayerWindow,
} from "./layer-list.ts";

const id = (value: string) => LayerId.make(value);

const pins = { horizontal: "start", vertical: "start" } as const;

describe("isAbsoluteStackChild", () => {
  it("marks only children of row, column, and grid stacks that have pins", () => {
    const rowStack: Layer = {
      ...newLayer(id("row"), "Frame", { x: 0, y: 0, width: 200, height: 100 }),
      layout: { direction: "row", gap: 8, padding: 8, align: "start", justify: "start" },
    };

    const colStack: Layer = {
      ...newLayer(id("col"), "Frame", { x: 0, y: 0, width: 200, height: 100 }),
      layout: { direction: "column", gap: 8, padding: 8, align: "start", justify: "start" },
    };

    const gridStack: Layer = {
      ...newLayer(id("grid"), "Frame", { x: 0, y: 0, width: 200, height: 100 }),
      layout: setLayoutDirection(
        { direction: "free", gap: 8, padding: 8, align: "start", justify: "start" },
        "grid",
      ),
    };

    const freeFrame: Layer = {
      ...newLayer(id("free"), "Frame", { x: 0, y: 0, width: 200, height: 100 }),
      layout: { direction: "free", gap: 8, padding: 8, align: "start", justify: "start" },
    };

    const plainFrame = newLayer(id("plain"), "Frame", { x: 0, y: 0, width: 200, height: 100 });

    const rowAbs: Layer = {
      ...newLayer(id("row-abs"), "Rectangle", { x: 10, y: 10, width: 40, height: 40 }, rowStack.id),
      pins,
    };

    const rowFlow = newLayer(
      id("row-flow"),
      "Rectangle",
      { x: 0, y: 0, width: 40, height: 40 },
      rowStack.id,
    );

    const colAbs: Layer = {
      ...newLayer(id("col-abs"), "Text", { x: 10, y: 10, width: 40, height: 20 }, colStack.id),
      pins,
    };

    const gridAbs: Layer = {
      ...newLayer(id("grid-abs"), "Ellipse", { x: 10, y: 10, width: 40, height: 40 }, gridStack.id),
      pins,
    };

    const instanceAbs: Layer = {
      ...newLayer(id("inst-abs"), "Frame", { x: 10, y: 10, width: 60, height: 40 }, rowStack.id),
      instanceOf: ComponentId.make("main-comp"),
      pins,
    };

    const freePinned: Layer = {
      ...newLayer(
        id("free-pin"),
        "Rectangle",
        { x: 10, y: 10, width: 40, height: 40 },
        freeFrame.id,
      ),
      pins,
    };

    const plainPinned: Layer = {
      ...newLayer(
        id("plain-pin"),
        "Rectangle",
        { x: 10, y: 10, width: 40, height: 40 },
        plainFrame.id,
      ),
      pins,
    };

    const rootLayer = newLayer(id("root"), "Rectangle", { x: 0, y: 0, width: 40, height: 40 });

    const scene = indexScene({
      version: 1,
      name: "Stacks",
      layers: [
        rowStack,
        rowAbs,
        rowFlow,
        colStack,
        colAbs,
        gridStack,
        gridAbs,
        instanceAbs,
        freeFrame,
        freePinned,
        plainFrame,
        plainPinned,
        rootLayer,
      ],
    });

    assert.isTrue(isAbsoluteStackChild(scene, rowAbs));
    assert.isFalse(isAbsoluteStackChild(scene, rowFlow));
    assert.isTrue(isAbsoluteStackChild(scene, colAbs));
    assert.isTrue(isAbsoluteStackChild(scene, gridAbs));
    assert.isTrue(isAbsoluteStackChild(scene, instanceAbs));
    assert.isFalse(isAbsoluteStackChild(scene, freePinned));
    assert.isFalse(isAbsoluteStackChild(scene, plainPinned));
    assert.isFalse(isAbsoluteStackChild(scene, rootLayer));
  });
});

describe("flattenLayerTree and visibleLayerWindow", () => {
  it("flattens 5,000 layers iteratively without recursion and respects folded branches", () => {
    const layers: Layer[] = [];
    const foldedGroup = newLayer(id("folded"), "Frame", { x: 0, y: 0, width: 100, height: 100 });

    const hiddenChild = newLayer(
      id("hidden-child"),
      "Rectangle",
      { x: 0, y: 0, width: 20, height: 20 },
      foldedGroup.id,
    );

    layers.push(foldedGroup, hiddenChild);

    for (let i = 0; i < 4998; i += 1) {
      layers.push({
        ...newLayer(id("n-" + String(i)), "Rectangle", { x: 0, y: 0, width: 10, height: 10 }),
        name: "Layer " + String(i),
      });
    }

    const scene = indexScene({ version: 1, name: "Large", layers });
    const flat = flattenLayerTree(scene, new Set([foldedGroup.id]));

    assert.equal(flat.rows.length, 4999);
    assert.isUndefined(flat.indexById.get(hiddenChild.id));
    assert.equal(flat.indexById.get(id("n-4997")), 4998);
    assert.isTrue(flat.rows[0]?.closed);
    assert.isTrue(flat.rows[0].hasChildren);
  });

  it("handles deep nesting beyond typical recursion depth limits and picks first selected row", () => {
    const layers: Layer[] = [];
    let parent: LayerId | null = null;

    for (let depth = 0; depth < 250; depth += 1) {
      const layerId = id("d-" + String(depth));
      layers.push({
        ...newLayer(layerId, "Frame", { x: 0, y: 0, width: 20, height: 20 }, parent),
        name: "Depth " + String(depth),
      });
      parent = layerId;
    }

    const scene = indexScene({ version: 1, name: "Deep", layers });
    const flat = flattenLayerTree(scene, new Set());

    assert.equal(flat.rows.length, 250);
    assert.equal(flat.rows[249]?.depth, 249);
    assert.equal(
      firstVisibleSelectedRow(flat.rows, new Set([id("d-200"), id("d-42")])),
      id("d-42"),
    );
  });

  it("virtualizes only at or above the row threshold and bounds mounted rows", () => {
    assert.deepEqual(visibleLayerWindow(LAYER_VIRTUAL_THRESHOLD - 1, 0, 600, 120), {
      start: 0,
      end: LAYER_VIRTUAL_THRESHOLD - 1,
      virtualized: false,
    });

    const atTop = visibleLayerWindow(5000, 0, 640, 120);
    assert.isTrue(atTop.virtualized);
    assert.equal(atTop.start, 0);
    assert.equal(atTop.end, Math.ceil(640 / LAYER_ROW_HEIGHT) + LAYER_VIRTUAL_OVERSCAN);

    const midScroll = 120 + 2500 * LAYER_ROW_HEIGHT;
    const atMid = visibleLayerWindow(5000, midScroll, 640, 120);
    assert.isTrue(atMid.virtualized);
    assert.equal(atMid.start, 2500 - LAYER_VIRTUAL_OVERSCAN);
    assert.equal(atMid.end, 2500 + 20 + LAYER_VIRTUAL_OVERSCAN);
    assert.isBelow(atMid.end - atMid.start, 60);
  });
});

describe("verticalRevealScrollTop and horizontalRevealScrollLeft", () => {
  it("reveals rows above and below the viewport without moving already visible rows", () => {
    assert.isNull(
      verticalRevealScrollTop({ rowTop: 200, rowHeight: 32, scrollTop: 100, viewportHeight: 400 }),
    );
    assert.equal(
      verticalRevealScrollTop({ rowTop: 60, rowHeight: 32, scrollTop: 100, viewportHeight: 400 }),
      60,
    );
    assert.equal(
      verticalRevealScrollTop({ rowTop: 520, rowHeight: 32, scrollTop: 100, viewportHeight: 400 }),
      152,
    );
  });

  it("reveals deep and long names sideways, keeps already visible names still, and is idempotent", () => {
    // Already fully visible -> does not move.
    assert.isNull(
      horizontalRevealScrollLeft({
        nameLeft: 49,
        nameRight: 140,
        scrollLeft: 0,
        viewportWidth: 208,
        maxScrollLeft: 300,
      }),
    );

    // Depth-0 long name already showing its start at scrollLeft 0 -> does not jump.
    assert.isNull(
      horizontalRevealScrollLeft({
        nameLeft: 49,
        nameRight: 350,
        scrollLeft: 0,
        viewportWidth: 208,
        maxScrollLeft: 300,
      }),
    );

    // Deep short name off to the right -> scrolls right just enough to show the whole name.
    assert.equal(
      horizontalRevealScrollLeft({
        nameLeft: 220,
        nameRight: 280,
        scrollLeft: 0,
        viewportWidth: 208,
        maxScrollLeft: 300,
      }),
      80,
    );

    // Deep very long name off to the right -> scrolls until the start of the name is visible.
    const revealedLong = horizontalRevealScrollLeft({
      nameLeft: 220,
      nameRight: 520,
      scrollLeft: 0,
      viewportWidth: 208,
      maxScrollLeft: 400,
    });

    assert.equal(revealedLong, 212);

    // Selecting the same long name again does not move.
    assert.isNull(
      horizontalRevealScrollLeft({
        nameLeft: 220,
        nameRight: 520,
        scrollLeft: revealedLong ?? 0,
        viewportWidth: 208,
        maxScrollLeft: 400,
      }),
    );

    // Scrolled right, then selecting a shallow layer -> scrolls back to 0.
    assert.equal(
      horizontalRevealScrollLeft({
        nameLeft: 49,
        nameRight: 110,
        scrollLeft: 212,
        viewportWidth: 208,
        maxScrollLeft: 400,
      }),
      0,
    );

    // Scrolled right, then selecting a mid-depth layer clipped on the left -> minimal scroll left.
    assert.equal(
      horizontalRevealScrollLeft({
        nameLeft: 190,
        nameRight: 260,
        scrollLeft: 300,
        viewportWidth: 208,
        maxScrollLeft: 400,
      }),
      182,
    );
  });

  it("satisfies idempotence and start-visibility across deterministic randomized geometries", () => {
    let seed = 0x5f3759df;

    const next = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;

      return seed / 0xffffffff;
    };

    for (let trial = 0; trial < 300; trial += 1) {
      const viewportWidth = 140 + Math.floor(next() * 200);
      const nameLeft = Math.floor(next() * 600);
      const nameWidth = 20 + Math.floor(next() * 450);
      const nameRight = nameLeft + nameWidth;
      const contentWidth = Math.max(viewportWidth + 1, nameRight + 60);
      const maxScrollLeft = contentWidth - viewportWidth;
      const scrollLeft = Math.floor(next() * (maxScrollLeft + 1));

      const first = horizontalRevealScrollLeft({
        nameLeft,
        nameRight,
        scrollLeft,
        viewportWidth,
        maxScrollLeft,
      });

      const settled = first ?? scrollLeft;
      assert.isAtLeast(settled, 0);
      assert.isAtMost(settled, maxScrollLeft);

      // Start of name must be inside the visible viewport after reveal (unless maxScrollLeft caps it).
      assert.isAtLeast(nameLeft, settled);
      assert.isBelow(nameLeft, settled + viewportWidth);

      // Applying horizontalRevealScrollLeft a second time must never move again.
      const second = horizontalRevealScrollLeft({
        nameLeft,
        nameRight,
        scrollLeft: settled,
        viewportWidth,
        maxScrollLeft,
      });

      assert.isNull(second);
    }
  });
});
