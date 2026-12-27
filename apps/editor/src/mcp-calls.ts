import { Effect, Fiber, Schema } from "effect";
import { EditCall, FileCall, type Query, type Reply } from "./mcp-protocol.ts";

const isEdit = Schema.is(EditCall);

const isFileCall = Schema.is(FileCall);

type CallRunner = {
  readonly run: (query: typeof Query.Type, answer: Effect.Effect<Reply>) => void;
  readonly cancel: (id: string) => void;
};

/**
 * Run the calls of one connection until it ends, and let the agent cancel the ones that only read.
 *
 * An edit always finishes. Stopping it halfway could lose paid artwork, and the agent was already
 * told that its outcome is unknown.
 *
 * @param lifetime - Stops every running call when the connection closes.
 */
export function createCallRunner(lifetime: AbortSignal): CallRunner {
  const reads = new Map<string, Fiber.Fiber<Reply>>();

  return {
    run({ id, call }, answer) {
      const fiber = Effect.runFork(answer, { signal: lifetime });

      if (isEdit(call) || isFileCall(call)) return;
      reads.set(id, fiber);
      fiber.addObserver(() => reads.delete(id));
    },
    cancel(id) {
      const fiber = reads.get(id);

      if (fiber !== undefined) Effect.runFork(Fiber.interrupt(fiber));
    },
  };
}
