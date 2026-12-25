import {
  LayerId,
  designSchema,
  fromSheet,
  readDesign,
  writeDesign,
  type DesignFile,
} from "@draftroom/core";
import { Effect, Schema, Struct } from "effect";
import { FolderId, Folders } from "./file-folders.ts";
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

/** Stable within a browser library, independent of document contents. */
export const FileId = Schema.NonEmptyString.pipe(Schema.brand("FileId"));

/** Identifies one local copy across editor sessions. */
export type FileId = typeof FileId.Type;

const location = {
  id: FileId,
  folder: Schema.NullOr(FolderId),
  cover: Schema.optionalKey(LayerId),
};

const entry = Schema.Struct({ ...location, design: designSchema });

/** A stored design and its dashboard metadata. */
export type FileEntry = typeof entry.Type;

const directory = Schema.Struct({
  current: Schema.Struct(location),
  files: Schema.Array(entry),
  folders: Folders,
}).check(
  Schema.makeFilter(({ current, files, folders }) => {
    const ids = new Set<FileId>();
    const parents = new Set(folders.map((folder) => folder.id));

    for (const file of [current, ...files]) {
      if (ids.has(file.id) || (file.folder !== null && !parents.has(file.folder))) return false;
      ids.add(file.id);
    }

    return true;
  }),
);

/** The working document stays in its own autosave slot. */
export type Directory = typeof directory.Type;

const archive = Schema.fromJsonString(
  Schema.Struct({
    directory,
    switching: Schema.optionalKey(Schema.Struct({ previous: FileId, target: designSchema })),
  }),
);

const encode = Schema.encodeEffect(archive);

const decode = Schema.decodeUnknownEffect(archive, { onExcessProperty: "error" });

/** Give an existing single-document session a stable identity without writing to storage. */
export function firstFile(): Directory {
  return { current: { id: FileId.make("first"), folder: null }, files: [], folders: [] };
}

/** Archive the outgoing design and promote the chosen file to the working slot. */
export function changeFile(before: Directory, design: DesignFile, target: FileEntry): Directory {
  return {
    current: Struct.omit(target, ["design"]),
    files: [{ ...before.current, design }, ...before.files.filter((file) => file.id !== target.id)],
    folders: before.folders,
  };
}

function storage<A>(action: () => A, reason: string) {
  return Effect.try({ try: action, catch: () => new StorageFailure({ reason }) });
}

function read() {
  return { document: localStorage.getItem(documentKey), archive: localStorage.getItem(libraryKey) };
}

let saved: ReturnType<typeof read>;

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
      onSuccess: (files) => ({ design, directory: files, readable: true, message: "Local file" }),
    }),
  );
});

function unchanged() {
  const current = read();

  return current.document === saved.document && current.archive === saved.archive;
}

/** Update the working document alone for edits. Stage both designs before switching files. */
export const saveFiles = Effect.fn("files.save")(function* (
  design: DesignFile,
  update?: { directory: Directory; previous: FileId },
) {
  const document = yield* writeDesign(design);
  const next = update ? yield* encode({ directory: update.directory }) : saved.archive;

  const switching =
    update && update.previous !== update.directory.current.id
      ? yield* encode({
          directory: update.directory,
          switching: { previous: update.previous, target: design },
        })
      : null;

  if (!(yield* storage(unchanged, "Storage unavailable")))
    return yield* new StorageFailure({ reason: "Files changed in another tab" });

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
    } else if (!update) localStorage.setItem(documentKey, document);

    if (update && next !== null) localStorage.setItem(libraryKey, next);
    saved = { document: update && switching === null ? saved.document : document, archive: next };
  }, "Save failed");
});
