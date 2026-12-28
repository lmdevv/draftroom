import { Effect, Schema } from "effect";
import { openRead } from "./disk.ts";

/** A font file that is gone, unreadable, or not what its header says. */
export class FontFileError extends Schema.TaggedError<
  FontFileError,
  { readonly brand: unique symbol }
>()("FontFileError", { reason: Schema.String }) {}

/** Reads parts of a font without loading all of it. Font collections can have 100 MB and more. */
export type FontFile = {
  readonly size: number;
  /** Fails when the file ends before `offset + length`. */
  readonly read: (offset: number, length: number) => Effect.Effect<Uint8Array, FontFileError>;
};

const unreadable = () => new FontFileError({ reason: "Font file unreadable" });

/** Open a font for as long as `use` runs. */
export function withFontFile<Success, Failure>(
  path: string,
  use: (file: FontFile) => Effect.Effect<Success, Failure>,
): Effect.Effect<Success, Failure | FontFileError> {
  return Effect.acquireUseRelease(
    Effect.tryPromise({ try: () => openRead(path), catch: unreadable }),
    (handle) =>
      use({
        size: handle.size,
        read: (offset, length) =>
          offset + length > handle.size
            ? Effect.fail(unreadable())
            : Effect.tryPromise({ try: () => handle.read(offset, length), catch: unreadable }),
      }),
    (handle) => Effect.promise(() => handle.close()),
  );
}
