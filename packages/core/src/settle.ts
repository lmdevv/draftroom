import { dropLostOverrideTokens, propagateComponents } from "./components.ts";
import type { DesignFile } from "./pages.ts";
import { reconcileTokens } from "./tokens.ts";

/**
 * Finish a planned document edit the same way for every caller that commits one.
 *
 * Edits inside an instance become overrides, edits to a main component reach its instances, and
 * a bound property that no longer matches its token is detached, also in the override that
 * recorded it. Without the document from before the edit, later normalization cannot tell an
 * override from stale data and reverts it.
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
  const spread = propagated ? design : propagateComponents(design, before);

  return dropLostOverrideTokens(reconcileTokens(spread, before));
}
