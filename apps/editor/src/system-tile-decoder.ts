import { Effect } from "effect";
import { heicFailure, type HeicFailure } from "./heic-failure.ts";
import type { HevcConfig, HevcImage } from "./heif-container.ts";
import type { RgbaImage, TileDecoder } from "./hevc-image.ts";

/** Spacing between tile timestamps. Tiles have no time, so this only carries the tile index. */
const tileIntervalUs = 40_000;

type TileRun = { readonly config: HevcConfig; readonly first: number; count: number };

/** Group neighboring tiles that share a config, so one decoder can take them together. */
function groupRuns(image: HevcImage): readonly TileRun[] {
  const runs: TileRun[] = [];

  for (const [index, tile] of image.tiles.entries()) {
    const run = runs.at(-1);

    if (run?.config === tile.config) run.count += 1;
    else runs.push({ config: tile.config, first: index, count: 1 });
  }

  return runs;
}

/** Hand all tiles of a run to the decoder. Returns false when it refuses the config or a tile. */
function queueTiles(
  decoder: VideoDecoder,
  image: HevcImage,
  run: TileRun,
  config: VideoDecoderConfig,
): boolean {
  try {
    decoder.configure(config);

    for (const [offset, tile] of image.tiles.slice(run.first, run.first + run.count).entries()) {
      decoder.decode(
        new EncodedVideoChunk({
          type: "key",
          timestamp: (run.first + offset) * tileIntervalUs,
          // A copy, because the DOM types refuse a view that might be over shared memory.
          data: tile.data.slice(),
        }),
      );
    }

    return true;
  } catch {
    return false;
  }
}

/** Read a frame's pixels and always close it, because open frames stall the system decoder. */
function takeFrame(
  frame: VideoFrame,
  readFrame: (frame: VideoFrame) => RgbaImage | undefined,
): RgbaImage | undefined {
  try {
    return readFrame(frame);
  } catch {
    return undefined;
  } finally {
    frame.close();
  }
}

function decodeRun(
  image: HevcImage,
  run: TileRun,
  config: VideoDecoderConfig,
  readFrame: (frame: VideoFrame) => RgbaImage | undefined,
  onTile: (index: number, tile: RgbaImage) => void,
): Effect.Effect<void, HeicFailure> {
  return Effect.callback<void, HeicFailure>((resume) => {
    let settled = false;

    const finish = (outcome: Effect.Effect<void, HeicFailure>) => {
      if (settled) return;
      settled = true;

      if (decoder.state !== "closed") decoder.close();
      resume(outcome);
    };

    const failDamaged = () => finish(Effect.fail(heicFailure("DamagedFile")));

    const decoder = new VideoDecoder({
      output: (frame) => {
        const index = Math.round(frame.timestamp / tileIntervalUs);
        const tile = takeFrame(frame, readFrame);

        if (settled) return;

        if (tile === undefined) failDamaged();
        else onTile(index, tile);
      },
      error: (error) =>
        finish(
          Effect.fail(
            heicFailure(
              error.name === "NotSupportedError" ? "SystemDecoderMissing" : "DamagedFile",
            ),
          ),
        ),
    });

    if (!queueTiles(decoder, image, run, config)) failDamaged();

    // The error callback says why a flush was refused, so let it report first.
    const failLater = () => setTimeout(failDamaged, 0);

    decoder.flush().then(() => finish(Effect.void), failLater);

    // Runs on timeout or interruption. Closing also discards queued tiles.
    return Effect.sync(() => {
      settled = true;

      if (decoder.state !== "closed") decoder.close();
    });
  });
}

/** Decode HEVC tiles with the decoder the browser gets from the operating system. */
export const decodeTilesWithSystem: TileDecoder = Effect.fn("heic.decodeTilesWithSystem")(
  function* (image, onTile) {
    if (!("VideoDecoder" in globalThis) || !("OffscreenCanvas" in globalThis))
      return yield* heicFailure("SystemDecoderMissing");

    const { tileWidth: width, tileHeight: height } = image;

    const context = new OffscreenCanvas(width, height).getContext("2d", {
      willReadFrequently: true,
    });

    if (context === null) return yield* heicFailure("SystemDecoderMissing");

    const readFrame = (frame: VideoFrame): RgbaImage | undefined => {
      const visible = frame.visibleRect;

      if (visible === null || visible.width < width || visible.height < height) return undefined;

      // Encoders pad frames to whole coding blocks. The declared size is the top-left part.
      context.drawImage(frame, 0, 0, visible.width, visible.height);

      return { width, height, rgba: context.getImageData(0, 0, width, height).data };
    };

    const decodeNext = Effect.fnUntraced(function* (run: TileRun) {
      const config: VideoDecoderConfig = {
        codec: run.config.codec,
        description: run.config.description.slice(),
        codedWidth: width,
        codedHeight: height,
        optimizeForLatency: true,
      };

      const support = yield* Effect.tryPromise({
        try: () => VideoDecoder.isConfigSupported(config),
        catch: () => heicFailure("SystemDecoderMissing"),
      });

      if (support.supported !== true) return yield* heicFailure("SystemDecoderMissing");

      return yield* decodeRun(image, run, config, readFrame, onTile);
    });

    // One run at a time, because the runs share one canvas and system decoders are scarce.
    return yield* Effect.forEach(groupRuns(image), decodeNext, { discard: true });
  },
);
