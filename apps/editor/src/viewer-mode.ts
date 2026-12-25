/** Presentation mode for the browser editor, orthogonal to persisted document state. */
export type ViewerMode = "edit" | "view";

const safariToken = /\bSafari\//;

const nonSafariTokens = /(?:Chrome|Chromium|CriOS|Edg|EdgiOS|EdgA|OPR|OPiOS|FxiOS)\/|\bAndroid\b/;

/**
 * Identify Safari on macOS or iOS without matching Chromium-, Firefox-, or Android-based browsers
 * that include a compatibility `Safari/` token in their User-Agent string.
 */
export function isSafariBrowser(userAgent: string): boolean {
  return safariToken.test(userAgent) && !nonSafariTokens.test(userAgent);
}

/**
 * Resolve the initial viewer mode from URL query parameters and browser User-Agent.
 *
 * Explicit `?mode=edit` always enters editing mode, `?mode=view` or `?viewer=1` enters view-only
 * mode, and Safari defaults to view-only mode unless overridden.
 */
export function resolveInitialViewerMode(search: string, userAgent: string): ViewerMode {
  const params = new URLSearchParams(search);
  const mode = params.get("mode")?.trim().toLowerCase();

  if (mode === "edit") return "edit";

  if (mode === "view") return "view";

  const viewer = params.get("viewer")?.trim().toLowerCase();

  if (viewer === "1" || viewer === "true") return "view";

  if (viewer === "0" || viewer === "false") return "edit";

  return isSafariBrowser(userAgent) ? "view" : "edit";
}
