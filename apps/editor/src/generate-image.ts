import { Context, Effect, Equal, Predicate, Schema } from "effect";
import {
  editableRoots,
  ImageFill,
  newLayer,
  type LayerId,
  type Layer,
  type Command,
  type Point,
} from "@draftroom/core";
import { Failure, fitsArtwork } from "./openrouter-protocol.ts";
import { Artwork } from "./artwork.ts";
import { generateSvg } from "./generate-svg.ts";
import { generateGif } from "./generate-gif.ts";
import { importSvg } from "./import-svg.ts";
import { orderedFills, paintPatch } from "./fill-stack.ts";

/** A failed preview leaves document and selection untouched. */
export class ArtworkFailure extends Schema.TaggedError<
  ArtworkFailure,
  { readonly brand: unique symbol }
>()("ArtworkFailure", { reason: Schema.String, code: Schema.optionalKey(Failure.fields.error) }) {}

function failed() {
  return new ArtworkFailure({ reason: "Could not render artwork. Try a smaller size." });
}

function svgSource(xml: string) {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
}

/** Render the same paths as vector mode at the requested intrinsic pixel size. */
const generateImage = Effect.fn("artwork.png")(function* (input: Artwork) {
  const image = yield* Effect.tryPromise({
    try: async () => {
      const source = new Image();
      source.src = svgSource(generateSvg(input));
      await source.decode();

      return source;
    },
    catch: failed,
  });

  const canvas = document.createElement("canvas");
  canvas.width = input.width;
  canvas.height = input.height;
  const context = canvas.getContext("2d");

  if (!context) return yield* failed();

  return yield* Effect.try({
    try: () => {
      context.drawImage(image, 0, 0);

      return canvas.toDataURL("image/png");
    },
    catch: failed,
  });
});

interface Generator {
  /** Supply standalone SVG source or an embedded raster with optional decoded dimensions for the requested format. */
  readonly generate: (input: Artwork) => Effect.Effect<string | ImageFill, ArtworkFailure>;
}

/** Both entrypoints use the offline renderer unless the host provides another generator. */
export const artworkProvider = Context.Reference<Generator>("draftroom/ArtworkProvider", {
  defaultValue: () => ({
    generate: (input) => {
      switch (input.format) {
        case "png":
          return generateImage(input);
        case "gif":
          return Effect.sync(() => generateGif(input));
        case "svg":
          return Effect.sync(() => generateSvg(input));
      }

      return input.format satisfies never;
    },
  }),
});

function fallbackArtworkName(format: Artwork["format"]): string {
  switch (format) {
    case "svg":
      return "Generated vector";
    case "gif":
      return "Animated GIF";
    case "png":
      return "Generated image";
  }

  return format satisfies never;
}

const leadingPromptFiller =
  /^(?:(?:a|an|the|create|generate|draw|make|design|render|(?:image|picture|photo|illustration|vector|icon)\s+of)\s+)+/i;

const maxPromptNameLength = 32;

const maxPromptNameWords = 4;

/** Derive a short, readable sentence-case layer name from an artwork prompt. */
export function nameFromPrompt(prompt: string, format: Artwork["format"]): string {
  const firstLine =
    prompt
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";

  if (firstLine === "") return fallbackArtworkName(format);

  const stripped = firstLine.replace(leadingPromptFiller, "").trim();
  const base = stripped.length > 0 ? stripped : firstLine;

  const words = base
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((word) => word.length > 0);

  if (words.length === 0) return fallbackArtworkName(format);

  const picked: string[] = [];
  let length = 0;

  for (const word of words) {
    if (picked.length >= maxPromptNameWords) break;
    const nextLength = picked.length === 0 ? word.length : length + 1 + word.length;

    if (picked.length > 0 && nextLength > maxPromptNameLength) break;
    picked.push(picked.length === 0 ? word.slice(0, maxPromptNameLength) : word);
    length = Math.min(maxPromptNameLength, nextLength);
  }

  const joined = picked.join(" ");

  return joined.slice(0, 1).toUpperCase() + joined.slice(1);
}

/** A preview holds the exact validated layers that will be committed. */
export type Preview = {
  readonly src: string;
  readonly layers: readonly [Layer, ...Layer[]];
  readonly fill: ImageFill | null;
};

/** Parse provider results before presenting them or preparing an editor command. */
export const prepareArtwork = Effect.fn("artwork.prepare")(function* (
  request: Artwork,
  fresh: () => LayerId,
): Effect.fn.Return<Preview, ArtworkFailure> {
  const input = yield* Schema.decodeEffect(Artwork)(request).pipe(
    Effect.mapError(
      () =>
        new ArtworkFailure({
          reason:
            "Check the prompt and dimensions. GIFs support up to 16 megapixels across all frames.",
        }),
    ),
  );

  const provider = yield* artworkProvider;
  const source = yield* provider.generate(input);
  const { width, height, format } = input;
  const layerName = nameFromPrompt(input.prompt, format);

  if (!Predicate.isString(source)) {
    if (format === "svg" || source.src.startsWith("data:image/gif;") !== (format === "gif"))
      return yield* failed();

    return rasterPreview(source, fresh, layerName);
  }

  if (format === "svg") {
    const { layers } = yield* importSvg(
      source,
      { x: width / 2, y: height / 2 },
      fresh,
      layerName,
    ).pipe(Effect.mapError(({ reason }) => new ArtworkFailure({ reason })));

    if (!fitsArtwork(layers[0].width, layers[0].height)) return yield* failed();

    return { src: svgSource(source), layers, fill: null };
  }

  if (!source.startsWith("data:image/" + format + ";base64,")) return yield* failed();

  const fill = yield* Schema.decodeEffect(ImageFill)({
    kind: "image",
    src: source,
    width,
    height,
    fit: "cover",
  }).pipe(Effect.mapError(failed));

  return rasterPreview(fill, fresh, layerName);
});

function rasterPreview(fill: ImageFill, fresh: () => LayerId, name: string): Preview {
  const { width, height, src } = fill;
  const layer = newLayer(fresh(), "Rectangle", { x: 0, y: 0, width, height });

  return {
    src,
    layers: [
      {
        ...layer,
        fill,
        name,
      },
    ],
    fill,
  };
}

/** A single editable image fill, including its position in a paint stack. */
export type ImageTarget = {
  readonly layer: Layer;
  readonly index: number;
  readonly image: ImageFill;
};

function imagePlaces(layer: Layer, { src }: ImageFill) {
  return orderedFills(layer).flatMap(({ fill, fillEnabled }, index) =>
    !Predicate.isString(fill) && fill.kind === "image" && fill.src === src
      ? [{ index, image: fill, fillEnabled }]
      : [],
  );
}

/**
 * Find the image that a request was made for, as it is now. Returns undefined when it was replaced,
 * locked, hidden or deleted meanwhile, because the result must then not take its place.
 */
export function unchangedImage(
  layers: readonly Layer[],
  { layer: before, index, image }: ImageTarget,
): ImageTarget | undefined {
  const [layer] = editableRoots(layers, new Set([before.id]));

  if (layer === undefined) return undefined;
  const [was, ...copiesBefore] = imagePlaces(before, image);
  const [now, ...copies] = imagePlaces(layer, image);

  if (now === undefined) return undefined;

  // Fills around the image may change, unless a copy makes it unclear which one was meant.
  if (copiesBefore.length === 0 && copies.length === 0)
    return was?.fillEnabled === now.fillEnabled
      ? { layer, index: now.index, image: now.image }
      : undefined;

  const { fill, fillEnabled, fillStack } = layer;

  return Equal.equals(
    { fill, fillEnabled, fillStack },
    { fill: before.fill, fillEnabled: before.fillEnabled, fillStack: before.fillStack },
  )
    ? { layer, index, image }
    : undefined;
}

/** Tell a user or an agent why paid artwork is not where they asked for it. */
export const displacedReason =
  "The original layer changed or was removed meanwhile, so the artwork was added as a new layer.";

type ArtworkEdit = { readonly command: Command; readonly changed: readonly LayerId[] };

/** Insert the complete branch or replace just the selected image paint, preserving geometry and fit. */
export function placeArtwork(
  preview: Preview,
  origin: Point,
  parent: LayerId | null,
  target?: ImageTarget,
): ArtworkEdit {
  if (target && preview.fill) {
    const { layer, index, image } = target;

    const patch = paintPatch(layer, index, {
      fill: { ...preview.fill, fit: image.fit },
      fillEnabled: true,
    });

    return {
      command: { kind: "change", edits: new Map([[layer.id, patch]]) },
      changed: [layer.id],
    };
  }

  const [root, ...children] = preview.layers;
  const layers = [{ ...root, ...origin, parent }, ...children];

  return { command: { kind: "add", layers }, changed: layers.map((layer) => layer.id) };
}
