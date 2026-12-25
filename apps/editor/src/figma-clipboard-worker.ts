import { Effect, Schema } from "effect";
import { decodeFigmaClipboardHtml } from "./figma-clipboard-decode.ts";
import { FigmaWorkerRequest, type FigmaWorkerResponse } from "./figma-clipboard-schema.ts";

const decodeRequest = Schema.decodeUnknownEffect(FigmaWorkerRequest);

function reply(response: FigmaWorkerResponse) {
  globalThis.postMessage(response, { transfer: [] });
}

globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  void Effect.runPromise(
    decodeRequest(event.data).pipe(
      Effect.mapError(
        () =>
          ({
            ok: false,
            code: "DecodeFailed",
            reason: "Invalid Figma clipboard request.",
          }) as const,
      ),
      Effect.flatMap(({ html, limits }) =>
        decodeFigmaClipboardHtml(html, limits).pipe(
          Effect.map((value) => ({ ok: true as const, value })),
          Effect.catchTag("FigmaClipboardError", (error) =>
            Effect.succeed({ ok: false as const, code: error.code, reason: error.reason }),
          ),
        ),
      ),
      Effect.catch((failure) => Effect.succeed(failure)),
    ),
  ).then(reply, () =>
    reply({
      ok: false,
      code: "WorkerFailed",
      reason: "Could not decode Figma clipboard data.",
    }),
  );
});

globalThis.addEventListener("messageerror", () =>
  reply({
    ok: false,
    code: "WorkerFailed",
    reason: "Could not read Figma clipboard worker message.",
  }),
);
