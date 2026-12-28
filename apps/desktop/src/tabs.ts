import type { IpcShellShortcut } from "@draftroom/editor/desktop-protocol";
import type { PersistedRoomTab } from "./collab-servers.ts";

export type TabCloseScope = "single" | "others" | "right";

export type ClosedTabRecord = {
  readonly title: string;
  readonly path: string;
  readonly room?: PersistedRoomTab;
};

export type ShellShortcutAction =
  | { readonly kind: "new-file" }
  | { readonly kind: "new-tab" }
  | { readonly kind: "close-tab" }
  | { readonly kind: "reopen-closed-tab" }
  | { readonly kind: "next-tab" }
  | { readonly kind: "previous-tab" }
  | { readonly kind: "select-tab-digit"; readonly digit: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 }
  | { readonly kind: "new-window" }
  | { readonly kind: "close-window" }
  | { readonly kind: "dashboard" }
  | { readonly kind: "copy-link" }
  | { readonly kind: "reload-or-rename" }
  | { readonly kind: "force-reload-or-paste-replace" };

export type ShortcutInput = {
  readonly type: string;
  readonly key: string;
  readonly code: string;
  readonly control: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
};

/** Move one tab ID to `targetIndex`, preserving relative order of all other tabs. */
export function reorderTabIds(
  ids: readonly string[],
  tabId: string,
  targetIndex: number,
): readonly string[] {
  const currentIndex = ids.indexOf(tabId);

  if (currentIndex === -1 || ids.length <= 1) return ids;

  const clamped = Math.max(0, Math.min(ids.length - 1, targetIndex));

  if (clamped === currentIndex) return ids;

  const next = ids.filter((id) => id !== tabId);
  next.splice(clamped, 0, tabId);

  return next;
}

/** Step to the next or previous tab with wrap-around. */
export function adjacentTabId(
  ids: readonly string[],
  activeId: string,
  delta: 1 | -1,
): string | undefined {
  if (ids.length === 0) return undefined;
  const index = ids.indexOf(activeId);

  if (index === -1) return ids[0];
  const nextIndex = (index + delta + ids.length) % ids.length;

  return ids[nextIndex];
}

/** Resolve `CmdOrCtrl+1..8` to the Nth tab and `CmdOrCtrl+9` to the last tab. */
export function tabIdForDigit(
  ids: readonly string[],
  digit: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
): string | undefined {
  if (ids.length === 0) return undefined;

  if (digit === 9) return ids.at(-1);

  return ids[digit - 1];
}

/** Compute the ordered list of tab IDs targeted by a close action. */
export function targetTabIdsForClose(
  ids: readonly string[],
  tabId: string,
  scope: TabCloseScope,
): readonly string[] {
  const index = ids.indexOf(tabId);

  if (index === -1) return [];

  switch (scope) {
    case "single":
      return [tabId];
    case "others":
      return ids.filter((id) => id !== tabId);
    case "right":
      return ids.slice(index + 1);
  }

  return scope satisfies never;
}

/** Pick the replacement active tab when one or more tabs are removed. */
export function nextActiveTabAfterClose(
  ids: readonly string[],
  closing: ReadonlySet<string>,
  activeId: string,
): string | undefined {
  const remaining = ids.filter((id) => !closing.has(id));

  if (remaining.length === 0) return undefined;

  if (!closing.has(activeId)) return activeId;

  const activeIndex = ids.indexOf(activeId);

  for (let index = activeIndex + 1; index < ids.length; index++) {
    const candidate = ids[index];

    if (candidate !== undefined && !closing.has(candidate)) return candidate;
  }

  for (let index = activeIndex - 1; index >= 0; index--) {
    const candidate = ids[index];

    if (candidate !== undefined && !closing.has(candidate)) return candidate;
  }

  return remaining[0];
}

/** Normalize a validated IPC shortcut literal into the shared `ShellShortcutAction` union. */
export function ipcShortcutToAction(shortcut: typeof IpcShellShortcut.Type): ShellShortcutAction {
  switch (shortcut) {
    case "new-file":
      return { kind: "new-file" };
    case "new-tab":
      return { kind: "new-tab" };
    case "close-tab":
      return { kind: "close-tab" };
    case "reopen-closed-tab":
      return { kind: "reopen-closed-tab" };
    case "next-tab":
      return { kind: "next-tab" };
    case "previous-tab":
      return { kind: "previous-tab" };
    case "new-window":
      return { kind: "new-window" };
    case "close-window":
      return { kind: "close-window" };
    case "dashboard":
      return { kind: "dashboard" };
    case "copy-link":
      return { kind: "copy-link" };
    case "reload":
      return { kind: "reload-or-rename" };
    case "force-reload":
      return { kind: "force-reload-or-paste-replace" };
    case "tab-1":
      return { kind: "select-tab-digit", digit: 1 };
    case "tab-2":
      return { kind: "select-tab-digit", digit: 2 };
    case "tab-3":
      return { kind: "select-tab-digit", digit: 3 };
    case "tab-4":
      return { kind: "select-tab-digit", digit: 4 };
    case "tab-5":
      return { kind: "select-tab-digit", digit: 5 };
    case "tab-6":
      return { kind: "select-tab-digit", digit: 6 };
    case "tab-7":
      return { kind: "select-tab-digit", digit: 7 };
    case "tab-8":
      return { kind: "select-tab-digit", digit: 8 };
    case "tab-9":
      return { kind: "select-tab-digit", digit: 9 };
  }

  return shortcut satisfies never;
}

const digits = new Map<string, 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9>([
  ["Digit1", 1],
  ["Digit2", 2],
  ["Digit3", 3],
  ["Digit4", 4],
  ["Digit5", 5],
  ["Digit6", 6],
  ["Digit7", 7],
  ["Digit8", 8],
  ["Digit9", 9],
  ["1", 1],
  ["2", 2],
  ["3", 3],
  ["4", 4],
  ["5", 5],
  ["6", 6],
  ["7", 7],
  ["8", 8],
  ["9", 9],
]);

/** Match Electron shell tab and window keyboard shortcuts across macOS and Linux/Windows. */
export function matchShellShortcut(
  input: ShortcutInput,
  platform: string,
): ShellShortcutAction | undefined {
  if (input.type !== "keyDown") return undefined;

  const isMac = platform === "darwin";
  const primary = isMac ? input.meta && !input.control : input.control && !input.meta;
  const key = input.key.toLowerCase();

  // Ctrl+Tab and Ctrl+Shift+Tab switch tabs on every platform.
  if (input.control && !input.meta && !input.alt && (key === "tab" || input.code === "Tab")) {
    return input.shift ? { kind: "previous-tab" } : { kind: "next-tab" };
  }

  // CmdOrCtrl+Option/Alt+Right and Left switch tabs.
  if (primary && input.alt && !input.shift) {
    if (key === "arrowright" || input.code === "ArrowRight") return { kind: "next-tab" };

    if (key === "arrowleft" || input.code === "ArrowLeft") return { kind: "previous-tab" };

    return undefined;
  }

  if (!primary || input.alt) return undefined;

  if (!input.shift) {
    const digit = digits.get(input.code) ?? digits.get(key);

    if (digit !== undefined) return { kind: "select-tab-digit", digit };

    if (key === "n" || input.code === "KeyN") return { kind: "new-file" };

    if (key === "t" || input.code === "KeyT") return { kind: "new-tab" };

    if (key === "w" || input.code === "KeyW") return { kind: "close-tab" };

    if (key === "l" || input.code === "KeyL") return { kind: "copy-link" };

    if (key === "r" || input.code === "KeyR") return { kind: "reload-or-rename" };

    return undefined;
  }

  if (key === "t" || input.code === "KeyT") return { kind: "reopen-closed-tab" };

  if (key === "n" || input.code === "KeyN") return { kind: "new-window" };

  if (key === "w" || input.code === "KeyW") return { kind: "close-window" };

  if (key === "d" || input.code === "KeyD") return { kind: "dashboard" };

  if (key === "r" || input.code === "KeyR") return { kind: "force-reload-or-paste-replace" };

  return undefined;
}

/** Keep a bounded LIFO stack of recently closed tabs for CmdOrCtrl+Shift+T. */
export function pushClosedTab(
  stack: readonly ClosedTabRecord[],
  record: ClosedTabRecord,
  limit = 20,
): readonly ClosedTabRecord[] {
  return [...stack, record].slice(-limit);
}
