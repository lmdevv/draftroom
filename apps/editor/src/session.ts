import { Effect, Fiber, Predicate, Schema, Stream, SubscriptionRef } from "effect";
import {
  commit,
  readSheet,
  writeSheet,
  type Sheet,
  type Command,
  type Layer,
  type LayerId,
  type Point,
} from "@draftroom/core";
import { importHtml } from "./import-html.ts";
import { copyLayer } from "./copy-layer.ts";
import { exportLayer, type ExportRequest } from "./export-layer.ts";
import type { Scene } from "./geometry.ts";
import { sample } from "./sample.ts";

const key = "draftroom.document.v1";

class StorageFailure extends Schema.TaggedError<
  StorageFailure,
  { readonly brand: unique symbol }
>()("StorageFailure", {
  reason: Schema.String,
}) {}

const load = Effect.fn("document.load")(function* () {
  const encoded = yield* Effect.try({
    try: () => localStorage.getItem(key),
    catch: () => new StorageFailure({ reason: "Storage unavailable" }),
  });

  return encoded === null ? sample : yield* readSheet(encoded);
});

const save = Effect.fn("document.save")(function* (sheet: Sheet) {
  const encoded = yield* writeSheet(sheet);
  yield* Effect.try({
    try: () => localStorage.setItem(key, encoded),
    catch: () => new StorageFailure({ reason: "Save failed" }),
  });
});

type Snapshot = { readonly sheet: Sheet; readonly fileChange: boolean };

type State = {
  readonly file: symbol;
  readonly sheet: Sheet;
  readonly message: string;
  readonly past: readonly Snapshot[];
  readonly future: readonly Snapshot[];
};

const download = Effect.fn("document.download")(function* (blob: Blob, name: string) {
  yield* Effect.try({
    try: () => {
      const a = document.createElement("a");
      const url = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      a.href = url;
      a.download = name;
      a.click();
    },
    catch: () => new StorageFailure({ reason: "Download failed" }),
  });
});

const sendLayer = Effect.fn("layer.send")(function* (
  scene: Scene,
  layer: Layer,
  request: ExportRequest,
) {
  if (request.destination === "clipboard") return yield* copyLayer(scene, layer, request);

  const { name, blob } = yield* exportLayer(scene, layer, request);
  yield* download(blob, name);

  return "Downloaded " + name;
});

const initial = Effect.runSync(
  load().pipe(
    Effect.match({
      onFailure: (error) => ({
        sheet: sample,
        readable: false,
        message:
          (Predicate.isTagged(error, "StorageFailure") ? error.reason : "Could not load") +
          ". Autosave paused.",
      }),
      onSuccess: (sheet) => ({ sheet, readable: true, message: "Local file" }),
    }),
  ),
);

const state = Effect.runSync(
  SubscriptionRef.make<State>({
    file: Symbol(),
    sheet: initial.sheet,
    message: initial.message,
    past: [],
    future: [],
  }),
);

const persist = Effect.fn("document.persist")(function* (next: State) {
  if (!initial.readable) return { ...next, message: "Autosave paused. Download a copy." };

  const message = yield* save(next.sheet).pipe(
    Effect.match({
      onSuccess: () => "Saved locally",
      onFailure: (error) =>
        (Predicate.isTagged(error, "StorageFailure") ? error.reason : "Could not encode document") +
        ". Download a copy.",
    }),
  );

  return { ...next, message };
});

function replace(current: State, sheet: Sheet, fileChange = false) {
  return persist({
    ...current,
    sheet,
    file: fileChange ? Symbol() : current.file,
    past: [...current.past.slice(-99), { sheet: current.sheet, fileChange }],
    future: [],
  });
}

function step(forward: boolean) {
  Effect.runSync(
    SubscriptionRef.updateEffect(state, (current) => {
      const from = forward ? current.future : current.past;
      const snapshot = from.at(-1);

      if (snapshot === undefined) return Effect.succeed(current);
      const previous = { sheet: current.sheet, fileChange: snapshot.fileChange };

      return persist({
        ...current,
        sheet: snapshot.sheet,
        file: snapshot.fileChange ? Symbol() : current.file,
        past: forward ? [...current.past, previous] : from.slice(0, -1),
        future: forward ? from.slice(0, -1) : [...current.future, previous],
      });
    }),
  );
}

function report(message: string) {
  return SubscriptionRef.update(state, (current) => ({ ...current, message }));
}

function readFile(file: File) {
  return Effect.tryPromise({
    try: () => file.text(),
    catch: () => new StorageFailure({ reason: "Read failed" }),
  });
}

const paste = Effect.fn("document.paste")(function* (
  source: string | File,
  center: Point,
  fresh: () => LayerId,
) {
  const html = source instanceof File ? yield* readFile(source) : source;
  const { layers, root, skipped } = yield* importHtml(html, center, fresh);

  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      const sheet = yield* commit(current.sheet, { kind: "add", layers });
      const next = yield* replace(current, sheet);
      const message = skipped ? next.message + " · Some HTML omitted" : next.message;

      return [root, { ...next, message }] as const;
    }),
  );
});

class StaleDocument extends Schema.TaggedError<StaleDocument, { readonly brand: unique symbol }>()(
  "StaleDocument",
  {},
) {}

/** A batch edits a private snapshot. Only publish it if the live file and revision still match. */
const edit = Effect.fn("document.edit")(function* (
  file: symbol,
  before: Sheet,
  commands: readonly Command[],
) {
  let sheet = before;

  for (const command of commands) sheet = yield* commit(sheet, command);

  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      if (current.file !== file || current.sheet !== before) return yield* new StaleDocument();
      const next = yield* replace(current, sheet);

      return [sheet, next] as const;
    }),
  );
});

export const session = {
  edit,
  get: () => Effect.runSync(SubscriptionRef.get(state)),
  subscribe: (listener: () => void) => {
    const fiber = Effect.runFork(
      Stream.runForEach(SubscriptionRef.changes(state), () => Effect.sync(listener)),
    );

    return () => {
      Effect.runFork(Fiber.interrupt(fiber));
    };
  },
  importHtml: (source: string | File, center: Point, fresh: () => LayerId) =>
    Effect.runPromise(
      paste(source, center, fresh).pipe(
        Effect.catchTags({
          HtmlImportError: (error) => report(error.reason),
          StorageFailure: (error) => report(error.reason),
          SchemaError: () => report("Invalid HTML layer properties"),
        }),
      ),
    ),
  dispatch: (command: Command) =>
    Effect.runSync(
      SubscriptionRef.updateEffect(state, (current) =>
        commit(current.sheet, command).pipe(
          Effect.matchEffect({
            onFailure: () => Effect.succeed({ ...current, message: "Invalid edit" }),
            onSuccess: (sheet) => replace(current, sheet),
          }),
        ),
      ),
    ),
  undo: () => step(false),
  redo: () => step(true),
  empty: () =>
    Effect.runSync(
      SubscriptionRef.updateEffect(state, (current) =>
        replace(current, { version: 1, name: "Untitled", layers: [] }, true),
      ),
    ),
  open: (file: File) =>
    Effect.runPromise(
      readFile(file).pipe(
        Effect.flatMap(readSheet),
        Effect.matchEffect({
          onFailure: (error) =>
            report(
              Predicate.isTagged(error, "StorageFailure") ? error.reason : "Invalid Draftroom file",
            ),
          onSuccess: (sheet) =>
            SubscriptionRef.updateEffect(state, (current) => replace(current, sheet, true)),
        }),
      ),
    ),
  exportSelection: (scene: Scene, layer: Layer, request: ExportRequest) =>
    Effect.runPromise(
      sendLayer(scene, layer, request).pipe(
        Effect.flatMap(report),
        Effect.catchTags({
          ClipboardFailure: () => report("Clipboard unavailable. Download the layer instead."),
          HtmlFailure: (error) => report(error.reason),
          RasterFailure: ({ reason }) =>
            report(
              {
                InvalidRegion: "Image too small. Increase the scale.",
                ImageTooLarge: "Image too large. Reduce the scale or layer size.",
                RenderFailed: "Image export failed. Try another format.",
              }[reason],
            ),
          StorageFailure: (error) => report(error.reason),
        }),
      ),
    ),
  download: () =>
    Effect.runSync(
      SubscriptionRef.get(state).pipe(
        Effect.flatMap(({ sheet }) =>
          writeSheet(sheet).pipe(
            Effect.flatMap((json) =>
              download(
                new Blob([json], { type: "application/json" }),
                sheet.name + ".draftroom.json",
              ),
            ),
          ),
        ),
        Effect.catchTags({
          StorageFailure: (error) => report(error.reason),
          SchemaError: () => report("Could not encode document"),
        }),
      ),
    ),
};
