import { Effect, Predicate, Schema } from "effect";
import { orderedFills } from "./fill-css.ts";
import type { ImageFill, Layer, LayerId } from "./model.ts";
import type { DesignFile, PageId } from "./pages.ts";

/** Supported raster MIME types stored on embedded `ImageFill` paints. */
export type FillImageMimeType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

/** Returned when `get_fill_image` targets a layer that does not exist in the document. */
export class FillImageLayerNotFound extends Schema.TaggedError<
  FillImageLayerNotFound,
  { readonly brand: unique symbol }
>()("FillImageLayerNotFound", {
  nodeId: Schema.String,
}) {}

/** Returned when `get_fill_image` targets a layer (or fill index) without an image fill. */
export class NoImageFill extends Schema.TaggedError<
  NoImageFill,
  { readonly brand: unique symbol }
>()("NoImageFill", {
  nodeId: Schema.String,
  reason: Schema.String,
}) {}

/** Full-resolution image fill metadata and raw base64 payload extracted from a layer. */
export type ExtractedFillImage = {
  readonly data: Schema.JsonObject;
  readonly attachment: {
    readonly mimeType: FillImageMimeType;
    readonly data: string;
  };
};

function isImageFill(fill: Layer["fill"]): fill is ImageFill {
  return !Predicate.isString(fill) && fill.kind === "image";
}

function parseRasterDataUrl(
  src: string,
): { readonly mimeType: FillImageMimeType; readonly data: string } | undefined {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);

  if (match === null) return undefined;
  const mime = match[1];
  const payload = match[2];

  if (
    payload === undefined ||
    payload.length === 0 ||
    (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp" && mime !== "image/gif")
  )
    return undefined;

  return { mimeType: mime, data: payload };
}

/**
 * Extract the original full-resolution embedded image fill from a layer across any page.
 * When `fillIndex` is omitted, selects the frontmost enabled image fill (or first image fill if all are disabled).
 */
export const extractFillImage = Effect.fn("mcp.extractFillImage")(function* (
  design: DesignFile,
  nodeId: LayerId,
  fillIndex?: number,
): Effect.fn.Return<ExtractedFillImage, FillImageLayerNotFound | NoImageFill> {
  let found: { readonly pageId: PageId; readonly layer: Layer } | undefined;

  for (const page of design.pages) {
    const layer = page.layers.find((item) => item.id === nodeId);

    if (layer !== undefined) {
      found = { pageId: page.id, layer };
      break;
    }
  }

  if (found === undefined) {
    return yield* new FillImageLayerNotFound({ nodeId });
  }

  const rows = orderedFills(found.layer);
  let selectedIndex = -1;
  let selectedFill: ImageFill | undefined;
  let enabled = false;

  if (fillIndex !== undefined) {
    const row = rows[fillIndex];

    if (row === undefined) {
      return yield* new NoImageFill({
        nodeId,
        reason: "Fill index " + String(fillIndex) + " is out of range for this layer.",
      });
    }

    if (!isImageFill(row.fill)) {
      return yield* new NoImageFill({
        nodeId,
        reason: "Fill at index " + String(fillIndex) + " is not an image fill.",
      });
    }

    selectedIndex = fillIndex;
    selectedFill = row.fill;
    enabled = row.fillEnabled;
  } else {
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];

      if (row !== undefined && row.fillEnabled && isImageFill(row.fill)) {
        selectedIndex = i;
        selectedFill = row.fill;
        enabled = true;
        break;
      }
    }

    if (selectedFill === undefined) {
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];

        if (row !== undefined && isImageFill(row.fill)) {
          selectedIndex = i;
          selectedFill = row.fill;
          enabled = row.fillEnabled;
          break;
        }
      }
    }
  }

  if (selectedFill === undefined) {
    return yield* new NoImageFill({
      nodeId,
      reason: "Layer does not have an image fill.",
    });
  }

  const parsed = parseRasterDataUrl(selectedFill.src);

  if (parsed === undefined) {
    return yield* new NoImageFill({
      nodeId,
      reason: "Image fill data could not be decoded.",
    });
  }

  const padding = parsed.data.endsWith("==") ? 2 : parsed.data.endsWith("=") ? 1 : 0;
  const byteLength = Math.floor((parsed.data.length * 3) / 4) - padding;

  return {
    data: {
      nodeId,
      pageId: found.pageId,
      fillIndex: selectedIndex,
      enabled,
      mimeType: parsed.mimeType,
      width: selectedFill.width,
      height: selectedFill.height,
      fit: selectedFill.fit,
      byteLength,
      ...(selectedFill.crop !== undefined && { crop: selectedFill.crop }),
    },
    attachment: parsed,
  };
});
