import { Effect, Option, Schema, Struct } from "effect";
import { newLayer, VectorPath, type ImageFill, type Layer, type LayerId } from "@draftroom/core";
import { imageBox } from "./image-fill.ts";
import {
  clampVectorizeOptions,
  vectorizeLimits,
  type VectorizeOptions,
  type VectorizeResult,
} from "./vectorize-core.ts";

const WorkerRegionSchema = Schema.Struct({
  color: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite.check(Schema.isGreaterThan(0)),
  height: Schema.Finite.check(Schema.isGreaterThan(0)),
  area: Schema.Finite,
  pointCount: Schema.Int.check(Schema.isGreaterThan(0)),
  path: VectorPath,
});

const WorkerSuccessSchema = Schema.Struct({
  ok: Schema.Literal(true),
  result: Schema.Struct({
    width: Schema.Finite.check(Schema.isGreaterThan(0)),
    height: Schema.Finite.check(Schema.isGreaterThan(0)),
    regions: Schema.Array(WorkerRegionSchema),
    totalPoints: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    colorCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
});

const decodeWorkerSuccess = Schema.decodeUnknownOption(WorkerSuccessSchema);

/** Typed failure modes for raster-to-vector tracing. */
export class VectorizeFailure extends Schema.TaggedError<
  VectorizeFailure,
  { readonly brand: unique symbol }
>()("VectorizeFailure", {
  code: Schema.Literals([
    "LoadFailed",
    "Cancelled",
    "WorkerUnavailable",
    "EmptyResult",
    "TraceFailed",
  ]),
  reason: Schema.String,
}) {}

/** Extracted RGBA pixel grid aligned to the layer's rendered image box. */
export type ExtractedRaster = {
  readonly width: number;
  readonly height: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly rgba: Uint8ClampedArray;
};

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/**
 * Decode an `ImageFill` onto an offscreen canvas matching its visible layer bounds (`fit` & `crop`),
 * bounded to `vectorizeLimits.maxTraceDimension` px on the longest side so worker tracing is fast.
 */
export const extractImageRaster = Effect.fn("vectorize.extractRaster")(function* (
  fill: ImageFill,
  layerWidth: number,
  layerHeight: number,
): Effect.fn.Return<ExtractedRaster, VectorizeFailure> {
  const safeW = Math.max(1, layerWidth);
  const safeH = Math.max(1, layerHeight);
  const longest = Math.max(safeW, safeH);

  const scale =
    longest > vectorizeLimits.maxTraceDimension ? vectorizeLimits.maxTraceDimension / longest : 1;

  const workW = Math.max(1, Math.round(safeW * scale));
  const workH = Math.max(1, Math.round(safeH * scale));

  return yield* Effect.tryPromise({
    try: async () => {
      const img = new Image();
      img.src = fill.src;
      await img.decode();

      const canvas = document.createElement("canvas");
      canvas.width = workW;
      canvas.height = workH;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });

      if (ctx === null) throw new Error("No 2D context");

      const box = imageBox(fill, { width: workW, height: workH });
      ctx.clearRect(0, 0, workW, workH);
      ctx.drawImage(img, box.x, box.y, box.width, box.height);
      const imageData = ctx.getImageData(0, 0, workW, workH);
      canvas.width = 0;
      canvas.height = 0;

      return {
        width: workW,
        height: workH,
        targetWidth: safeW,
        targetHeight: safeH,
        rgba: imageData.data,
      };
    },
    catch: () =>
      new VectorizeFailure({
        code: "LoadFailed",
        reason: "Could not read pixels from the selected image.",
      }),
  });
});

const acquireVectorizeWorker = Effect.try({
  try: () => new Worker(new URL("./vectorize-worker.ts", import.meta.url), { type: "module" }),
  catch: () =>
    new VectorizeFailure({
      code: "WorkerUnavailable",
      reason: "Vectorize worker is unavailable in this browser.",
    }),
});

function runVectorizeOnWorker(
  worker: Worker,
  raster: ExtractedRaster,
  options: VectorizeOptions,
  signal?: AbortSignal,
): Effect.Effect<VectorizeResult, VectorizeFailure> {
  return Effect.callback<VectorizeResult, VectorizeFailure>((resume) => {
    if (isAborted(signal)) {
      resume(
        Effect.fail(
          new VectorizeFailure({ code: "Cancelled", reason: "Vectorization cancelled." }),
        ),
      );

      return Effect.void;
    }

    let settled = false;

    const finish = (outcome: Effect.Effect<VectorizeResult, VectorizeFailure>) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      resume(outcome);
    };

    const onAbort = () => {
      finish(
        Effect.fail(
          new VectorizeFailure({ code: "Cancelled", reason: "Vectorization cancelled." }),
        ),
      );
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    worker.addEventListener(
      "message",
      (event: MessageEvent<unknown>) => {
        const parsed = decodeWorkerSuccess(event.data);

        if (Option.isSome(parsed)) {
          const rawResult = parsed.value.result;
          const sx = raster.targetWidth / raster.width;
          const sy = raster.targetHeight / raster.height;

          const scaledRegions = rawResult.regions.map((region) => ({
            ...region,
            x: Number((region.x * sx).toFixed(2)),
            y: Number((region.y * sy).toFixed(2)),
            width: Number(Math.max(1, region.width * sx).toFixed(2)),
            height: Number(Math.max(1, region.height * sy).toFixed(2)),
            area: region.area * sx * sy,
          }));

          finish(
            Effect.succeed({
              ...rawResult,
              width: raster.targetWidth,
              height: raster.targetHeight,
              regions: scaledRegions,
            }),
          );

          return;
        }

        finish(
          Effect.fail(
            new VectorizeFailure({
              code: "TraceFailed",
              reason: "Could not vectorize this image.",
            }),
          ),
        );
      },
      { once: true },
    );

    worker.addEventListener(
      "error",
      (event) => {
        event.preventDefault();
        finish(
          Effect.fail(
            new VectorizeFailure({
              code: "WorkerUnavailable",
              reason: "Vectorize worker failed to run.",
            }),
          ),
        );
      },
      { once: true },
    );

    const payload = new ArrayBuffer(raster.rgba.byteLength);
    new Uint8Array(payload).set(raster.rgba);

    try {
      worker.postMessage(
        {
          rgba: payload,
          width: raster.width,
          height: raster.height,
          options,
        },
        [payload],
      );
    } catch {
      finish(
        Effect.fail(
          new VectorizeFailure({
            code: "TraceFailed",
            reason: "Could not send image to vectorize worker.",
          }),
        ),
      );
    }

    return Effect.sync(() => {
      signal?.removeEventListener("abort", onAbort);
    });
  });
}

/** Run raster-to-vector tracing in a dedicated Web Worker with immediate cancellation cleanup. */
export const vectorizeRaster = Effect.fn("vectorize.run")(function* (
  raster: ExtractedRaster,
  rawOptions: Partial<VectorizeOptions>,
  signal?: AbortSignal,
): Effect.fn.Return<VectorizeResult, VectorizeFailure> {
  if (isAborted(signal)) {
    return yield* new VectorizeFailure({ code: "Cancelled", reason: "Vectorization cancelled." });
  }

  const options = clampVectorizeOptions(rawOptions);

  const result = yield* Effect.acquireUseRelease(
    acquireVectorizeWorker,
    (worker) => runVectorizeOnWorker(worker, raster, options, signal),
    (worker) => Effect.sync(() => worker.terminate()),
  );

  if (result.regions.length === 0) {
    return yield* new VectorizeFailure({
      code: "EmptyResult",
      reason:
        "No foreground contours found. Try turning off Ignore background or increasing Detail.",
    });
  }

  return result;
});

/**
 * Convert a `VectorizeResult` into editable Draftroom path layers aligned to `source`.
 * Single-color results become one editable path layer; multi-color results become a Frame
 * containing one editable path layer per traced color in back-to-front paint order.
 */
export function buildVectorizedLayers(
  source: Layer,
  result: VectorizeResult,
  fresh: () => LayerId,
): readonly Layer[] {
  const first = result.regions[0];

  if (first === undefined) return [];

  if (result.regions.length === 1) {
    const id = fresh();

    const base = newLayer(
      id,
      "Path",
      {
        x: Number((source.x + first.x).toFixed(2)),
        y: Number((source.y + first.y).toFixed(2)),
        width: Math.max(1, first.width),
        height: Math.max(1, first.height),
      },
      source.parent,
    );

    const single: Layer = {
      ...Struct.omit(base, ["border"]),
      name: source.name + " (Vector)",
      fill: first.color,
      fillEnabled: true,
      fillOpacity: source.fillOpacity ?? 1,
      opacity: source.opacity,
      rotation: source.rotation,
      ...(source.flipX === true && { flipX: true }),
      ...(source.flipY === true && { flipY: true }),
      ...(source.blendMode !== undefined && { blendMode: source.blendMode }),
      path: first.path,
    };

    return [single];
  }

  const frameId = fresh();

  const frameBase = newLayer(
    frameId,
    "Frame",
    {
      x: source.x,
      y: source.y,
      width: source.width,
      height: source.height,
    },
    source.parent,
  );

  const frame: Layer = {
    ...frameBase,
    name: source.name + " (Vector)",
    fill: "#ffffff",
    fillEnabled: false,
    opacity: source.opacity,
    rotation: source.rotation,
    ...(source.flipX === true && { flipX: true }),
    ...(source.flipY === true && { flipY: true }),
    ...(source.blendMode !== undefined && { blendMode: source.blendMode }),
    overflow: "visible",
  };

  const children: Layer[] = result.regions.map((region, index) => {
    const childBase = newLayer(
      fresh(),
      "Path",
      {
        x: region.x,
        y: region.y,
        width: Math.max(1, region.width),
        height: Math.max(1, region.height),
      },
      frameId,
    );

    return {
      ...Struct.omit(childBase, ["border"]),
      name: "Path " + String(index + 1),
      fill: region.color,
      fillEnabled: true,
      fillOpacity: source.fillOpacity ?? 1,
      path: region.path,
    };
  });

  return [frame, ...children];
}
