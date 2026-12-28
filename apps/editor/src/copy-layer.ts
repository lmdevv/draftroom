import { figmaJson, figmaMarkup } from "./import-figma.ts";
import { svgMarkup } from "./import-svg.ts";
import type { ExportSize } from "./export-size.ts";
import { Effect, Schema } from "effect";
import {
  layerClipboardMarker,
  webSnapshotClipboardMarker,
  type ComponentId,
  type Layer,
} from "@draftroom/core";
import { formatCopiedCode } from "./code-export.ts";
import type { Scene } from "./geometry.ts";
import { isJsxComponentSource } from "./import-jsx.ts";
import { layerCss } from "./layer-css.ts";
import {
  collectVisibleSubtree,
  linkedSizeWarnings,
  type LinkedComponentTarget,
} from "./export-html.ts";
import { exportSvg } from "./export-svg.ts";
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
  readonly format: "native" | "figma" | "snapshot" | "svg" | "html" | "unsupported";
  readonly text: string;
};

export const readClipboardText = Effect.tryPromise({
  try: () => navigator.clipboard.readText(),
  catch: () => new ClipboardFailure(),
});

/** Prefer native branch snapshots or literal markup over a competing HTML rendition. */
export function layerSource(plain: string, html = "", svg = ""): LayerSource {
  if (plain.startsWith(layerClipboardMarker)) return { format: "native", text: plain };

  if (plain.startsWith(webSnapshotClipboardMarker)) return { format: "snapshot", text: plain };

  if (figmaMarkup(html)) return { format: "figma", text: html };

  if (figmaMarkup(plain) || figmaJson(plain)) return { format: "figma", text: plain };

  if (svgMarkup(svg)) return { format: "svg", text: svg };

  if (svgMarkup(plain)) return { format: "svg", text: plain };

  if (isJsxComponentSource(plain)) return { format: "html", text: plain };

  if (/^\s*<(?:!doctype\s+html|[a-z][\w-]*[\s>])/i.test(plain))
    return { format: "html", text: plain };

  return { format: html.trim() === "" ? "unsupported" : "html", text: html };
}

type UnsanitizedClipboard = Pick<Clipboard, "readText"> & {
  readonly read?: (formats?: {
    readonly unsanitized?: readonly string[];
  }) => Promise<ClipboardItems>;
};

/** What a paste event carries, for commands that have no event of their own. */
export type Paste = {
  readonly plain: string;
  readonly source: LayerSource;
  readonly files: readonly File[];
};

function textPaste(plain: string): Paste {
  return { plain, source: layerSource(plain), files: [] };
}

/** Menu and placement shortcuts have no ClipboardEvent data. Read only on user activation. */
export const readPaste = Effect.fn("layer.readClipboard")(function* () {
  return yield* Effect.tryPromise({
    try: async () => {
      const clipboard: UnsanitizedClipboard = navigator.clipboard;

      if (clipboard.read === undefined) return textPaste(await clipboard.readText());

      let items: ClipboardItems;

      try {
        items = await clipboard.read({ unsanitized: ["text/html"] });
      } catch {
        items = await clipboard.read();
      }

      const [item] = items;

      if (item === undefined) return textPaste("");

      const read = async (type: string) =>
        item.types.includes(type) ? await (await item.getType(type)).text() : "";

      const image = item.types.find((type) => /^image\/(?!svg)/.test(type));

      const [plain, html, svg, file] = await Promise.all([
        read("text/plain"),
        read("text/html"),
        read("image/svg+xml"),
        image === undefined ? undefined : item.getType(image),
      ]);

      return {
        plain,
        source: layerSource(plain, html, svg),
        files:
          file === undefined
            ? []
            : [new File([file], "image." + file.type.slice(6), { type: file.type })],
      };
    },
    catch: () => new ClipboardFailure(),
  });
});

/** Target format for copying a selected layer branch to the clipboard. */
export type CopyOptions =
  | { readonly format: "react" | "tailwind"; readonly liveShaders?: boolean }
  | { readonly format: "clone" | "css" | "svg" }
  | { readonly format: "png"; readonly scale: ExportSize };

/** Optional document metadata supplied when copying idiomatic React/Tailwind code. */
export type CopyCodeContext = {
  readonly link?: string;
  readonly linkedComponents?: ReadonlyMap<ComponentId, LinkedComponentTarget>;
};

/** Copy one measured branch to the clipboard without modifying editor state or undo history. */
export const copyLayer = Effect.fn("layer.copy")(function* (
  scene: Scene,
  node: Layer,
  options: CopyOptions,
  context?: CopyCodeContext,
) {
  switch (options.format) {
    case "css": {
      yield* prepareShaderAssets(collectVisibleSubtree(scene, node));
      yield* writeClipboardText(layerCss(scene, node));

      return "Copied CSS";
    }

    case "svg": {
      const { svg, missingFonts, obstacle } = yield* exportSvg(scene, node);
      yield* writeClipboardText(svg);

      return [
        missingFonts.length > 0
          ? "Copied SVG (missing fonts: " + missingFonts.join(", ") + ")"
          : "Copied SVG",
        ...(obstacle === undefined
          ? []
          : ["Draftroom cannot paste it back because of its " + obstacle]),
      ].join(" · ");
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
      if (options.liveShaders !== true) {
        yield* prepareShaderAssets(collectVisibleSubtree(scene, node));
      }

      const { code } = formatCopiedCode(
        scene,
        node,
        options.format === "react" ? "inline" : "tailwind",
        {
          liveShaders: options.liveShaders === true,
          ...(context?.link !== undefined && { link: context.link }),
          ...(context?.linkedComponents !== undefined && {
            linkedComponents: context.linkedComponents,
          }),
        },
      );

      yield* writeClipboardText(code);

      return [
        options.format === "react" ? "Copied React" : "Copied Tailwind",
        ...linkedSizeWarnings(scene, node, context?.linkedComponents),
      ].join(" · ");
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
