import { Effect } from "effect";
import { newLayer, type ImageFill, type Layer, type LayerId, type Sheet } from "@draftroom/core";
import { ArtworkFailure } from "./generate-image.ts";
import { indexScene } from "./geometry.ts";
import { relativePose } from "./hierarchy.ts";
import { screenshot } from "./raster.ts";
import { selectionBounds } from "./viewport.ts";

function failed() {
  return new ArtworkFailure({
    reason: "Could not render this selection. Try a smaller reference.",
  });
}

/** Flatten only selected branches, preserving their spacing. Never send the surrounding page. */
export const selectionReference = Effect.fn("artwork.selection")(function* (
  sheet: Sheet,
  stage: HTMLElement | undefined,
  roots: readonly Layer[],
  fresh: () => LayerId,
) {
  if (roots.length === 0) return undefined;
  const scene = indexScene(sheet, stage);
  const ids = new Set(roots.map((layer) => layer.id));
  const bounds = selectionBounds(scene, ids);

  if (!bounds) return yield* failed();

  const scale = Math.min(
    1536 / Math.max(bounds.width, bounds.height),
    Math.max(1, 256 / Math.min(bounds.width, bounds.height)),
  );

  const width = Math.max(bounds.width, 256 / scale);
  const height = Math.max(bounds.height, 256 / scale);

  const frame = {
    ...newLayer(fresh(), "Frame", { x: 0, y: 0, width, height }),
    fillEnabled: false,
  };

  const delta = {
    x: (width - bounds.width) / 2 - bounds.x,
    y: (height - bounds.height) / 2 - bounds.y,
  };

  const layers: Layer[] = [frame];
  const visible = new Set<LayerId>();
  const text: string[] = [];

  for (const node of sheet.layers) {
    const layer = scene.byId.get(node.id) ?? node;

    if (layer.hidden) continue;

    if (ids.has(layer.id))
      layers.push({ ...layer, ...relativePose(scene, layer, null, delta), parent: frame.id });
    else if (layer.parent !== null && visible.has(layer.parent)) layers.push(layer);
    else continue;
    visible.add(layer.id);

    if (layer.kind === "Text") text.push(layer.text);
  }

  const snapshot = yield* screenshot(indexScene({ ...sheet, layers }), frame, scale).pipe(
    Effect.mapError(failed),
  );

  return { url: "data:image/png;base64," + snapshot.png, text: text.join("\n") };
});

/** Background removal uses the entire image so the existing crop and fit remain valid. */
export const originalReference = Effect.fn("artwork.original")(function* (fill: ImageFill) {
  return yield* Effect.tryPromise({
    try: async () => {
      const image = new Image();
      image.src = fill.src;
      await image.decode();
      const scale = Math.max(1, 256 / Math.min(image.naturalWidth, image.naturalHeight));
      const width = Math.ceil(image.naturalWidth * scale);
      const height = Math.ceil(image.naturalHeight * scale);

      if (width * height > 16777216 || width > 16384 || height > 16384) throw failed();
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");

      if (!context) throw failed();
      context.drawImage(image, 0, 0, width, height);

      return canvas.toDataURL("image/png");
    },
    catch: failed,
  });
});
