import {
  designSchema,
  designWriter,
  fromSheet,
  readDesign,
  writeDesign,
  type DesignFile,
} from "@draftroom/core";
import { Effect, Schema } from "effect";
import { changeFile, directory, firstFile, type Directory, FileId } from "./file-directory.ts";
import { sample } from "./sample.ts";

const documentKey = "draftroom.document.v1";

const libraryKey = "draftroom.files.v1";

/** Recoverable browser storage or file operation failure. */
export class StorageFailure extends Schema.TaggedError<
  StorageFailure,
  { readonly brand: unique symbol }
>()("StorageFailure", {
  reason: Schema.String,
}) {}

const archive = Schema.fromJsonString(
  Schema.Struct({
    directory,
    switching: Schema.optionalKey(Schema.Struct({ previous: FileId, target: designSchema })),
  }),
);

const encode = Schema.encodeEffect(archive);

const decode = Schema.decodeUnknownEffect(archive, { onExcessProperty: "error" });

/** Another tab wrote the files after this one last read them. */
export class FilesChanged extends Schema.TaggedError<
  FilesChanged,
  { readonly brand: unique symbol }
>()("FilesChanged", {}) {}

function storage<A>(action: () => A, reason: string) {
  return Effect.try({ try: action, catch: () => new StorageFailure({ reason }) });
}

function read() {
  return { document: localStorage.getItem(documentKey), archive: localStorage.getItem(libraryKey) };
}

let saved: ReturnType<typeof read>;

/** The file whose design is in the working slot, as this tab last read or wrote it. */
let slotFile: FileId | undefined;

/** Every edit writes the open document again, so this one keeps the text of unchanged layers. */
const writeOpenDesign = designWriter();

/** Edits within this time share one write of the file list, which holds every other design. */
const editTimeStepMs = 60_000;

/** When the open file was last edited, as the stored file list has it. */
let savedEditTime: number | undefined;

const loadDirectory = Effect.fn("files.directory")(function* (design: DesignFile) {
  if (saved.archive === null) return firstFile();

  const contents = yield* decode(saved.archive);
  const { directory: next, switching } = contents;

  if (!switching) return next;

  // An interrupted switch has both designs. The working document is the commit point.
  const prior = next.files.find((file) => file.id === switching.previous);

  if (!prior) return yield* new StorageFailure({ reason: "Invalid file switch" });
  const committed = saved.document === (yield* writeDesign(switching.target));

  if (!committed && (yield* writeDesign(design)) !== (yield* writeDesign(prior.design))) {
    return yield* new StorageFailure({ reason: "Unexpected working document" });
  }

  const recovered = committed ? next : changeFile(next, switching.target, prior);
  const encoded = yield* encode({ directory: recovered });
  yield* storage(() => localStorage.setItem(libraryKey, encoded), "Could not restore files");
  saved = { ...saved, archive: encoded };

  return recovered;
});

/** Preserve access to the working document even when its directory needs recovery. */
export const loadFiles = Effect.fn("files.load")(function* () {
  saved = yield* storage(read, "Storage unavailable");
  const design = saved.document === null ? fromSheet(sample) : yield* readDesign(saved.document);

  return yield* loadDirectory(design).pipe(
    Effect.match({
      onFailure: () => ({
        design,
        directory: firstFile(),
        readable: false,
        message: "Could not load files. Autosave paused.",
      }),
      onSuccess: (files) => {
        savedEditTime = files.current.updatedAt;
        slotFile = files.current.id;

        return { design, directory: files, readable: true, message: "Local file" };
      },
    }),
  );
});

function unchanged() {
  const current = read();

  return current.document === saved.document && current.archive === saved.archive;
}

function editTimeIsOld(edited: number | undefined) {
  return (
    edited !== undefined &&
    (savedEditTime === undefined || Math.abs(edited - savedEditTime) > editTimeStepMs)
  );
}

/**
 * Save the design of the file that `files` has open. The working slot belongs to one file at a time,
 * so the design of another one first moves the stored file to the list, with both designs staged.
 * Edits update the slot alone, and now and then the time of the last one. `list` saves a change to
 * the other files.
 */
export const saveFiles = Effect.fn("files.save")(function* (
  design: DesignFile,
  files: Directory,
  list: boolean,
) {
  const previous = slotFile;

  if (previous === undefined) return yield* new StorageFailure({ reason: "Files not loaded" });
  const moves = previous !== files.current.id;
  const update = list || moves;
  const document = yield* writeOpenDesign(design);

  const next =
    update || editTimeIsOld(files.current.updatedAt)
      ? yield* encode({ directory: files })
      : saved.archive;

  const switching = moves
    ? yield* encode({ directory: files, switching: { previous, target: design } })
    : null;

  if (!(yield* storage(unchanged, "Storage unavailable"))) return yield* new FilesChanged();

  return yield* storage(() => {
    if (switching !== null) {
      localStorage.setItem(libraryKey, switching);

      try {
        localStorage.setItem(documentKey, document);
      } catch (error) {
        if (saved.archive === null) localStorage.removeItem(libraryKey);
        else localStorage.setItem(libraryKey, saved.archive);
        throw error;
      }
    } else if (!update) {
      localStorage.setItem(documentKey, document);
      saved = { ...saved, document };
    }

    if (next !== null && next !== saved.archive) {
      try {
        localStorage.setItem(libraryKey, next);
      } catch (error) {
        // The edit itself is stored. Its time can wait for the next one.
        if (update) throw error;
        savedEditTime = files.current.updatedAt;

        return;
      }

      savedEditTime = files.current.updatedAt;
    }

    saved = { document: update && switching === null ? saved.document : document, archive: next };
    slotFile = files.current.id;
  }, "Save failed");
});
