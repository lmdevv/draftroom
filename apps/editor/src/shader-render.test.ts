import { expect, it } from "vitest";
import { defaultShaderFill, patchShaderFill, shaderKinds } from "@draftroom/core";
import {
  rememberImage,
  encodePngDataUrl,
  renderShaderPixels,
  shaderCssComment,
  shaderDataUrl,
  shaderMaxPixelCount,
  shaderMetadata,
  shaderSurfaceSize,
} from "./shader-render.ts";

it("produces deterministic non-blank fallback pixels for all 30 registry shaders", () => {
  for (const kind of shaderKinds) {
    const fill = defaultShaderFill(kind);
    const first = renderShaderPixels(fill, 24, 16, 0, 1);
    const second = renderShaderPixels(fill, 24, 16, 0, 1);

    expect(first).toEqual(second);
    expect(first.length).toBe(24 * 16 * 4);

    let nonTransparent = 0;
    const distinct = new Set<number>();

    for (let i = 0; i < first.length; i += 4) {
      const r = first[i] ?? 0;
      const g = first[i + 1] ?? 0;
      const b = first[i + 2] ?? 0;
      const a = first[i + 3] ?? 0;

      if (a === 255) nonTransparent += 1;
      distinct.add((r << 16) | (g << 8) | b);
    }

    expect(nonTransparent).toBe(24 * 16);
    expect(distinct.size).toBeGreaterThan(1);
  }
});

it("advances with accumulated time and keeps static exports deterministic when paused", () => {
  const running = defaultShaderFill("mesh-gradient");

  const t0 = renderShaderPixels(running, 40, 40, 0, 1);
  const t1 = renderShaderPixels(running, 40, 40, 1.5, 1);
  expect(t0).not.toEqual(t1);

  // Pausing holds the accumulated frame when passed to renderShaderPixels, while exports use frame time.
  const paused = { ...running, paused: true };
  expect(renderShaderPixels(paused, 40, 40, 1.5, 1)).toEqual(t1);
  expect(shaderDataUrl(paused, 40, 40, 1)).toBe(shaderDataUrl(running, 40, 40, 1));
});

it("responds to parameter, scale, color, and opacity changes", () => {
  const base = defaultShaderFill("mesh-gradient");
  const basePixels = renderShaderPixels(base, 48, 36, 0, 1);

  const altered = patchShaderFill(base, { params: { distortion: 0.2 }, scale: 2.5 });
  expect(altered).toBeDefined();

  if (altered !== undefined) {
    expect(renderShaderPixels(altered, 48, 36, 0, 1)).not.toEqual(basePixels);
  }

  const recolored = patchShaderFill(base, { colors: ["#ffffff", "#000000"] });
  expect(recolored).toBeDefined();

  if (recolored !== undefined) {
    expect(renderShaderPixels(recolored, 48, 36, 0, 1)).not.toEqual(basePixels);
  }

  const halfAlpha = renderShaderPixels(base, 48, 36, 0, 0.5);
  expect(halfAlpha[3]).toBe(128);
});

it("encodes valid PNG data URIs and documented metadata comments", () => {
  const fill = defaultShaderFill("grain-gradient");
  const uri = shaderDataUrl(fill, 64, 48, 0.75);

  expect(uri.startsWith("data:image/png;base64,iVBORw0KGgo")).toBe(true);
  expect(shaderDataUrl(fill, 64, 48, 0.75)).toBe(uri);

  const raw = renderShaderPixels(fill, 16, 12, 0, 1);
  const pure = encodePngDataUrl(raw, 16, 12);
  expect(pure.startsWith("data:image/png;base64,iVBORw0KGgo")).toBe(true);

  const meta = shaderMetadata(fill, 0.75);
  expect(JSON.parse(meta)).toEqual({ ...fill, opacity: 0.75 });
  expect(shaderCssComment(fill, 0.75)).toBe("/* draftroom-shader: " + meta + " */");
});

it("sizes surfaces at full DPR/export scale up to 1920x1080x4 pixels and scales pixelRatio when capped", () => {
  expect(shaderSurfaceSize(960, 640, 2)).toEqual({ width: 1920, height: 1280, pixelRatio: 2 });
  expect(shaderSurfaceSize(1024, 512, 1)).toEqual({ width: 1024, height: 512, pixelRatio: 1 });
  expect(shaderSurfaceSize(1024, 512, 2)).toEqual({ width: 2048, height: 1024, pixelRatio: 2 });

  const capped = shaderSurfaceSize(4000, 4000, 2);
  expect(capped.width * capped.height).toBeLessThanOrEqual(shaderMaxPixelCount);
  expect(capped.width).toBe(2880);
  expect(capped.height).toBe(2880);
  expect(capped.pixelRatio).toBeCloseTo(2880 / 4000, 6);
  expect(capped.width / capped.pixelRatio).toBeCloseTo(4000, 1);
});

it("limits cached shader images by total length and by count", () => {
  const cache = new Map<string, string>();

  for (const key of ["a", "b", "c"]) rememberImage(cache, key, "x".repeat(40), 100);
  expect([...cache.keys()]).toEqual(["b", "c"]);

  rememberImage(cache, "large", "x".repeat(200), 100);
  expect([...cache.keys()]).toEqual(["b", "c"]);

  for (let index = 0; index < 80; index += 1) rememberImage(cache, String(index), "x");
  expect(cache.size).toBe(64);
});
