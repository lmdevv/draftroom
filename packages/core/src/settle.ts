import { Array as Arr, Struct } from "effect";
import { propagateComponents } from "./components.ts";
import type { Layer } from "./model.ts";
import type { DesignFile } from "./pages.ts";
import { reconcileTokens } from "./tokens.ts";

/**
 * Finish a planned document edit the same way for every caller that commits one.
 *
 * Edits inside an instance become overrides, edits to a main component reach its instances, and
 * a bound property that no longer matches its token is detached. Without the document from before
 * the edit, later normalization cannot tell an override from stale data and reverts it.
 *
 * @param before - Document the edit was planned against. The same object means nothing changed.
 * @param propagated - Set when the planner already ran component propagation.
 */
export function settleEdit(
  before: DesignFile,
  design: DesignFile,
  propagated: boolean,
): DesignFile {
  if (design === before) return before;

  return reconcileTokens(propagated ? design : propagateComponents(design, before), before);
}

function withoutLostBindings(layer: Layer, reconciled: Layer | undefined): Layer {
  if (reconciled === undefined || reconciled === layer) return layer;
  let next = layer;

  if (reconciled.fillToken === undefined) next = Struct.omit(next, ["fillToken"]);

  if (reconciled.typographyToken === undefined) next = Struct.omit(next, ["typographyToken"]);

  if (reconciled.numberBindings === undefined) return Struct.omit(next, ["numberBindings"]);

  return { ...next, numberBindings: reconciled.numberBindings };
}

/**
 * Drop the token bindings that an edit broke, before {@link settleEdit} records overrides.
 *
 * An instance override captures the binding together with the edited value. A stored override that
 * still names the token loses the value when a shared room normalizes the document, because the
 * room trusts tokens over saved values. Every value stays as edited.
 */
export function detachEditedTokens(before: DesignFile, design: DesignFile): DesignFile {
  const reconciled = reconcileTokens(design, before);

  if (reconciled === design) return design;

  const pages = Arr.map(design.pages, (page, index) => {
    const after = reconciled.pages[index];

    if (after === undefined || after.layers === page.layers) return page;

    return {
      ...page,
      layers: page.layers.map((layer, offset) => withoutLostBindings(layer, after.layers[offset])),
    };
  });

  return { ...design, pages };
}
