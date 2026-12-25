import { Schema } from "effect";

/** Branded identifier for a dashboard file folder. */
export const FolderId = Schema.NonEmptyString.pipe(Schema.brand("FolderId"));

/** Branded identifier for a dashboard file folder. */
export type FolderId = typeof FolderId.Type;

/** Dashboard folder with a trimmed nonblank name and optional parent folder. */
export const Folder = Schema.Struct({
  id: FolderId,
  name: Schema.NonEmptyString.check(Schema.isTrimmed()),
  parent: Schema.NullOr(FolderId),
});

/** Dashboard folder with a trimmed nonblank name and optional parent folder. */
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
