import { Effect, Schema } from "effect";
import { commit, LayerId, newLayer, VectorPath, type Layer, type Sheet } from "@draftroom/core";
import { describe, expect, it } from "vitest";
import { vectorizePixels, type VectorizeResult } from "./vectorize-core.ts";
import { buildVectorizedLayers, canVectorize } from "./vectorize.ts";

function makeCanvas(w: number, h: number, bg: readonly [number, number, number, number]) {
  const rgba = new Uint8ClampedArray(w * h * 4);

  for (let i = 0; i < w * h; i += 1) {
    rgba[i * 4] = bg[0];
    rgba[i * 4 + 1] = bg[1];
    rgba[i * 4 + 2] = bg[2];
    rgba[i * 4 + 3] = bg[3];
  }

  return rgba;
}

function fillCircle(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  r: number,
  color: readonly [number, number, number, number],
) {
  const rSq = r * r;

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;

      if (dx * dx + dy * dy <= rSq) {
        const i = (y * w + x) * 4;
        rgba[i] = color[0];
        rgba[i + 1] = color[1];
        rgba[i + 2] = color[2];
        rgba[i + 3] = color[3];
      }
    }
  }
}

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

function pointInContour(
  x: number,
  y: number,
  nodes: readonly { readonly x: number; readonly y: number }[],
) {
  let inside = false;
  const n = nodes.length;

  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const a = nodes[i];
    const b = nodes[j];

    if (a === undefined || b === undefined) continue;

    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }

  return inside;
}

describe("vectorize", () => {
  it("traces a ring silhouette with a hole at high overlap while ignoring background", () => {
    const w = 120;
    const h = 120;
    const rgba = makeCanvas(w, h, [255, 255, 255, 255]);
    fillCircle(rgba, w, h, 60, 60, 44, [20, 40, 120, 255]);
    fillCircle(rgba, w, h, 60, 60, 20, [255, 255, 255, 255]);

    const result = vectorizePixels(rgba, w, h, {
      colors: 1,
      detail: 7,
      ignoreBackground: true,
      maxPoints: 400,
    });

    expect(result.regions.length).toBe(1);
    const region = result.regions[0];
    expect(region).toBeDefined();

    if (region === undefined) return;

    expect(Schema.is(VectorPath)(region.path)).toBe(true);
    expect(region.path.fillRule).toBe("evenodd");
    expect((region.path.subpaths ?? []).length).toBe(1);
    expect(result.totalPoints).toBeLessThanOrEqual(400);

    // Measure IoU overlap by sampling all pixels with even-odd rule on the traced contours.
    const contours = [region.path, ...(region.path.subpaths ?? [])];
    let intersection = 0;
    let union = 0;

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const srcFg = (rgba[idx] ?? 255) < 200;
        let vecFg = false;

        for (const contour of contours) {
          if (pointInContour(x + 0.5 - region.x, y + 0.5 - region.y, contour.nodes)) {
            vecFg = !vecFg;
          }
        }

        if (srcFg && vecFg) intersection += 1;

        if (srcFg || vecFg) union += 1;
      }
    }

    const iou = intersection / Math.max(1, union);
    expect(iou).toBeGreaterThan(0.9);
  });

  it("separates multi-color artwork into distinct schema-valid path layers", () => {
    const w = 120;
    const h = 80;
    const rgba = makeCanvas(w, h, [255, 255, 255, 255]);

    // Left red square
    for (let y = 16; y < 64; y += 1) {
      for (let x = 12; x < 56; x += 1) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 220;
        rgba[idx + 1] = 38;
        rgba[idx + 2] = 38;
        rgba[idx + 3] = 255;
      }
    }

    // Right blue circle
    fillCircle(rgba, w, h, 88, 40, 22, [37, 99, 235, 255]);

    const result = vectorizePixels(rgba, w, h, {
      colors: 2,
      detail: 7,
      ignoreBackground: true,
      maxPoints: 400,
    });

    expect(result.regions.length).toBe(2);

    const source = {
      ...newLayer(LayerId.make("img-1"), "Rectangle", { x: 10, y: 20, width: 120, height: 80 }),
      name: "Badge",
    };

    let seq = 0;

    const built = buildVectorizedLayers(source, result, false, () =>
      LayerId.make("vec-" + String(++seq)),
    );

    expect(built.length).toBe(3); // 1 parent Frame + 2 path children
    expect(built[0]?.kind).toBe("Frame");
    expect(built[1]?.kind).toBe("Path");
    expect(built[1]?.path).toBeDefined();
    expect(built[2]?.kind).toBe("Path");
    expect(built[2]?.path).toBeDefined();

    // Verify full Sheet-level commit invariants (parent order, kind === "Path" <-> path defined).
    const initialSheet: Sheet = { version: 1, name: "VectorizeTest", layers: [source] };

    const added = Effect.runSync(
      commit(initialSheet, { kind: "add", layers: built, before: source.id }),
    );

    const replaced = Effect.runSync(commit(added, { kind: "remove", ids: new Set([source.id]) }));

    expect(replaced.layers.length).toBe(3);
  });

  it("enforces maxPoints strictly on high-frequency noisy textures", () => {
    const w = 128;
    const h = 128;
    const rgba = makeCanvas(w, h, [255, 255, 255, 255]);

    // Dense grid of alternating 4x4 squares generating hundreds of contours.
    for (let y = 4; y < 124; y += 1) {
      for (let x = 4; x < 124; x += 1) {
        if (((x >> 2) + (y >> 2)) % 2 === 0) {
          const idx = (y * w + x) * 4;
          rgba[idx] = 20;
          rgba[idx + 1] = 20;
          rgba[idx + 2] = 20;
          rgba[idx + 3] = 255;
        }
      }
    }

    const result = vectorizePixels(rgba, w, h, {
      colors: 2,
      detail: 10,
      ignoreBackground: true,
      maxPoints: 120,
    });

    expect(result.totalPoints).toBeLessThanOrEqual(120);
  });

  it("keeps flat colors exact and circles round when edges are antialiased", () => {
    const small = 160;
    const size = 640;
    const middle = size / 2;
    const image = makeCanvas(small, small, [255, 255, 255, 255]);

    const discs = [
      { radius: 60, color: [30, 58, 138] },
      { radius: 36, color: [255, 255, 255] },
      { radius: 18, color: [225, 29, 72] },
    ] as const;

    for (let y = 0; y < small; y += 1) {
      for (let x = 0; x < small; x += 1) {
        const distance = Math.hypot(x + 0.5 - small / 2, y + 0.5 - small / 2);

        for (const { radius, color } of discs) {
          const cover = Math.max(0, Math.min(1, radius - distance + 0.5));

          for (const [channel, value] of color.entries()) {
            const under = image[(y * small + x) * 4 + channel] ?? 0;
            image[(y * small + x) * 4 + channel] = under + (value - under) * cover;
          }
        }
      }
    }

    // Enlarge it the way the browser does before tracing.
    const rgba = makeCanvas(size, size, [0, 0, 0, 255]);

    const at = (x: number, y: number, channel: number) =>
      image[
        (Math.max(0, Math.min(small - 1, y)) * small + Math.max(0, Math.min(small - 1, x))) * 4 +
          channel
      ] ?? 0;

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const sx = ((x + 0.5) * small) / size - 0.5;
        const sy = ((y + 0.5) * small) / size - 0.5;
        const left = Math.floor(sx);
        const top = Math.floor(sy);

        for (let channel = 0; channel < 3; channel += 1) {
          const above = lerp(at(left, top, channel), at(left + 1, top, channel), sx - left);
          const below = lerp(at(left, top + 1, channel), at(left + 1, top + 1, channel), sx - left);
          rgba[(y * size + x) * 4 + channel] = lerp(above, below, sy - top);
        }
      }
    }

    const result = vectorizePixels(rgba, size, size, { colors: 4 });
    expect(result.regions.map((region) => region.color)).toEqual(["#1e3a8a", "#e11d48"]);

    const radii = [240, 72];

    for (const [index, region] of result.regions.entries()) {
      const { nodes } = region.path;

      for (const [position, node] of nodes.entries()) {
        const next = nodes[(position + 1) % nodes.length] ?? node;
        const start = { x: node.x + (node.outgoing?.x ?? 0), y: node.y + (node.outgoing?.y ?? 0) };
        const end = { x: next.x + (next.incoming?.x ?? 0), y: next.y + (next.incoming?.y ?? 0) };

        const halfway = {
          x: (node.x + 3 * start.x + 3 * end.x + next.x) / 8,
          y: (node.y + 3 * start.y + 3 * end.y + next.y) / 8,
        };

        for (const point of [node, halfway]) {
          const distance = Math.hypot(point.x + region.x - middle, point.y + region.y - middle);
          expect(Math.abs(distance - (radii[index] ?? 0))).toBeLessThan(0.7);
        }
      }
    }
  });

  it("keeps the corners of a square sharp", () => {
    const rgba = makeCanvas(200, 200, [255, 255, 255, 255]);

    for (let y = 40; y < 160; y += 1)
      for (let x = 40; x < 160; x += 1) rgba.set([0, 0, 0, 255], (y * 200 + x) * 4);

    const [region] = vectorizePixels(rgba, 200, 200, { colors: 1 }).regions;
    expect(region).toMatchObject({ x: 40, y: 40, width: 120, height: 120, color: "#000000" });
    expect(region?.path.nodes).toHaveLength(4);

    for (const node of region?.path.nodes ?? []) expect(node).toEqual({ x: node.x, y: node.y });
  });
});

const square: VectorizeResult = {
  width: 100,
  height: 60,
  totalPoints: 4,
  colorCount: 1,
  regions: [
    {
      color: "#123456",
      x: 10,
      y: 20,
      width: 30,
      height: 10,
      area: 300,
      pointCount: 4,
      path: {
        width: 30,
        height: 10,
        closed: true,
        nodes: [
          { x: 0, y: 0 },
          { x: 30, y: 0 },
          { x: 30, y: 10 },
          { x: 0, y: 10 },
        ],
      },
    },
  ],
};

const photo: Layer = {
  ...newLayer(LayerId.make("photo"), "Rectangle", { x: 200, y: 100, width: 100, height: 60 }),
  fill: { kind: "image", src: "data:image/png;base64,", width: 100, height: 60, fit: "fill" },
};

function build(source: Layer, inFlow = false) {
  let count = 0;

  return buildVectorizedLayers(source, square, inFlow, () => {
    count += 1;

    return LayerId.make("new-" + String(count));
  });
}

const placed = (patch: Partial<Layer>) => build({ ...photo, ...patch })[0];

describe("replacing an image with its trace", () => {
  it("leaves a single path where the shape was when the image is turned or flipped", () => {
    expect(placed({})).toMatchObject({ x: 210, y: 120, kind: "Path" });
    // A half turn moves the shape to the opposite corner, and a flip only across one axis.
    expect(placed({ rotation: 180 })).toMatchObject({ x: 260, y: 130, rotation: 180 });
    expect(placed({ flipX: true })).toMatchObject({ x: 260, y: 120, flipX: true });
  });

  it("keeps the image's box and effects when they matter", () => {
    const shadows = [
      {
        inset: false,
        visible: true,
        x: 0,
        y: 2,
        blur: 4,
        spread: 0,
        color: "#000000",
        opacity: 0.5,
      },
    ];

    for (const [frame, path] of [
      build({ ...photo, shadows, radius: 8 }),
      build({ ...photo, pins: { horizontal: "start", vertical: "start" } }),
      build(photo, true),
    ]) {
      expect(frame).toMatchObject({ kind: "Frame", x: 200, y: 100, width: 100, height: 60 });
      expect(frame?.fillEnabled).toBe(false);
      expect(path).toMatchObject({ parent: frame?.id, x: 10, y: 20 });
    }

    expect(build({ ...photo, shadows, radius: 8 })[0]).toMatchObject({ shadows, radius: 8 });
  });

  it("is offered only when nothing else in the layer would be lost", () => {
    expect(canVectorize(photo, false)).toBe(true);
    expect(canVectorize(photo, true)).toBe(false);
    expect(canVectorize({ ...photo, locked: true }, false)).toBe(false);
    expect(canVectorize({ ...photo, sourceNodeId: photo.id }, false)).toBe(false);
    const row = { fill: "#ffffff", fillEnabled: true, fillOpacity: 1 };
    expect(canVectorize({ ...photo, fillStack: { above: [row], below: [] } }, false)).toBe(false);
  });
});
