import type { LayerId, PageId } from "@draftroom/core";
import { ancestry, type Scene } from "./geometry.ts";

/** Per-page sets of folded parent layer IDs in the layer tree. */
export type FoldState = ReadonlyMap<PageId, ReadonlySet<LayerId>>;

type FoldAction =
  | { readonly kind: "toggle"; readonly page: PageId; readonly id: LayerId }
  | { readonly kind: "open"; readonly page: PageId; readonly ids: readonly LayerId[] }
  | { readonly kind: "collapse"; readonly page: PageId; readonly scene: Scene }
  | { readonly kind: "expand"; readonly page: PageId }
  | {
      readonly kind: "reveal";
      readonly page: PageId;
      readonly scene: Scene;
      readonly ids: ReadonlySet<LayerId>;
    }
  | { readonly kind: "reset" };

/** Updates per-page layer fold state without mutating existing maps or sets. */
export function foldLayers(state: FoldState, action: FoldAction): FoldState {
  if (action.kind === "reset") return state.size === 0 ? state : new Map();

  const current = state.get(action.page);
  const keeps = action.kind === "toggle" || action.kind === "open" || action.kind === "reveal";
  const folded = new Set(keeps ? current : undefined);

  switch (action.kind) {
    case "toggle":
      if (!folded.delete(action.id)) folded.add(action.id);
      break;
    case "open":
      for (const id of action.ids) folded.delete(id);
      break;
    case "collapse":
      for (const [parent, children] of action.scene.children) {
        if (parent !== null && children.length > 0 && action.scene.byId.has(parent))
          folded.add(parent);
      }

      break;
    case "expand":
      break;
    case "reveal":
      for (const id of action.ids) {
        for (const { id: parent } of ancestry(
          action.scene,
          action.scene.byId.get(id)?.parent ?? null,
        ))
          folded.delete(parent);
      }

      break;
  }

  if (current === undefined && folded.size === 0) return state;

  if (current?.size === folded.size && folded.isSubsetOf(current)) return state;
  const next = new Map(state);

  if (folded.size === 0) next.delete(action.page);
  else next.set(action.page, folded);

  return next;
}

/** The parent-first scene lets each layer inherit its outermost closed branch. */
export function foldedSelection(
  scene: Scene,
  selected: ReadonlySet<LayerId>,
  folded: ReadonlySet<LayerId>,
): ReadonlySet<LayerId> {
  const result = new Set<LayerId>();

  if (selected.size === 0 || folded.size === 0) return result;

  const concealedBy = new Map<LayerId, LayerId>();

  for (const { id, parent } of scene.byId.values()) {
    if (parent === null) continue;
    const branch = concealedBy.get(parent) ?? (folded.has(parent) ? parent : undefined);

    if (branch === undefined) continue;

    if (scene.children.has(id)) concealedBy.set(id, branch);

    if (selected.has(id)) result.add(branch);
  }

  return result;
}
