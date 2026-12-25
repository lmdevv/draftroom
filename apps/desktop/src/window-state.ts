import { WindowBounds } from "@draftroom/editor/desktop-protocol";
import { Effect, Option, Schema, Semaphore } from "effect";
import { isAbsolute, join } from "node:path";
import { atomicWrite, prepareDirectory, readText } from "./disk.ts";

/** Default stable loopback port for Draftroom Desktop (distinct from Paper's 29979). */
const DEFAULT_DESKTOP_PORT = 41790;

const Port = Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 }));

const decodePortEnv = Schema.decodeUnknownOption(
  Schema.FiniteFromString.pipe(Schema.decodeTo(Port)),
);

/** File commands accept only absolute paths to Draftroom documents. */
export const DocumentPath = Schema.String.check(
  Schema.makeFilter(
    (path) => isAbsolute(path) && !path.includes("\0") && /\.draftroom$/i.test(path),
  ),
).pipe(Schema.brand("DocumentPath"));

const State = Schema.Struct({
  bounds: WindowBounds,
  recent: Schema.Array(DocumentPath),
  port: Schema.optionalKey(Port),
});

const decodeState = Schema.decodeEffect(Schema.fromJsonString(State), {
  onExcessProperty: "error",
});

/** Report operation-specific recovery instructions without exposing private paths. */
export class DiskError extends Schema.TaggedError<DiskError, { readonly brand: unique symbol }>()(
  "DiskError",
  { message: Schema.String },
) {}

/** Translate platform rejections at the disk boundary. */
export function disk<A>(message: string, task: () => Promise<A>): Effect.Effect<A, DiskError> {
  return Effect.tryPromise({ try: task, catch: () => new DiskError({ message }) });
}

/** One writer serializes bounds and recent-file updates with document commands. */
export const windowState = Effect.fn("window.restore")(function* (directory: string) {
  const path = join(directory, "window.json");
  yield* disk("Cannot create the desktop profile.", () => prepareDirectory(directory));
  const source = yield* disk("Cannot read window settings.", () => readText(path));

  let state: typeof State.Type =
    source === null
      ? { bounds: { x: 48, y: 48, width: 1280, height: 840 }, recent: [] }
      : yield* decodeState(source).pipe(
          Effect.mapError(
            () =>
              new DiskError({
                message: "Invalid window.json. Repair or move it to start Draftroom.",
              }),
          ),
        );

  const lock = Semaphore.makeUnsafe(1);
  const listeners = new Set<(recent: readonly (typeof DocumentPath.Type)[]) => void>();

  const commit = Effect.fn("window.persist")(function* (
    update: (current: typeof State.Type) => typeof State.Type,
  ) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const next = update(state);
        yield* disk("Could not save window settings.", () =>
          atomicWrite(path, JSON.stringify(next)),
        );
        const recentChanged = next.recent !== state.recent;
        state = next;

        if (recentChanged) {
          for (const listener of listeners) listener(state.recent);
        }
      }),
    );
  });

  return {
    current: () => state,
    preferredPort: () => {
      const envPort = process.env.DRAFTROOM_PORT;

      if (envPort !== undefined && envPort.length > 0) {
        const parsed = decodePortEnv(envPort);

        if (Option.isSome(parsed)) return parsed.value;
      }

      return state.port ?? DEFAULT_DESKTOP_PORT;
    },
    setPort: (port: typeof Port.Type) => commit((current) => ({ ...current, port })),
    move: (bounds: typeof WindowBounds.Type) => commit((current) => ({ ...current, bounds })),
    remember: (file: typeof DocumentPath.Type) =>
      commit((current) => ({
        ...current,
        recent: [file, ...current.recent.filter((item) => item !== file)].slice(0, 12),
      })),
    onRecentChange: (listener: (recent: readonly (typeof DocumentPath.Type)[]) => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
});
