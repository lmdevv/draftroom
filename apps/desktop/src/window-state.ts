import { WindowBounds } from "@draftroom/editor/desktop-protocol";
import { Effect, Schema } from "effect";
import { isAbsolute, join } from "node:path";
import { atomicWrite, prepareDirectory, readText } from "./disk.ts";

/** File commands accept only absolute paths to Draftroom documents. */
export const DocumentPath = Schema.String.check(
  Schema.makeFilter(
    (path) => isAbsolute(path) && !path.includes("\0") && /\.draftroom$/i.test(path),
  ),
).pipe(Schema.brand("DocumentPath"));

const State = Schema.Struct({ bounds: WindowBounds, recent: Schema.Array(DocumentPath) });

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

  const commit = Effect.fn("window.persist")(function* (next: typeof State.Type) {
    yield* disk("Could not save window settings.", () => atomicWrite(path, JSON.stringify(next)));
    state = next;
  });

  return {
    current: () => state,
    move: (bounds: typeof WindowBounds.Type) => commit({ ...state, bounds }),
    remember: (file: typeof DocumentPath.Type) =>
      commit({
        ...state,
        recent: [file, ...state.recent.filter((item) => item !== file)].slice(0, 12),
      }),
  };
});
