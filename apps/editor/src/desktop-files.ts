import {
  readDesignWithComments,
  writeDesignWithComments,
  type CommentThread,
  type DesignFile,
} from "@draftroom/core";
import { Effect, Struct, type Option } from "effect";
import type { TabFiles } from "./desktop-protocol.ts";
import { diskCopy, type DiskCopies, type DiskCopy } from "./disk-copies.ts";
import type { Directory, FileEntry, FileId } from "./file-directory.ts";

type Comments = {
  readonly threads: (id: FileId) => readonly CommentThread[];
  readonly unsaved: (id: FileId) => boolean;
};

type Encoded = { readonly threads: readonly CommentThread[]; readonly source: string };

/** Files that are not open rarely change, and encoding them again can be slow. */
const encodedFiles = new WeakMap<DesignFile, Encoded>();

function encodeFile(design: DesignFile, threads: readonly CommentThread[]) {
  const known = encodedFiles.get(design);

  if (known?.threads === threads) return Effect.succeed(known.source);

  return writeDesignWithComments(design, threads).pipe(
    Effect.tap((source) => Effect.sync(() => encodedFiles.set(design, { threads, source }))),
  );
}

/** Everything the desktop host needs to bring back the files of a tab besides the open one. */
export function packTabFiles(directory: Directory, copies: DiskCopies, comments: Comments) {
  const files = Effect.forEach(directory.files, (file) =>
    encodeFile(file.design, comments.threads(file.id)).pipe(
      Effect.map((source) => {
        const { path, saved, conflict } = diskCopy(copies, file.id);

        return {
          ...Struct.omit(file, ["design"]),
          source,
          path,
          dirty: saved !== file.design || comments.unsaved(file.id),
          conflict,
        };
      }),
    ),
  );

  return Effect.runSync(
    Effect.option(
      Effect.map(files, (packed): TabFiles => ({
        current: directory.current,
        files: packed,
        folders: directory.folders,
      })),
    ),
  );
}

/** The files of a tab as the editor keeps them. */
type OpenedTabFiles = {
  readonly directory: Directory;
  readonly copies: DiskCopies;
  readonly comments: ReadonlyMap<FileId, readonly CommentThread[]>;
};

/** Read back what `packTabFiles` wrote. Nothing is returned when any of the files is unreadable. */
export function unpackTabFiles({
  current,
  files,
  folders,
}: TabFiles): Option.Option<OpenedTabFiles> {
  return Effect.runSync(
    Effect.option(
      Effect.gen(function* () {
        const entries: FileEntry[] = [];
        const copies = new Map<FileId, DiskCopy>();
        const comments = new Map<FileId, readonly CommentThread[]>();

        for (const file of files) {
          const content = yield* readDesignWithComments(file.source);

          entries.push({
            ...Struct.omit(file, ["source", "path", "dirty", "conflict"]),
            design: content.design,
          });
          copies.set(file.id, {
            path: file.path,
            saved: file.dirty ? null : content.design,
            conflict: file.conflict,
          });
          comments.set(file.id, content.comments);
        }

        return { directory: { current, files: entries, folders }, copies, comments };
      }),
    ),
  );
}
