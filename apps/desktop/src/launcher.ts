import type { WindowBounds } from "@draftroom/editor/desktop-protocol";
import { Effect, Redacted, Schema } from "effect";
import { join } from "node:path";
import { launch } from "./system.ts";

class LaunchError extends Schema.TaggedError<LaunchError, { readonly brand: unique symbol }>()(
  "LaunchError",
  { message: Schema.String },
) {}

/** Keep the capability out of HTTP requests and referrers by using a URL fragment. */
export function windowArguments(
  url: Redacted.Redacted,
  directory: string,
  bounds: typeof WindowBounds.Type,
): readonly string[] {
  return [
    "--app=" + Redacted.value(url),
    "--user-data-dir=" + join(directory, "chromium"),
    "--window-position=" + String(bounds.x) + "," + String(bounds.y),
    "--window-size=" + String(bounds.width) + "," + String(bounds.height),
    "--load-extension=" + join(import.meta.dirname, "../extension"),
    "--disable-background-networking",
    "--disable-background-mode",
    "--disable-component-update",
    "--disable-sync",
    "--no-first-run",
    "--no-default-browser-check",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  ];
}

/** The browser process lifetime owns the application window. */
export function runWindow(
  binary: string,
  args: readonly string[],
): Effect.Effect<void, LaunchError> {
  return Effect.callback((resume) => {
    const child = launch(binary, args);

    const fail = () =>
      resume(
        Effect.fail(
          new LaunchError({
            message: "Could not launch Chromium. Set DRAFTROOM_CHROMIUM to its executable path.",
          }),
        ),
      );

    child.once("error", fail);
    child.once("exit", (code) => (code === 0 ? resume(Effect.void) : fail()));

    return Effect.sync(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    });
  });
}
