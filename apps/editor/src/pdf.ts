import { Effect, Option, Result, Schema } from "effect";
import { Base64 } from "effect/encoding";
import type { PdfPages } from "./pdf-pages.ts";

type Page = (typeof PdfPages.Encoded)[number];

export class PdfFailure extends Schema.TaggedError<PdfFailure, { readonly brand: unique symbol }>()(
  "PdfFailure",
  {},
) {}

// Validate the envelope without decoding another full copy on the UI thread.
export const decodePdfEnvelope = Schema.decodeUnknownOption(
  Schema.String.check(
    Schema.isPattern(/^JVBERi0[A-Za-z0-9+/]+={0,2}$/),
    Schema.makeFilter((value) => {
      if (value.length < 16 || value.length % 4 !== 0) return false;
      const tail = Base64.decode(value.slice(-16));

      return (
        Result.isSuccess(tail) && new TextDecoder().decode(tail.success).trimEnd().endsWith("%%EOF")
      );
    }),
  ),
);

const decodeResponse = decodePdfEnvelope;

const acquireWorker = Effect.try({
  try: () => new Worker(new URL("./pdf-worker.ts", import.meta.url), { type: "module" }),
  catch: () => new PdfFailure(),
});

function encodeOnWorker(worker: Worker, pages: readonly Page[]) {
  return Effect.callback<string, PdfFailure>((resume) => {
    const fail = () => resume(Effect.fail(new PdfFailure()));

    worker.addEventListener(
      "message",
      (event: MessageEvent<unknown>) => {
        const result = decodeResponse(event.data);

        if (Option.isNone(result)) fail();
        else resume(Effect.succeed(result.value));
      },
      { once: true },
    );
    worker.addEventListener(
      "error",
      (event) => {
        event.preventDefault();
        fail();
      },
      { once: true },
    );
    worker.addEventListener("messageerror", fail, { once: true });

    try {
      worker.postMessage(pages, []);
    } catch {
      fail();
    }
  });
}

/** A request owns one dedicated encoder until completion, failure or interruption. */
export const encodePdf = Effect.fn("pdf.encode")(function* (pages: readonly Page[]) {
  return yield* Effect.acquireUseRelease(
    acquireWorker,
    (worker) => encodeOnWorker(worker, pages),
    (worker) => Effect.sync(() => worker.terminate()),
  );
});
