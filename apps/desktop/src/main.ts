import { runMain } from "@effect/platform-node/NodeRuntime";
import { Config, Effect, Redacted } from "effect";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
import { startDesktop } from "./host.ts";
import { runWindow, windowArguments } from "./launcher.ts";

const app = Effect.gen(function* () {
  const directory = yield* Config.NonEmptyString("DRAFTROOM_PROFILE").pipe(
    Config.withDefault(join(homedir(), ".draftroom")),
  );

  const chromium = yield* Config.NonEmptyString("DRAFTROOM_CHROMIUM").pipe(
    Config.withDefault("chromium"),
  );

  const host = yield* startDesktop(
    resolve(directory),
    resolve(import.meta.dirname, "../../editor/dist"),
  );

  // A supervising process can supply its own Chromium window without logging the launch URL.
  if (process.send && process.argv.includes("--serve")) {
    process.send(Redacted.value(host.url));

    return yield* Effect.callback<void>((resume) => {
      process.once("disconnect", () => resume(Effect.void));
    });
  }

  return yield* runWindow(chromium, windowArguments(host.url, directory, host.bounds));
});

runMain(Effect.scoped(app));
