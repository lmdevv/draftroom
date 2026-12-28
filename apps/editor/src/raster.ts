import { Effect, Schema } from "effect";
import type { Box, ExportColorSpace, Layer } from "@draftroom/core";
import { standalone, type SampleViewport } from "./export-html.ts";
import type { Scene } from "./geometry.ts";
import { encodeAvif } from "./avif.ts";
import { imageDimensions, type RasterSize } from "./export-size.ts";
import { exportBounds } from "./hierarchy.ts";
import { shaderMinLivePixelRatio } from "./shader-render.ts";

class RasterFailure extends Schema.TaggedError<RasterFailure, { readonly brand: unique symbol }>()(
  "RasterFailure",
  { reason: Schema.Literals(["InvalidRegion", "ImageTooLarge", "RenderFailed"]) },
) {}

// Bound each RGBA surface to 64 MiB before asking the browser for a backing store.
const maxPixels = 16 * 1024 * 1024;

const maxDimension = 16384;

export type ImageFormat = "png" | "jpeg" | "webp" | "avif";

type DrawSurface = {
  readonly css: HTMLStyleElement;
  readonly selected: HTMLElement;
  readonly width: number;
  readonly height: number;
  readonly area: Box;
  readonly bounds: Pick<Box, "width" | "height">;
  readonly backdrop: string | undefined;
};

/** Self-contained SVG for browser painting when a layer needs HTML layout or CSS effects. */
export function surfaceSvg(options: Omit<DrawSurface, "backdrop">) {
  const xml = new XMLSerializer();

  const viewBox = [options.area.x, options.area.y, options.area.width, options.area.height].join(
    " ",
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(options.width)}" height="${String(options.height)}" viewBox="${viewBox}" preserveAspectRatio="none">`,
    `<foreignObject width="${String(options.bounds.width)}" height="${String(options.bounds.height)}">`,
    xml.serializeToString(options.css),
    xml.serializeToString(options.selected),
    "</foreignObject></svg>",
  ].join("");
}

// Inspect paints only. Layer names and text can contain literal CSS examples.
function usesWideGamut(root: HTMLElement) {
  const selector =
    '[style*="color(display-p3 "], [fill^="color(display-p3 "], [stroke^="color(display-p3 "], [style*="oklch("], [fill^="oklch("], [stroke^="oklch("]';

  return root.matches(selector) || root.querySelector(selector) !== null;
}

function drawSurface(options: DrawSurface, format?: ImageFormat, colorSpace?: ExportColorSpace) {
  return Effect.tryPromise({
    try: async () => {
      const svg = surfaceSvg(options);
      const image = new Image();
      image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      await image.decode();
      const output = document.createElement("canvas");
      output.width = options.width;
      output.height = options.height;

      const wide =
        format === "png" &&
        (colorSpace === "display-p3" ||
          (colorSpace === undefined && usesWideGamut(options.selected)));

      const context = output.getContext("2d", { colorSpace: wide ? "display-p3" : "srgb" });

      if (context === null) throw new Error("No 2D context");

      if (options.backdrop !== undefined) {
        context.fillStyle = options.backdrop;
        context.fillRect(0, 0, options.width, options.height);
      }

      context.drawImage(image, 0, 0);

      return output;
    },
    catch: () => new RasterFailure({ reason: "RenderFailed" }),
  });
}

function viewportSize(viewport: SampleViewport) {
  const { camera, width, height, ratio, background } = viewport;

  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(ratio) ||
    !Number.isFinite(camera.x) ||
    !Number.isFinite(camera.y) ||
    !Number.isFinite(camera.zoom) ||
    width <= 0 ||
    height <= 0 ||
    ratio <= 0 ||
    camera.zoom <= 0 ||
    background.trim().length === 0
  )
    return undefined;

  let surfaceWidth = Math.round(width * ratio);
  let surfaceHeight = Math.round(height * ratio);

  if (surfaceWidth < 1 || surfaceHeight < 1) return undefined;

  if (
    surfaceWidth * surfaceHeight > maxPixels ||
    surfaceWidth > maxDimension ||
    surfaceHeight > maxDimension
  ) {
    const scale = Math.min(
      ratio,
      maxDimension / width,
      maxDimension / height,
      Math.sqrt(maxPixels / (width * height)),
    );

    surfaceWidth = Math.min(maxDimension, Math.floor(width * scale));
    surfaceHeight = Math.min(maxDimension, Math.floor(height * scale));
  }

  if (
    surfaceWidth < 1 ||
    surfaceHeight < 1 ||
    surfaceWidth * surfaceHeight > maxPixels ||
    surfaceWidth > maxDimension ||
    surfaceHeight > maxDimension
  )
    return "too-large" as const;

  return { width: surfaceWidth, height: surfaceHeight };
}

const raster = Effect.fn("raster.render")(function* (
  scene: Scene,
  node: Layer,
  scale: RasterSize,
  format: ImageFormat,
  region?: Box,
  colorSpace?: ExportColorSpace,
) {
  const bounds = exportBounds(node, scene);
  const area = region ?? { ...bounds, x: 0, y: 0 };
  const { width, height } = imageDimensions(area, scale);

  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 1 ||
    height < 1 ||
    area.x + area.width > bounds.width ||
    area.y + area.height > bounds.height
  )
    return yield* new RasterFailure({ reason: "InvalidRegion" });

  if (width * height > maxPixels || width > maxDimension || height > maxDimension)
    return yield* new RasterFailure({ reason: "ImageTooLarge" });

  // Fine shader patterns need the detail the canvas uses, even when the image is then scaled down.
  const pixelRatio = Math.max(shaderMinLivePixelRatio, width / area.width, height / area.height);

  const { css, selected, missingFonts } = yield* standalone(scene, node, "image", { pixelRatio });

  const canvas = yield* drawSurface(
    {
      css,
      selected,
      width,
      height,
      area,
      bounds,
      backdrop: format === "jpeg" ? "white" : undefined,
    },
    format,
    colorSpace,
  );

  return { canvas, missingFonts };
});

/** Rasterize the visible artwork in one viewport snapshot for color sampling. */
export const sampleSurface = Effect.fn("raster.sampleSurface")(function* (
  scene: Scene,
  viewport: SampleViewport,
) {
  const size = viewportSize(viewport);

  if (size === undefined) return yield* new RasterFailure({ reason: "InvalidRegion" });

  if (size === "too-large") return yield* new RasterFailure({ reason: "ImageTooLarge" });

  const { css, selected } = yield* standalone(scene, viewport, "image");

  const canvas = yield* drawSurface({
    css,
    selected,
    width: size.width,
    height: size.height,
    area: { x: 0, y: 0, width: viewport.width, height: viewport.height },
    bounds: { width: viewport.width, height: viewport.height },
    backdrop: viewport.background,
  });

  return yield* Effect.try({
    try: () => {
      const context = canvas.getContext("2d");

      if (context === null) throw new Error("Pixels unavailable");

      return context.getImageData(0, 0, canvas.width, canvas.height);
    },
    catch: () => new RasterFailure({ reason: "RenderFailed" }),
  });
});

export const screenshot = Effect.fn("raster.screenshot")(function* (
  scene: Scene,
  node: Layer,
  scale: number,
  region?: Box,
) {
  const { canvas, missingFonts } = yield* raster(scene, node, scale, "png", region);

  return yield* Effect.try({
    try: () => {
      const uri = canvas.toDataURL("image/png");
      const prefix = "data:image/png;base64,";

      if (!uri.startsWith(prefix)) throw new Error("PNG unavailable");

      return {
        data: {
          nodeId: node.id,
          width: canvas.width,
          height: canvas.height,
          ...(missingFonts.length > 0 && { missingFonts }),
        },
        png: uri.slice(prefix.length),
        missingFonts,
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
  scale: RasterSize,
  colorSpace?: ExportColorSpace,
) {
  const { canvas, missingFonts } = yield* raster(scene, node, scale, format, undefined, colorSpace);

  if (format === "avif") {
    const blob = yield* encodeAvif(canvas).pipe(
      Effect.mapError(() => new RasterFailure({ reason: "RenderFailed" })),
    );

    return { blob, missingFonts };
  }

  const type = "image/" + format;

  const blob = yield* Effect.tryPromise({
    try: () => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type)),
    catch: () => new RasterFailure({ reason: "RenderFailed" }),
  });

  if (blob === null || blob.type !== type)
    return yield* new RasterFailure({ reason: "RenderFailed" });

  return { blob, missingFonts };
});
