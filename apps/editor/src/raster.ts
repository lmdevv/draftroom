import { Effect, Schema } from "effect";
import type { Box, Layer } from "@draftroom/core";
import { standalone } from "./export-html.ts";
import type { Scene } from "./geometry.ts";
import { enclosingBox } from "./hierarchy.ts";

class RasterFailure extends Schema.TaggedError<RasterFailure, { readonly brand: unique symbol }>()(
  "RasterFailure",
  { reason: Schema.Literals(["InvalidRegion", "ImageTooLarge", "RenderFailed"]) },
) {}

// Bound each RGBA surface to 64 MiB before asking the browser for a backing store.
const maxPixels = 16 * 1024 * 1024;

export type ImageFormat = "png" | "jpeg" | "webp";

const raster = Effect.fn("raster.render")(function* (
  scene: Scene,
  node: Layer,
  scale: number,
  format: ImageFormat,
  region?: Box,
) {
  const bounds = enclosingBox([node]);
  const area = region ?? { ...bounds, x: 0, y: 0 };
  const width = Math.round(area.width * scale);
  const height = Math.round(area.height * scale);

  if (
    width < 1 ||
    height < 1 ||
    area.x + area.width > bounds.width ||
    area.y + area.height > bounds.height
  )
    return yield* new RasterFailure({ reason: "InvalidRegion" });

  if (width * height > maxPixels || width > 16384 || height > 16384)
    return yield* new RasterFailure({ reason: "ImageTooLarge" });

  const { css, selected } = yield* standalone(scene, node, "image");

  const canvas = yield* Effect.tryPromise({
    try: async () => {
      const xml = new XMLSerializer();
      const viewBox = [area.x, area.y, area.width, area.height].join(" ");

      const svg = [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" viewBox="${viewBox}" preserveAspectRatio="none">`,
        `<foreignObject width="${String(bounds.width)}" height="${String(bounds.height)}">`,
        xml.serializeToString(css),
        xml.serializeToString(selected),
        "</foreignObject></svg>",
      ].join("");

      const image = new Image();
      image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      await image.decode();
      const output = document.createElement("canvas");
      output.width = width;
      output.height = height;
      const context = output.getContext("2d");

      if (context === null) throw new Error("No 2D context");

      if (format === "jpeg") {
        context.fillStyle = "white";
        context.fillRect(0, 0, width, height);
      }

      context.drawImage(image, 0, 0);

      return output;
    },
    catch: () => new RasterFailure({ reason: "RenderFailed" }),
  });

  return canvas;
});

export const screenshot = Effect.fn("raster.screenshot")(function* (
  scene: Scene,
  node: Layer,
  scale: number,
  region?: Box,
) {
  const canvas = yield* raster(scene, node, scale, "png", region);

  return yield* Effect.try({
    try: () => {
      const uri = canvas.toDataURL("image/png");
      const prefix = "data:image/png;base64,";

      if (!uri.startsWith(prefix)) throw new Error("PNG unavailable");

      return {
        data: { nodeId: node.id, width: canvas.width, height: canvas.height },
        png: uri.slice(prefix.length),
      };
    },
    catch: () => new RasterFailure({ reason: "RenderFailed" }),
  });
});

/** A browser can fall back to PNG for unsupported formats. Never mislabel the file. */
export const encodeImage = Effect.fn("raster.encode")(function* (
  scene: Scene,
  node: Layer,
  format: ImageFormat,
  scale: number,
) {
  const canvas = yield* raster(scene, node, scale, format);
  const type = "image/" + format;

  const blob = yield* Effect.tryPromise({
    try: () => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type)),
    catch: () => new RasterFailure({ reason: "RenderFailed" }),
  });

  if (blob === null || blob.type !== type)
    return yield* new RasterFailure({ reason: "RenderFailed" });

  return blob;
});
