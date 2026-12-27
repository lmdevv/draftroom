import { Effect, Option, Predicate, Schema } from "effect";
import { hasStack, type ImageFill, type Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { imageBox } from "./image-fill.ts";
import { screenshot } from "./raster.ts";

/** Typed failure for capturing selected canvas artwork as a provider reference image. */
export class ReferenceCaptureFailure extends Schema.TaggedError<
  ReferenceCaptureFailure,
  { readonly brand: unique symbol }
>()("ReferenceCaptureFailure", {
  reason: Schema.String,
}) {}

const maxReferenceTextItems = 12;

const maxReferenceTextChars = 1500;

const defaultMaxReferenceEdge = 1536;

/** Collect visible text strings from selected layers and their descendants. */
export function collectReferenceText(scene: Scene, selection: readonly Layer[]): readonly string[] {
  const texts: string[] = [];
  const visited = new Set<string>();
  let totalChars = 0;

  function visit(layer: Layer) {
    if (visited.has(layer.id) || layer.hidden || texts.length >= maxReferenceTextItems) return;
    visited.add(layer.id);

    if (layer.kind === "Text") {
      const trimmed = layer.text.trim();

      if (trimmed.length > 0 && totalChars < maxReferenceTextChars) {
        const remaining = maxReferenceTextChars - totalChars;
        const snippet = trimmed.length > remaining ? trimmed.slice(0, remaining) : trimmed;
        texts.push(snippet);
        totalChars += snippet.length;
      }
    }

    const children = scene.children.get(layer.id);

    if (children !== undefined) {
      for (const child of children) visit(child);
    }
  }

  for (const layer of selection) visit(layer);

  return texts;
}

/** Combine the user prompt with extracted text from selected layers as explicit reference text. */
export function buildPromptWithReferenceText(
  prompt: string,
  referenceTexts: readonly string[],
): string {
  const trimmed = prompt.trim();

  if (referenceTexts.length === 0) return trimmed;
  const block = referenceTexts.map((text) => "- " + text).join("\n");

  return trimmed + "\n\nReference text from selected layers:\n" + block;
}

function drawImageFillToPng(
  fill: ImageFill,
  width: number,
  height: number,
  minEdge: number,
  maxEdge: number,
): Effect.Effect<string, ReferenceCaptureFailure> {
  return Effect.tryPromise({
    try: async () => {
      const img = new Image();
      img.src = fill.src;
      await img.decode();

      let targetW = Math.max(1, Math.round(width));
      let targetH = Math.max(1, Math.round(height));
      const shortest = Math.min(targetW, targetH);

      if (minEdge > 0 && shortest < minEdge) {
        const up = minEdge / shortest;
        targetW = Math.round(targetW * up);
        targetH = Math.round(targetH * up);
      }

      const longest = Math.max(targetW, targetH);

      if (longest > maxEdge) {
        const down = maxEdge / longest;
        targetW = Math.max(1, Math.round(targetW * down));
        targetH = Math.max(1, Math.round(targetH * down));
      }

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");

      if (ctx === null) throw new Error("No 2D context");

      ctx.imageSmoothingQuality = "high";

      if (fill.crop !== undefined) {
        const box = imageBox(fill, { width: targetW, height: targetH });
        ctx.drawImage(img, box.x, box.y, box.width, box.height);
      } else {
        ctx.drawImage(img, 0, 0, targetW, targetH);
      }

      const dataUrl = canvas.toDataURL("image/png");
      canvas.width = 0;
      canvas.height = 0;

      if (!dataUrl.startsWith("data:image/png;base64,")) {
        throw new Error("PNG encoding unavailable");
      }

      return dataUrl;
    },
    catch: () =>
      new ReferenceCaptureFailure({
        reason: "Could not prepare the selected image for the model.",
      }),
  });
}

/**
 * Prepare a selected `ImageFill` for `recraft/remove-background`, enforcing Recraft's
 * 256px minimum shorter edge and capping the longest edge at 2048px.
 */
export function captureImageForBackgroundRemoval(
  fill: ImageFill,
): Effect.Effect<string, ReferenceCaptureFailure> {
  return drawImageFillToPng(fill, fill.width, fill.height, 256, 2048);
}

/** Capture one selected canvas layer (raster, frame, vector, or text artwork) as a PNG data URL. */
const captureLayerReference = Effect.fn("ai.captureLayerReference")(function* (
  scene: Scene,
  layer: Layer,
  options?: { readonly minEdge?: number; readonly maxEdge?: number },
): Effect.fn.Return<string, ReferenceCaptureFailure> {
  const minEdge = options?.minEdge ?? 256;
  const maxEdge = options?.maxEdge ?? defaultMaxReferenceEdge;
  const hasChildren = (scene.children.get(layer.id)?.length ?? 0) > 0;

  if (
    !hasChildren &&
    !hasStack(layer) &&
    !Predicate.isString(layer.fill) &&
    layer.fill.kind === "image" &&
    layer.rotation === 0 &&
    (layer.filters === undefined || layer.filters.length === 0)
  ) {
    return yield* drawImageFillToPng(
      layer.fill,
      layer.fill.width,
      layer.fill.height,
      minEdge,
      maxEdge,
    );
  }

  const bounds = exportBounds(layer);
  const w = Math.max(1, bounds.width);
  const h = Math.max(1, bounds.height);
  const shortest = Math.min(w, h);
  const longest = Math.max(w, h);
  let scale = 1;

  if (minEdge > 0 && shortest < minEdge) scale = minEdge / shortest;

  if (longest * scale > maxEdge) scale = maxEdge / longest;
  scale = Math.max(0.1, Math.min(4, scale));

  const shot = yield* screenshot(scene, layer, scale).pipe(
    Effect.mapError(
      () =>
        new ReferenceCaptureFailure({
          reason: "Could not render the selected artwork as a reference image.",
        }),
    ),
  );

  return "data:image/png;base64," + shot.png;
});

/**
 * Capture up to `maxImages` visual references and extracted text from the current selection.
 * Never throws when a non-renderable layer is selected; skips layers that cannot be captured.
 */
export const captureSelectionReferences = Effect.fn("ai.captureSelectionReferences")(function* (
  scene: Scene,
  selection: readonly Layer[],
  options?: { readonly maxImages?: number; readonly minEdge?: number },
): Effect.fn.Return<{
  readonly imageDataUrls: readonly string[];
  readonly referenceTexts: readonly string[];
}> {
  const visible = selection.filter((layer) => !layer.hidden);
  const referenceTexts = collectReferenceText(scene, visible);
  const maxImages = options?.maxImages ?? 4;
  const imageDataUrls: string[] = [];

  for (const layer of visible) {
    if (imageDataUrls.length >= maxImages) break;

    const captured = yield* captureLayerReference(scene, layer, {
      ...(options?.minEdge !== undefined && { minEdge: options.minEdge }),
    }).pipe(Effect.option);

    if (Option.isSome(captured)) {
      imageDataUrls.push(captured.value);
    }
  }

  return { imageDataUrls, referenceTexts };
});
