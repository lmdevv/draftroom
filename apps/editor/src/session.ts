import { Effect, Option, Schema } from "effect";
import { commit, readSheet, writeSheet, type Sheet, type Command } from "@draftroom/core";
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

const initial = Effect.runSync(Effect.option(load()));

const readable = Option.isSome(initial);

let state = {
  sheet: Option.getOrElse(initial, () => sample),
  message: readable ? "Local file" : "Could not load. Autosave paused.",
  undo: false,
  redo: false,
};

const past: Sheet[] = [];

const future: Sheet[] = [];

const subscribers = new Set<() => void>();

function notify(sheet: Sheet, message: string) {
  state = { sheet, message, undo: past.length > 0, redo: future.length > 0 };

  for (const subscriber of subscribers) subscriber();
}

function publish(sheet: Sheet) {
  if (!readable) {
    notify(sheet, "Autosave paused. Download a copy.");

    return;
  }

  const saved = Effect.runSync(Effect.isSuccess(save(sheet)));
  notify(sheet, saved ? "Saved locally" : "Unsaved. Download a copy.");
}

function replace(sheet: Sheet) {
  past.push(state.sheet);

  if (past.length > 100) past.shift();
  future.length = 0;
  publish(sheet);
}

function step(from: Sheet[], to: Sheet[]) {
  const target = from.pop();

  if (target !== undefined) {
    to.push(state.sheet);
    publish(target);
  }
}

export const session = {
  get: () => state,
  subscribe: (listener: () => void) => {
    subscribers.add(listener);

    return () => {
      subscribers.delete(listener);
    };
  },
  dispatch: (command: Command) => {
    const result = Effect.runSync(Effect.option(commit(state.sheet, command)));

    if (Option.isSome(result)) replace(result.value);
    else notify(state.sheet, "Invalid edit");
  },
  undo: () => step(past, future),
  redo: () => step(future, past),
  empty: () => replace({ version: 1, name: "Untitled", layers: [] }),
  open: (file: File) =>
    Effect.runPromise(
      Effect.tryPromise({
        try: () => file.text(),
        catch: () => new StorageFailure({ reason: "Read failed" }),
      }).pipe(
        Effect.flatMap(readSheet),
        Effect.match({
          onFailure: () => notify(state.sheet, "Invalid Draftroom file"),
          onSuccess: replace,
        }),
      ),
    ),
  download: () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([Effect.runSync(writeSheet(state.sheet))], { type: "application/json" }),
    );
    a.download = state.sheet.name + ".draftroom.json";
    a.click();
    const url = a.href;
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
