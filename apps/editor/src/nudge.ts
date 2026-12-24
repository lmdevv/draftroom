import { Schema } from "effect";
import { useLocalPreference } from "./preferences.ts";

const distance = Schema.Finite.check(Schema.isGreaterThan(0));

/** Check whether a nudge distance is a finite positive number. */
export const isNudgeDistance = Schema.is(distance);

const stepsSchema = Schema.Struct({ small: distance, large: distance });

type Steps = typeof stepsSchema.Type;

const defaults: Steps = { small: 1, large: 8 };

const nudgePreference = {
  key: "draftroom.nudge.v1",
  codec: Schema.fromJsonString(stepsSchema),
  defaultValue: defaults,
  readWarning: "Could not read nudge settings. Using defaults until you change a value.",
  saveWarning: "Could not save nudge settings. Changes apply to this tab only.",
};

/** Browser-persisted small and large nudge distances and storage warning for the active tab. */
export type NudgeSettings = {
  /** Small and large arrow-key nudge distances in canvas pixels. */
  readonly steps: Steps;
  /** Storage warning shown after a read or save failure, or `null` when healthy. */
  readonly warning: string | null;
  /** Apply updated nudge distances to this tab and persist them when storage is available. */
  readonly update: (steps: Steps) => void;
};

/** Save only explicit edits. A failed write still applies to this tab. */
export function useNudgeSettings(): NudgeSettings {
  const { value: steps, warning, update } = useLocalPreference(nudgePreference);

  return { steps, warning, update };
}
