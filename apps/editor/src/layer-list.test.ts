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
  layerListWidth,
  mountedRows,
  rowShift,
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
    assert.isUndefined(flat.indexByKey.get(hiddenChild.id));
    assert.equal(flat.indexByKey.get(id("n-4997")), 4998);
    assert.include(flat.rows[0], { kind: "layer", closed: true, expandable: true });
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
    });

    assert.deepEqual(visibleLayerWindow(5000, 0, 640, 120), {
      start: 0,
      end: Math.ceil(640 / LAYER_ROW_HEIGHT) + LAYER_VIRTUAL_OVERSCAN,
    });

    assert.deepEqual(visibleLayerWindow(5000, 120 + 2500 * LAYER_ROW_HEIGHT, 640, 120), {
      start: 2500 - LAYER_VIRTUAL_OVERSCAN,
      end: 2500 + 20 + LAYER_VIRTUAL_OVERSCAN,
    });
  });

  it("keeps the last window while the list has no height, instead of mounting every row", () => {
    assert.isNull(visibleLayerWindow(5000, 0, 0, 120));
  });

  it("stays inside a list that became shorter than the scroll position", () => {
    assert.deepEqual(visibleLayerWindow(120, 100_000, 640, 0), { start: 120, end: 120 });
  });

  it("puts an empty slot below its row as a row that is no layer", () => {
    const instance: Layer = {
      ...newLayer(id("copy"), "Frame", { x: 0, y: 0, width: 100, height: 100 }),
      instanceOf: ComponentId.make("card"),
    };

    const slot: Layer = {
      ...newLayer(id("slot"), "Frame", { x: 0, y: 0, width: 50, height: 50 }, instance.id),
      sourceNodeId: id("body"),
      contentSlot: "children",
    };

    const after = newLayer(id("after"), "Rectangle", { x: 0, y: 0, width: 10, height: 10 });
    const scene = indexScene({ version: 1, name: "Slots", layers: [instance, slot, after] });
    const open = flattenLayerTree(scene, new Set());
    assert.deepEqual(
      open.rows.map(({ kind, depth }) => kind + " " + String(depth)),
      ["layer 0", "layer 1", "empty-slot 2", "layer 0"],
    );
    assert.equal(open.indexByKey.get(after.id), 3);
    assert.equal(new Set(open.rows.map(({ key }) => key)).size, 4);
    assert.isNull(firstVisibleSelectedRow(open.rows, new Set([id("x"), id("y")])));

    const closed = flattenLayerTree(scene, new Set([slot.id]));
    assert.deepEqual(
      closed.rows.map(({ key }) => key),
      [instance.id, slot.id, after.id],
    );
    assert.include(closed.rows[1], { kind: "layer", expandable: true, closed: true });
  });

  it("gives a copy inside another copy its own rows and empty slots", () => {
    const area = { x: 0, y: 0, width: 50, height: 50 };
    const card = ComponentId.make("card");

    const slotOf = (name: string, parent: LayerId): Layer => ({
      ...newLayer(id(name), "Frame", area, parent),
      sourceNodeId: id("body"),
      contentSlot: "children",
    });

    const outer: Layer = { ...newLayer(id("outer"), "Frame", area), instanceOf: card };

    const inner: Layer = {
      ...newLayer(id("inner"), "Frame", area, outer.id),
      instanceOf: card,
      sourceNodeId: id("inner-main"),
    };

    const nested = slotOf("inner-slot", inner.id);
    const own = slotOf("outer-slot", outer.id);
    const scene = indexScene({ version: 1, name: "Nested", layers: [outer, inner, nested, own] });
    const { rows, indexByKey } = flattenLayerTree(scene, new Set());
    assert.deepEqual(
      rows.map(({ kind, depth }) => kind + " " + String(depth)),
      ["layer 0", "layer 1", "layer 2", "empty-slot 3", "layer 1", "empty-slot 2"],
    );
    assert.equal(indexByKey.get(own.id), 4);
    assert.equal(indexByKey.size, rows.length);
  });
});

const heightOf = ({ rows, gapBelow }: ReturnType<typeof mountedRows>) =>
  rows.reduce((height, row) => height + row.gapAbove + LAYER_ROW_HEIGHT, gapBelow);

describe("mountedRows", () => {
  it("mounts the kept rows in list order, each at its own place", () => {
    const mounted = mountedRows(200, { start: 50, end: 53 }, [3, 199, 51, undefined, -1, 200]);
    assert.deepEqual(
      mounted.rows.map(({ index }) => index),
      [3, 50, 51, 52, 199],
    );
    assert.equal(mounted.rows[0]?.gapAbove, 3 * LAYER_ROW_HEIGHT);
    assert.equal(mounted.rows[1]?.gapAbove, 46 * LAYER_ROW_HEIGHT);
    assert.equal(mounted.gapBelow, 0);
  });

  it("mounts every row of a short list, whatever the window says", () => {
    const mounted = mountedRows(60, { start: 0, end: 10 }, []);
    assert.lengthOf(mounted.rows, 60);
    assert.equal(heightOf(mounted), 60 * LAYER_ROW_HEIGHT);
  });

  it("always takes the height of the whole list, with every row where it belongs", () => {
    let seed = 0x5f3759df;

    const upTo = (limit: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;

      return Math.floor((seed / 0x1_0000_0000) * limit);
    };

    for (let trial = 0; trial < 300; trial += 1) {
      const total = upTo(400);
      const start = upTo(450);
      const kept = Array.from({ length: upTo(6) }, () => upTo(455) - 5);
      const mounted = mountedRows(total, { start, end: start + upTo(60) }, kept);
      const indexes = new Set(mounted.rows.map(({ index }) => index));
      assert.equal(heightOf(mounted), total * LAYER_ROW_HEIGHT);
      assert.isTrue(kept.every((index) => index < 0 || index >= total || indexes.has(index)));
      let top = 0;

      for (const { index, gapAbove } of mounted.rows) {
        assert.equal(top + gapAbove, index * LAYER_ROW_HEIGHT);
        top += gapAbove + LAYER_ROW_HEIGHT;
      }
    }
  });
});

describe("layerListWidth", () => {
  it("counts indents, slot names and row buttons, also of rows that are not mounted", () => {
    const outer = newLayer(id("outer"), "Frame", { x: 0, y: 0, width: 50, height: 50 });

    const inner: Layer = {
      ...newLayer(id("inner"), "Frame", { x: 0, y: 0, width: 50, height: 50 }, outer.id),
      name: "Inner name",
      contentSlot: "children",
    };

    const scene = indexScene({ version: 1, name: "Width", layers: [outer, inner] });
    const { rows } = flattenLayerTree(scene, new Set());

    const width = (actions: boolean, selectionDot = false) =>
      layerListWidth(rows, (text) => text.length * 10, { actions, selectionDot });

    const viewer = 14 + 53 + 100 + 18 + 80;
    assert.equal(width(false), viewer);
    assert.equal(width(true), viewer + 40);
    assert.equal(width(true, true), viewer + 40 + 14);
    assert.equal(
      layerListWidth([], () => 0, { actions: true, selectionDot: false }),
      0,
    );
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

/** A list with one row for each letter. */
const listed = (names: string) =>
  flattenLayerTree(
    indexScene({
      version: 1,
      name: "Rows",
      layers: names
        .split("")
        .map((name) => newLayer(id(name), "Rectangle", { x: 0, y: 0, width: 10, height: 10 })),
    }),
    new Set(),
  );

const shift = (before: string, after: string, start: number, end: number, held?: string) =>
  rowShift(listed(before).rows, listed(after).indexByKey, { start, end }, held ?? null);

describe("rowShift", () => {
  it("follows the visible rows when rows above them come or go", () => {
    assert.equal(shift("abcdefgh", "cdefgh", 3, 6), -2);
    assert.equal(shift("abcdefgh", "xyzabcdefgh", 3, 6), 3);
    assert.equal(shift("abcdefgh", "abcdefg", 3, 6), 0);
  });

  it("does not follow a single visible row that someone moved or deleted", () => {
    assert.equal(shift("abcdefgh", "dabcefgh", 3, 7), 0);
    assert.equal(shift("abcdefgh", "abcefghd", 3, 7), -1);
    assert.equal(shift("abcdefgh", "bcefgh", 3, 7), -2);
  });

  it("keeps the held row still, whatever the others do", () => {
    assert.equal(shift("abcdefgh", "abcdegh", 3, 8, "g"), -1);
    assert.equal(shift("abcdefgh", "abcdegh", 3, 8, "a"), 0);
  });

  it("goes to the closest row above when every visible row is gone", () => {
    assert.equal(shift("abcdefgh", "abh", 3, 6), -2);
    assert.equal(shift("abcdefgh", "", 3, 6), 0);
  });
});
