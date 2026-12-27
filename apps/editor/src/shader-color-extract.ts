function hexByte(value: number): string {
  return Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0");
}

/** Extract `count` distinct representative sRGB hex colors from an image data URL. */
export async function extractImagePalette(src: string, count: number): Promise<readonly string[]> {
  if (count <= 0 || !("document" in globalThis)) return [];

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.addEventListener("load", () => resolve(el), { once: true });
    el.addEventListener("error", () => reject(new Error("Could not load image")), { once: true });
    el.src = src;
  });

  const size = 36;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  if (ctx === null) return [];
  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  // Quantize into 5-bit buckets and accumulate exact RGB averages per bucket.
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] ?? 0;

    if (a < 128) continue;
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const bucket = buckets.get(key);

    if (bucket === undefined) {
      buckets.set(key, { r, g, b, n: 1 });
    } else {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.n += 1;
    }
  }

  const ranked = [...buckets.values()]
    .toSorted((left, right) => right.n - left.n)
    .map(
      (entry) =>
        [
          Math.round(entry.r / entry.n),
          Math.round(entry.g / entry.n),
          Math.round(entry.b / entry.n),
        ] as const,
    );

  const chosen: (readonly [number, number, number])[] = [];

  for (const minDist of [64, 32, 0]) {
    for (const rgb of ranked) {
      if (chosen.length >= count) break;

      const distinct = chosen.every(
        (other) => Math.hypot(rgb[0] - other[0], rgb[1] - other[1], rgb[2] - other[2]) >= minDist,
      );

      if (distinct) chosen.push(rgb);
    }

    if (chosen.length >= count) break;
  }

  return chosen.map(([r, g, b]) => "#" + hexByte(r) + hexByte(g) + hexByte(b));
}
