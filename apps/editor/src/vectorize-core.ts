import type { Anchor, Point, VectorPath } from "@draftroom/core";

/** User-adjustable settings controlling raster-to-vector tracing. */
export type VectorizeOptions = {
  /** Number of foreground palette colors (1 = monochrome silhouette, up to 16). */
  readonly colors: number;
  /** Detail level from 1 (very smooth / minimal points) to 10 (high fidelity). */
  readonly detail: number;
  /** Exclude transparent pixels and any uniform color bordering the image. */
  readonly ignoreBackground: boolean;
  /** Hard upper bound on total path anchor nodes across all output shapes. */
  readonly maxPoints: number;
};

/** Default balanced vectorization settings. */
export const defaultVectorizeOptions: VectorizeOptions = {
  colors: 4,
  detail: 6,
  ignoreBackground: true,
  maxPoints: 800,
};

/** Hard limits preventing runaway geometry that would stall canvas editing. */
export const vectorizeLimits = {
  minColors: 1,
  maxColors: 16,
  minDetail: 1,
  maxDetail: 10,
  minPoints: 60,
  maxPoints: 2000,
  /** Longest side to trace at. Small images are enlarged to it so that curves stay smooth. */
  maxTraceDimension: 640,
} as const;

/** One color-separated editable vector region in normalized `[0..width] × [0..height]` source coordinates. */
type VectorizedRegion = {
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly area: number;
  readonly pointCount: number;
  readonly path: VectorPath;
};

/** Complete pure result of tracing a raster pixel buffer. */
export type VectorizeResult = {
  readonly width: number;
  readonly height: number;
  readonly regions: readonly VectorizedRegion[];
  readonly totalPoints: number;
  readonly colorCount: number;
};

type Rgb = readonly [number, number, number];

type WeightedColor = {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly weight: number;
};

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;

  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function hexByte(n: number): string {
  return clampByte(n).toString(16).padStart(2, "0");
}

function rgbToHex(r: number, g: number, b: number): string {
  return "#" + hexByte(r) + hexByte(g) + hexByte(b);
}

function rgbDistSq(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;

  return dr * dr + dg * dg + db * db;
}

/** Normalize user options into valid bounded ranges. */
export function clampVectorizeOptions(raw: Partial<VectorizeOptions>): VectorizeOptions {
  return {
    colors: clampInt(
      raw.colors ?? defaultVectorizeOptions.colors,
      vectorizeLimits.minColors,
      vectorizeLimits.maxColors,
    ),
    detail: clampInt(
      raw.detail ?? defaultVectorizeOptions.detail,
      vectorizeLimits.minDetail,
      vectorizeLimits.maxDetail,
    ),
    ignoreBackground: raw.ignoreBackground ?? defaultVectorizeOptions.ignoreBackground,
    maxPoints: clampInt(
      raw.maxPoints ?? defaultVectorizeOptions.maxPoints,
      vectorizeLimits.minPoints,
      vectorizeLimits.maxPoints,
    ),
  };
}

/** Downsample oversized rasters with area averaging while keeping aspect ratio intact. */
function downsampleRgba(rgba: Uint8ClampedArray, width: number, height: number, maxDim: number) {
  const longest = Math.max(width, height);

  if (longest <= maxDim) return { rgba, width, height };

  const scale = maxDim / longest;
  const nextW = Math.max(1, Math.round(width * scale));
  const nextH = Math.max(1, Math.round(height * scale));
  const out = new Uint8ClampedArray(nextW * nextH * 4);

  for (let y = 0; y < nextH; y += 1) {
    const y0 = Math.floor((y * height) / nextH);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / nextH));

    for (let x = 0; x < nextW; x += 1) {
      const x0 = Math.floor((x * width) / nextW);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / nextW));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let count = 0;

      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const idx = (sy * width + sx) * 4;
          const a = rgba[idx + 3] ?? 0;
          sumR += (rgba[idx] ?? 0) * a;
          sumG += (rgba[idx + 1] ?? 0) * a;
          sumB += (rgba[idx + 2] ?? 0) * a;
          sumA += a;
          count += 1;
        }
      }

      const dst = (y * nextW + x) * 4;
      const avgA = count > 0 ? sumA / count : 0;

      if (sumA > 0) {
        out[dst] = clampByte(sumR / sumA);
        out[dst + 1] = clampByte(sumG / sumA);
        out[dst + 2] = clampByte(sumB / sumA);
      }

      out[dst + 3] = clampByte(avgA);
    }
  }

  return { rgba: out, width: nextW, height: nextH };
}

function detectBorderBackground(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Rgb | undefined {
  const buckets = new Map<number, { count: number; sumR: number; sumG: number; sumB: number }>();
  let opaqueBorderCount = 0;

  const sample = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    const a = rgba[idx + 3] ?? 0;

    if (a < 128) return;
    opaqueBorderCount += 1;
    const r = rgba[idx] ?? 0;
    const g = rgba[idx + 1] ?? 0;
    const b = rgba[idx + 2] ?? 0;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const existing = buckets.get(key);

    if (existing !== undefined) {
      existing.count += 1;
      existing.sumR += r;
      existing.sumG += g;
      existing.sumB += b;
    } else {
      buckets.set(key, { count: 1, sumR: r, sumG: g, sumB: b });
    }
  };

  for (let x = 0; x < width; x += 1) {
    sample(x, 0);

    if (height > 1) sample(x, height - 1);
  }

  for (let y = 1; y < height - 1; y += 1) {
    sample(0, y);

    if (width > 1) sample(width - 1, y);
  }

  if (opaqueBorderCount === 0) return undefined;

  let best: { count: number; sumR: number; sumG: number; sumB: number } | undefined;

  for (const entry of buckets.values()) {
    if (best === undefined || entry.count > best.count) best = entry;
  }

  if (best === undefined) return undefined;

  const meanR = best.sumR / best.count;
  const meanG = best.sumG / best.count;
  const meanB = best.sumB / best.count;

  // Verify at least 45% of opaque border pixels agree within tolerance.
  let matchingBorder = 0;

  const check = (x: number, y: number) => {
    const idx = (y * width + x) * 4;

    if ((rgba[idx + 3] ?? 0) < 128) return;

    if (
      rgbDistSq(rgba[idx] ?? 0, rgba[idx + 1] ?? 0, rgba[idx + 2] ?? 0, meanR, meanG, meanB) <=
      36 * 36
    ) {
      matchingBorder += 1;
    }
  };

  for (let x = 0; x < width; x += 1) {
    check(x, 0);

    if (height > 1) check(x, height - 1);
  }

  for (let y = 1; y < height - 1; y += 1) {
    check(0, y);

    if (width > 1) check(width - 1, y);
  }

  return matchingBorder / opaqueBorderCount >= 0.45 ? [meanR, meanG, meanB] : undefined;
}

/** Prefer the exact color of flat artwork. Photos have no such color and keep the average. */
function dominantColor(samples: readonly WeightedColor[], mean: Rgb): Rgb {
  let total = 0;
  let top: WeightedColor | undefined;

  for (const sample of samples) {
    total += sample.weight;

    if (top === undefined || sample.weight > top.weight) top = sample;
  }

  return top !== undefined && top.weight >= total * 0.5 ? [top.r, top.g, top.b] : mean;
}

function quantizeForeground(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxColors: number,
  background: Rgb | undefined,
) {
  const total = width * height;
  const labels = new Int16Array(total).fill(-1);
  const bgTolSq = 34 * 34;
  const flatTolSq = 24 * 24;

  const buckets = new Map<
    number,
    { weight: number; flat: number; sumR: number; sumG: number; sumB: number }
  >();

  let foreground = 0;

  const stepTo = (idx: number, other: number) =>
    rgbDistSq(
      rgba[idx] ?? 0,
      rgba[idx + 1] ?? 0,
      rgba[idx + 2] ?? 0,
      rgba[other] ?? 0,
      rgba[other + 1] ?? 0,
      rgba[other + 2] ?? 0,
    );

  // An enlarged edge blends over several pixels, so compare points on either side of it.
  const arm = Math.max(1, Math.round(Math.max(width, height) / 160));

  const isFlat = (idx: number) =>
    stepTo(idx - arm * 4, idx + arm * 4) <= flatTolSq &&
    stepTo(idx - arm * width * 4, idx + arm * width * 4) <= flatTolSq;

  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    const a = rgba[idx + 3] ?? 0;

    if (a < 128) continue;

    const r = rgba[idx] ?? 0;
    const g = rgba[idx + 1] ?? 0;
    const b = rgba[idx + 2] ?? 0;

    if (
      background !== undefined &&
      rgbDistSq(r, g, b, background[0], background[1], background[2]) <= bgTolSq
    ) {
      continue;
    }

    labels[i] = 0;
    foreground += 1;
    const flat = isFlat(idx) ? 1 : 0;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const bucket = buckets.get(key);

    if (bucket !== undefined) {
      bucket.weight += 1;
      bucket.flat += flat;
      bucket.sumR += r;
      bucket.sumG += g;
      bucket.sumB += b;
    } else {
      buckets.set(key, { weight: 1, flat, sumR: r, sumG: g, sumB: b });
    }
  }

  if (buckets.size === 0) return { labels, palette: [] };

  // The narrow blend along an antialiased edge is not a color of the artwork.
  const flatWeight = Array.from(buckets.values(), (bucket) => bucket.flat).reduce((a, b) => a + b);
  const flatOnly = flatWeight >= foreground * 0.1;

  const samples: WeightedColor[] = [];

  for (const bucket of buckets.values()) {
    const weight = flatOnly ? bucket.flat : bucket.weight;

    if (weight === 0) continue;
    samples.push({
      r: bucket.sumR / bucket.weight,
      g: bucket.sumG / bucket.weight,
      b: bucket.sumB / bucket.weight,
      weight,
    });
  }

  if (maxColors === 1 || samples.length === 1) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumW = 0;

    for (const s of samples) {
      sumR += s.r * s.weight;
      sumG += s.g * s.weight;
      sumB += s.b * s.weight;
      sumW += s.weight;
    }

    const mean: Rgb = [sumR / sumW, sumG / sumW, sumB / sumW];

    return { labels, palette: [dominantColor(samples, mean)] };
  }

  // Deterministic weighted farthest-point seeding (k-means++ without RNG drift).
  const k = Math.min(maxColors, samples.length);
  const centroids: { r: number; g: number; b: number }[] = [];

  let firstSample = samples[0];

  for (const sample of samples) {
    if (firstSample === undefined || sample.weight > firstSample.weight) firstSample = sample;
  }

  if (firstSample === undefined) return { labels, palette: [] };

  centroids.push({ r: firstSample.r, g: firstSample.g, b: firstSample.b });

  while (centroids.length < k) {
    let bestSample: WeightedColor | undefined;
    let bestScore = -1;

    for (const sample of samples) {
      let minDist = Infinity;

      for (const centroid of centroids) {
        const d = rgbDistSq(sample.r, sample.g, sample.b, centroid.r, centroid.g, centroid.b);

        if (d < minDist) minDist = d;
      }

      const score = minDist * Math.sqrt(sample.weight);

      if (score > bestScore) {
        bestScore = score;
        bestSample = sample;
      }
    }

    if (bestSample === undefined || bestScore <= 1) break;
    centroids.push({ r: bestSample.r, g: bestSample.g, b: bestSample.b });
  }

  // Weighted Lloyd's iterations.
  const assignment = new Int16Array(samples.length);

  for (let iter = 0; iter < 12; iter += 1) {
    let moved = false;

    for (let sIdx = 0; sIdx < samples.length; sIdx += 1) {
      const sample = samples[sIdx];

      if (sample === undefined) continue;
      let bestC = 0;
      let bestDist = Infinity;

      for (let cIdx = 0; cIdx < centroids.length; cIdx += 1) {
        const c = centroids[cIdx];

        if (c === undefined) continue;
        const d = rgbDistSq(sample.r, sample.g, sample.b, c.r, c.g, c.b);

        if (d < bestDist) {
          bestDist = d;
          bestC = cIdx;
        }
      }

      if (assignment[sIdx] !== bestC) {
        assignment[sIdx] = bestC;
        moved = true;
      }
    }

    const sumR = new Float64Array(centroids.length);
    const sumG = new Float64Array(centroids.length);
    const sumB = new Float64Array(centroids.length);
    const sumW = new Float64Array(centroids.length);

    for (let sIdx = 0; sIdx < samples.length; sIdx += 1) {
      const sample = samples[sIdx];
      const cIdx = assignment[sIdx] ?? 0;

      if (sample === undefined) continue;
      sumR[cIdx] = (sumR[cIdx] ?? 0) + sample.r * sample.weight;
      sumG[cIdx] = (sumG[cIdx] ?? 0) + sample.g * sample.weight;
      sumB[cIdx] = (sumB[cIdx] ?? 0) + sample.b * sample.weight;
      sumW[cIdx] = (sumW[cIdx] ?? 0) + sample.weight;
    }

    for (let cIdx = 0; cIdx < centroids.length; cIdx += 1) {
      const w = sumW[cIdx] ?? 0;
      const centroid = centroids[cIdx];

      if (w > 0 && centroid !== undefined) {
        centroid.r = (sumR[cIdx] ?? 0) / w;
        centroid.g = (sumG[cIdx] ?? 0) / w;
        centroid.b = (sumB[cIdx] ?? 0) / w;
      }
    }

    if (!moved) break;
  }

  // Merge perceptually near-identical centroids so flat artwork does not split needlessly.
  const merged: Rgb[] = [];
  const mergeTolSq = 18 * 18;

  for (const centroid of centroids) {
    const duplicate = merged.some(
      (existing) =>
        rgbDistSq(centroid.r, centroid.g, centroid.b, existing[0], existing[1], existing[2]) <=
        mergeTolSq,
    );

    if (!duplicate) merged.push([centroid.r, centroid.g, centroid.b]);
  }

  const nearest = (r: number, g: number, b: number, limit = Infinity) => {
    let bestC = -1;
    let bestDist = limit;

    for (let cIdx = 0; cIdx < merged.length; cIdx += 1) {
      const c = merged[cIdx];

      if (c === undefined) continue;
      const d = rgbDistSq(r, g, b, c[0], c[1], c[2]);

      if (d < bestDist) {
        bestDist = d;
        bestC = cIdx;
      }
    }

    return bestC;
  };

  for (let i = 0; i < total; i += 1) {
    if (labels[i] === -1) continue;
    const idx = i * 4;
    const r = rgba[idx] ?? 0;
    const g = rgba[idx + 1] ?? 0;
    const b = rgba[idx + 2] ?? 0;

    // Half of an edge blend belongs to the background. Without this every shape grows.
    const limit =
      background === undefined
        ? Infinity
        : rgbDistSq(r, g, b, background[0], background[1], background[2]);

    labels[i] = nearest(r, g, b, limit);
  }

  const palette = merged.map((color, index) =>
    dominantColor(
      samples.filter((sample) => nearest(sample.r, sample.g, sample.b) === index),
      color,
    ),
  );

  return { labels, palette };
}

/** Remove tiny noise specks below `minArea` pixels by reassigning them to their dominant neighbor. */
function despeckleLabels(labels: Int16Array, width: number, height: number, minArea: number): void {
  if (minArea <= 1) return;

  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);

  for (let start = 0; start < total; start += 1) {
    if (visited[start] !== 0) continue;
    const label = labels[start] ?? -1;

    if (label < 0) {
      visited[start] = 1;
      continue;
    }

    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    visited[start] = 1;

    const neighborCounts = new Map<number, number>();

    while (head < tail) {
      const idx = queue[head] ?? 0;
      head += 1;
      const x = idx % width;
      const y = (idx - x) / width;

      const checkNeighbor = (nx: number, ny: number) => {
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
          neighborCounts.set(-1, (neighborCounts.get(-1) ?? 0) + 1);

          return;
        }

        const nIdx = ny * width + nx;
        const nLabel = labels[nIdx] ?? -1;

        if (nLabel === label) {
          if (visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail] = nIdx;
            tail += 1;
          }
        } else {
          neighborCounts.set(nLabel, (neighborCounts.get(nLabel) ?? 0) + 1);
        }
      };

      checkNeighbor(x - 1, y);
      checkNeighbor(x + 1, y);
      checkNeighbor(x, y - 1);
      checkNeighbor(x, y + 1);
    }

    if (tail < minArea) {
      let bestLabel = -1;
      let bestCount = -1;

      for (const [candidate, count] of neighborCounts) {
        if (count > bestCount) {
          bestCount = count;
          bestLabel = candidate;
        }
      }

      for (let i = 0; i < tail; i += 1) {
        const idx = queue[i];

        if (idx !== undefined) labels[idx] = bestLabel;
      }
    }
  }
}

type DirectedEdge = {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
};

function vertexKey(x: number, y: number, stride: number): number {
  return y * stride + x;
}

/**
 * Trace exact closed pixel-grid boundary loops for one binary mask.
 * Outer boundaries wind clockwise and holes wind counter-clockwise; collinear vertices are stripped.
 */
function extractMaskLoops(labels: Int16Array, width: number, height: number, targetLabel: number) {
  const stride = width + 1;
  const outgoing = new Map<number, DirectedEdge[]>();
  let pixelCount = 0;

  const pushEdge = (x1: number, y1: number, x2: number, y2: number) => {
    const key = vertexKey(x1, y1, stride);
    const list = outgoing.get(key);
    const edge: DirectedEdge = { x1, y1, x2, y2 };

    if (list !== undefined) list.push(edge);
    else outgoing.set(key, [edge]);
  };

  const isSet = (x: number, y: number): boolean =>
    x >= 0 && x < width && y >= 0 && y < height && labels[y * width + x] === targetLabel;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (labels[y * width + x] !== targetLabel) continue;
      pixelCount += 1;

      if (!isSet(x, y - 1)) pushEdge(x, y, x + 1, y);

      if (!isSet(x + 1, y)) pushEdge(x + 1, y, x + 1, y + 1);

      if (!isSet(x, y + 1)) pushEdge(x + 1, y + 1, x, y + 1);

      if (!isSet(x - 1, y)) pushEdge(x, y + 1, x, y);
    }
  }

  const loops: Point[][] = [];

  for (const [startKey, list] of outgoing) {
    while (list.length > 0) {
      const first = list.pop();

      if (first === undefined) break;
      const raw: Point[] = [{ x: first.x1, y: first.y1 }];
      let curr = first;

      const maxSteps = (width + 1) * (height + 1) * 4;

      for (let step = 0; step < maxSteps; step += 1) {
        raw.push({ x: curr.x2, y: curr.y2 });
        const nextKey = vertexKey(curr.x2, curr.y2, stride);

        if (nextKey === startKey) break;

        const candidates = outgoing.get(nextKey);

        if (candidates === undefined || candidates.length === 0) break;

        let chosenIndex = 0;

        if (candidates.length > 1) {
          // Prefer turning right (interior-preserving) at 4-way diagonal saddle vertices.
          const dx = curr.x2 - curr.x1;
          const dy = curr.y2 - curr.y1;

          for (let i = 0; i < candidates.length; i += 1) {
            const cand = candidates[i];

            if (cand === undefined) continue;
            const ndx = cand.x2 - cand.x1;
            const ndy = cand.y2 - cand.y1;

            if (dx * ndy - dy * ndx > 0) {
              chosenIndex = i;
              break;
            }
          }
        }

        const next = candidates.splice(chosenIndex, 1)[0];

        if (next === undefined) break;
        curr = next;
      }

      // Remove duplicate closing point and strip collinear grid steps.
      if (raw.length > 1) raw.pop();

      const cleaned = stripCollinear(raw);

      if (cleaned.length >= 3) loops.push(cleaned);
    }
  }

  return { loops, pixelCount };
}

function stripCollinear(points: readonly Point[]): Point[] {
  const n = points.length;

  if (n < 3) return [...points];

  const kept: Point[] = [];

  for (let i = 0; i < n; i += 1) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    if (prev === undefined || curr === undefined || next === undefined) continue;

    const cross = (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x);

    if (Math.abs(cross) > 1e-6) kept.push(curr);
  }

  return kept;
}

/** Sharper turns than this stay corners. Gentler ones become curves. */
const cornerTurn = (52 * Math.PI) / 180;

/** Walk a loop in steps of one pixel. Loops follow the grid, so every edge is axis-aligned. */
function unitSteps(points: readonly Point[]): Point[] {
  const steps: Point[] = [];

  for (const [index, from] of points.entries()) {
    const to = points[(index + 1) % points.length] ?? from;
    const length = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));

    for (let step = 0; step < length; step += 1) {
      const t = step / length;
      steps.push({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
    }
  }

  return steps;
}

/** Longest distance over which the direction before and after a point is measured. */
const cornerArm = 8;

/** Mark the points where the outline really turns, as opposed to stepping along the grid. */
function findCorners(points: readonly Point[]): readonly number[] {
  const n = points.length;
  const arm = Math.min(cornerArm, Math.floor(n / 4));

  if (arm < 1) return [];

  const turns = points.map((point, index) => {
    const before = points[(index - arm + n) % n] ?? point;
    const after = points[(index + arm) % n] ?? point;
    const ax = point.x - before.x;
    const ay = point.y - before.y;
    const bx = after.x - point.x;
    const by = after.y - point.y;

    return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
  });

  return turns.flatMap((turn, index) => {
    if (turn < cornerTurn) return [];

    for (let offset = 1; offset <= arm; offset += 1) {
      // The first of two equal turns wins, so a corner is marked once.
      if ((turns[(index - offset + n) % n] ?? 0) >= turn) return [];

      if ((turns[(index + offset) % n] ?? 0) > turn) return [];
    }

    return [index];
  });
}

/** Average the staircase of a traced loop into a smooth line and leave its corners in place. */
function smoothLoop(loop: readonly Point[], sigma: number): Point[] {
  const points = unitSteps(loop);
  const n = points.length;
  const reach = Math.min(Math.ceil(sigma * 3), Math.floor((n - 1) / 2));
  const room = new Int32Array(n).fill(reach);

  for (const corner of findCorners(points))
    for (let offset = -reach; offset <= reach; offset += 1) {
      const index = (corner + offset + n) % n;
      room[index] = Math.min(room[index] ?? 0, Math.abs(offset));
    }

  return points.map((point, index) => {
    const span = room[index] ?? 0;
    let x = point.x;
    let y = point.y;
    let total = 1;

    for (let offset = 1; offset <= span; offset += 1) {
      const weight = Math.exp((-offset * offset) / (2 * sigma * sigma));
      const before = points[(index - offset + n) % n] ?? point;
      const after = points[(index + offset) % n] ?? point;
      x += (before.x + after.x) * weight;
      y += (before.y + after.y) * weight;
      total += 2 * weight;
    }

    return { x: x / total, y: y / total };
  });
}

function pointToSegmentDistSq(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;

  if (lenSq <= 1e-12) {
    const px = p.x - a.x;
    const py = p.y - a.y;

    return px * px + py * py;
  }

  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  const ex = p.x - projX;
  const ey = p.y - projY;

  return ex * ex + ey * ey;
}

function rdpOpen(points: readonly Point[], start: number, end: number, epsSq: number): number[] {
  const first = points[start];
  const last = points[end];

  if (first === undefined || last === undefined || end - start <= 1) return [];

  let maxDistSq = -1;
  let split = -1;

  for (let i = start + 1; i < end; i += 1) {
    const pt = points[i];

    if (pt === undefined) continue;
    const dSq = pointToSegmentDistSq(pt, first, last);

    if (dSq > maxDistSq) {
      maxDistSq = dSq;
      split = i;
    }
  }

  if (maxDistSq > epsSq && split > start && split < end) {
    return [...rdpOpen(points, start, split, epsSq), split, ...rdpOpen(points, split, end, epsSq)];
  }

  return [];
}

/** Closed-polygon Ramer-Douglas-Peucker simplification anchored on the two farthest vertices. */
function simplifyClosedPolygon(points: readonly Point[], epsilon: number): Point[] {
  const n = points.length;

  if (n <= 3 || epsilon <= 0) return [...points];

  // Anchor split at the vertex farthest from index 0 so closed polygons simplify symmetrically.
  const origin = points[0];

  if (origin === undefined) return [...points];

  let farIndex = 1;
  let farDistSq = -1;

  for (let i = 1; i < n; i += 1) {
    const pt = points[i];

    if (pt === undefined) continue;
    const dx = pt.x - origin.x;
    const dy = pt.y - origin.y;
    const dSq = dx * dx + dy * dy;

    if (dSq > farDistSq) {
      farDistSq = dSq;
      farIndex = i;
    }
  }

  const epsSq = epsilon * epsilon;
  const firstHalf = points.slice(0, farIndex + 1);
  const secondHalf = [...points.slice(farIndex), origin];

  const keepA = rdpOpen(firstHalf, 0, firstHalf.length - 1, epsSq);
  const keepB = rdpOpen(secondHalf, 0, secondHalf.length - 1, epsSq);

  const result: Point[] = [origin];

  for (const idx of keepA) {
    const pt = firstHalf[idx];

    if (pt !== undefined) result.push(pt);
  }

  const farPt = points[farIndex];

  if (farPt !== undefined) result.push(farPt);

  for (const idx of keepB) {
    const pt = secondHalf[idx];

    if (pt !== undefined) result.push(pt);
  }

  return result.length >= 3 ? result : points.slice(0, 3);
}

function polygonArea(points: readonly Point[]): number {
  let sum = 0;

  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];

    if (a !== undefined && b !== undefined) sum += a.x * b.y - b.x * a.y;
  }

  return Math.abs(sum) * 0.5;
}

/** Fit smooth cubic Bézier handles at gentle vertices while keeping sharp geometric corners crisp. */
function fitCurveAnchors(points: readonly Point[], smoothCurves: boolean): readonly Anchor[] {
  const n = points.length;

  if (n < 3) return points.map((pt) => ({ x: pt.x, y: pt.y }));

  if (!smoothCurves) {
    return points.map((pt) => ({
      x: Number(pt.x.toFixed(2)),
      y: Number(pt.y.toFixed(2)),
    }));
  }

  const cornerDotThreshold = Math.cos(cornerTurn);
  // A third of the chord follows a circular arc closely.
  const tension = 1 / 3;
  const anchors: Anchor[] = [];

  for (let i = 0; i < n; i += 1) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    if (prev === undefined || curr === undefined || next === undefined) continue;

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 1e-4 || len2 < 1e-4) {
      anchors.push({ x: Number(curr.x.toFixed(2)), y: Number(curr.y.toFixed(2)) });
      continue;
    }

    const dot = (v1x * v2x + v1y * v2y) / (len1 * len2);

    if (dot < cornerDotThreshold) {
      anchors.push({ x: Number(curr.x.toFixed(2)), y: Number(curr.y.toFixed(2)) });
      continue;
    }

    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);

    if (tLen < 1e-4) {
      anchors.push({ x: Number(curr.x.toFixed(2)), y: Number(curr.y.toFixed(2)) });
      continue;
    }

    const ux = tx / tLen;
    const uy = ty / tLen;
    const inLen = Math.min(len1 * tension, tLen * 0.4);
    const outLen = Math.min(len2 * tension, tLen * 0.4);

    anchors.push({
      x: Number(curr.x.toFixed(2)),
      y: Number(curr.y.toFixed(2)),
      incoming: { x: Number((-ux * inLen).toFixed(2)), y: Number((-uy * inLen).toFixed(2)) },
      outgoing: { x: Number((ux * outLen).toFixed(2)), y: Number((uy * outLen).toFixed(2)) },
    });
  }

  return anchors;
}

type RawColorContours = {
  readonly color: string;
  readonly pixelCount: number;
  readonly loops: readonly (readonly Point[])[];
};

function buildRegionsAtTolerance(
  groups: readonly RawColorContours[],
  scaleX: number,
  scaleY: number,
  epsilon: number,
  minLoopArea: number,
) {
  const regions: VectorizedRegion[] = [];
  let totalPoints = 0;

  for (const group of groups) {
    const contours: { readonly nodes: readonly Anchor[]; readonly closed: true }[] = [];

    for (const rawLoop of group.loops) {
      if (polygonArea(rawLoop) < minLoopArea) continue;

      const simplified = simplifyClosedPolygon(rawLoop, epsilon);

      if (simplified.length < 3) continue;

      const scaled = simplified.map((pt) => ({ x: pt.x * scaleX, y: pt.y * scaleY }));
      const nodes = fitCurveAnchors(scaled, true);

      if (nodes.length >= 3) contours.push({ closed: true, nodes });
    }

    if (contours.length === 0) continue;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const contour of contours) {
      for (const node of contour.nodes) {
        if (node.x < minX) minX = node.x;

        if (node.x > maxX) maxX = node.x;

        if (node.y < minY) minY = node.y;

        if (node.y > maxY) maxY = node.y;
      }
    }

    const boxW = Math.max(1, maxX - minX);
    const boxH = Math.max(1, maxY - minY);

    const normalized = contours.map((contour) => ({
      closed: true as const,
      nodes: contour.nodes.map((node) => ({
        x: Number((node.x - minX).toFixed(2)),
        y: Number((node.y - minY).toFixed(2)),
        ...(node.incoming !== undefined && { incoming: node.incoming }),
        ...(node.outgoing !== undefined && { outgoing: node.outgoing }),
      })),
    }));

    const first = normalized[0];

    if (first === undefined) continue;

    const rest = normalized.slice(1);
    let regionPoints = first.nodes.length;

    for (const sub of rest) regionPoints += sub.nodes.length;
    totalPoints += regionPoints;

    const path: VectorPath = {
      width: Number(boxW.toFixed(2)),
      height: Number(boxH.toFixed(2)),
      closed: true,
      nodes: first.nodes,
      ...(rest.length > 0 && { subpaths: rest }),
      fillRule: "evenodd",
    };

    regions.push({
      color: group.color,
      x: Number(minX.toFixed(2)),
      y: Number(minY.toFixed(2)),
      width: Number(boxW.toFixed(2)),
      height: Number(boxH.toFixed(2)),
      area: group.pixelCount * scaleX * scaleY,
      pointCount: regionPoints,
      path,
    });
  }

  // Paint largest color regions first so smaller details sit cleanly in front.
  regions.sort((a, b) => b.area - a.area);

  return { regions, totalPoints };
}

/**
 * Trace an RGBA pixel buffer into editable color-separated `VectorPath` regions.
 * Deterministic, pure, hole-safe (`evenodd`), and bounded to `options.maxPoints` total nodes.
 */
export function vectorizePixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rawOptions: Partial<VectorizeOptions> = {},
): VectorizeResult {
  const options = clampVectorizeOptions(rawOptions);

  if (width < 1 || height < 1 || rgba.byteLength < width * height * 4) {
    return {
      width: Math.max(1, width),
      height: Math.max(1, height),
      regions: [],
      totalPoints: 0,
      colorCount: 0,
    };
  }

  const work = downsampleRgba(rgba, width, height, vectorizeLimits.maxTraceDimension);
  const scaleX = width / work.width;
  const scaleY = height / work.height;

  const background = options.ignoreBackground
    ? detectBorderBackground(work.rgba, work.width, work.height)
    : undefined;

  const { labels, palette } = quantizeForeground(
    work.rgba,
    work.width,
    work.height,
    options.colors,
    background,
  );

  if (palette.length === 0) {
    return { width, height, regions: [], totalPoints: 0, colorCount: 0 };
  }

  // Specks are judged against a 256 px image, however large the traced one is.
  const speckScale = Math.max(1, (Math.max(work.width, work.height) / 256) ** 2);

  const minSpeckle =
    options.detail >= 9 ? 1 : Math.max(2, Math.round((10 - options.detail) * 1.4 * speckScale));

  despeckleLabels(labels, work.width, work.height, minSpeckle);

  const rawGroups: RawColorContours[] = [];

  for (let c = 0; c < palette.length; c += 1) {
    const rgb = palette[c];

    if (rgb === undefined) continue;
    const { loops, pixelCount } = extractMaskLoops(labels, work.width, work.height, c);

    if (loops.length === 0) continue;
    rawGroups.push({
      color: rgbToHex(rgb[0], rgb[1], rgb[2]),
      pixelCount,
      loops,
    });
  }

  if (rawGroups.length === 0) {
    return { width, height, regions: [], totalPoints: 0, colorCount: 0 };
  }

  const sigma = 1 + (10 - options.detail) * 0.4;

  const smoothed = rawGroups.map(({ color, pixelCount, loops }) => ({
    color,
    pixelCount,
    loops: loops.map((loop) => smoothLoop(loop, sigma)),
  }));

  // Detail 1..10 maps smoothly from coarse (~3.0 px tolerance) to fine (~0.35 px tolerance).
  let epsilon = 0.35 + ((10 - options.detail) / 9) * 2.65;
  let minLoopArea = Math.max(1, (10 - options.detail) * 1.2);
  let built = buildRegionsAtTolerance(smoothed, scaleX, scaleY, epsilon, minLoopArea);

  // Enforce the point budget strictly so complex photos never stall the canvas editor.
  for (let pass = 0; pass < 10 && built.totalPoints > options.maxPoints; pass += 1) {
    epsilon *= 1.45;
    minLoopArea *= 1.6;
    built = buildRegionsAtTolerance(smoothed, scaleX, scaleY, epsilon, minLoopArea);
  }

  // Final hard truncation fallback if extreme inputs still exceed maxPoints.
  if (built.totalPoints > options.maxPoints) {
    const kept: VectorizedRegion[] = [];
    let running = 0;

    for (const region of built.regions) {
      if (running + region.pointCount > options.maxPoints && kept.length > 0) continue;
      kept.push(region);
      running += region.pointCount;
    }

    built = { regions: kept, totalPoints: running };
  }

  return {
    width,
    height,
    regions: built.regions,
    totalPoints: built.totalPoints,
    colorCount: built.regions.length,
  };
}
