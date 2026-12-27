import type { DesignFile } from "@draftroom/core";
import type { Directory, FileId } from "./file-directory.ts";

/** What the desktop app knows about the copy on disk of one dashboard file. */
export type DiskCopy = {
  /** Empty until the file has its own place on disk. */
  readonly path: string;
  /** The design as last opened or saved, or null when the file holds unsaved work. */
  readonly saved: DesignFile | null;
  /** True when another program changed the copy on disk. */
  readonly conflict: boolean;
};

/** The disk copies of the files in one tab. A path belongs to one file at most. */
export type DiskCopies = ReadonlyMap<FileId, DiskCopy>;

const noCopy: DiskCopy = { path: "", saved: null, conflict: false };

/** The disk copy of one file. A file that was never opened or saved has no path. */
export function diskCopy(copies: DiskCopies, id: FileId): DiskCopy {
  return copies.get(id) ?? noCopy;
}

/** Change one file's disk copy. Another file with the same path loses it and must be saved elsewhere. */
export function changeDiskCopy(
  copies: DiskCopies,
  id: FileId,
  change: Partial<DiskCopy>,
): DiskCopies {
  const copy = { ...diskCopy(copies, id), ...change };
  const next = new Map(copies);

  for (const [other, { path }] of copies) {
    if (path !== "" && path === copy.path) next.set(other, noCopy);
  }

  return next.set(id, copy);
}

/** Change the disk copy that has this path, whichever file is open. */
export function changeDiskPath(
  copies: DiskCopies,
  path: string,
  change: Partial<DiskCopy>,
): DiskCopies {
  for (const [id, copy] of copies) {
    if (path !== "" && copy.path === path) return changeDiskCopy(copies, id, change);
  }

  return copies;
}

/** Whether a file that is not open holds work that is on no disk. Only this tab's memory has it. */
export function otherFilesUnsaved(
  copies: DiskCopies,
  { files }: Directory,
  unsavedComments: (id: FileId) => boolean,
): boolean {
  return files.some(
    (file) => diskCopy(copies, file.id).saved !== file.design || unsavedComments(file.id),
  );
}
