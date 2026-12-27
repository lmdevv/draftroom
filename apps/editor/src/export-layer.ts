import type { ExportSize } from "./export-size.ts";
import { exportSvg } from "./export-svg.ts";
import { Effect, Result } from "effect";
import { Base64 } from "effect/encoding";
import type { Layer } from "@draftroom/core";
import type { CopyOptions } from "./copy-layer.ts";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { layerCss } from "./layer-css.ts";
import { collectVisibleSubtree, exportHtml } from "./export-html.ts";
import { exportComponent } from "./export-jsx.ts";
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
  | { readonly format: ImageFormat; readonly scale: ExportSize }
  | { readonly format: "pdf"; readonly quality: PdfQualityValue; readonly resample?: boolean }
  | { readonly format: "tsx" | "tailwind"; readonly liveShaders?: boolean }
  | { readonly format: "html" | "css" | "svg" };

export type ExportRequest =
  | ({ readonly destination: "clipboard" } & CopyOptions)
  | ({ readonly destination: "download" } & ExportOptions);

/** Capture one measured branch without modifying editor state or undo history. */
export const exportLayer = Effect.fn("layer.export")(function* (
  scene: Scene,
  layer: Layer,
  options: ExportOptions,
) {
  const name = layer.name + ".";

  switch (options.format) {
    case "svg": {
      const { svg: source, missingFonts } = yield* exportSvg(scene, layer);

      return {
        name: name + "svg",
        blob: new Blob([source], { type: "image/svg+xml;charset=utf-8" }),
        missingFonts,
      };
    }

    case "css": {
      yield* prepareShaderAssets(collectVisibleSubtree(scene, layer));
      const css = layerCss(scene, layer);
      const missingFonts: readonly string[] = [];

      return {
        name: name + "css",
        blob: new Blob([css], { type: "text/css;charset=utf-8" }),
        missingFonts,
      };
    }

    case "html": {
      const { html, missingFonts } = yield* exportHtml(scene, layer);

      return {
        name: name + "html",
        blob: new Blob([html], { type: "text/html;charset=utf-8" }),
        missingFonts,
      };
    }

    case "tailwind":
    case "tsx": {
      const { code: component, missingFonts } = yield* exportComponent(
        scene,
        layer,
        options.format === "tsx" ? "inline" : "tailwind",
        { liveShaders: options.liveShaders === true },
      );

      return {
        name: name + "tsx",
        blob: new Blob([component], { type: "text/plain;charset=utf-8" }),
        missingFonts,
      };
    }

    case "pdf": {
      const bounds = exportBounds(layer);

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
        name: name + "pdf",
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
      );

      return {
        name: name + (options.format === "jpeg" ? "jpg" : options.format),
        blob,
        missingFonts,
      };
    }
  }

  return options satisfies never;
});
