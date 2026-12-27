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
  listComponents,
  planComponentDrop,
  stackDropLine,
} from "./component-drop.ts";

const identity = (point: { readonly x: number; readonly y: number }) => point;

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
    expect(canDropComponentIn(scene, source, source)).toBe(false);
    expect(canDropComponentIn(scene, source, boardLayer)).toBe(true);
  });

  it("centers one-click instances in the visible canvas across pan and zoom", () => {
    const chip = newLayer(LayerId.make("chip"), "Frame", { x: 0, y: 0, width: 100, height: 40 });

    expect(
      centeredPlacement({ width: 800, height: 600 }, { x: 100, y: 50, zoom: 2 }, chip, 999),
    ).toEqual({ x: 100, y: 105 });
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
