import { figmaJson, figmaMarkup } from "./import-figma.ts";
import { svgMarkup } from "./import-svg.ts";
import type { ExportSize } from "./export-size.ts";
import { Effect, Schema } from "effect";
import { layerClipboardMarker, type Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { layerCss } from "./layer-css.ts";
import { collectVisibleSubtree, renderBranch } from "./export-html.ts";
import { exportJsx } from "./export-jsx.ts";
import { encodeImage } from "./raster.ts";
import { prepareShaderAssets } from "./shader-gl.ts";

class ClipboardFailure extends Schema.TaggedError<
  ClipboardFailure,
  { readonly brand: unique symbol }
>()("ClipboardFailure", {}) {}

/** Share the browser write and its failure channel across text clipboard formats. */
export function writeClipboardText(text: string) {
  return Effect.tryPromise({
    try: () => navigator.clipboard.writeText(text),
    catch: () => new ClipboardFailure(),
  });
}

/** Rich clipboard content selected before placement. */
export type LayerSource = {
  readonly format: "native" | "figma" | "svg" | "html" | "unsupported";
  readonly text: string;
};

export const readClipboardText = Effect.tryPromise({
  try: () => navigator.clipboard.readText(),
  catch: () => new ClipboardFailure(),
});

/** Prefer native branch snapshots or literal markup over a competing HTML rendition. */
export function layerSource(plain: string, html = "", svg = ""): LayerSource {
  if (plain.startsWith(layerClipboardMarker)) return { format: "native", text: plain };

  if (figmaMarkup(html)) return { format: "figma", text: html };

  if (figmaMarkup(plain) || figmaJson(plain)) return { format: "figma", text: plain };

  if (svgMarkup(svg)) return { format: "svg", text: svg };

  if (svgMarkup(plain)) return { format: "svg", text: plain };

  if (/^\s*<(?:!doctype\s+html|[a-z][\w-]*[\s>])/i.test(plain))
    return { format: "html", text: plain };

  return { format: html.trim() === "" ? "unsupported" : "html", text: html };
}

type UnsanitizedClipboard = Pick<Clipboard, "readText"> & {
  readonly read?: (formats?: {
    readonly unsanitized?: readonly string[];
  }) => Promise<ClipboardItems>;
};

/** Menu and placement shortcuts have no ClipboardEvent data. Read only on user activation. */
export const readLayerSource = Effect.fn("layer.readClipboard")(function* () {
  return yield* Effect.tryPromise({
    try: async () => {
      const clipboard: UnsanitizedClipboard = navigator.clipboard;

      if (clipboard.read === undefined) return layerSource(await clipboard.readText());

      let items: ClipboardItems;

      try {
        items = await clipboard.read({ unsanitized: ["text/html"] });
      } catch {
        items = await clipboard.read();
      }

      const [item] = items;

      if (item === undefined) return layerSource("");

      const read = async (type: string) =>
        item.types.includes(type) ? await (await item.getType(type)).text() : "";

      const [plain, html, svg] = await Promise.all([
        read("text/plain"),
        read("text/html"),
        read("image/svg+xml"),
      ]);

      return layerSource(plain, html, svg);
    },
    catch: () => new ClipboardFailure(),
  });
});

/** Target format for copying a selected layer branch to the clipboard. */
export type CopyOptions =
  | { readonly format: "react" | "tailwind"; readonly liveShaders?: boolean }
  | { readonly format: "clone" | "css" }
  | { readonly format: "png"; readonly scale: ExportSize };

/** Copy one measured branch to the clipboard without modifying editor state or undo history. */
export const copyLayer = Effect.fn("layer.copy")(function* (
  scene: Scene,
  node: Layer,
  options: CopyOptions,
) {
  switch (options.format) {
    case "css": {
      yield* prepareShaderAssets(collectVisibleSubtree(scene, node));
      yield* writeClipboardText(layerCss(scene, node));

      return "Copied CSS";
    }

    case "clone": {
      yield* Effect.tryPromise({
        try: () => {
          const tag = document.createElement("x-paper-clone");
          tag.setAttribute("node-id", node.id);

          return navigator.clipboard.writeText(tag.outerHTML);
        },
        catch: () => new ClipboardFailure(),
      });

      return "Copied clone tag";
    }

    case "tailwind":
    case "react": {
      const { selected, props, liveShaders } = yield* renderBranch(scene, node, "tsx", {
        liveShaders: options.liveShaders === true,
      });

      const jsx = exportJsx(
        selected,
        props,
        options.format === "react" ? "inline" : "tailwind",
        undefined,
        options.liveShaders === true ? liveShaders : undefined,
      );

      yield* writeClipboardText(jsx);

      return options.format === "react" ? "Copied React" : "Copied Tailwind";
    }

    case "png": {
      const { blob, missingFonts } = yield* encodeImage(scene, node, "png", options.scale);

      yield* Effect.tryPromise({
        try: () => navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]),
        catch: () => new ClipboardFailure(),
      });

      return missingFonts.length > 0
        ? "Copied PNG (missing fonts: " + missingFonts.join(", ") + ")"
        : "Copied PNG";
    }
  }

  return options satisfies never;
});
