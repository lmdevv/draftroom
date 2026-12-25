import { Duration, Effect, Option, Schema } from "effect";
import { decodeFigmaClipboardHtml, isFigmaBinaryClipboard } from "./figma-clipboard-decode.ts";
import {
  defaultFigmaClipboardLimits,
  FigmaClipboardError,
  FigmaWorkerResponse,
  type FigmaClipboardArchive,
  type FigmaClipboardLimits,
} from "./figma-clipboard-schema.ts";

const decodeResponse = Schema.decodeUnknownOption(FigmaWorkerResponse);

const defaultTimeoutMs = 15_000;

/** Minimal Worker surface needed by the lazy Figma clipboard decoder. */
export type FigmaClipboardWorkerLike = Pick<
  Worker,
  "addEventListener" | "postMessage" | "terminate"
>;

/** Options for tuning limits, timeout, or worker creation in tests. */
type DecodeFigmaClipboardOptions = {
  /** Override default byte, node, and depth limits. */
  readonly limits?: FigmaClipboardLimits;
  /** Maximum time in milliseconds before terminating the decoder worker. */
  readonly timeoutMs?: number;
  /** Custom worker factory used in tests without module mocking. */
  readonly createWorker?: () => FigmaClipboardWorkerLike;
};

function spawnWorker(createWorker?: () => FigmaClipboardWorkerLike) {
  return Effect.try({
    try: () =>
      createWorker !== undefined
        ? createWorker()
        : new Worker(new URL("./figma-clipboard-worker.ts", import.meta.url), { type: "module" }),
    catch: () =>
      new FigmaClipboardError({
        code: "WorkerFailed",
        reason: "Could not start the Figma clipboard decoder worker.",
      }),
  });
}

function runOnWorker(
  worker: FigmaClipboardWorkerLike,
  html: string,
  limits: FigmaClipboardLimits,
): Effect.Effect<FigmaClipboardArchive, FigmaClipboardError> {
  return Effect.callback<FigmaClipboardArchive, FigmaClipboardError>((resume) => {
    const failWorker = () =>
      resume(
        Effect.fail(
          new FigmaClipboardError({
            code: "WorkerFailed",
            reason: "Figma clipboard decoder worker failed.",
          }),
        ),
      );

    worker.addEventListener(
      "message",
      (event: MessageEvent<unknown>) => {
        const parsed = decodeResponse(event.data);

        if (Option.isNone(parsed)) {
          failWorker();

          return;
        }

        const reply = parsed.value;

        if (reply.ok) {
          resume(Effect.succeed(reply.value));
        } else {
          resume(Effect.fail(new FigmaClipboardError({ code: reply.code, reason: reply.reason })));
        }
      },
      { once: true },
    );

    worker.addEventListener(
      "error",
      (event) => {
        event.preventDefault();
        failWorker();
      },
      { once: true },
    );

    worker.addEventListener("messageerror", failWorker, { once: true });

    try {
      worker.postMessage({ html, limits }, []);
    } catch {
      failWorker();
    }
  });
}

/** Re-export synchronous binary header detection for clipboard routing. */
export { isFigmaBinaryClipboard };

/** Decode a binary Figma clipboard payload off the UI thread with bounded time and memory. */
export const decodeFigmaClipboard = Effect.fn("figma.decodeClipboard")(function* (
  html: string,
  options: DecodeFigmaClipboardOptions = {},
) {
  const limits = options.limits ?? defaultFigmaClipboardLimits;

  if (html.length > limits.maxInputBytes) {
    return yield* new FigmaClipboardError({
      code: "InputTooLarge",
      reason: "Figma clipboard data is too large. Copy fewer layers and try again.",
    });
  }

  // Non-browser test environments without Web Workers decode directly with the same bounds.
  if (options.createWorker === undefined && !("Worker" in globalThis)) {
    return yield* decodeFigmaClipboardHtml(html, limits);
  }

  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;

  return yield* Effect.acquireUseRelease(
    spawnWorker(options.createWorker),
    (worker) => runOnWorker(worker, html, limits),
    (worker) => Effect.sync(() => worker.terminate()),
  ).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(timeoutMs),
      orElse: () =>
        Effect.fail(
          new FigmaClipboardError({
            code: "Timeout",
            reason: "Figma clipboard decoding timed out. Try copying fewer layers.",
          }),
        ),
    }),
  );
});
