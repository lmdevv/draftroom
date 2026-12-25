import { Duration, Effect, Option, Result, Schema } from "effect";
import { Base64 } from "effect/encoding";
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

/** Synchronously detect a binary `fig-kiwi` clipboard payload without loading the decoder chunk. */
export function isFigmaBinaryClipboard(source: string): boolean {
  const match = /<!--\s*\(figma\)([\s\S]*?)\(\/figma\)\s*-->/i.exec(source);
  const figma = match?.[1]?.trim();

  if (figma === undefined || figma === "" || /^[{[<]/.test(figma)) return false;
  const compact = figma.slice(0, 64).replace(/\s/g, "");

  if (compact.length < 16) return false;
  const decoded = Base64.decode(compact.slice(0, 16));

  if (Result.isFailure(decoded) || decoded.success.byteLength < 12) return false;
  const prelude = new TextDecoder().decode(decoded.success.subarray(0, 8));

  return prelude === "fig-kiwi" || prelude === "fig-jam.";
}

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

  // Non-browser test environments without Web Workers lazy-load the decoder directly with the same bounds.
  if (options.createWorker === undefined && !("Worker" in globalThis)) {
    const decoder = yield* Effect.tryPromise({
      try: () => import("./figma-clipboard-decode.ts"),
      catch: () =>
        new FigmaClipboardError({
          code: "WorkerFailed",
          reason: "Could not load the Figma clipboard decoder.",
        }),
    });

    return yield* decoder.decodeFigmaClipboardHtml(html, limits);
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
