import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import {
  LayerId,
  PageId,
  activePage,
  changeComponent,
  changePage,
  fromSheet,
  newLayer,
} from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import {
  canDropComponentIn,
  centeredPlacement,
  componentsWithin,
  listComponents,
  planComponentDrop,
  planInsideSelection,
  stackDropLine,
  visibleCanvas,
} from "./component-drop.ts";

const identity = (point: { readonly x: number; readonly y: number }) => point;

function namedFrame(name: string, x: number, parent: LayerId | null = null) {
  return {
    ...newLayer(LayerId.make(name), "Frame", { x, y: 0, width: 100, height: 100 }, parent),
    name,
  };
}

describe("component-drop", () => {
  it("lists components from every page in document order with their branches", () => {
    const button = {
      ...newLayer(LayerId.make("btn"), "Frame", { x: 0, y: 0, width: 120, height: 40 }),
      name: "Button",
    };

    const label = {
      ...newLayer(
        LayerId.make("btn-label"),
        "Text",
        { x: 10, y: 8, width: 80, height: 24 },
        button.id,
      ),
      name: "Label",
      text: "Save",
    };

    const badge = {
      ...newLayer(LayerId.make("badge"), "Frame", { x: 0, y: 0, width: 64, height: 28 }),
      name: "Badge",
    };

    let file = fromSheet({ version: 1, name: "Multi", layers: [button, label] });
    file = Effect.runSync(changeComponent(file, { kind: "promote", id: button.id }));
    file = changePage(file, { kind: "add", id: PageId.make("p2"), name: "Page 2" });
    const secondPage = file.pages[1];

    if (secondPage === undefined) throw new Error("Expected Page 2");
    file = {
      ...file,
      pages: [file.pages[0], { ...secondPage, layers: [badge] }],
    };
    file = Effect.runSync(changeComponent(file, { kind: "promote", id: badge.id }));

    const entries = listComponents(file);
    expect(entries.map((entry) => entry.main.name)).toEqual(["Button", "Badge"]);
    expect(entries[0]?.branch.map((node) => node.id)).toEqual([button.id, label.id]);
    expect(entries[1]?.pageId).toBe("p2");
  });

  it("plans drops onto empty canvas, ordinary frames, and stacks at the right sibling slot", () => {
    const chip = {
      ...newLayer(LayerId.make("chip"), "Frame", { x: 0, y: 0, width: 80, height: 32 }),
      name: "Chip",
    };

    const board = {
      ...newLayer(LayerId.make("board"), "Frame", { x: 200, y: 100, width: 300, height: 200 }),
      name: "Board",
    };

    const stack = {
      ...newLayer(LayerId.make("stack"), "Frame", { x: 600, y: 100, width: 320, height: 100 }),
      name: "Stack",
      layout: {
        direction: "row" as const,
        gap: 10,
        padding: 10,
        align: "center" as const,
        justify: "start" as const,
      },
    };

    const first = newLayer(
      LayerId.make("first"),
      "Rectangle",
      { x: 10, y: 20, width: 60, height: 60 },
      stack.id,
    );

    const second = newLayer(
      LayerId.make("second"),
      "Rectangle",
      { x: 80, y: 20, width: 60, height: 60 },
      stack.id,
    );

    let file = fromSheet({
      version: 1,
      name: "Drops",
      layers: [chip, board, stack, first, second],
    });

    file = Effect.runSync(changeComponent(file, { kind: "promote", id: chip.id }));

    const sheet = { version: 1 as const, name: file.name, layers: activePage(file).layers };
    const scene = indexScene(sheet);
    const source = scene.byId.get(chip.id);
    const boardLayer = scene.byId.get(board.id);
    const stackLayer = scene.byId.get(stack.id);

    if (!source || !boardLayer || !stackLayer) throw new Error("Expected fixture layers");

    // Canvas root drop centers the instance at the pointer.
    expect(planComponentDrop(scene, source, null, { x: 140, y: 260 }, identity)).toEqual({
      parent: null,
      x: 100,
      y: 244,
      before: null,
      insertion: undefined,
    });

    // Ordinary frame drop places inside the frame in local coordinates.
    expect(planComponentDrop(scene, source, boardLayer, { x: 350, y: 200 }, identity)).toEqual({
      parent: board.id,
      x: 110,
      y: 84,
      before: null,
      insertion: undefined,
    });

    // Stack drop between first (x 10..70, mid 40) and second (x 80..140, mid 110) inserts before second.
    expect(planComponentDrop(scene, source, stackLayer, { x: 675, y: 150 }, identity)).toEqual({
      parent: stack.id,
      x: 0,
      y: 0,
      before: second.id,
      insertion: { parent: stack.id, direction: "row", before: second.id },
    });

    // Stack drop past second's midpoint appends at the end.
    expect(planComponentDrop(scene, source, stackLayer, { x: 750, y: 150 }, identity)).toEqual({
      parent: stack.id,
      x: 0,
      y: 0,
      before: null,
      insertion: { parent: stack.id, direction: "row", before: null },
    });

    // Cannot drop a component into itself or a locked frame.
    const within = componentsWithin(file, source);
    expect(canDropComponentIn(scene, within, source)).toBe(false);
    expect(canDropComponentIn(scene, within, boardLayer)).toBe(true);
  });

  it("centers one-click instances in the visible canvas across pan and zoom", () => {
    const chip = newLayer(LayerId.make("chip"), "Frame", { x: 0, y: 0, width: 100, height: 40 });

    expect(
      centeredPlacement(
        { left: 0, width: 800, height: 600 },
        { x: 100, y: 50, zoom: 2 },
        chip,
        999,
      ),
    ).toEqual({ x: 100, y: 105 });
  });

  it("centers beside a panel that lies over the canvas", () => {
    const canvas = { left: 0, right: 516, width: 516, height: 744 };
    expect(visibleCanvas(canvas, undefined)).toEqual({ left: 0, width: 516, height: 744 });

    expect(visibleCanvas(canvas, { left: 0, right: 232 })).toEqual({
      left: 232,
      width: 284,
      height: 744,
    });

    // In a wide window the panel ends where the canvas starts.
    const wide = { left: 232, right: 1232, width: 1000, height: 900 };
    expect(visibleCanvas(wide, { left: 0, right: 232 }).left).toBe(0);

    const chip = newLayer(LayerId.make("chip"), "Frame", { x: 0, y: 0, width: 100, height: 40 });
    const viewport = visibleCanvas(canvas, { left: 0, right: 232 });
    expect(centeredPlacement(viewport, { x: 0, y: 0, zoom: 1 }, chip, 0)).toEqual({
      x: 324,
      y: 352,
    });
  });

  it("refuses every frame that would draw the component inside itself", () => {
    const inner = namedFrame("inner", 0);
    const middle = namedFrame("middle", 200);
    const outer = namedFrame("outer", 400);
    const plain = namedFrame("plain", 600);
    const box = namedFrame("box", 10, inner.id);

    let file = fromSheet({
      version: 1,
      name: "Nested",
      layers: [inner, box, middle, outer, plain],
    });

    for (const { id } of [inner, middle, outer])
      file = Effect.runSync(changeComponent(file, { kind: "promote", id }));

    for (const [source, parent] of [
      [inner, middle],
      [middle, outer],
    ] as const)
      file = Effect.runSync(
        changeComponent(file, {
          kind: "instantiate",
          id: LayerId.make(source.id + "-in-" + parent.id),
          source: source.id,
          parent: parent.id,
          x: 0,
          y: 0,
        }),
      );

    const scene = indexScene({ version: 1, name: file.name, layers: activePage(file).layers });

    const accepts = (source: string) => {
      const main = scene.byId.get(LayerId.make(source));

      if (main === undefined) throw new Error("Expected " + source);
      const within = componentsWithin(file, main);

      return [inner, box, middle, outer, plain].flatMap(({ id }) => {
        const target = scene.byId.get(id);

        return target !== undefined && canDropComponentIn(scene, within, target)
          ? [String(id)]
          : [];
      });
    };

    expect(accepts("outer")).toEqual(["plain"]);
    expect(accepts("middle")).toEqual(["outer", "plain"]);
    expect(accepts("inner")).toEqual(["middle", "outer", "plain"]);
  });

  it("plans a place in the selected frame, or in the frame around another layer", () => {
    const chip = newLayer(LayerId.make("chip"), "Frame", { x: 0, y: 0, width: 80, height: 32 });

    const board = newLayer(LayerId.make("board"), "Frame", {
      x: 200,
      y: 0,
      width: 300,
      height: 200,
    });

    const stack = {
      ...newLayer(
        LayerId.make("stack"),
        "Frame",
        { x: 10, y: 10, width: 200, height: 60 },
        board.id,
      ),
      layout: {
        direction: "row" as const,
        gap: 10,
        padding: 10,
        align: "center" as const,
        justify: "start" as const,
      },
    };

    const label = newLayer(
      LayerId.make("label"),
      "Text",
      { x: 0, y: 0, width: 60, height: 20 },
      stack.id,
    );

    const loose = newLayer(LayerId.make("loose"), "Text", { x: 0, y: 400, width: 60, height: 20 });

    const file = Effect.runSync(
      changeComponent(
        fromSheet({ version: 1, name: "Inside", layers: [chip, board, stack, label, loose] }),
        { kind: "promote", id: chip.id },
      ),
    );

    const scene = indexScene({ version: 1, name: file.name, layers: activePage(file).layers });
    const source = scene.byId.get(chip.id);

    if (source === undefined) throw new Error("Expected the main component");
    const within = componentsWithin(file, source);
    const inside = (id: LayerId) => planInsideSelection(scene, source, within, id);
    const atEnd = { parent: stack.id, x: 0, y: 0, before: null, insertion: undefined };

    expect(inside(board.id)).toEqual({ ...atEnd, parent: board.id, x: 110, y: 84 });
    expect(inside(stack.id)).toEqual(atEnd);
    expect(inside(label.id)).toEqual(atEnd);
    expect(inside(loose.id)).toBeUndefined();
    expect(inside(chip.id)).toBeUndefined();
  });

  it("computes stack insertion line geometry between siblings, at the end, and in empty stacks", () => {
    const stack = {
      ...newLayer(LayerId.make("stack"), "Frame", { x: 100, y: 50, width: 300, height: 100 }),
      layout: {
        direction: "row" as const,
        gap: 10,
        padding: 10,
        align: "center" as const,
        justify: "start" as const,
      },
    };

    const first = newLayer(
      LayerId.make("first"),
      "Rectangle",
      { x: 10, y: 20, width: 60, height: 60 },
      stack.id,
    );

    const second = newLayer(
      LayerId.make("second"),
      "Rectangle",
      { x: 80, y: 20, width: 60, height: 60 },
      stack.id,
    );

    const scene = indexScene({ version: 1, name: "Line", layers: [stack, first, second] });

    const mid = stackDropLine(scene, { parent: stack.id, direction: "row", before: second.id }, 1);
    expect(mid).toEqual({ x: 173.5, y: 70, width: 3, height: 60, rotation: 0 });

    const end = stackDropLine(scene, { parent: stack.id, direction: "row", before: null }, 1);
    expect(end).toEqual({ x: 242, y: 70, width: 3, height: 60, rotation: 0 });

    const emptyScene = indexScene({ version: 1, name: "Empty", layers: [stack] });

    const empty = stackDropLine(
      emptyScene,
      { parent: stack.id, direction: "row", before: null },
      1,
    );

    expect(empty).toEqual({ x: 110, y: 60, width: 3, height: 80, rotation: 0 });
  });
});
