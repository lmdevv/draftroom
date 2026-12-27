import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  apply,
  applyPatch,
  BreakpointId,
  changeBreakpoint,
  changeComponent,
  ClientId,
  commit,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  layerStyle,
  newLayer,
  normalizeReplica,
  OperationSeq,
  parseCssColor,
  readDesign,
  relativeSizing,
  ServerSeq,
  stylePatch,
  withSheet,
  writeDesign,
  type Box,
  type Command,
  type DesignFile,
  type Layer,
  type Patch,
  type Sheet,
  type StyleHost,
} from "./index.ts";

const id = (name: string) => LayerId.make(name);

const noShader: StyleHost["shader"] = () => ({
  backgroundImage: "",
  backgroundSize: "100% 100%",
  backgroundOrigin: "border-box",
});

const hug = { mode: "hug", min: null, max: null } as const;

const fill = { mode: "fill", min: null, max: null } as const;

const row = { direction: "row", gap: 0, padding: 0, align: "start", justify: "start" } as const;

const stretchX = { horizontal: "scale", vertical: "start" } as const;

const frame = (name: string, box: Partial<Box>, parent: string | null, rest: Partial<Layer> = {}) =>
  ({
    ...newLayer(
      id(name),
      "Frame",
      { x: 0, y: 0, width: 100, height: 100, ...box },
      parent === null ? null : id(parent),
    ),
    ...rest,
  }) satisfies Layer;

const rectangle = (name: string, box: Partial<Box>, parent: string, rest: Partial<Layer> = {}) =>
  ({
    ...newLayer(id(name), "Rectangle", { x: 0, y: 0, width: 50, height: 50, ...box }, id(parent)),
    ...rest,
  }) satisfies Layer;

const sheetOf = (...layers: Layer[]): Sheet => ({ version: 1, name: "Shares", layers });

const change = (edits: Readonly<Record<string, Patch>>): Command => ({
  kind: "change",
  edits: new Map(Object.entries(edits).map(([name, patch]) => [id(name), patch])),
});

function find(layers: readonly Layer[], name: string): Layer {
  const layer = layers.find((item) => item.id === id(name));

  assert(layer !== undefined);

  return layer;
}

const spanX = (sheet: Sheet, name: string) => {
  const { x, width } = find(sheet.layers, name);

  return { x, width };
};

/** Sizes that only a browser knows, on top of the saved layers. */
const measured = (sheet: Sheet, sizes: Readonly<Record<string, Partial<Box>>>) => () =>
  new Map(sheet.layers.map((layer) => [layer.id, { ...layer, ...sizes[layer.id] }]));

const drawn = (next: Sheet) => {
  const css = layerStyle(find(next.layers, "child"), find(next.layers, "pane"), noShader);

  return [css.left, css.right];
};

const isFixed = (layers: readonly Layer[], width: number) => {
  const { widthSizing, width: actual } = find(layers, "stack");
  assert.deepEqual([widthSizing?.mode, actual], ["fixed", width]);
};

describe("Stretch shares belong to the layer", () => {
  const start = sheetOf(
    frame("board", { width: 300 }, null),
    rectangle("child", { x: 33, width: 51 }, "board", { pins: stretchX }),
  );

  it("any path back to the first parent size gives the first box", () => {
    let sheet = start;

    for (let width = 299; width >= 150; width--) sheet = apply(sheet, change({ board: { width } }));
    assert.deepEqual(spanX(sheet, "child"), { x: 16.5, width: 25.5 });

    for (let width = 151; width <= 300; width++) sheet = apply(sheet, change({ board: { width } }));
    assert.deepEqual(spanX(sheet, "child"), { x: 33, width: 51 });
  });

  it("limits clamp what is drawn and never the shares", () => {
    const cases = [
      { min: null, max: 60, far: 400, limited: 60 },
      { min: 40, max: null, far: 50, limited: 40 },
    ] as const;

    for (const { min, max, far, limited } of cases) {
      const sheet = sheetOf(
        frame("board", { width: 100 }, null),
        rectangle("child", { x: 10, width: 50 }, "board", {
          pins: stretchX,
          widthSizing: { mode: "fixed", min, max },
        }),
      );

      const there = apply(sheet, change({ board: { width: far } }));
      assert.equal(spanX(there, "child").width, limited);
      const back = apply(there, change({ board: { width: 100 } }));
      assert.deepEqual(spanX(back, "child"), { x: 10, width: 50 });
    }
  });

  it("a parent without room gives the shares back when it opens again", () => {
    const border = { width: 1, color: "#000000", placement: "inside" } as const;

    const sheet = sheetOf(
      frame("board", { width: 302 }, null, { border }),
      rectangle("child", { x: 33, width: 51 }, "board", { pins: stretchX }),
    );

    let next = sheet;

    for (const width of [152, 2, 77, 302]) next = apply(next, change({ board: { width } }));
    assert.deepEqual(spanX(next, "child"), { x: 33, width: 51 });
  });

  it("moving a layer that a limit holds back keeps its share of the width", () => {
    const sheet = sheetOf(
      frame("board", { width: 100 }, null),
      rectangle("child", { x: 10, width: 50 }, "board", {
        pins: stretchX,
        widthSizing: { mode: "fixed", min: null, max: 60 },
      }),
    );

    const wide = apply(sheet, change({ board: { width: 400 } }));
    const moved = apply(wide, change({ child: { x: 60 } }));
    assert.deepEqual(spanX(moved, "child"), { x: 60, width: 60 });
    assert.deepEqual(spanX(apply(moved, change({ board: { width: 100 } })), "child"), {
      x: 15,
      width: 50,
    });

    const typed = apply(wide, change({ child: { width: 50 } }));
    assert.deepEqual(spanX(typed, "child"), { x: 40, width: 50 });
  });

  it("breakpoints and variables return to the first box as well", () =>
    Effect.gen(function* () {
      const small = BreakpointId.make("small");
      const large = BreakpointId.make("large");
      let sheet = start;

      for (const [breakpoint, width] of [
        [small, 151],
        [large, 300],
      ] as const)
        sheet = yield* changeBreakpoint(sheet, {
          kind: "add",
          artboardId: id("board"),
          breakpoint: { id: breakpoint, label: breakpoint, width },
        });

      for (const next of [small, large, small, large])
        sheet = yield* changeBreakpoint(sheet, {
          kind: "select",
          artboardId: id("board"),
          id: next,
        });

      assert.deepEqual(spanX(sheet, "child"), { x: 33, width: 51 });
    }).pipe(Effect.runPromise));

  it("reads files saved before shares were, and keeps shares through save, components and rooms", () =>
    Effect.gen(function* () {
      const old = yield* readDesign(yield* writeDesign(fromSheet(start)));
      assert.isUndefined(old.pages[0].layers[1]?.pins?.shares);
      const [board, child] = old.pages[0].layers;
      assert(board !== undefined && child !== undefined);
      assert.equal(layerStyle(child, board, noShader).left, "11%");

      const narrow = withSheet(
        old,
        apply(
          { version: 1, name: old.name, layers: old.pages[0].layers },
          change({ board: { width: 151 } }),
        ),
      );

      const saved = yield* readDesign(yield* writeDesign(narrow));
      assert.deepEqual(saved, narrow);
      const shares = find(saved.pages[0].layers, "child").pins?.shares;
      assert.deepEqual(shares, { horizontal: { start: 11, end: 72 } });

      const main = yield* changeComponent(saved, { kind: "promote", id: id("board") });

      const placed = yield* changeComponent(main, {
        kind: "instantiate",
        id: id("copy"),
        source: id("board"),
        parent: null,
        x: 500,
        y: 0,
      });

      assert.deepEqual(
        placed.pages[0].layers.find((layer) => layer.parent === id("copy"))?.pins?.shares,
        shares,
      );
      assert.deepEqual(normalizeReplica(designToReplica(placed)), placed);
    }).pipe(Effect.runPromise));

  it("a room keeps the share when one person moves the layer while another resizes its parent", () => {
    const file = fromSheet(apply(start, change({ child: { x: 30 } })));
    const base = designToReplica(file);

    const edit = (client: string, command: Command) =>
      diffReplica(
        base,
        withSheet(
          file,
          apply({ version: 1, name: file.name, layers: file.pages[0].layers }, command),
        ),
        { clientId: ClientId.make(client), seq: OperationSeq.make(1) },
      );

    const both = [
      edit("a", change({ board: { width: 150 } })),
      edit("b", change({ child: { x: 60 } })),
    ].reduce((replica, patch, at) => applyPatch(replica, patch, ServerSeq.make(at + 1)), base);

    const layers = normalizeReplica(both).pages[0].layers;
    assert.equal(find(layers, "board").width, 150);
    assert.deepEqual(
      layerStyle(find(layers, "child"), find(layers, "board"), noShader).left,
      "20%",
    );
  });
});

describe("edits of a layer inside a parent whose size only the browser knows", () => {
  const sheet = sheetOf(
    frame("board", { width: 1000 }, null, { layout: row }),
    frame("pane", { width: 200 }, "board", { widthSizing: fill }),
    rectangle("child", { x: 20, width: 100 }, "pane"),
  );

  const shown = measured(sheet, { pane: { width: 500 } });

  it("choosing Stretch moves nothing and a drag follows the pointer", () => {
    const pinned = apply(sheet, change({ child: { pins: stretchX } }), shown);
    assert.deepEqual(drawn(pinned), ["4%", "76%"]);

    const dragged = apply(pinned, change({ child: { x: 30 } }), shown);
    assert.deepEqual(drawn(dragged), ["6%", "74%"]);

    const nudged = apply(dragged, change({ child: { x: 31 } }), shown);
    assert.deepEqual(drawn(nudged), ["6.2%", "73.8%"]);
  });

  it("leaving Stretch keeps the box on screen, whatever takes its place", () => {
    const pinned = apply(sheet, change({ child: { pins: stretchX } }), shown);
    const wide = measured(pinned, { pane: { width: 1000 } });

    const left = apply(
      pinned,
      change({ child: { pins: { ...stretchX, horizontal: "start" } } }),
      wide,
    );

    assert.deepEqual(spanX(left, "child"), { x: 40, width: 200 });
    assert.isUndefined(find(left.layers, "child").pins?.shares);

    for (const widthSizing of [relativeSizing(20), fill, hug]) {
      const child = find(apply(pinned, change({ child: { widthSizing } }), wide).layers, "child");
      assert.equal(child.pins?.horizontal, "start");
      assert.equal(child.x, 40);
      assert.deepEqual(child.widthSizing, widthSizing);
    }
  });

  it("choosing Stretch on fitted text fixes it at the size on screen", () => {
    const text = sheetOf(frame("board", { width: 400 }, null), {
      ...newLayer(id("text"), "Text", { x: 20, y: 10, width: 160, height: 24 }, id("board")),
      widthSizing: hug,
      heightSizing: hug,
    });

    const next = apply(
      text,
      change({ text: { pins: stretchX } }),
      measured(text, { text: { width: 25 } }),
    );

    assert.deepEqual(spanX(next, "text"), { x: 20, width: 25 });
    assert.equal(find(next.layers, "text").widthSizing?.mode, "fixed");
    assert.equal(find(next.layers, "text").heightSizing?.mode, "hug");
  });

  it("a layer that moves to another parent takes a share of that parent", () => {
    const two = sheetOf(
      frame("board", { width: 200 }, null),
      frame("other", { width: 400 }, null),
      rectangle("child", { x: 20, width: 100 }, "board", { pins: stretchX }),
    );

    const moved = apply(two, {
      kind: "reparent",
      parent: id("other"),
      placements: new Map([[id("child"), { x: 40, y: 0, rotation: 0 }]]),
    });

    assert.deepEqual(spanX(moved, "child"), { x: 40, width: 100 });
    assert.deepEqual(find(moved.layers, "child").pins?.shares, {
      horizontal: { start: 10, end: 65 },
    });
  });
});

describe("Relative sizes follow their parent in the saved file", () => {
  it("pinned layers inside a Relative frame move with its edges", () => {
    const sheet = sheetOf(
      frame("board", { width: 400 }, null),
      frame("pane", { width: 200 }, "board", { widthSizing: relativeSizing(50) }),
      rectangle("edge", { x: 150, width: 50 }, "pane", {
        pins: { horizontal: "end", vertical: "start" },
      }),
      rectangle("share", { x: 20, width: 100 }, "pane", { pins: stretchX }),
    );

    const next = apply(sheet, change({ board: { width: 1000 } }));
    assert.equal(find(next.layers, "pane").width, 500);
    assert.equal(find(next.layers, "edge").x, 450);
    assert.deepEqual(spanX(next, "share"), { x: 50, width: 250 });
  });
});

describe("a Relative child makes a Fit stack Fixed on every path", () => {
  const stack = frame("stack", { width: 300 }, null, { layout: row, widthSizing: hug });
  const other = rectangle("other", { width: 200 }, "stack");
  const child = rectangle("child", { width: 100 }, "stack");
  const half = { widthSizing: relativeSizing(50) };

  it("a size edit fixes the stack at the size on screen, or the saved one without a browser", () => {
    const sheet = sheetOf(stack, child, other);
    isFixed(apply(sheet, change({ child: half })).layers, 300);
    isFixed(
      apply(sheet, change({ child: half }), measured(sheet, { stack: { width: 320 } })).layers,
      320,
    );
    isFixed(apply(sheet, change({ child: { ...half, hidden: true } })).layers, 300);
  });

  it("an added copy fixes the stack", () => {
    const sheet = sheetOf(stack, other);
    isFixed(apply(sheet, { kind: "add", layers: [{ ...child, ...half }] }).layers, 300);
  });

  it("setting the parent to Fit makes its Relative children Fixed at their size on screen", () => {
    const open = frame("stack", { width: 300 }, null, { layout: row });
    const sheet = sheetOf(open, { ...child, ...half }, other);

    const next = apply(
      sheet,
      change({ stack: { widthSizing: hug } }),
      measured(sheet, { child: { width: 150 } }),
    );

    assert.equal(find(next.layers, "stack").widthSizing?.mode, "hug");
    assert.deepEqual(find(next.layers, "child").widthSizing, {
      mode: "fixed",
      min: null,
      max: null,
    });
    assert.equal(find(next.layers, "child").width, 150);
  });

  it("a room settles when one picks Relative and another sets the parent to Fit", () => {
    const file = fromSheet(sheetOf(frame("stack", { width: 300 }, null, { layout: row }), child));
    const base = designToReplica(file);

    const edit = (client: string, name: string, patch: Patch) =>
      diffReplica(
        base,
        withSheet(
          file,
          apply(
            { ...sheetOf(), name: file.name, layers: file.pages[0].layers },
            change({ [name]: patch }),
          ),
        ),
        { clientId: ClientId.make(client), seq: OperationSeq.make(1) },
      );

    const patches = [edit("a", "child", half), edit("b", "stack", { widthSizing: hug })];

    for (const order of [patches, patches.toReversed()]) {
      const merged = order.reduce(
        (replica, patch, at) => applyPatch(replica, patch, ServerSeq.make(at + 1)),
        base,
      );

      const design = normalizeReplica(merged);
      isFixed(design.pages[0].layers, 300);
      assert.deepEqual(find(design.pages[0].layers, "child").widthSizing, half.widthSizing);
      assert.isTrue(isDesign(design));
    }
  });

  it("an instance that turns Relative with its main fixes the stack around it", () =>
    Effect.gen(function* () {
      const file: DesignFile = fromSheet(
        sheetOf(frame("home", { width: 400 }, null), frame("main", {}, "home"), stack, other),
      );

      const promoted = yield* changeComponent(file, { kind: "promote", id: id("main") });

      const placed = yield* changeComponent(promoted, {
        kind: "instantiate",
        id: id("copy"),
        source: id("main"),
        parent: id("stack"),
        x: 0,
        y: 0,
      });

      const sheet = { version: 1, name: placed.name, layers: placed.pages[0].layers } as const;
      const next = withSheet(placed, yield* commit(sheet, change({ main: half })));
      assert.equal(find(next.pages[0].layers, "copy").widthSizing?.mode, "relative");
      isFixed(next.pages[0].layers, 300);
    }).pipe(Effect.runPromise));
});

describe("an instance of a Relative main on the page", () => {
  it("has the size its main has on screen and keeps it", () =>
    Effect.gen(function* () {
      const file = fromSheet(
        sheetOf(
          frame("board", { width: 1000 }, null),
          frame("main", { width: 200 }, "board", { widthSizing: relativeSizing(50) }),
        ),
      );

      const promoted = yield* changeComponent(file, { kind: "promote", id: id("main") });
      const sheet = { version: 1, name: promoted.name, layers: promoted.pages[0].layers } as const;

      const placed = yield* changeComponent(
        promoted,
        { kind: "instantiate", id: id("copy"), source: id("main"), parent: null, x: 0, y: 500 },
        measured(sheet, { main: { width: 500 } }),
      );

      const copy = find(placed.pages[0].layers, "copy");
      assert.deepEqual([copy.width, copy.widthSizing?.mode], [500, "fixed"]);

      const renamed = yield* commit(
        { version: 1, name: placed.name, layers: placed.pages[0].layers },
        change({ main: { opacity: 0.5 } }),
      );

      const later = find(withSheet(placed, renamed).pages[0].layers, "copy");
      assert.deepEqual([later.width, later.opacity], [500, 0.5]);
    }).pipe(Effect.runPromise));
});

describe("MCP insets", () => {
  const board = frame("board", { width: 400 }, null);
  const child = rectangle("child", { x: 10, width: 150 }, "board", { pins: stretchX });

  it("a pixel start with a percentage end uses both values", () =>
    Effect.gen(function* () {
      const patch = yield* stylePatch(child, { left: "100px", right: "60%" }, parseCssColor, board);
      const next = apply(sheetOf(board, child), change({ child: patch }));
      assert.deepEqual(spanX(next, "child"), { x: 100, width: 60 });

      const full = stylePatch(child, { left: "200px", right: "60%" }, parseCssColor, board);
      assert.isTrue(yield* Effect.isFailure(full));
    }).pipe(Effect.runPromise));

  it("keeps the exact percentages whatever else the call changes", () =>
    Effect.gen(function* () {
      const patch = yield* stylePatch(child, { left: "10.1%", right: "60%" }, parseCssColor, board);
      const next = apply(sheetOf(board, child), change({ board: { width: 800 }, child: patch }));
      assert.deepEqual(find(next.layers, "child").pins?.shares, {
        horizontal: { start: 10.1, end: 60 },
      });
      assert.deepEqual(spanX(next, "child"), { x: 81, width: 239 });
    }).pipe(Effect.runPromise));
});
