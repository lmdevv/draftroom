import { LayerId } from "@draftroom/core";
import { Deferred, Effect } from "effect";
import { expect, it } from "vitest";
import { createCallRunner } from "./mcp-calls.ts";

const read = { name: "get_node_info", arguments: { nodeIds: [LayerId.make("card")] } } as const;

const edit = { name: "delete_nodes", arguments: { nodeIds: [LayerId.make("card")] } } as const;

/** Report how a call ended once `finish` lets it, or when something stops it first. */
function call(id: string, finish: Deferred.Deferred<void>) {
  const outcome = Deferred.makeUnsafe<"finished" | "stopped">();

  const answer = Deferred.await(finish).pipe(
    Effect.andThen(Deferred.succeed(outcome, "finished")),
    Effect.as({ id, isError: false, data: {} }),
    Effect.onInterrupt(() => Deferred.succeed(outcome, "stopped")),
  );

  return { answer, outcome: Deferred.await(outcome) };
}

it("stops only the cancelled read and lets edits finish", async () => {
  const calls = createCallRunner(new AbortController().signal);
  const finish = Deferred.makeUnsafe<void>();

  const [first, second, change] = [
    call("first", finish),
    call("second", finish),
    call("change", finish),
  ];

  calls.run({ id: "first", call: read }, first.answer);
  calls.run({ id: "second", call: read }, second.answer);
  calls.run({ id: "change", call: edit }, change.answer);

  calls.cancel("first");
  calls.cancel("change");
  calls.cancel("unknown");
  expect(await Effect.runPromise(first.outcome)).toBe("stopped");

  await Effect.runPromise(Deferred.succeed(finish, undefined));
  expect(await Effect.runPromise(second.outcome)).toBe("finished");
  expect(await Effect.runPromise(change.outcome)).toBe("finished");
});

it("stops every running call when the connection ends", async () => {
  const lifetime = new AbortController();
  const calls = createCallRunner(lifetime.signal);
  const finish = Deferred.makeUnsafe<void>();
  const [first, change] = [call("first", finish), call("change", finish)];

  calls.run({ id: "first", call: read }, first.answer);
  calls.run({ id: "change", call: edit }, change.answer);
  lifetime.abort();

  expect(await Effect.runPromise(first.outcome)).toBe("stopped");
  expect(await Effect.runPromise(change.outcome)).toBe("stopped");
});
