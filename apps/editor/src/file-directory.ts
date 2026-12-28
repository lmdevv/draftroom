import { FileId, LayerId, designSchema, type DesignFile } from "@draftroom/core";
import { Schema, Struct } from "effect";
import { archivedFolders, FolderId, Folders } from "./file-folders.ts";

export { FileId };

const timestamp = Schema.Finite.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

const location = {
  id: FileId,
  folder: Schema.NullOr(FolderId),
  cover: Schema.optionalKey(LayerId),
  createdAt: Schema.optionalKey(timestamp),
  updatedAt: Schema.optionalKey(timestamp),
};

const archived = Schema.optionalKey(Schema.Literal(true));

/** The dashboard metadata of the open file, whose design is kept elsewhere. */
export const fileLocation = Schema.Struct(location);

/** What the dashboard knows about any other file besides its content. */
export const storedLocation = Schema.Struct({ ...location, archived });

/** A stored design and its dashboard metadata. */
export const fileEntry = Schema.Struct({ ...storedLocation.fields, design: designSchema });

/** A stored design and its dashboard metadata. */
export type FileEntry = typeof fileEntry.Type;

/** The directory with this thumbnail choice, or without one, for some of its files. */
export function withCover(
  directory: Directory,
  ids: ReadonlySet<FileId>,
  cover: LayerId | undefined,
): Directory {
  const chosen = cover === undefined ? {} : { cover };
  const { current, files } = directory;

  return {
    ...directory,
    current: ids.has(current.id) ? { ...Struct.omit(current, ["cover"]), ...chosen } : current,
    files: files.some((file) => ids.has(file.id))
      ? files.map((file) =>
          ids.has(file.id) ? { ...Struct.omit(file, ["cover"]), ...chosen } : file,
        )
      : files,
  };
}

type Placed = Pick<typeof fileLocation.Type, "id" | "folder">;

/** A file must have one reachable location. The open file cannot be inside an archive. */
export function everyFileReachable({
  current,
  files,
  folders,
}: {
  readonly current: Placed;
  readonly files: readonly Placed[];
  readonly folders: typeof Folders.Type;
}): boolean {
  const ids = new Set<FileId>();
  const parents = new Set(folders.map((folder) => folder.id));

  for (const file of [current, ...files]) {
    if (ids.has(file.id) || (file.folder !== null && !parents.has(file.folder))) return false;
    ids.add(file.id);
  }

  return current.folder === null || !archivedFolders(folders).has(current.folder);
}

/** Whether a file is in the archive, on its own or with one of the folders around it. */
export function inArchive(
  { archived: own, folder }: Pick<FileEntry, "archived" | "folder">,
  folders: typeof Folders.Type,
): boolean {
  return own === true || (folder !== null && archivedFolders(folders).has(folder));
}

/** The files and folders of the dashboard. */
export const directory = Schema.Struct({
  current: fileLocation,
  files: Schema.Array(fileEntry),
  folders: Folders,
}).check(Schema.makeFilter(everyFileReachable));

/** The files as one tab sees them. `current` is the file open in it, whose design is on the canvas. */
export type Directory = typeof directory.Type;

/** Give an existing single-document session a stable identity without writing to storage. */
export function firstFile(): Directory {
  return { current: { id: FileId.make("first"), folder: null }, files: [], folders: [] };
}

/** Put the outgoing design first in the list and open the chosen file. */
export function changeFile(before: Directory, design: DesignFile, target: FileEntry): Directory {
  return {
    current: Struct.omit(target, ["design", "archived"]),
    files: [{ ...before.current, design }, ...before.files.filter((file) => file.id !== target.id)],
    folders: before.folders,
  };
}
