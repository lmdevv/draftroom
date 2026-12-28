import { Effect, Predicate, Schema } from "effect";
import {
  isFillEnabled,
  isShaderFill,
  shaderDefinition,
  type Layer,
  type ShaderFill,
} from "@draftroom/core";
import { collectVisibleSubtree, renderBranch, standalone } from "./export-html.ts";
import { imageDimensions, type ExportSize } from "./export-size.ts";
import type { Scene } from "./geometry.ts";
import {
  hasMovingGif,
  layerWithGifTime,
  prepareAnimatedGifs,
  type GifTimeline,
} from "./gif-frames.ts";
import { exportBounds } from "./hierarchy.ts";
import { createMp4Muxer, type Mp4VideoCodec } from "./mp4-muxer.ts";
import { createWebmMuxer, type WebmVideoCodec } from "./webm-muxer.ts";
import { surfaceSvg } from "./raster.ts";
import { prepareShaderAssets } from "./shader-gl.ts";
import { shaderMinLivePixelRatio } from "./shader-render.ts";

/** Granular typed error modes for deterministic MP4 video export. */
export class VideoExportFailure extends Schema.TaggedError<
  VideoExportFailure,
  { readonly brand: unique symbol }
>()("VideoExportFailure", {
  reason: Schema.Literals([
    "UnsupportedBrowser",
    "UnsupportedCodec",
    "InvalidOptions",
    "VideoTooLarge",
    "Cancelled",
    "RenderFailed",
    "EncodeFailed",
  ]),
  detail: Schema.optionalKey(Schema.String),
}) {}

/** Progress update emitted during frame-by-frame video export. */
export type VideoExportProgress = {
  readonly phase: "preparing" | "encoding" | "finalizing";
  readonly completedFrames: number;
  readonly totalFrames: number;
};

/** Container format produced by deterministic browser video export. */
type VideoContainer = "mp4" | "webm";

/** Codec family used inside either MP4 or WebM video export. */
type VideoCodec = Mp4VideoCodec | WebmVideoCodec;

/** Options controlling deterministic MP4 or WebM video export. */
export type VideoExportOptions = {
  readonly container?: VideoContainer;
  readonly scale: ExportSize;
  readonly duration: number;
  readonly fps: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: VideoExportProgress) => void;
};

/** Completed video export payload and verified stream metadata. */
export type VideoExportResult = {
  readonly name: string;
  readonly blob: Blob;
  readonly codec: VideoCodec;
  readonly codecString: string;
  readonly width: number;
  readonly height: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly padded: boolean;
  readonly frameCount: number;
  readonly duration: number;
  readonly fps: number;
  readonly missingFonts: readonly string[];
};

/** Encoded dimensions aligned to even pixels without scaling the source artwork. */
export type EvenVideoDimensions = {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly codedWidth: number;
  readonly codedHeight: number;
  readonly paddedX: boolean;
  readonly paddedY: boolean;
};

/** Maximum coded pixel area for browser video encoding (4K UHD). */
const maxVideoPixels = 4096 * 2160;

/** Maximum coded width or height supported for video export. */
const maxVideoDimension = 4096;

/** Minimum allowed export duration in seconds. */
export const minVideoDuration = 0.25;

/** Maximum allowed export duration in seconds. */
export const maxVideoDuration = 60;

/** Minimum allowed frame rate in frames per second. */
const minVideoFps = 1;

/** Maximum allowed frame rate in frames per second. */
const maxVideoFps = 60;

const timescale = 90_000;

const maxEncodedQueueSize = 4;

/** Check whether the current browser exposes WebCodecs video encoding APIs. */
export function isVideoExportSupported(): boolean {
  return (
    "VideoEncoder" in globalThis &&
    "VideoFrame" in globalThis &&
    Predicate.isFunction(globalThis.VideoEncoder) &&
    Predicate.isFunction(globalThis.VideoFrame)
  );
}

/**
 * Compute even coded video dimensions from arbitrary source dimensions by adding at most
 * 1 edge-replicated pixel on any odd axis so YUV 4:2:0 encoders accept the stream with zero scaling.
 */
export function evenVideoDimensions(
  width: number,
  height: number,
): EvenVideoDimensions | undefined {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1)
    return undefined;

  const sourceWidth = Math.round(width);
  const sourceHeight = Math.round(height);
  const codedWidth = Math.max(2, sourceWidth + (sourceWidth % 2));
  const codedHeight = Math.max(2, sourceHeight + (sourceHeight % 2));

  return {
    sourceWidth,
    sourceHeight,
    codedWidth,
    codedHeight,
    paddedX: codedWidth !== sourceWidth,
    paddedY: codedHeight !== sourceHeight,
  };
}

/** Compute total frames for a requested duration and frame rate. */
export function totalVideoFrames(duration: number, fps: number): number {
  return Math.max(1, Math.round(duration * fps));
}

/** Exact deterministic presentation timestamp in seconds for frame `index` at `fps`. */
export function frameTimestampSeconds(index: number, fps: number): number {
  return index / fps;
}

/** Compute a target video bitrate proportional to pixel area and frame rate, preserving tall frames. */
export function selectVideoBitrate(codedWidth: number, codedHeight: number, fps: number): number {
  const raw = Math.round(codedWidth * codedHeight * fps * 0.16);

  return Math.max(800_000, Math.min(25_000_000, raw));
}

type CodecCandidate =
  | { readonly container: "mp4"; readonly codec: Mp4VideoCodec; readonly codecString: string }
  | { readonly container: "webm"; readonly codec: WebmVideoCodec; readonly codecString: string };

function h264LevelHex(codedWidth: number, codedHeight: number, fps: number): string {
  const macroblocks = Math.ceil(codedWidth / 16) * Math.ceil(codedHeight / 16);
  const mbPerSecond = macroblocks * fps;
  const maxEdge = Math.max(codedWidth, codedHeight);

  if (macroblocks <= 3600 && mbPerSecond <= 108_000 && maxEdge <= 1280) return "1f"; // Level 3.1

  if (macroblocks <= 8192 && mbPerSecond <= 245_760 && maxEdge <= 2048) return "28"; // Level 4.0

  if (macroblocks <= 8704 && mbPerSecond <= 522_240 && maxEdge <= 2048) return "2a"; // Level 4.2

  if (macroblocks <= 36_864 && mbPerSecond <= 983_040 && maxEdge <= 4096) return "33"; // Level 5.1

  if (macroblocks <= 36_864 && mbPerSecond <= 2_073_600 && maxEdge <= 4096) return "34"; // Level 5.2

  return "3c"; // Level 6.0
}

/** Ordered list of WebCodecs video codec strings appropriate for the target container, geometry and fps. */
export function videoCodecCandidates(
  codedWidth: number,
  codedHeight: number,
  fps: number,
  container: VideoContainer = "mp4",
): readonly CodecCandidate[] {
  const vp9Level = codedWidth * codedHeight > 2_228_224 ? "51" : "41";

  if (container === "webm") {
    return [
      { container: "webm", codec: "vp9", codecString: "vp09.00." + vp9Level + ".08" },
      { container: "webm", codec: "vp8", codecString: "vp8" },
      { container: "webm", codec: "av1", codecString: "av01.0.08M.08" },
    ];
  }

  const level = h264LevelHex(codedWidth, codedHeight, fps);

  return [
    { container: "mp4", codec: "avc", codecString: "avc1.6400" + level },
    { container: "mp4", codec: "avc", codecString: "avc1.4d00" + level },
    { container: "mp4", codec: "avc", codecString: "avc1.4200" + level },
    { container: "mp4", codec: "vp9", codecString: "vp09.00." + vp9Level + ".08" },
    { container: "mp4", codec: "av1", codecString: "av01.0.08M.08" },
  ];
}

function isAnimatedShader(fill: ShaderFill): boolean {
  const def = shaderDefinition(fill.kind);

  return def.animated && !fill.paused && fill.speed !== 0;
}

/** Whether a video export would find motion, without decoding any GIF pixels. */
export function mayAnimate(layers: readonly Layer[]): boolean {
  return hasAnimatedLayers(layers, new Map()) || hasMovingGif(layers);
}

/** Check whether any visible layer in `layers` has time-varying shader or GIF content. */
export function hasAnimatedLayers(
  layers: readonly Layer[],
  gifTimelines: ReadonlyMap<string, GifTimeline>,
): boolean {
  for (const layer of layers) {
    if (isFillEnabled(layer)) {
      if (isShaderFill(layer.fill) && isAnimatedShader(layer.fill)) return true;

      if (!Predicate.isString(layer.fill) && layer.fill.kind === "image") {
        if (gifTimelines.has(layer.fill.src)) return true;
      }
    }

    if (layer.fillStack !== undefined) {
      for (const row of [...layer.fillStack.above, ...layer.fillStack.below]) {
        if (!row.fillEnabled) continue;

        if (isShaderFill(row.fill) && isAnimatedShader(row.fill)) return true;

        if (!Predicate.isString(row.fill) && row.fill.kind === "image") {
          if (gifTimelines.has(row.fill.src)) return true;
        }
      }
    }
  }

  return false;
}

function sceneAtGifTime(
  scene: Scene,
  root: Layer,
  timelines: ReadonlyMap<string, GifTimeline>,
  timeMs: number,
) {
  if (timelines.size === 0) return { scene, root };

  const byId = new Map(scene.byId);
  const children = new Map(scene.children);
  const visible = collectVisibleSubtree(scene, root);

  for (const item of visible) {
    const updated = layerWithGifTime(item, timelines, timeMs);

    if (updated !== item) byId.set(item.id, updated);
  }

  for (const [parentId, siblings] of children) {
    let changed = false;
    const nextSiblings: Layer[] = [];

    for (const child of siblings) {
      const replacement = byId.get(child.id);

      if (replacement !== undefined && replacement !== child) {
        changed = true;
        nextSiblings.push(replacement);
      } else {
        nextSiblings.push(child);
      }
    }

    if (changed) children.set(parentId, nextSiblings);
  }

  const nextScene: Scene = { ...scene, byId, children };
  const nextRoot = byId.get(root.id) ?? root;

  return { scene: nextScene, root: nextRoot };
}

function drawPaddedFrame(
  target: HTMLCanvasElement,
  source: HTMLCanvasElement,
  dims: EvenVideoDimensions,
): boolean {
  const ctx = target.getContext("2d");

  if (ctx === null) return false;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, dims.codedWidth, dims.codedHeight);
  ctx.drawImage(source, 0, 0, dims.sourceWidth, dims.sourceHeight);

  // Replicate edge pixels into 1px even-size padding to avoid dark 4:2:0 chroma fringes.
  if (dims.paddedX) {
    ctx.drawImage(
      source,
      dims.sourceWidth - 1,
      0,
      1,
      dims.sourceHeight,
      dims.sourceWidth,
      0,
      1,
      dims.sourceHeight,
    );
  }

  if (dims.paddedY) {
    ctx.drawImage(
      target,
      0,
      dims.sourceHeight - 1,
      dims.codedWidth,
      1,
      0,
      dims.sourceHeight,
      dims.codedWidth,
      1,
    );
  }

  return true;
}

async function renderSvgToCanvas(
  svg: string,
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): Promise<void> {
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await image.decode();

  if (canvas.width !== width) canvas.width = width;

  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext("2d");

  if (ctx === null) throw new Error("No 2D context");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0);
}

type SelectedEncoderConfig =
  | {
      readonly container: "mp4";
      readonly codec: Mp4VideoCodec;
      readonly codecString: string;
      readonly config: VideoEncoderConfig;
    }
  | {
      readonly container: "webm";
      readonly codec: WebmVideoCodec;
      readonly codecString: string;
      readonly config: VideoEncoderConfig;
    };

async function selectSupportedConfig(
  codedWidth: number,
  codedHeight: number,
  fps: number,
  container: VideoContainer,
): Promise<SelectedEncoderConfig | undefined> {
  const bitrate = selectVideoBitrate(codedWidth, codedHeight, fps);

  const checks = await Promise.all(
    videoCodecCandidates(codedWidth, codedHeight, fps, container).map(async (candidate) => {
      const config: VideoEncoderConfig = {
        codec: candidate.codecString,
        width: codedWidth,
        height: codedHeight,
        bitrate,
        framerate: fps,
        ...(candidate.codec === "avc" && { avc: { format: "avc" as const } }),
      };

      try {
        const support = await VideoEncoder.isConfigSupported(config);

        if (support.supported !== true) return undefined;

        return candidate.container === "webm"
          ? {
              container: "webm" as const,
              codec: candidate.codec,
              codecString: candidate.codecString,
              config,
            }
          : {
              container: "mp4" as const,
              codec: candidate.codec,
              codecString: candidate.codecString,
              config,
            };
      } catch {
        return undefined;
      }
    }),
  );

  return checks.find((entry): entry is SelectedEncoderConfig => entry !== undefined);
}

function waitForQueueRoom(encoder: VideoEncoder, signal?: AbortSignal): Promise<void> {
  if (encoder.encodeQueueSize < maxEncodedQueueSize) return Promise.resolve();

  return new Promise((resolve, reject) => {
    if (isAborted(signal)) {
      reject(new Error("Cancelled"));

      return;
    }

    const cleanup = () => {
      encoder.removeEventListener("dequeue", onDequeue);
      signal?.removeEventListener("abort", onAbort);
    };

    const onDequeue = () => {
      if (encoder.encodeQueueSize < maxEncodedQueueSize) {
        cleanup();
        resolve();
      }
    };

    const onAbort = () => {
      cleanup();
      reject(new Error("Cancelled"));
    };

    encoder.addEventListener("dequeue", onDequeue);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function toDescriptionBytes(source: AllowSharedBufferSource | undefined): Uint8Array | undefined {
  if (source === undefined) return undefined;

  if (source instanceof ArrayBuffer) return new Uint8Array(source.slice(0));

  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(
      source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength),
    );
  }

  return undefined;
}

type EncoderState = {
  emitted: number;
  error: Error | null;
};

function mapEncodeCause(signal: AbortSignal | undefined, message: string): VideoExportFailure {
  if (isAborted(signal) || message === "Cancelled") {
    return new VideoExportFailure({ reason: "Cancelled" });
  }

  return new VideoExportFailure({
    reason: "EncodeFailed",
    detail: message,
  });
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/**
 * Deterministically export a frame or layer (including animated shaders and GIFs) as an MP4 video.
 * Renders each frame at exact `index / fps` time, handles odd and tall dimensions cleanly,
 * keeps raw frame memory bounded via queue backpressure, and supports progress and cancellation.
 */
export const exportVideo = Effect.fn("video.export")(function* (
  scene: Scene,
  layer: Layer,
  options: VideoExportOptions,
): Effect.fn.Return<VideoExportResult, VideoExportFailure> {
  if (!isVideoExportSupported()) {
    return yield* new VideoExportFailure({
      reason: "UnsupportedBrowser",
      detail:
        "Video export requires WebCodecs (VideoEncoder), which is unavailable in this browser.",
    });
  }

  const { container = "mp4", duration, fps, scale, signal, onProgress } = options;

  if (
    !Number.isFinite(duration) ||
    !Number.isFinite(fps) ||
    duration < minVideoDuration ||
    duration > maxVideoDuration ||
    fps < minVideoFps ||
    fps > maxVideoFps
  ) {
    return yield* new VideoExportFailure({
      reason: "InvalidOptions",
      detail:
        "Choose a duration between 0.25 and 60 seconds and a frame rate between 1 and 60 FPS.",
    });
  }

  if (isAborted(signal)) return yield* new VideoExportFailure({ reason: "Cancelled" });

  const bounds = exportBounds(layer, scene);
  const rawSize = imageDimensions(bounds, scale);
  const dims = evenVideoDimensions(rawSize.width, rawSize.height);

  if (dims === undefined) {
    return yield* new VideoExportFailure({
      reason: "InvalidOptions",
      detail: "Layer size is too small for video export.",
    });
  }

  if (
    dims.codedWidth > maxVideoDimension ||
    dims.codedHeight > maxVideoDimension ||
    dims.codedWidth * dims.codedHeight > maxVideoPixels
  ) {
    return yield* new VideoExportFailure({
      reason: "VideoTooLarge",
      detail: "Reduce export scale or layer dimensions to fit within 4096 × 2160.",
    });
  }

  const frameCount = totalVideoFrames(duration, fps);
  onProgress?.({ phase: "preparing", completedFrames: 0, totalFrames: frameCount });

  const selected = yield* Effect.tryPromise({
    try: () => selectSupportedConfig(dims.codedWidth, dims.codedHeight, fps, container),
    catch: () => new VideoExportFailure({ reason: "UnsupportedCodec" }),
  });

  if (selected === undefined) {
    return yield* new VideoExportFailure({
      reason: "UnsupportedCodec",
      detail:
        "No supported " +
        (container === "webm" ? "WebM" : "MP4") +
        " video codec was found in this browser for these dimensions.",
    });
  }

  if (isAborted(signal)) return yield* new VideoExportFailure({ reason: "Cancelled" });

  const visibleLayers = collectVisibleSubtree(scene, layer);
  yield* prepareShaderAssets(visibleLayers).pipe(
    Effect.mapError(() => new VideoExportFailure({ reason: "RenderFailed" })),
  );

  const gifTimelines = yield* Effect.tryPromise({
    try: () => prepareAnimatedGifs(visibleLayers),
    catch: () => new VideoExportFailure({ reason: "RenderFailed" }),
  });

  if (isAborted(signal)) return yield* new VideoExportFailure({ reason: "Cancelled" });

  const pixelRatio = Math.max(
    shaderMinLivePixelRatio,
    dims.sourceWidth / bounds.width,
    dims.sourceHeight / bounds.height,
  );

  const { scene: firstScene, root: firstRoot } = sceneAtGifTime(scene, layer, gifTimelines, 0);

  const initialDoc = yield* standalone(firstScene, firstRoot, "image", {
    pixelRatio,
    time: 0,
    skipAssetPrepare: true,
  }).pipe(Effect.mapError(() => new VideoExportFailure({ reason: "RenderFailed" })));

  const { css, missingFonts } = initialDoc;
  const animated = hasAnimatedLayers(visibleLayers, gifTimelines);
  const area = { x: 0, y: 0, width: bounds.width, height: bounds.height };

  const blob = yield* Effect.acquireUseRelease(
    Effect.sync(() => {
      const webmMuxer =
        selected.container === "webm"
          ? createWebmMuxer({
              codec: selected.codec,
              width: dims.codedWidth,
              height: dims.codedHeight,
              fps,
            })
          : undefined;

      const mp4Muxer =
        selected.container === "mp4"
          ? createMp4Muxer({
              codec: selected.codec,
              codecString: selected.codecString,
              width: dims.codedWidth,
              height: dims.codedHeight,
              timescale,
            })
          : undefined;

      const sampleDurations: number[] = [];

      for (let i = 0; i < frameCount; i += 1) {
        const startTick = Math.round((i * timescale) / fps);
        const endTick = Math.round(((i + 1) * timescale) / fps);
        sampleDurations.push(Math.max(1, endTick - startTick));
      }

      const encoderState: EncoderState = { emitted: 0, error: null };

      const encoder = new VideoEncoder({
        output: (chunk, metadata) => {
          const desc = toDescriptionBytes(metadata?.decoderConfig?.description);

          if (desc !== undefined) {
            mp4Muxer?.setDescription(desc);
            webmMuxer?.setDescription(desc);
          }

          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);

          const emittedIndex = encoderState.emitted;
          encoderState.emitted += 1;

          if (webmMuxer !== undefined) {
            const startMs = (emittedIndex * 1000) / fps;
            const endMs = ((emittedIndex + 1) * 1000) / fps;
            webmMuxer.addSample({
              data,
              timestampMs: startMs,
              durationMs: Math.max(1, endMs - startMs),
              isKeyframe: chunk.type === "key",
            });
          } else if (mp4Muxer !== undefined) {
            const durationTicks =
              sampleDurations[emittedIndex] ?? Math.max(1, Math.round(timescale / fps));

            mp4Muxer.addSample({
              data,
              durationTicks,
              isKeyframe: chunk.type === "key",
            });
          }
        },
        error: (err) => {
          encoderState.error = err instanceof Error ? err : new Error("Video encoding failed");
        },
      });

      const renderCanvas = document.createElement("canvas");
      renderCanvas.width = dims.sourceWidth;
      renderCanvas.height = dims.sourceHeight;
      const paddedCanvas = document.createElement("canvas");
      paddedCanvas.width = dims.codedWidth;
      paddedCanvas.height = dims.codedHeight;

      const finalizeBlob = () => {
        if (webmMuxer !== undefined) return webmMuxer.finalizeBlob();

        if (mp4Muxer !== undefined) return mp4Muxer.finalizeBlob();

        return new Blob([], { type: "video/mp4" });
      };

      return { finalizeBlob, encoder, encoderState, renderCanvas, paddedCanvas };
    }),
    ({ finalizeBlob, encoder, encoderState, renderCanvas, paddedCanvas }) =>
      Effect.gen(function* () {
        yield* Effect.try({
          try: () => encoder.configure(selected.config),
          catch: (error) =>
            mapEncodeCause(
              signal,
              error instanceof Error ? error.message : "Video encoding failed",
            ),
        });

        const keyInterval = Math.max(1, Math.round(fps * 2));

        const firstSvg = surfaceSvg({
          css,
          selected: initialDoc.selected,
          width: dims.sourceWidth,
          height: dims.sourceHeight,
          area,
          bounds,
        });

        yield* Effect.tryPromise({
          try: () => renderSvgToCanvas(firstSvg, renderCanvas, dims.sourceWidth, dims.sourceHeight),
          catch: (error) =>
            mapEncodeCause(
              signal,
              error instanceof Error ? error.message : "Video encoding failed",
            ),
        });

        if (!drawPaddedFrame(paddedCanvas, renderCanvas, dims)) {
          return yield* new VideoExportFailure({
            reason: "RenderFailed",
            detail: "Could not prepare video frame surface",
          });
        }

        for (let i = 0; i < frameCount; i += 1) {
          if (isAborted(signal)) return yield* new VideoExportFailure({ reason: "Cancelled" });

          if (encoderState.error !== null) {
            return yield* mapEncodeCause(signal, encoderState.error.message);
          }

          if (i > 0 && animated) {
            const timeSec = frameTimestampSeconds(i, fps);

            const { scene: frameScene, root: frameRoot } = sceneAtGifTime(
              scene,
              layer,
              gifTimelines,
              timeSec * 1000,
            );

            const rendered = yield* renderBranch(frameScene, frameRoot, "image", {
              pixelRatio,
              time: timeSec,
              skipAssetPrepare: true,
            }).pipe(Effect.mapError(() => new VideoExportFailure({ reason: "RenderFailed" })));

            const svg = surfaceSvg({
              css,
              selected: rendered.selected,
              width: dims.sourceWidth,
              height: dims.sourceHeight,
              area,
              bounds,
            });

            yield* Effect.tryPromise({
              try: () => renderSvgToCanvas(svg, renderCanvas, dims.sourceWidth, dims.sourceHeight),
              catch: (error) =>
                mapEncodeCause(
                  signal,
                  error instanceof Error ? error.message : "Video encoding failed",
                ),
            });

            if (!drawPaddedFrame(paddedCanvas, renderCanvas, dims)) {
              return yield* new VideoExportFailure({
                reason: "RenderFailed",
                detail: "Could not prepare video frame surface",
              });
            }
          }

          yield* Effect.tryPromise({
            try: () => waitForQueueRoom(encoder, signal),
            catch: (error) =>
              mapEncodeCause(
                signal,
                error instanceof Error ? error.message : "Video encoding failed",
              ),
          });

          if (isAborted(signal)) return yield* new VideoExportFailure({ reason: "Cancelled" });

          const timestampUs = Math.round((i * 1_000_000) / fps);
          const nextTimestampUs = Math.round(((i + 1) * 1_000_000) / fps);
          const durationUs = Math.max(1, nextTimestampUs - timestampUs);

          yield* Effect.try({
            try: () => {
              const videoFrame = new VideoFrame(paddedCanvas, {
                timestamp: timestampUs,
                duration: durationUs,
              });

              try {
                encoder.encode(videoFrame, { keyFrame: i === 0 || i % keyInterval === 0 });
              } finally {
                videoFrame.close();
              }
            },
            catch: (error) =>
              mapEncodeCause(
                signal,
                error instanceof Error ? error.message : "Video encoding failed",
              ),
          });

          onProgress?.({ phase: "encoding", completedFrames: i + 1, totalFrames: frameCount });
        }

        if (isAborted(signal)) return yield* new VideoExportFailure({ reason: "Cancelled" });

        onProgress?.({ phase: "finalizing", completedFrames: frameCount, totalFrames: frameCount });
        yield* Effect.tryPromise({
          try: () => encoder.flush(),
          catch: (error) =>
            mapEncodeCause(
              signal,
              error instanceof Error ? error.message : "Video encoding failed",
            ),
        });

        if (encoderState.error !== null) {
          return yield* mapEncodeCause(signal, encoderState.error.message);
        }

        if (encoderState.emitted === 0) {
          return yield* new VideoExportFailure({
            reason: "EncodeFailed",
            detail: "Encoder emitted no video frames",
          });
        }

        return finalizeBlob();
      }),
    ({ encoder, renderCanvas, paddedCanvas }) =>
      Effect.sync(() => {
        if (encoder.state !== "closed") encoder.close();
        renderCanvas.width = 0;
        renderCanvas.height = 0;
        paddedCanvas.width = 0;
        paddedCanvas.height = 0;
      }),
  );

  return {
    name: layer.name + (container === "webm" ? ".webm" : ".mp4"),
    blob,
    codec: selected.codec,
    codecString: selected.codecString,
    width: dims.codedWidth,
    height: dims.codedHeight,
    sourceWidth: dims.sourceWidth,
    sourceHeight: dims.sourceHeight,
    padded: dims.paddedX || dims.paddedY,
    frameCount,
    duration: frameCount / fps,
    fps,
    missingFonts,
  };
});
