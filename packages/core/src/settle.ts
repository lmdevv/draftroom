import { Equal } from "effect";
import { dropLostOverrideTokens, propagateComponents, showsField } from "./components.ts";
import type { Layer, LayerId } from "./model.ts";
import type { DesignFile } from "./pages.ts";
import type { Shown } from "./resize.ts";
import { reconcileTokens } from "./token-links.ts";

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
 * @param shown - The layers at their size on screen before the edit, when a browser can tell.
 */
export function settleEdit(
  before: DesignFile,
  design: DesignFile,
  propagated: boolean,
  shown?: Shown,
): DesignFile {
  if (design === before) return before;
  const spread = propagated ? design : propagateComponents(design, before, shown);

  return dropLostOverrideTokens(reconcileTokens(spread, before));
}

type Placed = { readonly layer: Layer; readonly siblings: readonly LayerId[] };

function placements(file: DesignFile, ids: ReadonlySet<LayerId>): ReadonlyMap<LayerId, Placed> {
  const placed = new Map<LayerId, Placed>();

  for (const { layers } of file.pages) {
    const wanted = layers.filter((layer) => ids.has(layer.id));
    const children = new Map<LayerId | null, LayerId[]>(wanted.map(({ parent }) => [parent, []]));

    for (const layer of layers) children.get(layer.parent)?.push(layer.id);

    for (const layer of wanted)
      placed.set(layer.id, { layer, siblings: children.get(layer.parent) ?? [] });
  }

  return placed;
}

/** Planners also resize a layer to fit its new text, which an instance works out for itself. */
const derived: ReadonlySet<string> = new Set(["x", "y", "width", "height"]);

function fieldsOf(layer: Layer): ReadonlyMap<string, unknown> {
  return new Map(Object.entries(layer));
}

/**
 * Find a layer whose planned edit did not survive {@link settleEdit}.
 *
 * An instance follows its main component, so settling puts back a moved, added or removed child
 * and every property that overrides cannot hold. A caller that reports success needs to know.
 */
export function findLostEdit(
  before: DesignFile,
  planned: DesignFile,
  settled: DesignFile,
  touched: { readonly changed: Iterable<LayerId>; readonly removed: Iterable<LayerId> },
): LayerId | undefined {
  if (planned === settled) return undefined;
  const removed = new Set(touched.removed);
  const changed = new Set(touched.changed);
  const ids = changed.union(removed);
  const old = placements(before, ids);
  const next = placements(planned, ids);
  const stored = placements(settled, ids);

  for (const id of ids) {
    const wanted = next.get(id);
    const kept = stored.get(id);

    if (wanted === undefined || kept === undefined) {
      if ((wanted === undefined) !== (kept === undefined)) return id;
      continue;
    }

    const prior = old.get(id);

    // A new layer only has to exist. Settling may still tidy its fields.
    if (prior === undefined) continue;

    const was = fieldsOf(prior.layer);
    const want = fieldsOf(wanted.layer);
    const has = fieldsOf(kept.layer);

    const edited = [...new Set([...was.keys(), ...want.keys()])].filter(
      (key) => !Equal.equals(was.get(key), want.get(key)),
    );

    const lost = edited.filter(
      (key) =>
        Equal.equals(has.get(key), was.get(key)) && !showsField(kept.layer, wanted.layer, key),
    );

    if (lost.some((key) => !derived.has(key))) return id;

    if (lost.length > 0 && lost.length === edited.length) return id;

    if (
      !Equal.equals(prior.siblings, wanted.siblings) &&
      Equal.equals(prior.siblings, kept.siblings)
    )
      return id;
  }

  return undefined;
}

/** Tell an agent why {@link findLostEdit} refused its edit and what to do instead. */
export const lostEditReason =
  "A component instance cannot store this change. Edit the main component or detach the instance.";
