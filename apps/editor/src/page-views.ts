import type { Camera, Layer, LayerId, PageId } from "@draftroom/core";

/** Remembered in-session camera and selection for one page of an open file. */
export type PageView = {
  readonly camera: Camera;
  readonly selection: ReadonlySet<LayerId>;
};

/** Per-open-file page memory (never enters undo history or the saved document). */
export type PageViewMemory = {
  readonly file: symbol;
  readonly page: PageId;
  readonly pages: Map<PageId, PageView>;
};

/** Resulting view state when switching files or pages. */
export type PageViewTransition = {
  readonly memory: PageViewMemory;
  readonly resetFolds: boolean;
  readonly camera: Camera | undefined;
  readonly selection: Set<LayerId>;
};

/**
 * Save the departing page's camera and selection and restore the destination page's memory.
 *
 * Only layers that still exist on the destination page are selected again. Switching to another
 * file clears all remembered views. When undo or redo already replaced React's selection state
 * before the layout effect ran, `departingSelection` preserves what was selected on the page
 * being left while `restoredSelection` selects the undone/redone layers on the destination page.
 */
export function transitionPageView(
  previous: PageViewMemory,
  next: {
    readonly file: symbol;
    readonly page: PageId;
    readonly camera: Camera;
    readonly selection: ReadonlySet<LayerId>;
    readonly layers: readonly Layer[];
    readonly restoredSelection?: ReadonlySet<LayerId> | undefined;
    readonly departingSelection?: ReadonlySet<LayerId> | undefined;
  },
): PageViewTransition {
  const pages = previous.pages;
  const resetFolds = previous.file !== next.file;

  if (resetFolds) {
    pages.clear();
  } else if (previous.page !== next.page) {
    pages.set(previous.page, {
      camera: next.camera,
      selection: new Set(next.departingSelection ?? next.selection),
    });
  }

  const memory: PageViewMemory = { file: next.file, page: next.page, pages };
  const saved = pages.get(next.page);

  if (next.restoredSelection !== undefined) {
    return {
      memory,
      resetFolds,
      camera: saved?.camera,
      selection: new Set(next.restoredSelection),
    };
  }

  if (saved === undefined) {
    return {
      memory,
      resetFolds,
      camera: undefined,
      selection: new Set(),
    };
  }

  const present = new Set(next.layers.map((layer) => layer.id));

  return {
    memory,
    resetFolds,
    camera: saved.camera,
    selection: new Set([...saved.selection].filter((id) => present.has(id))),
  };
}
