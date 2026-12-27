import type { LayerId, PageFill, PageId, Patch } from "@draftroom/core";

/** Transient canvas preview applied during live color picker drags without touching history or collab. */
export type ColorPreview =
  | { readonly kind: "layers"; readonly edits: ReadonlyMap<LayerId, Patch> }
  | { readonly kind: "page"; readonly pageId: PageId; readonly fill: PageFill };

let current: ColorPreview | null = null;

const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export const colorPreview = {
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },
  getSnapshot: (): ColorPreview | null => current,
  setLayers: (edits: ReadonlyMap<LayerId, Patch>): void => {
    if (edits.size === 0) {
      if (current !== null) {
        current = null;
        notify();
      }

      return;
    }

    current = { kind: "layers", edits };
    notify();
  },
  setPageFill: (pageId: PageId, fill: PageFill): void => {
    current = { kind: "page", pageId, fill };
    notify();
  },
  clear: (): void => {
    if (current === null) return;
    current = null;
    notify();
  },
};
