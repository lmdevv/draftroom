import { Match, Struct } from "effect";
import { buildDeepLink, type BuiltDeepLink } from "./deep-link.ts";
import type { FileEntry, FileId } from "./file-directory.ts";
import { folderPath, type Folder, type FolderId } from "./file-folders.ts";
import type { LibraryFailure } from "./mcp-files.ts";

const minuteMs = 60_000;

const hourMs = 3_600_000;

const dayMs = 86_400_000;

/** Current epoch timestamp in milliseconds. */
export function currentTimestamp(): number {
  return Date.now();
}

function plural(count: number, unit: string): string {
  return String(count) + " " + unit + (count === 1 ? "" : "s") + " ago";
}

/** The date of a stored time, or undefined when it is missing or no date can hold it. */
export function storedDate(timestamp: number | undefined): Date | undefined {
  const date = new Date(timestamp ?? Number.NaN);

  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * The files to try for the focus once `removed` are gone from the list. The next one comes first,
 * then the ones after it, then the closest one before.
 */
export function focusAfterRemoval(
  visible: readonly FileId[],
  removed: ReadonlySet<FileId>,
): readonly FileId[] {
  const last = visible.findLastIndex((id) => removed.has(id));
  const rest = [...visible.slice(last + 1), ...visible.slice(0, Math.max(last, 0)).toReversed()];

  return rest.filter((id) => !removed.has(id));
}

/** Format an epoch-millisecond timestamp relative to `now` for dashboard rows. */
export function formatRelativeTime(timestamp: number, now: number): string {
  const diff = Math.max(0, now - timestamp);

  if (diff < minuteMs) return "just now";

  if (diff < hourMs) return plural(Math.floor(diff / minuteMs), "minute");

  if (diff < dayMs) return plural(Math.floor(diff / hourMs), "hour");

  const days = Math.floor(diff / dayMs);

  if (days < 30) return plural(days, "day");

  if (days < 365) return plural(Math.max(1, Math.floor(days / 30)), "month");

  return plural(Math.max(1, Math.floor(days / 365)), "year");
}

/**
 * Resolve the file IDs affected by a bulk context-menu command.
 * Right-clicking a file inside a multi-selection acts on the whole selection; otherwise only on that file.
 */
export function resolveMenuTargets(
  fileId: FileId,
  selected: ReadonlySet<FileId>,
): ReadonlySet<FileId> {
  return selected.has(fileId) && selected.size > 1 ? selected : new Set([fileId]);
}

/** Create independent non-archived copies of every targeted file entry with fresh timestamps. */
export function duplicateFileEntries(
  entries: readonly FileEntry[],
  targets: ReadonlySet<FileId>,
  now: number,
  nextId: () => FileId,
): readonly FileEntry[] {
  const copies: FileEntry[] = [];

  for (const file of entries) {
    if (!targets.has(file.id)) continue;

    copies.push({
      ...Struct.omit(file, ["archived"]),
      id: nextId(),
      design: { ...file.design, name: file.design.name + " copy" },
      createdAt: now,
      updatedAt: now,
    });
  }

  return copies;
}

/** Build a local browser deep link to a dashboard file's active page. */
export function buildDashboardFileLink(
  file: FileEntry,
  origin: string,
  pathname: string,
): BuiltDeepLink {
  return buildDeepLink({
    origin,
    pathname,
    context: { kind: "local", fileId: file.id },
    pageId: file.design.activePageId,
  });
}

/** Active dashboard drag payload for files or a single folder. */
export type DashboardDrag =
  | { readonly kind: "file"; readonly ids: ReadonlySet<FileId> }
  | { readonly kind: "folder"; readonly id: FolderId };

/** Whether `candidateId` is `ancestorId` itself or nested anywhere beneath it. */
export function folderContains(
  folders: readonly Folder[],
  ancestorId: FolderId,
  candidateId: FolderId | null,
): boolean {
  if (candidateId === null) return false;

  if (candidateId === ancestorId) return true;

  return folderPath(folders, candidateId).some((item) => item.id === ancestorId);
}

/** Order non-archived files by most recent use (open, edit, or creation), breaking ties with the open file first. */
export function recentFiles(
  entries: readonly FileEntry[],
  currentId: FileId,
  lastUsed: Readonly<Record<string, number>> = {},
): readonly FileEntry[] {
  const rank = (file: FileEntry) => {
    const opened = lastUsed[file.id];
    const validOpened = opened !== undefined && Number.isFinite(opened) ? opened : -1;

    return Math.max(file.updatedAt ?? -1, file.createdAt ?? -1, validOpened);
  };

  return entries
    .map((file, index) => ({ file, index, score: rank(file) }))
    .toSorted((left, right) => {
      if (right.score !== left.score) return right.score - left.score;

      if (left.file.id === currentId && right.file.id !== currentId) return -1;

      if (right.file.id === currentId && left.file.id !== currentId) return 1;

      return left.index - right.index;
    })
    .map(({ file }) => file);
}

/** Whether dropping `drag` onto `targetFolder` (or root when `null`) would be a valid, non-noop move. */
export function canDropOnFolder(input: {
  readonly drag: DashboardDrag;
  readonly targetFolder: FolderId | null;
  readonly folders: readonly Folder[];
  readonly files: readonly FileEntry[];
}): boolean {
  const { drag, targetFolder, folders, files } = input;

  if (drag.kind === "file") {
    return files.some((file) => drag.ids.has(file.id) && file.folder !== targetFolder);
  }

  const dragged = folders.find((item) => item.id === drag.id);

  if (dragged === undefined || dragged.parent === targetFolder) return false;

  return !folderContains(folders, drag.id, targetFolder);
}

/** Translate a typed library failure into a user-facing dashboard error message. */
export function libraryFailureMessage(
  failure: LibraryFailure,
  fallback: string,
  warning: string | null,
): string {
  return Match.value(failure.code).pipe(
    Match.when("SaveFailed", () => "Save failed. Check available storage and reload."),
    Match.when("FilesChanged", () => "Files changed in another tab. Reload, then try again."),
    Match.when("CurrentFile", () => "Cannot archive the open file."),
    Match.when("InvalidFolder", () => "Choose a unique folder name."),
    Match.when(
      "LibraryUnavailable",
      () => warning ?? "Could not save changes. Check available storage and reload.",
    ),
    Match.orElse(() => fallback),
  );
}
