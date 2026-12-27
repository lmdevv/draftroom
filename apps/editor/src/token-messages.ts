import type { CssTokenPasteOverResult, CssTokenPasteResult } from "@draftroom/core";

export function tokenCount(count: number): string {
  return count === 1 ? "1 token" : String(count) + " tokens";
}

/** Say what a paste added, and what happened to the rest of it. */
export function pasteMessage({
  added,
  renamed,
  skipped,
}: Pick<CssTokenPasteResult, "added" | "renamed" | "skipped">): string {
  return [
    "Pasted " + tokenCount(added),
    ...(renamed > 0 ? [String(renamed) + " renamed"] : []),
    ...(skipped > 0 ? [String(skipped) + " skipped: unknown font"] : []),
  ].join(" · ");
}

/** Say what pasting over changed, and how many selected tokens stayed as they are and why. */
export function pasteOverMessage({
  updated,
  skipped,
  reasons,
}: Pick<CssTokenPasteOverResult, "updated" | "skipped" | "reasons">): string {
  const why = [
    ...(reasons.alias > 0 ? [String(reasons.alias) + " linked to another token"] : []),
    ...(reasons.type > 0 ? [String(reasons.type) + " of another type"] : []),
    ...(reasons.value > 0 ? [String(reasons.value) + " without a pasted value"] : []),
  ].join(", ");

  if (skipped === 0)
    return updated === 0 ? "Selected tokens already match." : "Updated " + tokenCount(updated);
  const result = updated === 0 ? "Nothing changed" : "Updated " + tokenCount(updated);

  return result + " · " + String(skipped) + " skipped: " + why;
}
