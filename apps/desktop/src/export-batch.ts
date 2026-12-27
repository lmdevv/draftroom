import { existsSync } from "node:fs";
import { extname, join } from "node:path";

/** A running export of several files into one folder. */
export type ExportBatch = {
  readonly folder: string;
  readonly taken: Set<string>;
  saved: number;
  /** Known once the editor has handed over every file. */
  expected: number | undefined;
};

export const startExportBatch = (folder: string): ExportBatch => ({
  folder,
  taken: new Set(),
  saved: 0,
  expected: undefined,
});

/** Where the next file goes. A file that is already there keeps its content. */
export function nextExportPath(batch: ExportBatch, name: string): string {
  const extension = extname(name);
  const stem = name.slice(0, name.length - extension.length);
  let path = join(batch.folder, name);

  for (let copy = 2; batch.taken.has(path.toLowerCase()) || existsSync(path); copy++)
    path = join(batch.folder, stem + " (" + String(copy) + ")" + extension);

  batch.taken.add(path.toLowerCase());
  batch.saved++;

  return path;
}
