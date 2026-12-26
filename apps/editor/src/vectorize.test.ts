import { Effect, Schema } from "effect";
import { commit, LayerId, newLayer, VectorPath, type Sheet } from "@draftroom/core";
import { describe, expect, it } from "vitest";
import { vectorizePixels } from "./vectorize-core.ts";
import { buildVectorizedLayers } from "./vectorize.ts";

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
    const built = buildVectorizedLayers(source, result, () => LayerId.make("vec-" + String(++seq)));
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
});
