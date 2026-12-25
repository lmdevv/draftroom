import type { ExportSize } from "./export-size.ts";
import { exportSvg } from "./export-svg.ts";
import { Effect, Result } from "effect";
import { Base64 } from "effect/encoding";
import type { Layer } from "@draftroom/core";
import type { CopyOptions } from "./copy-layer.ts";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { layerCss } from "./layer-css.ts";
import { exportHtml } from "./export-html.ts";
import { exportComponent } from "./export-jsx.ts";
import { encodePdf, PdfFailure } from "./pdf.ts";
import {
  buildPrintablePage,
  pdfQualityPresets,
  printVectorPdfPages,
  type PdfQualityValue,
} from "./pdf-vector.ts";
import { encodeImage, screenshot, type ImageFormat } from "./raster.ts";

const emptyWarnings: readonly string[] = [];

export type ExportOptions =
  | { readonly format: ImageFormat; readonly scale: ExportSize }
  | { readonly format: "pdf"; readonly quality: PdfQualityValue }
  | { readonly format: "tsx" | "tailwind" }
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
      const source = yield* exportSvg(scene, layer);

      return {
        name: name + "svg",
        blob: new Blob([source], { type: "image/svg+xml;charset=utf-8" }),
      };
    }

    case "css": {
      const css = layerCss(scene, layer);

      return { name: name + "css", blob: new Blob([css], { type: "text/css;charset=utf-8" }) };
    }

    case "html": {
      const html = yield* exportHtml(scene, layer);

      return { name: name + "html", blob: new Blob([html], { type: "text/html;charset=utf-8" }) };
    }

    case "tailwind":
    case "tsx": {
      const component = yield* exportComponent(
        scene,
        layer,
        options.format === "tsx" ? "inline" : "tailwind",
      );

      return {
        name: name + "tsx",
        blob: new Blob([component], { type: "text/plain;charset=utf-8" }),
      };
    }

    case "pdf": {
      const bounds = exportBounds(layer);

      const printed = yield* buildPrintablePage(scene, layer, options.quality).pipe(
        Effect.flatMap(({ page, warnings }) =>
          printVectorPdfPages([page]).pipe(Effect.map((base64) => ({ base64, warnings }))),
        ),
        Effect.catchTags({
          PrintHostUnavailable: () =>
            screenshot(scene, layer, pdfQualityPresets[options.quality].fallbackScale).pipe(
              Effect.flatMap(({ png }) =>
                encodePdf([
                  {
                    width: Math.max(1, bounds.width),
                    height: Math.max(1, bounds.height),
                    png,
                  },
                ]),
              ),
              Effect.map((base64) => ({ base64, warnings: emptyWarnings })),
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
      };
    }

    case "avif":
    case "jpeg":
    case "png":
    case "webp": {
      const blob = yield* encodeImage(scene, layer, options.format, options.scale);

      return { name: name + (options.format === "jpeg" ? "jpg" : options.format), blob };
    }
  }

  return options satisfies never;
});
