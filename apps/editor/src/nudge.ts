import { useState } from "react";
import { Effect, Schema } from "effect";

const storageKey = "draftroom.nudge.v1";

const distance = Schema.Finite.check(Schema.isGreaterThan(0));

export const isNudgeDistance = Schema.is(distance);

const stepsSchema = Schema.Struct({ small: distance, large: distance });

const json = Schema.fromJsonString(stepsSchema);

type Steps = typeof stepsSchema.Type;

const defaults: Steps = { small: 1, large: 8 };

type NudgeState = {
  readonly steps: Steps;
  readonly warning: string | null;
};

export type NudgeSettings = NudgeState & { readonly update: (steps: Steps) => void };

class NudgeStorageError extends Schema.TaggedError<
  NudgeStorageError,
  { readonly brand: unique symbol }
>()("NudgeStorageError", {}) {}

const load = Effect.fn("nudge.load")(function* () {
  const encoded = yield* Effect.try({
    try: () => localStorage.getItem(storageKey),
    catch: () => new NudgeStorageError(),
  });

  return encoded === null ? defaults : yield* Schema.decodeEffect(json)(encoded);
});

const save = Effect.fn("nudge.save")(function* (steps: Steps) {
  const encoded = yield* Schema.encodeEffect(json)(steps);
  yield* Effect.try({
    try: () => localStorage.setItem(storageKey, encoded),
    catch: () => new NudgeStorageError(),
  });
});

function readInitialState(): NudgeState {
  return Effect.runSync(
    load().pipe(
      Effect.match({
        onFailure: () => ({
          steps: defaults,
          warning: "Could not read nudge settings. Using defaults until you change a value.",
        }),
        onSuccess: (steps) => ({ steps, warning: null }),
      }),
    ),
  );
}

/** Save only explicit edits. A failed write still applies to this tab. */
export function useNudgeSettings(): NudgeSettings {
  const [state, setState] = useState(readInitialState);

  function update(steps: Steps) {
    const warning = Effect.runSync(
      save(steps).pipe(
        Effect.match({
          onFailure: () => "Could not save nudge settings. Changes apply to this tab only.",
          onSuccess: () => null,
        }),
      ),
    );

    setState({ steps, warning });
  }

  return { ...state, update };
}
