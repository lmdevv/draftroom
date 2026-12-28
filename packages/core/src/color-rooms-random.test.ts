import { assert, describe, it } from "@effect/vitest";
import { Config, Data, Effect, Result } from "effect";
import { roomMembers, runColorRoom } from "./random-color-rooms.ts";
import { randomFrom } from "./random-layers.ts";

/**
 * Run many more rooms with `COLOR_ROOMS=1000`, and other ones with `COLOR_ROOMS_FROM=5000`.
 */
const amount = Config.all({
  count: Config.Int("COLOR_ROOMS").pipe(Config.withDefault(12)),
  from: Config.Int("COLOR_ROOMS_FROM").pipe(Config.withDefault(1)),
});

class RoomFailed extends Data.TaggedError("RoomFailed")<{
  readonly seed: number;
  readonly cause: unknown;
}> {}

describe("random color token edits in shared rooms", () => {
  it.effect(
    "show everyone what the same edits give in a local file",
    () =>
      Effect.gen(function* () {
        const { count, from } = yield* amount;
        const edits = new Map<string, number>();
        const failures: string[] = [];

        for (let seed = from; seed < from + count; seed += 1) {
          const result = yield* Effect.result(
            Effect.try({
              try: () => runColorRoom(randomFrom(seed), roomMembers(seed), 40),
              catch: (cause) => new RoomFailed({ seed, cause }),
            }),
          );

          if (Result.isFailure(result)) {
            failures.push("room " + String(seed) + ": " + String(result.failure.cause));
            continue;
          }

          for (const [name, times] of result.success.edits)
            edits.set(name, (edits.get(name) ?? 0) + times);
        }

        yield* Effect.log(String(count) + " rooms, " + JSON.stringify([...edits]));
        assert.deepStrictEqual(failures.slice(0, 5), [], String(failures.length) + " rooms failed");
        assert.isAtLeast(edits.size, 12);
      }),
    3_600_000,
  );
});
