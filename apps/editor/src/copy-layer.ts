import { Effect, Schema } from "effect";
import type { Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { renderBranch } from "./export-html.ts";
import { exportJsx } from "./export-jsx.ts";
import { encodeImage } from "./raster.ts";

class ClipboardFailure extends Schema.TaggedError<
  ClipboardFailure,
  { readonly brand: unique symbol }
>()("ClipboardFailure", {}) {}

/** Copy an sRGB value on the original user activation. */
export function copyHex(hex: string) {
  return Effect.tryPromise({
    try: () => navigator.clipboard.writeText(hex),
    catch: () => new ClipboardFailure(),
  });
}

/** Target format for copying a selected layer branch to the clipboard. */
export type CopyOptions =
  | { readonly format: "react" | "tailwind" | "clone" }
  | { readonly format: "png"; readonly scale: 1 | 2 | 3 };

/** Copy one measured branch to the clipboard without modifying editor state or undo history. */
export const copyLayer = Effect.fn("layer.copy")(function* (
  scene: Scene,
  node: Layer,
  options: CopyOptions,
) {
  switch (options.format) {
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
      const { selected, props } = yield* renderBranch(scene, node, "tsx");
      const jsx = exportJsx(selected, props, options.format === "react" ? "inline" : "tailwind");

      yield* Effect.tryPromise({
        try: () => navigator.clipboard.writeText(jsx),
        catch: () => new ClipboardFailure(),
      });

      return options.format === "react" ? "Copied React" : "Copied Tailwind";
    }

    case "png": {
      const blob = yield* encodeImage(scene, node, "png", options.scale);

      yield* Effect.tryPromise({
        try: () => navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]),
        catch: () => new ClipboardFailure(),
      });

      return "Copied PNG";
    }
  }

  return options satisfies never;
});
