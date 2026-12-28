import { describe, expect, it } from "vitest";
import {
  apply,
  LayerId,
  newLayer,
  type Command,
  type Layer,
  type Patch,
  type Sheet,
} from "@draftroom/core";
import { staysInDrawing, tidyDrawings, visibleContainerAt } from "./drawings.ts";
import { indexScene, isDrawing } from "./geometry.ts";
import { exportBounds, worldPose } from "./hierarchy.ts";

const svgId = LayerId.make("svg");

const lineId = LayerId.make("line");

const otherId = LayerId.make("other");

const box = { x: 100, y: 50, width: 80, height: 40 };

const drawing = {
  ...newLayer(svgId, "Frame", box),
  name: "SVG",
  group: true,
  fillEnabled: false,
  overflow: "visible",
} satisfies Layer;

function path(id: LayerId, x: number, y: number, width: number, height: number): Layer {
  return {
    ...newLayer(id, "Rectangle", { x, y, width, height }, svgId),
    path: {
      width,
      height,
      nodes: [
        { x: 0, y: 0 },
        { x: width, y: height },
      ],
      closed: false,
    },
  };
}

function sheetOf(...layers: readonly Layer[]): Sheet {
  return { version: 1, name: "Drawings", layers };
}

function edited(sheet: Sheet, command: Command) {
  return tidyDrawings(sheet, apply(sheet, command));
}

function change(id: LayerId, patch: Patch): Command {
  return { kind: "change", edits: new Map([[id, patch]]) };
}

function find(sheet: Sheet, id: LayerId) {
  return sheet.layers.find((layer) => layer.id === id);
}

function center(sheet: Sheet, id: LayerId) {
  const scene = indexScene(sheet);
  const layer = scene.byId.get(id);

  if (layer === undefined) return undefined;

  const pose = worldPose(scene, layer.parent, {
    x: layer.x + layer.width / 2,
    y: layer.y + layer.height / 2,
  });

  return { x: Math.round(pose.x * 1000) / 1000, y: Math.round(pose.y * 1000) / 1000 };
}

describe("tidyDrawings", () => {
  const sheet = sheetOf(drawing, path(lineId, 0, 0, 80, 40));

  it("fits the container again when a path grows or moves", () => {
    const next = edited(sheet, change(lineId, { x: -20, width: 130 }));

    expect(find(next, svgId)).toMatchObject({ x: 80, y: 50, width: 130, height: 40 });
    expect(find(next, lineId)).toMatchObject({ x: 0, y: 0, width: 130 });
  });

  it("keeps every path in place in a rotated and flipped container", () => {
    const turned = sheetOf(
      { ...drawing, rotation: 30, flipX: true },
      path(lineId, 0, 0, 80, 40),
      path(otherId, 10, 10, 20, 20),
    );

    const grown = change(lineId, { x: -35, height: 90 });
    const untidied = apply(turned, grown);
    const next = tidyDrawings(turned, untidied);

    expect(find(next, svgId)).toMatchObject({ width: 80, height: 90 });
    expect(center(next, lineId)).toEqual(center(untidied, lineId));
    expect(center(next, otherId)).toEqual(center(untidied, otherId));
  });

  it("settles after one pass", () => {
    const next = edited(sheet, change(lineId, { x: 7.3, width: 33.33 }));
    const again = tidyDrawings(sheet, next);

    expect(again).toBe(next);
  });

  it("removes a container with its last path, and keeps one that still has a path", () => {
    const two = sheetOf(drawing, path(lineId, 0, 0, 80, 40), path(otherId, 10, 10, 20, 20));
    const one = edited(two, { kind: "remove", ids: new Set([lineId]) });

    expect(one.layers.map(({ id }) => id)).toEqual([svgId, otherId]);
    expect(find(one, svgId)).toMatchObject({ x: 110, y: 60, width: 20, height: 20 });
    expect(edited(one, { kind: "remove", ids: new Set([otherId]) }).layers).toEqual([]);
  });

  it("leaves an imported SVG, a plain group and a container that nobody changed alone", () => {
    const others: readonly Layer[] = [
      { ...drawing, overflow: "hidden" },
      { ...newLayer(svgId, "Frame", box), group: true },
    ];

    for (const container of others) {
      const kept = sheetOf(container, path(lineId, 0, 0, 80, 40));
      const next = edited(kept, change(lineId, { x: -20 }));

      expect(find(next, svgId)).toMatchObject({ x: 100, width: 80 });
    }

    const loose = sheetOf(drawing, path(lineId, 5, 5, 10, 10));
    expect(edited(loose, change(svgId, { name: "Logo" })).layers[0]).toMatchObject({ width: 80 });
  });
});

describe("staysInDrawing", () => {
  it("measures the distance on the screen", () => {
    const scene = indexScene(sheetOf(drawing, path(lineId, 0, 0, 80, 40)));

    expect(staysInDrawing(scene, lineId, { x: 200, y: 70 }, 1)).toBe(true);
    expect(staysInDrawing(scene, lineId, { x: 200, y: 70 }, 4)).toBe(false);
    expect(staysInDrawing(scene, lineId, { x: 300, y: 70 }, 1)).toBe(false);
  });
});

describe("visibleContainerAt", () => {
  const at = { x: 110, y: 85 };
  const container = path(lineId, 0, 0, 80, 40);
  const cover = newLayer(otherId, "Frame", { x: 60, y: 20, width: 200, height: 200 });

  it("finds a container that shows, also in its empty part", () => {
    expect(visibleContainerAt(indexScene(sheetOf(drawing, container)), at, undefined)).toBe(svgId);

    expect(visibleContainerAt(indexScene(sheetOf(cover, drawing, container)), at, otherId)).toBe(
      svgId,
    );
  });

  it("does not reach through a layer above, locked or not", () => {
    for (const locked of [false, true]) {
      const scene = indexScene(sheetOf(drawing, container, { ...cover, locked }));

      expect(visibleContainerAt(scene, at, locked ? undefined : otherId)).toBeUndefined();
    }
  });

  it("reaches through a hidden layer", () => {
    const scene = indexScene(sheetOf(drawing, container, { ...cover, hidden: true }));

    expect(visibleContainerAt(scene, at, undefined)).toBe(svgId);
  });
});

describe("exportBounds", () => {
  it("includes the strokes of the paths in a container", () => {
    const line: Layer = {
      ...path(lineId, 0, 0, 80, 40),
      border: { color: "#000000", width: 10, placement: "center" },
    };

    const scene = indexScene(sheetOf(drawing, line));

    expect(exportBounds(drawing, scene)).toMatchObject({ x: 95, y: 45, width: 90, height: 50 });
  });

  it("includes outside borders, outlines, box shadows, drop shadows, and path strokes with inside borders", () => {
    const line: Layer = {
      ...path(lineId, 0, 0, 80, 40),
      border: { color: "#000000", width: 8, placement: "center" },
    };

    const styled: Layer = {
      ...drawing,
      fillEnabled: true,
      fill: "#224466",
      border: { color: "#ff5500", width: 6, placement: "outside", enabled: true },
      outline: { color: "#0099ff", width: 4, offset: 6, enabled: true },
      shadows: [
        {
          x: 10,
          y: 12,
          blur: 8,
          spread: 2,
          color: "#000000",
          opacity: 0.4,
          inset: false,
          visible: true,
        },
      ],
    };

    const scene = indexScene(sheetOf(styled, line));
    const bounds = exportBounds(styled, scene);

    // Outline reaches 10px left/top (offset 6 + width 4); shadow reaches 10+12+2=24px right and 12+12+2=26px bottom.
    expect(bounds.x).toBeLessThanOrEqual(90);
    expect(bounds.y).toBeLessThanOrEqual(40);
    expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(204);
    expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(116);

    const dropped: Layer = { ...styled, shadowType: "drop" };
    const dropBounds = exportBounds(dropped, indexScene(sheetOf(dropped, line)));
    expect(dropBounds.x).toBeLessThanOrEqual(76);
    expect(dropBounds.y).toBeLessThanOrEqual(28);

    // Ordinary artboard frames keep their exact box size (shadows do not bloat PDF page bounds).
    const artboard: Layer = {
      ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 320, height: 200 }),
      shadows: [
        {
          inset: false,
          visible: true,
          x: 0,
          y: 8,
          blur: 16,
          spread: 0,
          color: "#000000",
          opacity: 0.4,
        },
      ],
    };

    expect(exportBounds(artboard, indexScene(sheetOf(artboard)))).toEqual({
      x: 0,
      y: 0,
      width: 320,
      height: 200,
    });
  });
});

describe("filled and bordered pen drawings", () => {
  it("keeps a drawing as a drawing when a fill is enabled, refits, and removes with last path", () => {
    const filled: Layer = { ...drawing, fillEnabled: true, fill: "#e0f2fe" };
    const sheet = sheetOf(filled, path(lineId, 0, 0, 80, 40));
    const scene = indexScene(sheet);

    expect(isDrawing(filled, scene.byId)).toBe(true);

    // Refits when its path grows.
    const grown = edited(sheet, change(lineId, { x: -10, width: 100 }));
    expect(find(grown, svgId)).toMatchObject({ x: 90, y: 50, width: 100, height: 40 });

    // Removes with its last path.
    const emptied = edited(sheet, { kind: "remove", ids: new Set([lineId]) });
    expect(emptied.layers).toEqual([]);

    // A locked filled drawing above another drawing covers it in hit testing.
    const underId = LayerId.make("under");
    const underLine = LayerId.make("under-line");

    const under: Layer = {
      ...drawing,
      id: underId,
      name: "Under",
    };

    const stacked = indexScene(
      sheetOf(
        under,
        { ...path(underLine, 0, 0, 80, 40), parent: underId },
        { ...filled, locked: true },
        path(lineId, 0, 0, 80, 40),
      ),
    );

    expect(visibleContainerAt(stacked, { x: 110, y: 60 }, undefined)).toBeUndefined();
  });

  it("does not jump the drawing box when inside, center, or outside borders are added", () => {
    const base = sheetOf(drawing, path(lineId, 0, 0, 80, 40));

    for (const placement of ["inside", "center", "outside"] as const) {
      const next = edited(
        base,
        change(svgId, { border: { color: "#111111", width: 6, placement, enabled: true } }),
      );

      expect(find(next, svgId)).toMatchObject(box);
      expect(find(next, lineId)).toMatchObject({ x: 0, y: 0, width: 80, height: 40 });
    }
  });
});
