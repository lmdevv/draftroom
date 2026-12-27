import { fromSheet } from "@draftroom/core";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { FileId, type Directory } from "./file-directory.ts";
import { FolderId } from "./file-folders.ts";
import { planLibrary } from "./mcp-files.ts";

function fixture() {
  const currentId = FileId.make("file-current");
  const secondaryId = FileId.make("file-secondary");
  const nestedFileId = FileId.make("file-nested");
  const parentFolderId = FolderId.make("folder-parent");
  const childFolderId = FolderId.make("folder-child");

  const currentDesign = fromSheet({ version: 1, name: "Current", layers: [] });
  const secondaryDesign = fromSheet({ version: 1, name: "Secondary", layers: [] });
  const nestedDesign = fromSheet({ version: 1, name: "Nested", layers: [] });

  const directory: Directory = {
    current: { id: currentId, folder: null },
    files: [
      { id: secondaryId, folder: null, design: secondaryDesign },
      { id: nestedFileId, folder: childFolderId, design: nestedDesign },
    ],
    folders: [
      { id: parentFolderId, name: "Parent", parent: null },
      { id: childFolderId, name: "Child", parent: parentFolderId },
    ],
  };

  return {
    currentId,
    secondaryId,
    nestedFileId,
    parentFolderId,
    childFolderId,
    currentDesign,
    directory,
  };
}

it("lists unified resources with optional folderId, kind, and includeArchived filters", () => {
  const {
    currentId,
    secondaryId,
    nestedFileId,
    parentFolderId,
    childFolderId,
    currentDesign,
    directory,
  } = fixture();

  const all = Effect.runSync(
    planLibrary({ name: "list_resources", arguments: {} }, directory, currentDesign),
  );

  expect(all.data).toMatchObject({
    currentFileId: currentId,
    resources: [
      { id: parentFolderId, kind: "folder", name: "Parent", parentId: null, archived: false },
      {
        id: childFolderId,
        kind: "folder",
        name: "Child",
        parentId: parentFolderId,
        archived: false,
      },
      { id: currentId, kind: "file", name: "Current", parentId: null, isCurrent: true },
      { id: secondaryId, kind: "file", name: "Secondary", parentId: null, isCurrent: false },
      { id: nestedFileId, kind: "file", name: "Nested", parentId: childFolderId, isCurrent: false },
    ],
  });

  const rootFiles = Effect.runSync(
    planLibrary(
      { name: "list_resources", arguments: { folderId: null, kind: "file" } },
      directory,
      currentDesign,
    ),
  );

  expect(rootFiles.data.resources).toHaveLength(2);
  expect(rootFiles.data.folders).toEqual([]);

  const missingFolder = Effect.runSync(
    planLibrary(
      { name: "list_resources", arguments: { folderId: FolderId.make("missing") } },
      directory,
      currentDesign,
    ).pipe(Effect.flip),
  );

  expect(missingFolder.code).toBe("FolderNotFound");
});

it("renames, moves, archives, and unarchives mixed files and folders atomically", () => {
  const { currentId, secondaryId, nestedFileId, parentFolderId, currentDesign, directory } =
    fixture();

  const renamedFolder = Effect.runSync(
    planLibrary(
      {
        name: "rename_resource",
        arguments: { resourceId: parentFolderId, name: "Renamed Parent" },
      },
      directory,
      currentDesign,
    ),
  );

  expect(renamedFolder.data).toEqual({
    resourceId: parentFolderId,
    kind: "folder",
    name: "Renamed Parent",
    folderId: parentFolderId,
  });

  const renamedCurrent = Effect.runSync(
    planLibrary(
      { name: "rename_resource", arguments: { resourceId: currentId, name: "Active Renamed" } },
      renamedFolder.directory,
      renamedFolder.design,
    ),
  );

  expect(renamedCurrent.design.name).toBe("Active Renamed");

  const moved = Effect.runSync(
    planLibrary(
      {
        name: "move_resources",
        arguments: { resourceIds: [secondaryId], parentId: parentFolderId },
      },
      renamedCurrent.directory,
      renamedCurrent.design,
    ),
  );

  expect(moved.directory.files.find((f) => f.id === secondaryId)?.folder).toBe(parentFolderId);

  // Archiving a parent folder and its child file together succeeds atomically.
  const archived = Effect.runSync(
    planLibrary(
      { name: "archive_resources", arguments: { resourceIds: [parentFolderId, nestedFileId] } },
      moved.directory,
      moved.design,
    ),
  );

  expect(archived.directory.folders.find((f) => f.id === parentFolderId)?.archived).toBe(true);
  expect(archived.directory.files.find((f) => f.id === nestedFileId)?.archived).toBe(true);

  // Unarchiving a child file and parent folder together restores parent first, then child.
  const restored = Effect.runSync(
    planLibrary(
      { name: "unarchive_resources", arguments: { resourceIds: [nestedFileId, parentFolderId] } },
      archived.directory,
      archived.design,
    ),
  );

  expect(restored.directory.folders.find((f) => f.id === parentFolderId)?.archived).toBeUndefined();
  expect(restored.directory.files.find((f) => f.id === nestedFileId)?.archived).toBeUndefined();
});

it("rejects invalid resource batches and archived/missing open_file without partial updates", () => {
  const { currentId, secondaryId, parentFolderId, currentDesign, directory } = fixture();

  const badArchive = Effect.runSync(
    planLibrary(
      { name: "archive_resources", arguments: { resourceIds: [secondaryId, currentId] } },
      directory,
      currentDesign,
    ).pipe(Effect.flip),
  );

  expect(badArchive.code).toBe("CurrentFile");

  const duplicateIds = Effect.runSync(
    planLibrary(
      { name: "archive_resources", arguments: { resourceIds: [secondaryId, secondaryId] } },
      directory,
      currentDesign,
    ).pipe(Effect.flip),
  );

  expect(duplicateIds.code).toBe("DuplicateResource");

  const missingRename = Effect.runSync(
    planLibrary(
      { name: "rename_resource", arguments: { resourceId: "missing", name: "Nope" } },
      directory,
      currentDesign,
    ).pipe(Effect.flip),
  );

  expect(missingRename.code).toBe("ResourceNotFound");

  const opened = Effect.runSync(
    planLibrary(
      { name: "open_file", arguments: { fileId: secondaryId } },
      directory,
      currentDesign,
    ),
  );

  expect(opened.data).toMatchObject({ fileId: secondaryId, opened: true, alreadyOpen: false });
  expect(opened.openTarget?.id).toBe(secondaryId);

  const alreadyOpen = Effect.runSync(
    planLibrary({ name: "open_file", arguments: { fileId: currentId } }, directory, currentDesign),
  );

  expect(alreadyOpen.data).toMatchObject({ fileId: currentId, opened: true, alreadyOpen: true });
  expect(alreadyOpen.openTarget).toBeUndefined();

  const archivedDir = Effect.runSync(
    planLibrary(
      { name: "archive_file", arguments: { fileId: secondaryId } },
      directory,
      currentDesign,
    ),
  );

  const openArchived = Effect.runSync(
    planLibrary(
      { name: "open_file", arguments: { fileId: secondaryId } },
      archivedDir.directory,
      archivedDir.design,
    ).pipe(Effect.flip),
  );

  expect(openArchived.code).toBe("Archived");

  const openMissing = Effect.runSync(
    planLibrary(
      { name: "open_file", arguments: { fileId: FileId.make(parentFolderId) } },
      directory,
      currentDesign,
    ).pipe(Effect.flip),
  );

  expect(openMissing.code).toBe("FileNotFound");
});

it("stamps creation and rename times on files without disturbing archive or move", () => {
  const { secondaryId, currentDesign, directory } = fixture();

  const created = Effect.runSync(
    planLibrary(
      { name: "create_file", arguments: { name: "Fresh" } },
      directory,
      currentDesign,
      10_000,
    ),
  );

  const createdEntry = created.directory.files.find((file) => file.design.name === "Fresh");
  expect(createdEntry?.createdAt).toBe(10_000);
  expect(createdEntry?.updatedAt).toBe(10_000);

  const renamed = Effect.runSync(
    planLibrary(
      { name: "rename_file", arguments: { fileId: secondaryId, name: "Renamed" } },
      created.directory,
      created.design,
      20_000,
    ),
  );

  const renamedEntry = renamed.directory.files.find((file) => file.id === secondaryId);
  expect(renamedEntry?.createdAt).toBeUndefined();
  expect(renamedEntry?.updatedAt).toBe(20_000);
});
