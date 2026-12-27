import { Effect } from "effect";
import type { ImageFill } from "@draftroom/core";
import { imageBox } from "./image-fill.ts";
import { VectorizeFailure } from "./vectorize.ts";

/** One dominant color extracted locally from a raster image (no network requests). */
export type ExtractedColor = {
  readonly hex: string;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly share: number;
};

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    "#" +
    clampByte(r).toString(16).padStart(2, "0") +
    clampByte(g).toString(16).padStart(2, "0") +
    clampByte(b).toString(16).padStart(2, "0")
  );
}

function colorDistanceSquared(
  a: { readonly r: number; readonly g: number; readonly b: number },
  b: { readonly r: number; readonly g: number; readonly b: number },
): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;

  return dr * dr + dg * dg + db * db;
}

type RgbSample = {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly weight: number;
};

/**
 * Extract up to `maxColors` visually distinct dominant colors from raw RGBA pixels using
 * deterministic quantized histogram clustering + k-means refinement. Pure and 100% local.
 */
export function extractPaletteFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxColors = 5,
): readonly ExtractedColor[] {
  const targetCount = Math.max(1, Math.min(12, Math.floor(maxColors)));
  const totalPixels = Math.min(width * height, Math.floor(rgba.length / 4));

  if (totalPixels <= 0) return [];

  // Quantize into 5-bit per channel histogram buckets (max 32,768 buckets) for fast deterministic clustering.
  const stride = Math.max(1, Math.floor(totalPixels / 16_384));
  const buckets = new Map<number, { rSum: number; gSum: number; bSum: number; count: number }>();
  let opaqueCount = 0;

  for (let i = 0; i < totalPixels; i += stride) {
    const offset = i * 4;
    const a = rgba[offset + 3] ?? 0;

    if (a < 128) continue;
    const r = rgba[offset] ?? 0;
    const g = rgba[offset + 1] ?? 0;
    const b = rgba[offset + 2] ?? 0;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const existing = buckets.get(key);

    if (existing === undefined) {
      buckets.set(key, { rSum: r, gSum: g, bSum: b, count: 1 });
    } else {
      existing.rSum += r;
      existing.gSum += g;
      existing.bSum += b;
      existing.count += 1;
    }

    opaqueCount += 1;
  }

  if (opaqueCount === 0) return [];

  const samples: RgbSample[] = [];

  for (const bucket of buckets.values()) {
    samples.push({
      r: bucket.rSum / bucket.count,
      g: bucket.gSum / bucket.count,
      b: bucket.bSum / bucket.count,
      weight: bucket.count,
    });
  }

  samples.sort((a, b) => b.weight - a.weight || a.r - b.r || a.g - b.g || a.b - b.b);

  // Pick initial centroids greedily by prominence while enforcing minimum separation.
  const centroids: { r: number; g: number; b: number }[] = [];
  const minInitialDistSq = 36 * 36;

  for (const sample of samples) {
    if (centroids.length >= targetCount) break;

    if (centroids.every((c) => colorDistanceSquared(c, sample) >= minInitialDistSq)) {
      centroids.push({ r: sample.r, g: sample.g, b: sample.b });
    }
  }

  // If image has fewer well-separated colors, fill remaining slots with farthest distinct samples.
  if (centroids.length < Math.min(targetCount, samples.length)) {
    const minFallbackDistSq = 18 * 18;

    for (const sample of samples) {
      if (centroids.length >= targetCount) break;

      if (centroids.every((c) => colorDistanceSquared(c, sample) >= minFallbackDistSq)) {
        centroids.push({ r: sample.r, g: sample.g, b: sample.b });
      }
    }
  }

  if (centroids.length === 0) return [];

  // Run 6 iterations of weighted k-means refinement.
  const k = centroids.length;
  const clusterWeight = new Float64Array(k);

  for (let iter = 0; iter < 6; iter += 1) {
    const rAcc = new Float64Array(k);
    const gAcc = new Float64Array(k);
    const bAcc = new Float64Array(k);
    clusterWeight.fill(0);

    for (const sample of samples) {
      let bestIndex = 0;
      let bestDist = Number.POSITIVE_INFINITY;

      for (let c = 0; c < k; c += 1) {
        const centroid = centroids[c];

        if (centroid === undefined) continue;
        const dist = colorDistanceSquared(centroid, sample);

        if (dist < bestDist) {
          bestDist = dist;
          bestIndex = c;
        }
      }

      rAcc[bestIndex] = (rAcc[bestIndex] ?? 0) + sample.r * sample.weight;
      gAcc[bestIndex] = (gAcc[bestIndex] ?? 0) + sample.g * sample.weight;
      bAcc[bestIndex] = (bAcc[bestIndex] ?? 0) + sample.b * sample.weight;
      clusterWeight[bestIndex] = (clusterWeight[bestIndex] ?? 0) + sample.weight;
    }

    for (let c = 0; c < k; c += 1) {
      const weight = clusterWeight[c] ?? 0;
      const centroid = centroids[c];

      if (weight > 0 && centroid !== undefined) {
        centroid.r = (rAcc[c] ?? 0) / weight;
        centroid.g = (gAcc[c] ?? 0) / weight;
        centroid.b = (bAcc[c] ?? 0) / weight;
      }
    }
  }

  // Deduplicate any centroids that converged close together and sort by share descending.
  const ranked: { r: number; g: number; b: number; weight: number }[] = [];

  for (let index = 0; index < centroids.length; index += 1) {
    const centroid = centroids[index];
    const weight = clusterWeight[index] ?? 0;

    if (centroid !== undefined && weight > 0) {
      ranked.push({
        r: clampByte(centroid.r),
        g: clampByte(centroid.g),
        b: clampByte(centroid.b),
        weight,
      });
    }
  }

  ranked.sort((a, b) => b.weight - a.weight);

  const merged: { r: number; g: number; b: number; weight: number }[] = [];
  const mergeDistSq = 18 * 18;

  for (const item of ranked) {
    const match = merged.find((existing) => colorDistanceSquared(existing, item) < mergeDistSq);

    if (match !== undefined) {
      match.weight += item.weight;
    } else {
      merged.push({ ...item });
    }
  }

  const dominant = merged.filter((entry) => entry.weight / opaqueCount >= 0.01);
  const finalList = dominant.length > 0 ? dominant : merged;

  return finalList.map((entry) => ({
    hex: rgbToHex(entry.r, entry.g, entry.b),
    r: entry.r,
    g: entry.g,
    b: entry.b,
    share: entry.weight / opaqueCount,
  }));
}

const maxSampleDimension = 256;

/** Decode an `ImageFill` locally on an offscreen canvas (without upscaling) and extract its dominant colors. */
export const extractImageColors = Effect.fn("colors.extractFromImage")(function* (
  fill: ImageFill,
  layerWidth: number,
  layerHeight: number,
  maxColors: number = 5,
): Effect.fn.Return<readonly ExtractedColor[], VectorizeFailure> {
  const safeW = Math.max(1, Math.round(layerWidth));
  const safeH = Math.max(1, Math.round(layerHeight));
  const longest = Math.max(safeW, safeH);
  const scale = longest > maxSampleDimension ? maxSampleDimension / longest : 1;
  const workW = Math.max(1, Math.round(safeW * scale));
  const workH = Math.max(1, Math.round(safeH * scale));

  const rgba = yield* Effect.tryPromise({
    try: async () => {
      const img = new Image();
      img.src = fill.src;
      await img.decode();

      const canvas = document.createElement("canvas");
      canvas.width = workW;
      canvas.height = workH;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });

      if (ctx === null) throw new Error("No 2D context");

      ctx.imageSmoothingEnabled = false;
      const box = imageBox(fill, { width: workW, height: workH });
      ctx.drawImage(img, box.x, box.y, box.width, box.height);
      const data = ctx.getImageData(0, 0, workW, workH).data;
      canvas.width = 0;
      canvas.height = 0;

      return data;
    },
    catch: () =>
      new VectorizeFailure({
        code: "LoadFailed",
        reason: "Could not read pixels from this image.",
      }),
  });

  return extractPaletteFromRgba(rgba, workW, workH, maxColors);
});
