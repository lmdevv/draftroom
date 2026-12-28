import { FolderId } from "@draftroom/core";
import { Schema, Struct } from "effect";

export { FolderId };

/** Dashboard folder with a trimmed nonblank name, optional parent folder and optional archive flag. */
export const Folder = Schema.Struct({
  id: FolderId,
  name: Schema.NonEmptyString.check(Schema.isTrimmed()),
  parent: Schema.NullOr(FolderId),
  archived: Schema.optionalKey(Schema.Literal(true)),
});

/** Dashboard folder with a trimmed nonblank name, optional parent folder and optional archive flag. */
export type Folder = typeof Folder.Type;

function validFolders(folders: readonly Folder[]): boolean {
  const byId = new Map<FolderId, Folder>();
  const siblings = new Map<FolderId | null, Set<string>>();

  for (const folder of folders) {
    if (byId.has(folder.id)) return false;
    byId.set(folder.id, folder);

    let names = siblings.get(folder.parent);

    if (names === undefined) {
      names = new Set<string>();
      siblings.set(folder.parent, names);
    }

    const key = folder.name.toLowerCase();

    if (names.has(key)) return false;
    names.add(key);
  }

  const resolved = new Set<FolderId>();

  for (const folder of folders) {
    if (resolved.has(folder.id)) continue;
    const visiting = new Set<FolderId>();
    let current = folder;

    while (!resolved.has(current.id)) {
      if (visiting.has(current.id)) return false;
      visiting.add(current.id);

      if (current.parent === null) break;
      const parent = byId.get(current.parent);

      if (parent === undefined) return false;
      current = parent;
    }

    for (const id of visiting) resolved.add(id);
  }

  return true;
}

/** Validated collection of nested folders with unique IDs, acyclic parent links and unique sibling names. */
export const Folders = Schema.Array(Folder).check(Schema.makeFilter(validFolders));

const isFolders = Schema.is(Folders);

/** Whether following the parents of `id` comes back to a folder that was already passed. */
function inCycle(parents: ReadonlyMap<FolderId, FolderId | null>, id: FolderId): boolean {
  const passed = new Set<FolderId>();
  let cursor: FolderId | null = id;

  while (cursor !== null) {
    if (passed.has(cursor)) return true;
    passed.add(cursor);
    cursor = parents.get(cursor) ?? null;
  }

  return false;
}

/**
 * Make one valid collection of the folders that several tabs changed on their own. A folder without
 * a reachable parent goes to the top, and the later one of two equal names gets a number.
 */
export function repairFolders(folders: readonly Folder[]): readonly Folder[] {
  if (validFolders(folders)) return folders;
  const parents = new Map(folders.map((folder) => [folder.id, folder.parent]));

  for (const { id, parent } of folders) {
    if (parent !== null && (!parents.has(parent) || inCycle(parents, id))) parents.set(id, null);
  }

  const taken = new Set<string>();

  return folders.map((folder) => {
    const parent = parents.get(folder.id) ?? null;
    let { name } = folder;

    for (let copy = 2; taken.has((parent ?? "") + "/" + name.toLowerCase()); copy += 1)
      name = folder.name + " " + String(copy);
    taken.add((parent ?? "") + "/" + name.toLowerCase());

    return { ...folder, name, parent };
  });
}

/** Resolve breadcrumb folders from outermost root down to `id`, returning `[]` for root or unknown IDs. */
export function folderPath(folders: readonly Folder[], id: FolderId | null): readonly Folder[] {
  if (id === null) return [];
  const byId = new Map<FolderId, Folder>();

  for (const folder of folders) {
    if (!byId.has(folder.id)) byId.set(folder.id, folder);
  }

  const trail: Folder[] = [];
  const visited = new Set<FolderId>();
  let currentId: FolderId | null = id;

  while (currentId !== null && !visited.has(currentId)) {
    const folder = byId.get(currentId);

    if (folder === undefined) break;
    visited.add(currentId);
    trail.push(folder);
    currentId = folder.parent;
  }

  return trail.toReversed();
}

/** Append a folder when it preserves every folder collection invariant, or return `undefined`. */
export function addFolder(
  folders: readonly Folder[],
  folder: Folder,
): readonly Folder[] | undefined {
  const next = [...folders, folder];

  return isFolders(next) ? next : undefined;
}

function collectArchived(folders: readonly Folder[]): ReadonlySet<FolderId> {
  const children = new Map<FolderId, FolderId[]>();
  const stack: FolderId[] = [];
  const archived = new Set<FolderId>();

  for (const folder of folders) {
    if (folder.parent !== null) {
      let list = children.get(folder.parent);

      if (list === undefined) {
        list = [];
        children.set(folder.parent, list);
      }

      list.push(folder.id);
    }

    if (folder.archived === true) {
      archived.add(folder.id);
      stack.push(folder.id);
    }
  }

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined) continue;
    const next = children.get(current);

    if (next === undefined) continue;

    for (const childId of next) {
      if (archived.has(childId)) continue;
      archived.add(childId);
      stack.push(childId);
    }
  }

  return archived;
}

/** Collect IDs of directly archived folders and every descendant, returning an empty set for invalid collections. */
export function archivedFolders(folders: readonly Folder[]): ReadonlySet<FolderId> {
  if (!isFolders(folders)) return new Set();

  return collectArchived(folders);
}

type FolderChange =
  | { readonly kind: "move"; readonly parent: FolderId | null }
  | { readonly kind: "rename"; readonly name: string }
  | { readonly kind: "archive" }
  | { readonly kind: "restore" };

/** Apply a move, rename, archive or restore to one folder, or return `undefined` when invalid. */
export function changeFolder(
  folders: readonly Folder[],
  id: FolderId,
  change: FolderChange,
): readonly Folder[] | undefined {
  if (!isFolders(folders)) return undefined;
  const index = folders.findIndex((folder) => folder.id === id);

  if (index === -1) return undefined;
  const target = folders[index];

  if (target === undefined) return undefined;
  const archived = collectArchived(folders);
  let updated: Folder;

  switch (change.kind) {
    case "move": {
      if (archived.has(target.id) || (change.parent !== null && archived.has(change.parent))) {
        return undefined;
      }

      updated = { ...target, parent: change.parent };
      break;
    }

    case "rename": {
      if (archived.has(target.id)) return undefined;
      updated = { ...target, name: change.name };
      break;
    }

    case "archive": {
      if (archived.has(target.id)) return undefined;
      updated = { ...target, archived: true };
      break;
    }

    case "restore": {
      if (target.archived !== true || (target.parent !== null && archived.has(target.parent))) {
        return undefined;
      }

      updated = Struct.omit(target, ["archived"]);
      break;
    }
  }

  const next = folders.with(index, updated);

  return isFolders(next) ? next : undefined;
}
