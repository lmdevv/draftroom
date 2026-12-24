import { Effect, Schema } from "effect";

class AvifFailure extends Schema.TaggedError<AvifFailure, { readonly brand: unique symbol }>()(
  "AvifFailure",
  { reason: Schema.Literals(["PixelsUnavailable", "WorkerUnavailable", "EncodeFailed"]) },
) {}

const acquireWorker = Effect.try({
  try: () => new Worker(new URL("./avif-worker.ts", import.meta.url), { type: "module" }),
  catch: () => new AvifFailure({ reason: "WorkerUnavailable" }),
});

function encodeOnWorker(worker: Worker, pixels: ImageData) {
  return Effect.callback<ArrayBuffer, AvifFailure>((resume) => {
    const fail = () => resume(Effect.fail(new AvifFailure({ reason: "EncodeFailed" })));

    worker.addEventListener(
      "message",
      (event: MessageEvent<unknown>) => {
        const bytes = event.data;

        if (
          !(bytes instanceof ArrayBuffer) ||
          bytes.byteLength < 12 ||
          new TextDecoder().decode(new Uint8Array(bytes, 4, 8)) !== "ftypavif"
        ) {
          fail();

          return;
        }

        resume(Effect.succeed(bytes));
      },
      { once: true },
    );

    worker.addEventListener(
      "error",
      (event) => {
        event.preventDefault();
        resume(Effect.fail(new AvifFailure({ reason: "WorkerUnavailable" })));
      },
      { once: true },
    );

    worker.addEventListener("messageerror", fail, { once: true });

    try {
      worker.postMessage(pixels, [pixels.data.buffer]);
    } catch {
      fail();
    }
  });
}

/** Transfer a single raster to a dedicated encoder and release its WASM heap on every exit. */
export const encodeAvif = Effect.fn("avif.encode")(function* (canvas: HTMLCanvasElement) {
  const pixels = yield* Effect.try({
    try: () => {
      const context = canvas.getContext("2d");

      if (context === null) throw new Error("Pixels unavailable");

      return context.getImageData(0, 0, canvas.width, canvas.height);
    },
    catch: () => new AvifFailure({ reason: "PixelsUnavailable" }),
  });

  const bytes = yield* Effect.acquireUseRelease(
    acquireWorker,
    (worker) => encodeOnWorker(worker, pixels),
    (worker) => Effect.sync(() => worker.terminate()),
  );

  return new Blob([bytes], { type: "image/avif" });
});
