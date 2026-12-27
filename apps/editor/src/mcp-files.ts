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
    "ResourceNotFound",
    "DuplicateResource",
    "InvalidFolder",
    "Archived",
    "CurrentFile",
    "SaveFailed",
    "FilesChanged",
    "LibraryUnavailable",
  ]),
}) {}

type Plan = {
  readonly data: Schema.JsonObject;
  readonly directory: Directory;
  readonly design: DesignFile;
  readonly openTarget?: FileEntry;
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

function resourceListing(
  directory: Directory,
  design: DesignFile,
  hidden: ReadonlySet<FolderId>,
  args: Extract<FileCall, { name: "list_resources" }>["arguments"],
): Effect.Effect<Schema.JsonObject, LibraryFailure> {
  const { current, files, folders } = directory;
  const include = args.includeArchived === true;
  const kind = args.kind ?? "all";

  if (
    args.folderId !== undefined &&
    args.folderId !== null &&
    !folders.some((item) => item.id === args.folderId)
  ) {
    return Effect.fail(new LibraryFailure({ code: "FolderNotFound" }));
  }

  const entries: readonly FileEntry[] = [{ ...current, design }, ...files];
  const fileItems: Schema.JsonObject[] = [];
  const folderItems: Schema.JsonObject[] = [];
  const resources: Schema.JsonObject[] = [];

  if (kind === "all" || kind === "folder") {
    for (const folder of folders) {
      if (args.folderId !== undefined && folder.parent !== args.folderId) continue;
      const archived = hidden.has(folder.id);

      if (archived && !include) continue;

      const summary = {
        folderId: folder.id,
        name: folder.name,
        parentId: folder.parent,
        archived,
        archivedDirectly: folder.archived === true,
      };

      folderItems.push(summary);
      resources.push({
        id: folder.id,
        kind: "folder",
        name: folder.name,
        parentId: folder.parent,
        archived,
        archivedDirectly: folder.archived === true,
      });
    }
  }

  if (kind === "all" || kind === "file") {
    for (const file of entries) {
      if (args.folderId !== undefined && file.folder !== args.folderId) continue;
      const archived = file.archived === true || (file.folder !== null && hidden.has(file.folder));

      if (archived && !include) continue;

      const summary = {
        fileId: file.id,
        name: file.design.name,
        folderId: file.folder,
        archived,
        archivedDirectly: file.archived === true,
      };

      fileItems.push(summary);
      resources.push({
        id: file.id,
        kind: "file",
        name: file.design.name,
        parentId: file.folder,
        folderId: file.folder,
        isCurrent: file.id === current.id,
        archived,
        archivedDirectly: file.archived === true,
      });
    }
  }

  return Effect.succeed({
    currentFileId: current.id,
    resources,
    files: fileItems,
    folders: folderItems,
  });
}

function resolveResource(
  directory: Directory,
  id: string,
  expectedKind?: "file" | "folder",
):
  | { readonly kind: "file"; readonly id: FileId }
  | { readonly kind: "folder"; readonly id: FolderId }
  | undefined {
  const isFile = directory.current.id === id || directory.files.some((item) => item.id === id);
  const isFolder = directory.folders.some((item) => item.id === id);

  if (expectedKind === "file") return isFile ? { kind: "file", id: FileId.make(id) } : undefined;

  if (expectedKind === "folder")
    return isFolder ? { kind: "folder", id: FolderId.make(id) } : undefined;

  if (isFile) return { kind: "file", id: FileId.make(id) };

  if (isFolder) return { kind: "folder", id: FolderId.make(id) };

  return undefined;
}

function folderDepth(folders: Directory["folders"], id: FolderId): number {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  let depth = 0;
  let cursor: FolderId | null = id;
  const seen = new Set<FolderId>();

  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    const folder = byId.get(cursor);

    if (folder === undefined) break;
    depth += 1;
    cursor = folder.parent;
  }

  return depth;
}

function ensureUniqueResourceIds(ids: readonly string[]): Effect.Effect<void, LibraryFailure> {
  if (new Set(ids).size !== ids.length) {
    return Effect.fail(new LibraryFailure({ code: "DuplicateResource" }));
  }

  return Effect.void;
}

/** Plan exactly one metadata operation without changing the active canvas (except `open_file`). */
export const planLibrary: (
  call: FileCall,
  directory: Directory,
  design: DesignFile,
  now?: number,
) => Effect.Effect<Plan, LibraryFailure> = Effect.fn("files.plan")(function* (
  call: FileCall,
  directory: Directory,
  design: DesignFile,
  now = Date.now(),
) {
  const { current, files, folders } = directory;
  const hidden = archivedFolders(folders);
  const blocked = (folder: FolderId | null) => folder !== null && hidden.has(folder);

  function result(data: Schema.JsonObject, next = directory, document = design): Plan {
    return { data, directory: next, design: document };
  }

  if (call.name === "list_files")
    return result(listing(directory, design, hidden, call.arguments.includeArchived === true));

  if (call.name === "list_resources")
    return result(yield* resourceListing(directory, design, hidden, call.arguments));

  if (call.name === "open_file") {
    const { fileId } = call.arguments;

    if (fileId === current.id) {
      return result({
        fileId,
        name: design.name,
        folderId: current.folder,
        opened: true,
        alreadyOpen: true,
      });
    }

    const target = files.find((item) => item.id === fileId);

    if (target === undefined) return yield* new LibraryFailure({ code: "FileNotFound" });

    if (target.archived === true || blocked(target.folder))
      return yield* new LibraryFailure({ code: "Archived" });

    return {
      data: {
        fileId: target.id,
        name: target.design.name,
        folderId: target.folder,
        opened: true,
        alreadyOpen: false,
      },
      directory,
      design: target.design,
      openTarget: target,
    };
  }

  if (call.name === "rename_resource") {
    const resolved = resolveResource(directory, call.arguments.resourceId, call.arguments.kind);

    if (resolved === undefined) {
      let code: "FileNotFound" | "FolderNotFound" | "ResourceNotFound" = "ResourceNotFound";

      if (call.arguments.kind === "file") code = "FileNotFound";
      else if (call.arguments.kind === "folder") code = "FolderNotFound";

      return yield* new LibraryFailure({ code });
    }

    const planned =
      resolved.kind === "file"
        ? yield* planLibrary(
            { name: "rename_file", arguments: { fileId: resolved.id, name: call.arguments.name } },
            directory,
            design,
            now,
          )
        : yield* planLibrary(
            {
              name: "rename_folder",
              arguments: { folderId: resolved.id, name: call.arguments.name },
            },
            directory,
            design,
            now,
          );

    return {
      ...planned,
      data: {
        resourceId: resolved.id,
        kind: resolved.kind,
        name: call.arguments.name,
        ...(resolved.kind === "file" ? { fileId: resolved.id } : { folderId: resolved.id }),
      },
    };
  }

  if (call.name === "move_resources") {
    yield* ensureUniqueResourceIds(call.arguments.resourceIds);

    const destination =
      call.arguments.parentId !== undefined
        ? call.arguments.parentId
        : (call.arguments.folderId ?? null);

    let nextDir = directory;
    let nextDesign = design;
    const moved: Schema.JsonObject[] = [];

    for (const id of call.arguments.resourceIds) {
      const resolved = resolveResource(nextDir, id);

      if (resolved === undefined) return yield* new LibraryFailure({ code: "ResourceNotFound" });

      const planned =
        resolved.kind === "file"
          ? yield* planLibrary(
              { name: "move_file", arguments: { fileId: resolved.id, folderId: destination } },
              nextDir,
              nextDesign,
              now,
            )
          : yield* planLibrary(
              { name: "move_folder", arguments: { folderId: resolved.id, parentId: destination } },
              nextDir,
              nextDesign,
              now,
            );

      nextDir = planned.directory;
      nextDesign = planned.design;
      moved.push({ resourceId: resolved.id, kind: resolved.kind });
    }

    return result({ parentId: destination, moved }, nextDir, nextDesign);
  }

  if (call.name === "archive_resources") {
    yield* ensureUniqueResourceIds(call.arguments.resourceIds);

    const resolvedItems = yield* Effect.forEach(call.arguments.resourceIds, (id) => {
      const resolved = resolveResource(directory, id);

      return resolved === undefined
        ? Effect.fail(new LibraryFailure({ code: "ResourceNotFound" }))
        : Effect.succeed(resolved);
    });

    // Archive files first, then deeper folders before shallower folders so parent+child batches succeed atomically.
    const ordered = resolvedItems.toSorted((a, b) => {
      if (a.kind !== b.kind) return a.kind === "file" ? -1 : 1;

      if (a.kind === "folder" && b.kind === "folder") {
        return folderDepth(folders, b.id) - folderDepth(folders, a.id);
      }

      return 0;
    });

    let nextDir = directory;
    let nextDesign = design;

    for (const item of ordered) {
      const planned =
        item.kind === "file"
          ? yield* planLibrary(
              { name: "archive_file", arguments: { fileId: item.id } },
              nextDir,
              nextDesign,
              now,
            )
          : yield* planLibrary(
              { name: "archive_folder", arguments: { folderId: item.id } },
              nextDir,
              nextDesign,
              now,
            );

      nextDir = planned.directory;
      nextDesign = planned.design;
    }

    return result(
      { archived: resolvedItems.map((item) => ({ resourceId: item.id, kind: item.kind })) },
      nextDir,
      nextDesign,
    );
  }

  if (call.name === "unarchive_resources") {
    yield* ensureUniqueResourceIds(call.arguments.resourceIds);

    const resolvedItems = yield* Effect.forEach(call.arguments.resourceIds, (id) => {
      const resolved = resolveResource(directory, id);

      return resolved === undefined
        ? Effect.fail(new LibraryFailure({ code: "ResourceNotFound" }))
        : Effect.succeed(resolved);
    });

    // Restore shallower parent folders first, then deeper folders, then files.
    const ordered = resolvedItems.toSorted((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;

      if (a.kind === "folder" && b.kind === "folder") {
        return folderDepth(folders, a.id) - folderDepth(folders, b.id);
      }

      return 0;
    });

    let nextDir = directory;
    let nextDesign = design;

    for (const item of ordered) {
      const planned =
        item.kind === "file"
          ? yield* planLibrary(
              { name: "restore_file", arguments: { fileId: item.id } },
              nextDir,
              nextDesign,
              now,
            )
          : yield* planLibrary(
              { name: "restore_folder", arguments: { folderId: item.id } },
              nextDir,
              nextDesign,
              now,
            );

      nextDir = planned.directory;
      nextDesign = planned.design;
    }

    return result(
      { unarchived: resolvedItems.map((item) => ({ resourceId: item.id, kind: item.kind })) },
      nextDir,
      nextDesign,
    );
  }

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
        {
          ...directory,
          files: [{ id: fileId, folder, design: blank, createdAt: now, updatedAt: now }, ...files],
        },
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
        replace({ ...file, updatedAt: now, design: { ...file.design, name: args.name } }),
      archive_file: () => replace({ ...file, archived: true }),
      restore_file: () => replace(Struct.omit(file, ["archived"])),
    }),
  );
});
