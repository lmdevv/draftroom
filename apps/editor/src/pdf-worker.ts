import { Effect, Schema } from "effect";
import { PdfPages, writePdfPages } from "./pdf-pages.ts";

const decodePages = Schema.decodeUnknownEffect(PdfPages);

function reply(pdf: string | null) {
  globalThis.postMessage(pdf, { transfer: [] });
}

globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  void Effect.runPromise(
    decodePages(event.data).pipe(
      Effect.flatMap(writePdfPages),
      Effect.orElseSucceed(() => null),
    ),
  ).then(reply, () => reply(null));
});

globalThis.addEventListener("messageerror", () => reply(null));
