import { LayerId, designSchema, type DesignFile } from "@draftroom/core";
import { Schema, Struct } from "effect";
import { archivedFolders, FolderId, Folders } from "./file-folders.ts";

/** Stable within a browser library, independent of document contents. */
export const FileId = Schema.NonEmptyString.pipe(Schema.brand("FileId"));

/** Identifies one local copy across editor sessions. */
export type FileId = typeof FileId.Type;

const location = {
  id: FileId,
  folder: Schema.NullOr(FolderId),
  cover: Schema.optionalKey(LayerId),
};

const entry = Schema.Struct({
  ...location,
  design: designSchema,
  archived: Schema.optionalKey(Schema.Literal(true)),
});

/** A stored design and its dashboard metadata. */
export type FileEntry = typeof entry.Type;

/** A file must have one reachable location. The open file cannot be inside an archive. */
export const directory = Schema.Struct({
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

    return current.folder === null || !archivedFolders(folders).has(current.folder);
  }),
);

/** The working document stays in its own autosave slot. */
export type Directory = typeof directory.Type;

/** Give an existing single-document session a stable identity without writing to storage. */
export function firstFile(): Directory {
  return { current: { id: FileId.make("first"), folder: null }, files: [], folders: [] };
}

/** Archive the outgoing design and promote the chosen file to the working slot. */
export function changeFile(before: Directory, design: DesignFile, target: FileEntry): Directory {
  return {
    current: Struct.omit(target, ["design", "archived"]),
    files: [{ ...before.current, design }, ...before.files.filter((file) => file.id !== target.id)],
    folders: before.folders,
  };
}
