import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { DesignFile, LayerId } from "@draftroom/core";
import { ancestry, type Scene } from "./geometry.ts";
import { update } from "./inspector-fields.tsx";
import { flattenLayerTree } from "./layer-list.ts";
import { visibleEditableRows } from "./row-name.tsx";
import { session } from "./session.ts";

/** The open rename field. Nobody can ask the field itself once someone else has closed it. */
type NameDraft = { readonly id: LayerId; readonly opened: string; readonly typed: string };

/** Why the name of a layer cannot be changed any more, or null if it can. */
function renameBlock(
  { id, opened }: Pick<NameDraft, "id" | "opened">,
  {
    design,
    tree,
    viewer,
  }: { readonly design: DesignFile; readonly tree: Scene; readonly viewer: boolean },
): string | null {
  if (viewer) return "You can only view this file now.";

  if (!tree.byId.has(id)) {
    const elsewhere = design.pages.some((page) => page.layers.some((layer) => layer.id === id));

    return elsewhere
      ? "“" + opened + "” is not on this page any more."
      : "“" + opened + "” was deleted by someone else.";
  }

  const blocked = ancestry(tree, id).find((layer) => layer.locked || layer.hidden);

  if (blocked === undefined) return null;

  return (
    "“" + blocked.name + "” was " + (blocked.locked ? "locked" : "hidden") + " by someone else."
  );
}

/** Put the focus on the row of a layer, or on the next one that is there. */
function focusRowNear(id: LayerId, tree: Scene, folded: ReadonlySet<LayerId>) {
  const { rows, indexByKey } = flattenLayerTree(tree, folded);
  const index = indexByKey.get(id) ?? 0;

  for (const row of [...rows.slice(index), ...rows.slice(0, index).toReversed()]) {
    const button = document.querySelector<HTMLElement>(
      'button[data-row="' + CSS.escape(row.key) + '"]',
    );

    if (button === null) continue;
    button.focus({ preventScroll: true });

    return;
  }
}

/**
 * The layer that is renamed in the layer list. Someone else can lock, hide or delete it meanwhile.
 * The rename ends then, so that the field does not come back with the layer, and a notice keeps the
 * name that was typed.
 */
export function useRowRename({
  design,
  tree,
  folded,
  viewer,
}: {
  readonly design: DesignFile;
  readonly tree: Scene;
  readonly folded: ReadonlySet<LayerId>;
  readonly viewer: boolean;
}) {
  const [renamingId, setRenamingId] = useState<LayerId | null>(null);
  const draft = useRef<NameDraft | null>(null);
  /** The list while the field was open, to find the rows beside a deleted one. */
  const before = useRef({ tree, folded });

  if (renamingId !== null && (viewer || !visibleEditableRows(tree, folded).includes(renamingId)))
    setRenamingId(null);

  const startRename = useCallback((id: LayerId) => {
    draft.current = null;
    setRenamingId(id);
  }, []);

  const typeName = useCallback((id: LayerId, opened: string, typed: string) => {
    draft.current = { id, opened, typed };
  }, []);

  const stopRename = useCallback(() => {
    draft.current = null;
    setRenamingId(null);
  }, []);

  useLayoutEffect(() => {
    if (renamingId !== null) {
      before.current = { tree, folded };

      return;
    }

    const lost = draft.current;
    draft.current = null;

    if (lost === null) return;
    const name = lost.typed.trim();
    const block = renameBlock(lost, { design, tree, viewer });

    if (name !== "" && lost.typed !== lost.opened && name !== tree.byId.get(lost.id)?.name) {
      // A row that was only folded away can still take its name.
      if (block === null) update(lost.id, { name });
      else session.reportNotice(block + " The name “" + name + "” was not saved.");
    }

    if (document.activeElement === document.body)
      focusRowNear(lost.id, before.current.tree, before.current.folded);
  }, [design, folded, renamingId, tree, viewer]);

  return { renamingId, startRename, typeName, stopRename };
}
