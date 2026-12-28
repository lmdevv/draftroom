import { LayerId } from "@draftroom/core";
import { Effect, Option, Schema, Semaphore } from "effect";
import { join } from "node:path";
import {
  atomicCopyFile,
  atomicWrite,
  fileIdentity,
  pathExists,
  readText,
  removeFile,
} from "./disk.ts";
import { disk, DocumentPath } from "./window-state.ts";

type Path = typeof DocumentPath.Type;

const Choice = Schema.Struct({
  path: DocumentPath,
  cover: LayerId,
  /** The file itself, so that the choice is found again after the file was moved. */
  file: Schema.optionalKey(Schema.String),
});

type Choice = typeof Choice.Type;

const Choices = Schema.Struct({ version: Schema.Literal(1), files: Schema.Array(Choice) });

const decodeChoices = Schema.decodeUnknownOption(Schema.fromJsonString(Choices), {
  onExcessProperty: "error",
});

/** Later versions can write a list of another shape. Only its number is read here. */
const decodeVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ version: Schema.Int })),
);

/** Enough for every file a person still opens. The files chosen longest ago go first. */
const MAX_CHOICES = 1000;

const notSaved =
  "Could not save the thumbnail choice. It is kept until Draftroom closes. Check free space and permissions.";

const newerList =
  "The thumbnail choices were saved by a newer version of Draftroom. They stay as they are, and choices made here are kept until Draftroom closes.";

const identity = (file: Path) =>
  disk("Cannot read this document.", () => fileIdentity(file)).pipe(Effect.option);

/**
 * Read the choices. A file that does not make sense is put aside and never written over. One from
 * a newer version stays where it is, for that version.
 */
const load = Effect.fn("thumbnails.load")(function* (path: string) {
  const source = yield* disk("Cannot read the thumbnail choices.", () => readText(path));

  if (source === null) return { choices: [], problem: undefined, refusal: undefined };
  const decoded = decodeChoices(source);

  if (Option.isSome(decoded))
    return { choices: decoded.value.files, problem: undefined, refusal: undefined };
  const stored = decodeVersion(source);

  if (Option.isSome(stored) && stored.value.version > 1)
    return { choices: [], problem: newerList, refusal: newerList };
  const aside = path.replace(/\.json$/, ".damaged-" + String(Date.now()) + ".json");

  yield* disk("Cannot put the damaged thumbnail choices aside.", async () => {
    await atomicCopyFile(path, aside);
    await removeFile(path);
  });

  return {
    choices: [],
    problem: "The thumbnail choices were damaged. They were kept in " + aside,
    refusal: undefined,
  };
});

/** Which artboard stands for each file on disk, for every tab and window of the app. */
export const thumbnailStore = Effect.fn("thumbnails.open")(function* (directory: string) {
  const path = join(directory, "thumbnails.json");

  const loaded = yield* load(path).pipe(
    Effect.catchTag("DiskError", ({ message }) =>
      Effect.succeed({ choices: [], problem: message, refusal: notSaved }),
    ),
  );

  let choices: readonly Choice[] = loaded.choices;
  const lock = Semaphore.makeUnsafe(1);

  const keep = (next: readonly Choice[]) =>
    Effect.suspend(() => {
      choices = next;

      return disk(loaded.refusal ?? notSaved, async () => {
        if (loaded.refusal !== undefined) throw new Error("The choices on disk must stay");
        await atomicWrite(path, JSON.stringify({ version: 1, files: next }));
      });
    });

  const peek = (file: string) => choices.find((choice) => choice.path === file)?.cover;

  /** The choice for a file that was just opened or written, also when it was moved before. */
  const find = Effect.fn("thumbnails.find")(function* (file: Path) {
    const id = yield* identity(file);

    if (Option.isNone(id)) return peek(file);
    let found = choices.find((choice) => choice.path === file);

    if (found === undefined) {
      found = choices.find((choice) => choice.file === id.value);

      if (found === undefined) return undefined;
      const { path: before } = found;

      // A second name for the same file does not take the choice from the first one.
      const stillThere = yield* disk("Cannot read this document.", () => pathExists(before)).pipe(
        Effect.orElseSucceed(() => true),
      );

      if (stillThere) return undefined;
    } else if (found.file === id.value) return found.cover;

    const next = { path: file, cover: found.cover, file: id.value };

    // Nothing that the person did is lost when this fails, so it does not stop the file.
    yield* keep(choices.map((choice) => (choice === found ? next : choice))).pipe(Effect.option);

    return next.cover;
  });

  const choose = Effect.fn("thumbnails.choose")(function* (file: Path, cover: LayerId | null) {
    const others = choices.filter((choice) => choice.path !== file);

    if (cover === null) {
      if (others.length !== choices.length) yield* keep(others);

      return;
    }

    const id = yield* identity(file);

    yield* keep(
      [{ path: file, cover, ...(Option.isSome(id) && { file: id.value }) }, ...others].slice(
        0,
        MAX_CHOICES,
      ),
    );
  });

  return {
    /** What to tell the person about the choices of earlier sessions. */
    problem: loaded.problem,
    /** The choice for a path, without looking at the disk. */
    peek,
    find: (file: Path) => lock.withPermit(find(file)),
    choose: (file: Path, cover: LayerId | null) => lock.withPermit(choose(file, cover)),
  };
});

/** Which artboard stands for each file on disk. */
export type ThumbnailStore = Effect.Success<ReturnType<typeof thumbnailStore>>;
