import { Base64 } from "effect/encoding";
import { Context, Effect, Result, Schema } from "effect";
import {
  ImageFill,
  newLayer,
  type LayerId,
  type Layer,
  type Command,
  type Point,
} from "@draftroom/core";
import { generateLiveAiArtwork } from "./ai-client.ts";
import { verifyProviderImageBytes } from "./ai-models.ts";
import { Artwork } from "./artwork.ts";
import { generateSvg } from "./generate-svg.ts";
import { generateGif } from "./generate-gif.ts";
import { importSvg } from "./import-svg.ts";
import { paintPatch } from "./fill-stack.ts";

/** A failed preview leaves document and selection untouched. */
export class ArtworkFailure extends Schema.TaggedError<
  ArtworkFailure,
  { readonly brand: unique symbol }
>()("ArtworkFailure", { reason: Schema.String }) {}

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
  /** Supply standalone SVG source or an embedded raster URL for the requested format. */
  readonly generate: (input: Artwork) => Effect.Effect<string, ArtworkFailure>;
}

const generateLive = Effect.fn("artwork.live")(function* (
  input: Artwork & { readonly model: string },
) {
  let outputFormat: "svg" | "gif" | undefined;

  if (input.format === "svg") outputFormat = "svg";
  else if (input.format === "gif") outputFormat = "gif";

  const result = yield* generateLiveAiArtwork({
    model: input.model,
    prompt: input.prompt,
    ...(input.aspectRatio !== undefined && { aspectRatio: input.aspectRatio }),
    ...(outputFormat !== undefined && { outputFormat }),
    ...(input.format === "gif" && {
      frameCount: input.frames,
      frameDurationMs: input.delay,
    }),
    seed: input.seed,
  }).pipe(Effect.mapError((error) => new ArtworkFailure({ reason: error.message })));

  return result.kind === "svg" ? result.svg : result.dataUrl;
});

/** Both entrypoints use the offline renderer unless a live model is requested or overridden. */
export const artworkProvider = Context.Reference<Generator>("draftroom/ArtworkProvider", {
  defaultValue: () => ({
    generate: (input) => {
      if (input.model !== undefined) {
        return generateLive({ ...input, model: input.model });
      }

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

  if (format === "svg") {
    const { layers } = yield* importSvg(
      source,
      { x: width / 2, y: height / 2 },
      fresh,
      "Generated vector",
    ).pipe(Effect.mapError(({ reason }) => new ArtworkFailure({ reason })));

    return { src: svgSource(source), layers, fill: null };
  }

  let naturalWidth = width;
  let naturalHeight = height;

  if (input.model !== undefined) {
    if (!Schema.is(ImageFill.fields.src)(source)) return yield* failed();

    if (format === "gif" && !source.startsWith("data:image/gif;base64,")) return yield* failed();

    const comma = source.indexOf(",");
    const decoded = Base64.decode(source.slice(comma + 1));

    if (Result.isFailure(decoded)) return yield* failed();

    const verified = verifyProviderImageBytes(decoded.success, format === "gif" ? "gif" : "raster");

    if (verified === undefined || verified.kind !== "raster") return yield* failed();
    naturalWidth = verified.width;
    naturalHeight = verified.height;
  } else if (!source.startsWith("data:image/" + format + ";base64,")) {
    return yield* failed();
  }

  const fill = yield* Schema.decodeEffect(ImageFill)({
    kind: "image",
    src: source,
    width: naturalWidth,
    height: naturalHeight,
    fit: "cover",
  }).pipe(Effect.mapError(failed));

  const layer = newLayer(fresh(), "Rectangle", {
    x: 0,
    y: 0,
    width: naturalWidth,
    height: naturalHeight,
  });

  return {
    src: source,
    layers: [{ ...layer, fill, name: format === "gif" ? "Animated GIF" : "Generated image" }],
    fill,
  };
});

/** A single editable image fill, including its position in a paint stack. */
export type ImageTarget = {
  readonly layer: Layer;
  readonly index: number;
  readonly image: ImageFill;
};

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
