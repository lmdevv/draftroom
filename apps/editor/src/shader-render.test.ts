import { expect, it } from "vitest";
import { defaultShaderFill, patchShaderFill, shaderKinds } from "@draftroom/core";
import {
  encodePngDataUrl,
  renderShaderPixels,
  shaderCssComment,
  shaderDataUrl,
  shaderMetadata,
  shaderSurfaceSize,
} from "./shader-render.ts";

it("produces deterministic non-blank fallback pixels for all 30 registry shaders", () => {
  for (const kind of shaderKinds) {
    const fill = defaultShaderFill(kind);
    const first = renderShaderPixels(fill, 48, 32, 0, 1);
    const second = renderShaderPixels(fill, 48, 32, 0, 1);

    expect(first).toEqual(second);
    expect(first.length).toBe(48 * 32 * 4);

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

    expect(nonTransparent).toBe(48 * 32);
    expect(distinct.size).toBeGreaterThan(1);
  }
});

it("freezes animation deterministically when paused and advances when running", () => {
  const running = defaultShaderFill("mesh-gradient");

  const t0 = renderShaderPixels(running, 40, 40, 0, 1);
  const t1 = renderShaderPixels(running, 40, 40, 1.5, 1);
  expect(t0).not.toEqual(t1);

  const paused = { ...running, paused: true };
  expect(renderShaderPixels(paused, 40, 40, 0, 1)).toEqual(t0);
  expect(renderShaderPixels(paused, 40, 40, 1.5, 1)).toEqual(t0);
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

it("bounds large surface dimensions while preserving aspect ratio", () => {
  expect(shaderSurfaceSize(120, 80)).toEqual({ width: 120, height: 80 });
  expect(shaderSurfaceSize(1024, 512)).toEqual({ width: 256, height: 128 });
  expect(shaderSurfaceSize(1024, 512, 2)).toEqual({ width: 384, height: 192 });
});
