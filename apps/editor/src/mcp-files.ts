import { fromSheet, type DesignFile } from "@draftroom/core";
import { Effect, Match, Schema, Struct } from "effect";
import { FileId, type Directory, type FileEntry } from "./file-directory.ts";
import { addFolder, archivedFolders, changeFolder, FolderId } from "./file-folders.ts";
import type { FileCall } from "./mcp-protocol.ts";

/** Stable MCP errors never include document content or browser exceptions. */
export class LibraryFailure extends Schema.TaggedError<
  LibraryFailure,
  { readonly brand: unique symbol }
>()("LibraryFailure", {
  code: Schema.Literals([
    "FileNotFound",
    "FolderNotFound",
    "InvalidFolder",
    "Archived",
    "CurrentFile",
    "SaveFailed",
    "LibraryUnavailable",
  ]),
}) {}

type Plan = {
  readonly data: Schema.JsonObject;
  readonly directory: Directory;
  readonly design: DesignFile;
};

function listing(
  directory: Directory,
  design: DesignFile,
  hidden: ReadonlySet<FolderId>,
  include: boolean,
): Schema.JsonObject {
  const { current, files, folders } = directory;
  const entries: readonly FileEntry[] = [{ ...current, design }, ...files];

  return {
    currentFileId: current.id,
    files: entries.flatMap((file) => {
      const archived = file.archived === true || (file.folder !== null && hidden.has(file.folder));

      return archived && !include
        ? []
        : [
            {
              fileId: file.id,
              name: file.design.name,
              folderId: file.folder,
              archived,
              archivedDirectly: file.archived === true,
            },
          ];
    }),
    folders: folders.flatMap((folder) => {
      const archived = hidden.has(folder.id);

      return archived && !include
        ? []
        : [
            {
              folderId: folder.id,
              name: folder.name,
              parentId: folder.parent,
              archived,
              archivedDirectly: folder.archived === true,
            },
          ];
    }),
  };
}

/** Plan exactly one metadata operation without changing the active canvas. */
export const planLibrary = Effect.fn("files.plan")(function* (
  call: FileCall,
  directory: Directory,
  design: DesignFile,
) {
  const { current, files, folders } = directory;
  const hidden = archivedFolders(folders);
  const blocked = (folder: FolderId | null) => folder !== null && hidden.has(folder);

  function result(data: Schema.JsonObject, next = directory, document = design): Plan {
    return { data, directory: next, design: document };
  }

  if (call.name === "list_files")
    return result(listing(directory, design, hidden, call.arguments.includeArchived === true));

  if (call.name === "create_folder") {
    const folderId = FolderId.make(crypto.randomUUID());
    const parent = call.arguments.parentId ?? null;

    if (blocked(parent)) return yield* new LibraryFailure({ code: "Archived" });
    const next = addFolder(folders, { id: folderId, name: call.arguments.name, parent });

    if (!next) return yield* new LibraryFailure({ code: "InvalidFolder" });

    return result({ folderId }, { ...directory, folders: next });
  }

  if (
    call.name === "move_folder" ||
    call.name === "rename_folder" ||
    call.name === "archive_folder" ||
    call.name === "restore_folder"
  ) {
    const { folderId } = call.arguments;

    if (!folders.some((item) => item.id === folderId))
      return yield* new LibraryFailure({ code: "FolderNotFound" });

    if (call.name !== "restore_folder" && hidden.has(folderId))
      return yield* new LibraryFailure({ code: "Archived" });

    const next = changeFolder(
      folders,
      folderId,
      Match.value(call).pipe(
        Match.discriminatorsExhaustive("name")({
          move_folder: ({ arguments: args }) => ({ kind: "move", parent: args.parentId }) as const,
          rename_folder: ({ arguments: args }) => ({ kind: "rename", name: args.name }) as const,
          archive_folder: () => ({ kind: "archive" }) as const,
          restore_folder: () => ({ kind: "restore" }) as const,
        }),
      ),
    );

    if (!next) return yield* new LibraryFailure({ code: "InvalidFolder" });

    if (current.folder !== null && archivedFolders(next).has(current.folder))
      return yield* new LibraryFailure({ code: "CurrentFile" });

    return result({ folderId }, { ...directory, folders: next });
  }

  if (call.name === "create_file" || call.name === "move_file") {
    const folder = call.arguments.folderId ?? null;

    if (blocked(folder)) return yield* new LibraryFailure({ code: "Archived" });

    if (folder !== null && !folders.some((item) => item.id === folder))
      return yield* new LibraryFailure({ code: "FolderNotFound" });

    if (call.name === "create_file") {
      const fileId = FileId.make(crypto.randomUUID());
      const blank = fromSheet({ version: 1, name: call.arguments.name, layers: [] });

      return result(
        { fileId },
        { ...directory, files: [{ id: fileId, folder, design: blank }, ...files] },
      );
    }
  }

  const { fileId } = call.arguments;

  if (fileId === current.id) {
    if (call.name === "rename_file")
      return result({ fileId }, directory, { ...design, name: call.arguments.name });

    if (call.name === "move_file")
      return result(
        { fileId },
        { ...directory, current: { ...current, folder: call.arguments.folderId } },
      );

    return yield* new LibraryFailure({ code: "CurrentFile" });
  }

  const index = files.findIndex((item) => item.id === fileId);
  const file = files[index];

  if (!file) return yield* new LibraryFailure({ code: "FileNotFound" });

  if (blocked(file.folder) || (file.archived === true) !== (call.name === "restore_file"))
    return yield* new LibraryFailure({ code: "Archived" });

  function replace(next: FileEntry) {
    return result(
      { fileId },
      {
        ...directory,
        files: files.with(index, next),
      },
    );
  }

  return Match.value(call).pipe(
    Match.discriminatorsExhaustive("name")({
      move_file: ({ arguments: args }) => replace({ ...file, folder: args.folderId }),
      rename_file: ({ arguments: args }) =>
        replace({ ...file, design: { ...file.design, name: args.name } }),
      archive_file: () => replace({ ...file, archived: true }),
      restore_file: () => replace(Struct.omit(file, ["archived"])),
    }),
  );
});
