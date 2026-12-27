import { Match, Struct } from "effect";
import { buildDeepLink, type BuiltDeepLink } from "./deep-link.ts";
import type { FileEntry, FileId } from "./file-directory.ts";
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
    Match.when(
      "LibraryUnavailable",
      () => warning ?? "Could not save changes. Check available storage and reload.",
    ),
    Match.orElse(() => fallback),
  );
}
