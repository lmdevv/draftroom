import type { ExportSize } from "./export-size.ts";
import { exportSvg } from "./export-svg.ts";
import { Effect } from "effect";
import type { Layer } from "@draftroom/core";
import type { CopyOptions } from "./copy-layer.ts";
import type { Scene } from "./geometry.ts";
import { layerCss } from "./layer-css.ts";
import { collectVisibleSubtree, exportHtml } from "./export-html.ts";
import { exportComponent } from "./export-jsx.ts";
import { encodeImage, type ImageFormat } from "./raster.ts";
import { prepareShaderAssets } from "./shader-gl.ts";

export type ExportOptions =
  | { readonly format: ImageFormat; readonly scale: ExportSize }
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
      const source = yield* exportSvg(scene, layer);

      return {
        name: name + "svg",
        blob: new Blob([source], { type: "image/svg+xml;charset=utf-8" }),
      };
    }

    case "css": {
      yield* prepareShaderAssets(collectVisibleSubtree(scene, layer));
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
        { liveShaders: options.liveShaders === true },
      );

      return {
        name: name + "tsx",
        blob: new Blob([component], { type: "text/plain;charset=utf-8" }),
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
