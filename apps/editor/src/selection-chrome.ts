import { useSyncExternalStore } from "react";

/** How long selection outlines stay hidden after the last nudge, undo, redo, or color edit. */
const SELECTION_CHROME_HIDE_MS = 650;

type Clock = {
  readonly schedule: (fn: () => void, ms: number) => () => void;
};

const defaultClock: Clock = {
  schedule: (fn, ms) => {
    const timer = setTimeout(fn, ms);

    return () => clearTimeout(timer);
  },
};

export type SelectionChromeController = {
  readonly hidden: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  readonly hideTemporarily: () => void;
  readonly revealOnPointerMove: (x: number, y: number) => void;
};

/**
 * Coordinates temporary hiding of selection outlines, handles, and size labels
 * during keyboard nudges, undo/redo, and Selection colors edits.
 */
export function createSelectionChrome(
  clock: Clock = defaultClock,
  durationMs: number = SELECTION_CHROME_HIDE_MS,
): SelectionChromeController {
  const listeners = new Set<() => void>();
  let hidden = false;
  let cancelTimer: (() => void) | null = null;
  let lastPointer: { readonly x: number; readonly y: number } | null = null;

  function emit() {
    for (const listener of listeners) listener();
  }

  function clearTimer() {
    cancelTimer?.();
    cancelTimer = null;
  }

  function show() {
    if (!hidden) return;
    clearTimer();
    hidden = false;
    emit();
  }

  function hideTemporarily() {
    clearTimer();
    cancelTimer = clock.schedule(show, durationMs);

    if (hidden) return;
    hidden = true;
    emit();
  }

  function revealOnPointerMove(x: number, y: number) {
    const moved = lastPointer === null || lastPointer.x !== x || lastPointer.y !== y;
    lastPointer = { x, y };

    if (moved) show();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  }

  return {
    hidden: () => hidden,
    subscribe,
    hideTemporarily,
    revealOnPointerMove,
  };
}

export const selectionChrome: SelectionChromeController = createSelectionChrome();

export function useSelectionChromeHidden(): boolean {
  return useSyncExternalStore(selectionChrome.subscribe, selectionChrome.hidden);
}
