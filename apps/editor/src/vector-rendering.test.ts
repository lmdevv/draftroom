import { assert, describe, it } from "vitest";
import {
  apply,
  clampZoom,
  LayerId,
  newLayer,
  toWorld,
  zoomAt,
  type Layer,
  type Sheet,
  type VectorPath,
} from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { pathArtwork } from "./path-art.tsx";
import { sizedContours } from "./path-geometry.ts";
import { branchBounds, visibleRootIds, visibleWorldBounds } from "./viewport.ts";

function vectorLayer(
  id: string,
  width: number,
  height: number,
  path: VectorPath,
  extra: Partial<Layer> = {},
): Layer {
  return {
    ...newLayer(LayerId.make(id), "Path", { x: 0, y: 0, width, height }),
    path,
    ...extra,
  };
}

describe("vector path rendering and non-uniform scaling", () => {
  const diamond: VectorPath = {
    width: 100,
    height: 100,
    closed: true,
    nodes: [
      { x: 50, y: 0, outgoing: { x: 20, y: 0 } },
      { x: 100, y: 50, incoming: { x: 0, y: -20 } },
      { x: 50, y: 100 },
      { x: 0, y: 50 },
    ],
    fillRule: "evenodd",
    lineCap: "square",
    lineJoin: "bevel",
  };

  it("scales path contours proportionally under non-uniform resize while preserving exact uniform stroke width", () => {
    const stretched = vectorLayer("stretched", 300, 50, diamond, {
      fill: "#1a6b7c",
      fillEnabled: true,
      fillOpacity: 0.9,
      border: { color: "#112233", width: 6, opacity: 0.75, placement: "center" },
    });

    const contours = sizedContours(diamond, stretched);
    const main = contours[0];

    assert.isDefined(main);
    assert.deepEqual(main.nodes[0], { x: 150, y: 0, outgoing: { x: 60, y: 0 } });
    assert.deepEqual(main.nodes[1], { x: 300, y: 25, incoming: { x: 0, y: -10 } });
    assert.deepEqual(main.nodes[2], { x: 150, y: 50 });
    assert.deepEqual(main.nodes[3], { x: 0, y: 25 });

    const art = pathArtwork(stretched, diamond);

    // ViewBox matches resized container 1:1 in document units so strokeWidth stays isotropic.
    assert.equal(art.viewport.viewBox, "0 0 300 50");
    assert.equal(art.ink.strokeWidth, 6);
    assert.equal(art.ink.stroke, "#112233");
    assert.equal(art.ink.strokeOpacity, 0.75);
    assert.equal(art.ink.fill, "#1a6b7c");
    assert.equal(art.ink.fillOpacity, 0.9);
    assert.equal(art.ink.fillRule, "evenodd");
    assert.equal(art.ink.strokeLinecap, "square");
    assert.equal(art.ink.strokeLinejoin, "bevel");
    assert.isUndefined(art.ink.vectorEffect);
    assert.isUndefined(art.surface);
  });

  it("propagates non-scaling-stroke vectorEffect and SVG stroke cap/join/fillRule combinations", () => {
    for (const lineCap of ["butt", "round", "square"] as const) {
      for (const lineJoin of ["round", "bevel", "miter"] as const) {
        for (const fillRule of ["nonzero", "evenodd"] as const) {
          const path: VectorPath = {
            ...diamond,
            lineCap,
            lineJoin,
            fillRule,
            vectorEffect: "non-scaling-stroke",
          };

          const layer = vectorLayer("combo", 180, 90, path, {
            border: { color: "#000000", width: 3, placement: "center" },
          });

          const art = pathArtwork(layer, path);

          assert.equal(art.ink.strokeLinecap, lineCap);
          assert.equal(art.ink.strokeLinejoin, lineJoin);
          assert.equal(art.ink.fillRule, fillRule);
          assert.equal(art.ink.vectorEffect, "non-scaling-stroke");
          assert.equal(art.ink.strokeWidth, 3);
        }
      }
    }
  });

  it("clips rich gradient fills with the resized path and matching fillRule", () => {
    const gradientLayer = vectorLayer("grad", 200, 100, diamond, {
      fillEnabled: true,
      fill: {
        kind: "linear",
        angle: 90,
        stops: [
          { position: 0, color: "#ff5533", opacity: 1 },
          { position: 100, color: "#2244cc", opacity: 1 },
        ],
      },
    });

    const art = pathArtwork(gradientLayer, diamond);

    assert.equal(art.ink.fill, "transparent");
    assert.isDefined(art.surface);
    assert.isTrue(art.surface.clipPath?.startsWith('path(evenodd, "M 100 0 '));
  });

  it("preserves exact stroke width on child paths when resizing a vector group non-uniformly", () => {
    const group: Layer = {
      ...newLayer(LayerId.make("svg-box"), "Frame", { x: 10, y: 20, width: 100, height: 100 }),
      group: true,
      overflow: "hidden",
    };

    const child = vectorLayer("svg-child", 60, 40, diamond, {
      parent: group.id,
      x: 20,
      y: 30,
      border: { color: "#223344", width: 4, placement: "center" },
    });

    const resized = apply(
      { version: 1, name: "Group", layers: [group, child] },
      { kind: "change", edits: new Map([[group.id, { width: 250, height: 50 }]]) },
    );

    const updatedChild = resized.layers[1];

    assert.isDefined(updatedChild);
    assert.isDefined(updatedChild.path);
    assert.equal(updatedChild.x, 50);
    assert.equal(updatedChild.y, 15);
    assert.equal(updatedChild.width, 150);
    assert.equal(updatedChild.height, 20);

    const art = pathArtwork(updatedChild, updatedChild.path);

    assert.equal(art.viewport.viewBox, "0 0 150 20");
    assert.equal(art.ink.strokeWidth, 4);
  });
});

describe("zoom precision across 10% to 800%", () => {
  it("preserves world anchor point under cursor across 10%, 100%, 400%, and 800% zoom", () => {
    let camera = { x: 120, y: 80, zoom: 1 };
    const anchor = { x: 540, y: 310 };
    const worldBefore = toWorld(camera, anchor);

    for (const targetZoom of [0.1, 0.25, 1, 4, 8, 0.1, 8]) {
      assert.equal(clampZoom(targetZoom), targetZoom);
      camera = zoomAt(camera, anchor, targetZoom / camera.zoom);
      assert.closeTo(camera.zoom, targetZoom, 1e-9);
      const worldAfter = toWorld(camera, anchor);
      assert.closeTo(worldAfter.x, worldBefore.x, 1e-6);
      assert.closeTo(worldAfter.y, worldBefore.y, 1e-6);
    }

    // Extreme values clamp cleanly without NaN or inversion.
    assert.equal(clampZoom(0.001), 0.05);
    assert.equal(clampZoom(64), 8);
  });
});

const childKinds = ["Text", "Ellipse", "Rectangle"] as const;

function buildLargeSheet(boardCount: number, childrenPerBoard: number): Sheet {
  const layers: Layer[] = [];

  for (let boardIndex = 0; boardIndex < boardCount; boardIndex += 1) {
    const boardId = LayerId.make("board-" + String(boardIndex));
    layers.push({
      ...newLayer(boardId, "Frame", {
        x: boardIndex * 600,
        y: 0,
        width: 400,
        height: 300,
      }),
      name: "Board " + String(boardIndex),
    });

    for (let childIndex = 0; childIndex < childrenPerBoard; childIndex += 1) {
      layers.push({
        ...newLayer(
          LayerId.make("item-" + String(boardIndex) + "-" + String(childIndex)),
          childKinds[childIndex % 3] ?? "Rectangle",
          {
            x: 16 + (childIndex % 5) * 72,
            y: 16 + Math.floor(childIndex / 5) * 52,
            width: 60,
            height: 40,
          },
          boardId,
        ),
        name: "Item " + String(childIndex),
      });
    }
  }

  return { version: 1, name: "Large Document", layers };
}

describe("viewport culling for large multi-artboard documents", () => {
  it("culls offscreen artboards in a 250-layer document and tracks pan and zoom accurately", () => {
    const sheet = buildLargeSheet(10, 24);
    assert.equal(sheet.layers.length, 250);
    const scene = indexScene(sheet);

    const viewport100 = visibleWorldBounds({ x: 0, y: 0, zoom: 1 }, 1000, 800, 160);
    assert.isDefined(viewport100);
    const visibleAtStart = visibleRootIds(scene, viewport100, new Set());

    // Boards 0 (0..400) and 1 (600..1000) are within -160..1160; boards 2..9 are culled.
    assert.isTrue(visibleAtStart.has(LayerId.make("board-0")));
    assert.isTrue(visibleAtStart.has(LayerId.make("board-1")));
    assert.isFalse(visibleAtStart.has(LayerId.make("board-2")));
    assert.isFalse(visibleAtStart.has(LayerId.make("board-9")));
    assert.equal(visibleAtStart.size, 2);

    // Panning right to board 5 brings board 5 into view and culls board 0.
    const viewportPanned = visibleWorldBounds({ x: -3000, y: 0, zoom: 1 }, 1000, 800, 160);
    assert.isDefined(viewportPanned);
    const visibleAfterPan = visibleRootIds(scene, viewportPanned, new Set());
    assert.isFalse(visibleAfterPan.has(LayerId.make("board-0")));
    assert.isTrue(visibleAfterPan.has(LayerId.make("board-5")));
    assert.isTrue(visibleAfterPan.has(LayerId.make("board-6")));

    // Zooming to 800% on board 0 culls even adjacent board 1.
    const viewport800 = visibleWorldBounds({ x: 0, y: 0, zoom: 8 }, 1000, 800, 160);
    assert.isDefined(viewport800);
    const visibleAt800 = visibleRootIds(scene, viewport800, new Set());
    assert.deepEqual([...visibleAt800], [LayerId.make("board-0")]);

    // Pinned offscreen artboards (e.g., selected from the Layers sidebar) stay mounted.
    const pinned = new Set([LayerId.make("board-8")]);
    const visibleWithPin = visibleRootIds(scene, viewport800, pinned);
    assert.isTrue(visibleWithPin.has(LayerId.make("board-0")));
    assert.isTrue(visibleWithPin.has(LayerId.make("board-8")));
  });

  it("retains unclipped overflow descendants and drop shadows in branchBounds", () => {
    const boardId = LayerId.make("unclipped");

    const board: Layer = {
      ...newLayer(boardId, "Frame", { x: 0, y: 0, width: 100, height: 100 }),
      overflow: "visible",
      shadows: [
        {
          inset: false,
          visible: true,
          x: -40,
          y: 0,
          blur: 10,
          spread: 5,
          color: "#000000",
          opacity: 0.4,
        },
      ],
    };

    const overhangingChild: Layer = {
      ...newLayer(
        LayerId.make("overhang"),
        "Rectangle",
        { x: 250, y: 0, width: 80, height: 60 },
        boardId,
      ),
    };

    const scene = indexScene({ version: 1, name: "Overflow", layers: [board, overhangingChild] });
    const bounds = branchBounds(scene, board);

    assert.isAtMost(bounds.x, -75);
    assert.isAtLeast(bounds.x + bounds.width, 330);

    // Viewport seeing only x=300..500 still keeps `unclipped` mounted because of its overhanging child.
    const farViewport = visibleWorldBounds({ x: -300, y: 0, zoom: 1 }, 200, 200, 0);
    assert.isDefined(farViewport);
    assert.isTrue(visibleRootIds(scene, farViewport, new Set()).has(boardId));

    // Invalid viewport sizes disable culling gracefully.
    assert.isUndefined(visibleWorldBounds({ x: 0, y: 0, zoom: 1 }, 0, 800));
    assert.isUndefined(visibleWorldBounds({ x: 0, y: 0, zoom: 1 }, 1000, 0));
  });
});
