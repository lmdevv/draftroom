import { Effect, Equal, Option, Predicate, Schema, Struct } from "effect";
import {
  activeOtherStyles,
  applyMatrix,
  hasStack,
  layerMatrix,
  newLayer,
  VectorPath,
  visibleOutline,
  visibleStroke,
  type ImageFill,
  type Layer,
  type LayerId,
} from "@draftroom/core";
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
 * with `vectorizeLimits.maxTraceDimension` px on the longest side whatever the layer's size.
 */
export const extractImageRaster = Effect.fn("vectorize.extractRaster")(function* (
  fill: ImageFill,
  layerWidth: number,
  layerHeight: number,
): Effect.fn.Return<ExtractedRaster, VectorizeFailure> {
  const safeW = Math.max(1, layerWidth);
  const safeH = Math.max(1, layerHeight);
  const longest = Math.max(safeW, safeH);

  const scale = vectorizeLimits.maxTraceDimension / longest;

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
      ctx.imageSmoothingQuality = "high";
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

/** Offer tracing only when replacing the layer cannot drop children, other fills or a component. */
export function canVectorize(layer: Layer, hasChildren: boolean): boolean {
  return (
    !hasChildren &&
    !layer.locked &&
    layer.path === undefined &&
    layer.kind !== "Text" &&
    (layer.kind !== "Ellipse" || layer.width === layer.height) &&
    !Predicate.isString(layer.fill) &&
    layer.fill.kind === "image" &&
    !hasStack(layer) &&
    layer.componentId === undefined &&
    layer.variantOf === undefined &&
    layer.instanceOf === undefined &&
    layer.sourceNodeId === undefined
  );
}

/** A bare path has the size of its shape, so anything tied to the image's box needs a frame. */
function needsBox(source: Layer): boolean {
  return (
    source.pins != null ||
    source.gridCell !== undefined ||
    activeOtherStyles(source.otherStyles, source.otherStylesDisabled) !== undefined ||
    visibleStroke(source.border) !== undefined ||
    visibleOutline(source.outline) !== undefined ||
    (source.shadows?.length ?? 0) > 0 ||
    (source.filters?.length ?? 0) > 0 ||
    source.kind === "Ellipse" ||
    !Equal.equals(source.radius, 0) ||
    [source.widthSizing, source.heightSizing].some(
      (sizing) => sizing !== undefined && sizing.mode !== "fixed",
    )
  );
}

/**
 * Convert a trace into editable path layers that sit exactly where the image was.
 *
 * One color becomes a single path. Several colors, a place in a flow layout, or effects that
 * belong to the image's box become a frame with that box and one path per color, back to front.
 */
export function buildVectorizedLayers(
  source: Layer,
  result: VectorizeResult,
  inFlow: boolean,
  fresh: () => LayerId,
): readonly Layer[] {
  const [first, ...others] = result.regions;

  if (first === undefined) return [];
  const name = source.name + " (Vector)";

  const pathLayer = (region: typeof first, id: LayerId, parent: LayerId | null): Layer => ({
    ...Struct.omit(newLayer(id, "Path", region, parent), ["border"]),
    fill: region.color,
    fillEnabled: true,
    fillOpacity: source.fillOpacity ?? 1,
    path: region.path,
  });

  if (others.length === 0 && !inFlow && !needsBox(source)) {
    const path = pathLayer(first, fresh(), source.parent);

    // The path turns around its own center, so move that center with the image's transform.
    const center = applyMatrix(layerMatrix(source), {
      x: first.x + first.width / 2 - source.width / 2,
      y: first.y + first.height / 2 - source.height / 2,
    });

    return [
      {
        ...path,
        ...Struct.pick(source, ["rotation", "opacity", "flipX", "flipY", "blendMode"]),
        name,
        x: Number((source.x + source.width / 2 + center.x - first.width / 2).toFixed(2)),
        y: Number((source.y + source.height / 2 + center.y - first.height / 2).toFixed(2)),
      },
    ];
  }

  const frame: Layer = {
    ...Struct.omit(source, [
      "layout",
      "layoutGuides",
      "breakpoints",
      "activeBreakpoint",
      "fillOpacity",
    ]),
    id: fresh(),
    kind: "Frame",
    name,
    fill: "#ffffff",
    fillEnabled: false,
    overflow: "hidden",
    ...(source.kind === "Ellipse" && { radius: source.width / 2 }),
  };

  const paths = result.regions.map((region, index) => ({
    ...pathLayer(region, fresh(), frame.id),
    name: "Path " + String(index + 1),
  }));

  return [frame, ...paths];
}
