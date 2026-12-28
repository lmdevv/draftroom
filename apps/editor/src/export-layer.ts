import type { RasterSize } from "./export-size.ts";
import { exportSvg } from "./export-svg.ts";
import { Effect, Result } from "effect";
import { Base64 } from "effect/encoding";
import {
  exportFileName,
  toRasterSize,
  type ExportColorSpace,
  type Layer,
  type LayerExport,
} from "@draftroom/core";
import type { CopyCodeContext, CopyOptions } from "./copy-layer.ts";
import { exportIdiomaticComponent } from "./code-export.ts";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { layerCss } from "./layer-css.ts";
import { collectVisibleSubtree, linkedSizeWarnings, exportHtml } from "./export-html.ts";
import { encodePdf, PdfFailure } from "./pdf.ts";
import {
  buildPrintablePage,
  pdfQualityPresets,
  printVectorPdfPages,
  type PdfQualityValue,
} from "./pdf-vector.ts";
import { encodeImage, screenshot, type ImageFormat } from "./raster.ts";
import { prepareShaderAssets } from "./shader-gl.ts";

const emptyWarnings: readonly string[] = [];

export type ExportOptions =
  | {
      readonly format: ImageFormat;
      readonly scale: RasterSize;
      readonly colorSpace?: ExportColorSpace;
    }
  | {
      readonly format: "pdf";
      readonly quality: PdfQualityValue;
      readonly combine?: boolean;
      readonly resample?: boolean;
    }
  | { readonly format: "tsx" | "tailwind"; readonly liveShaders?: boolean }
  | { readonly format: "html" | "css" | "svg" };

export type ExportRequest =
  | ({ readonly destination: "clipboard" } & CopyOptions)
  | ({ readonly destination: "download" } & ExportOptions);

/** Convert a saved layer export row into concrete layer exporter options. */
export function exportOptionsFromRow(row: LayerExport): ExportOptions {
  switch (row.format) {
    case "png":
    case "jpeg":
    case "webp":
    case "avif":
      return {
        format: row.format,
        scale: toRasterSize(row.size),
        colorSpace: row.colorSpace ?? "srgb",
      };
    case "pdf":
      return { format: "pdf", quality: row.quality ?? "high" };
    case "tsx":
    case "tailwind":
      return row.liveShaders === undefined
        ? { format: row.format }
        : { format: row.format, liveShaders: row.liveShaders };
    case "svg":
    case "html":
    case "css":
      return { format: row.format };
  }

  return row satisfies never;
}

/** Capture one measured branch without modifying editor state or undo history. */
export const exportLayer = Effect.fn("layer.export")(function* (
  scene: Scene,
  layer: Layer,
  options: ExportOptions,
  fileName?: string,
  context?: CopyCodeContext,
) {
  const outputName = fileName ?? exportFileName(layer.name, undefined, options.format);

  switch (options.format) {
    case "svg": {
      const { svg: source, missingFonts, embeddedFonts } = yield* exportSvg(scene, layer);

      return {
        name: outputName,
        blob: new Blob([source], { type: "image/svg+xml;charset=utf-8" }),
        missingFonts,
        embeddedFonts,
      };
    }

    case "css": {
      yield* prepareShaderAssets(collectVisibleSubtree(scene, layer));
      const css = layerCss(scene, layer);
      const missingFonts: readonly string[] = [];

      return {
        name: outputName,
        blob: new Blob([css], { type: "text/css;charset=utf-8" }),
        missingFonts,
      };
    }

    case "html": {
      const { html, missingFonts, embeddedFonts } = yield* exportHtml(scene, layer);

      return {
        name: outputName,
        blob: new Blob([html], { type: "text/html;charset=utf-8" }),
        missingFonts,
        embeddedFonts,
      };
    }

    case "tailwind":
    case "tsx": {
      const { code: component, missingFonts } = yield* exportIdiomaticComponent(
        scene,
        layer,
        options.format === "tsx" ? "inline" : "tailwind",
        {
          liveShaders: options.liveShaders === true,
          embedFonts: true,
          named: layer.componentId !== undefined,
          ...(context?.link !== undefined && { link: context.link }),
          ...(context?.linkedComponents !== undefined && {
            linkedComponents: context.linkedComponents,
          }),
        },
      );

      return {
        name: outputName,
        blob: new Blob([component], { type: "text/plain;charset=utf-8" }),
        missingFonts,
        warnings: linkedSizeWarnings(scene, layer, context?.linkedComponents),
      };
    }

    case "pdf": {
      const bounds = exportBounds(layer, scene);

      const printed = yield* buildPrintablePage(
        scene,
        layer,
        options.quality,
        options.resample ?? true,
      ).pipe(
        Effect.flatMap(({ page, warnings, missingFonts }) =>
          printVectorPdfPages([page]).pipe(
            Effect.map((base64) => ({ base64, warnings, missingFonts })),
          ),
        ),
        Effect.catchTags({
          PrintHostUnavailable: () =>
            screenshot(scene, layer, pdfQualityPresets[options.quality].fallbackScale).pipe(
              Effect.flatMap(({ png, missingFonts }) =>
                encodePdf([
                  {
                    width: Math.max(1, bounds.width),
                    height: Math.max(1, bounds.height),
                    png,
                  },
                ]).pipe(
                  Effect.map((base64) => ({ base64, warnings: emptyWarnings, missingFonts })),
                ),
              ),
            ),
          VectorPdfFailure: () => Effect.fail(new PdfFailure()),
        }),
      );

      const decoded = Base64.decode(printed.base64);

      if (Result.isFailure(decoded)) return yield* new PdfFailure();

      return {
        name: outputName,
        blob: new Blob([new Uint8Array(decoded.success)], { type: "application/pdf" }),
        warnings: printed.warnings,
        missingFonts: printed.missingFonts,
      };
    }

    case "avif":
    case "jpeg":
    case "png":
    case "webp": {
      const { blob, missingFonts } = yield* encodeImage(
        scene,
        layer,
        options.format,
        options.scale,
        options.colorSpace,
      );

      return {
        name: outputName,
        blob,
        missingFonts,
      };
    }
  }

  return options satisfies never;
});
