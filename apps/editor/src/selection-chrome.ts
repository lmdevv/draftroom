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
  readonly hold: (key: string) => void;
  readonly release: (key: string) => void;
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
  const holds = new Set<string>();
  let timed = false;
  let cancelTimer: (() => void) | null = null;
  let lastPointer: { readonly x: number; readonly y: number } | null = null;

  function isHidden(): boolean {
    return timed || holds.size > 0;
  }

  function emit() {
    for (const listener of listeners) listener();
  }

  function clearTimer() {
    if (cancelTimer === null) return;
    cancelTimer();
    cancelTimer = null;
  }

  function hideTemporarily() {
    const before = isHidden();
    clearTimer();
    timed = true;

    cancelTimer = clock.schedule(() => {
      cancelTimer = null;

      if (!timed) return;
      const was = isHidden();
      timed = false;

      if (was !== isHidden()) emit();
    }, durationMs);

    if (before !== isHidden()) emit();
  }

  function revealOnPointerMove(x: number, y: number) {
    const moved = lastPointer === null || lastPointer.x !== x || lastPointer.y !== y;
    lastPointer = { x, y };

    if (!moved || !timed) return;
    const before = isHidden();
    clearTimer();
    timed = false;

    if (before !== isHidden()) emit();
  }

  function hold(key: string) {
    const before = isHidden();
    holds.add(key);

    if (before !== isHidden()) emit();
  }

  function release(key: string) {
    const before = isHidden();
    holds.delete(key);

    if (before !== isHidden()) emit();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  }

  return {
    hidden: isHidden,
    subscribe,
    hideTemporarily,
    revealOnPointerMove,
    hold,
    release,
  };
}

export const selectionChrome: SelectionChromeController = createSelectionChrome();

export function useSelectionChromeHidden(): boolean {
  return useSyncExternalStore(selectionChrome.subscribe, selectionChrome.hidden);
}
