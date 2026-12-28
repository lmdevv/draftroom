import { LayerId, commit, fromSheet, type Sheet } from "@draftroom/core";
import { Array as Arr, Cause, Effect, Exit, Match, Schema } from "effect";
import { importHtml } from "../../src/import-html.ts";
import { resolveHtmlRemoteImages } from "../../src/import-remote-images.ts";
import { importClipboardSnapshot, importWebSnapshot } from "../../src/import-snapshot.ts";
import { importSvg } from "../../src/import-svg.ts";
import { hostileInput, type Hostile } from "./hostile-input.ts";

const field = document.querySelector("textarea");

const output = document.querySelector("output");

const empty: Sheet = { version: 1, name: "Fuzz", layers: [] };

const Seeds = Schema.fromJsonString(Schema.Struct({ from: Schema.Int, to: Schema.Int }));

const origin = { x: 0, y: 0 };

const layersOf = ({ kind, text }: Hostile, fresh: () => LayerId) =>
  Match.value(kind).pipe(
    Match.when("snapshot", () => importClipboardSnapshot(text, fresh)),
    Match.when("page", () => importWebSnapshot(text, { origin }, fresh)),
    Match.when("svg", () => importSvg(text, origin, fresh)),
    Match.when("html", () =>
      resolveHtmlRemoteImages(text).pipe(
        Effect.flatMap((images) => importHtml(text, origin, fresh, fromSheet(empty), { images })),
      ),
    ),
    Match.exhaustive,
    Effect.map(({ layers }) => layers),
  );

const tryInput = Effect.fnUntraced(function* (seed: number) {
  const input = hostileInput(seed);
  // A frozen page still tells which input it was reading.
  document.title = `${String(seed)} ${input.kind}`;
  let next = 0;
  const started = performance.now();

  const exit = yield* layersOf(input, () => LayerId.make("fuzz-" + String(++next))).pipe(
    // The document checks every layer before it takes them.
    Effect.tap((layers) => commit(empty, { kind: "add", layers })),
    Effect.exit,
  );

  return {
    seed,
    kind: input.kind,
    length: input.text.length,
    milliseconds: Math.round(performance.now() - started),
    layers: Exit.isSuccess(exit) ? exit.value.length : 0,
    ...(Exit.isFailure(exit) &&
      (Cause.hasDies(exit.cause)
        ? { crash: Cause.pretty(exit.cause).slice(0, 600) }
        : { refused: Cause.pretty(exit.cause).slice(0, 200) })),
  };
});

if (field !== null && output !== null) {
  field.addEventListener("input", () => {
    const { from, to } = Schema.decodeSync(Seeds)(field.value);

    // One after another, or the times would add up.
    const run = Effect.forEach(Arr.range(from, to - 1), tryInput).pipe(
      Effect.map((results) => {
        output.textContent = JSON.stringify(results);
      }),
    );

    Effect.runFork(run);
  });
  output.textContent = "ready";
}
