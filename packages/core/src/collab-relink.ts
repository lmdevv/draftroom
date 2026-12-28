import type { LayerRecord, Replica } from "./collab-schema.ts";
import { overridesForEdits } from "./components.ts";
import type { ComponentId, Layer, LayerId, SlotOverrides } from "./model.ts";
import { svgGroupIds } from "./svg-group.ts";

/**
 * Undoing a Detach or a deleted component links layers to their component again.
 *
 * A linked instance is rebuilt from its main component and its overrides, so a change that someone
 * else made to the independent layers would disappear. This module turns those changes into
 * overrides, and leaves an instance independent when overrides cannot hold them.
 */

type Overrides = NonNullable<Layer["overrides"]>;

/** One layer that an undo links to its component again. */
export type Relink = {
  readonly id: LayerId;
  readonly link:
    | { readonly kind: "instance"; readonly component: ComponentId }
    | {
        readonly kind: "slot";
        readonly slot: LayerId;
        /** Whether the undo makes this layer a content slot again. */
        readonly holdsContent: boolean;
      };
  /** The layer when it lost the link. Differences from it are changes made since. */
  readonly shown: LayerRecord;
};

/** What an undo has to do differently to keep the changes made to independent instances. */
export type RelinkPlan = {
  /** Layers of the instances that stay independent. */
  readonly independent: ReadonlySet<LayerId>;
  /** All overrides of each instance that takes over changes. */
  readonly overrides: ReadonlyMap<LayerId, Overrides>;
};

type Slot = {
  readonly slot: LayerId;
  readonly holdsContent: boolean;
  readonly shown: LayerRecord;
};

function group<Value>(entries: Iterable<readonly [LayerId | null, Value]>) {
  const groups = new Map<LayerId | null, Value[]>();

  for (const [parent, value] of entries) {
    const siblings = groups.get(parent);

    if (siblings === undefined) groups.set(parent, [value]);
    else siblings.push(value);
  }

  return groups;
}

function descendants(root: LayerId, children: ReadonlyMap<LayerId | null, readonly LayerId[]>) {
  const found = new Set<LayerId>();
  const queue = [root];

  for (const id of queue) {
    for (const child of children.get(id) ?? []) {
      if (found.has(child)) continue;
      found.add(child);
      queue.push(child);
    }
  }

  return found;
}

/** Compare the layers alone. Where they sit is checked separately. */
function layerOf({ id, fields }: LayerRecord): Layer {
  return { ...fields, id, parent: null };
}

/**
 * Decide how an undo links instances again without losing what other people changed.
 *
 * @param mainOf - The main layer of a component after the undo, if it has one.
 * @param storedOf - The overrides that the undo would give an instance.
 */
export function planRelinks(
  current: Replica,
  relinks: readonly Relink[],
  mainOf: (component: ComponentId) => LayerId | undefined,
  storedOf: (instance: LayerId) => Overrides,
): RelinkPlan {
  const independent = new Set<LayerId>();
  const overrides = new Map<LayerId, Overrides>();
  const slots = new Map<LayerId, Slot>();

  for (const { id, link, shown } of relinks) {
    if (link.kind === "slot")
      slots.set(id, { slot: link.slot, holdsContent: link.holdsContent, shown });
  }

  const before = group([...slots].map(([id, { shown }]) => [shown.parent, id] as const));

  const now = group(
    Object.values(current.layers)
      .filter((record) => record.alive)
      .map((record) => [record.parent, record.id] as const),
  );

  /** The changed overrides, null without changes, or undefined when an instance cannot hold them. */
  function takeOver(root: Relink, main: LayerId, parts: ReadonlySet<LayerId>) {
    const stored = storedOf(root.id);
    const next: Record<LayerId, SlotOverrides> = { ...stored };
    let changed = false;

    const svgGroups = svgGroupIds(
      [root.id, ...parts].flatMap((id) => {
        const rec = current.layers[id];

        return rec === undefined ? [] : [layerOf(rec)];
      }),
    );

    for (const id of [root.id, ...parts]) {
      const isRoot = id === root.id;
      const part = isRoot ? { slot: main, shown: root.shown } : slots.get(id);
      const record = current.layers[id];

      if (part === undefined || record === undefined) return undefined;
      const { slot, shown } = part;

      if (!isRoot && (record.parent !== shown.parent || record.order !== shown.order))
        return undefined;

      const prior = stored[slot] ?? {};
      const around = record.parent === null ? undefined : current.layers[record.parent];

      const value = overridesForEdits(
        layerOf(shown),
        layerOf(record),
        prior,
        isRoot,
        around && layerOf(around),
        svgGroups,
      );

      if (value === undefined) return undefined;

      if (value === prior) continue;
      next[slot] = value;
      changed = true;
    }

    return changed ? next : null;
  }

  for (const root of relinks) {
    if (root.link.kind !== "instance" || current.layers[root.id]?.alive !== true) continue;
    const parts = descendants(root.id, before);
    const present = descendants(root.id, now);
    const slotFrames = new Set<LayerId>();
    const slotFramesFilled = new Set<LayerId>();

    for (const id of parts) {
      if (slots.get(id)?.holdsContent === true) slotFrames.add(id);
    }

    // Custom layers placed inside content slots are not part of the instance's structural links.
    const slotContent = new Set<LayerId>();

    for (const id of present) {
      if (parts.has(id)) continue;
      const record = current.layers[id];

      if (
        record?.parent != null &&
        (slotFrames.has(record.parent) || slotContent.has(record.parent))
      ) {
        slotContent.add(id);

        if (slotFrames.has(record.parent)) slotFramesFilled.add(record.parent);
      }
    }

    // Someone filled a slot while the instance was independent. That replaced what the main component
    // shows there, so the undo does not need those layers.
    for (const frame of slotFramesFilled) {
      for (const id of descendants(frame, before)) {
        if (!present.has(id)) parts.delete(id);
      }
    }

    const structuralPresent = new Set([...present].filter((id) => !slotContent.has(id)));
    const main = mainOf(root.link.component);

    const complete =
      structuralPresent.size === parts.size && [...structuralPresent].every((id) => parts.has(id));

    const result = main !== undefined && complete ? takeOver(root, main, parts) : undefined;

    if (result === undefined) {
      for (const id of [root.id, ...parts, ...structuralPresent]) independent.add(id);
    } else if (result !== null) overrides.set(root.id, result);
  }

  return { independent, overrides };
}
