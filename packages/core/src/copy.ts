import { Struct } from "effect";
import { ordinaryLayer, type Layer, type LayerId } from "./model.ts";
import type { DesignFile } from "./pages.ts";
import type { DimensionPatch } from "./index.ts";

/**
 * Clones a parent-before-child layer subset with fresh IDs and remapped internal parent edges.
 * Applies `place` only to roots (layers with `parent: null` or a parent outside `source`),
 * preserving layer order and nested pins. A copied main becomes a linked instance.
 */
export function copyLayers(
  source: readonly Layer[],
  fresh: () => LayerId,
  place: (
    root: Layer,
  ) => Pick<Layer, "parent" | "x" | "y" | "pins"> &
    Partial<Pick<Layer, "rotation">> &
    DimensionPatch,
) {
  const remapped = new Map<LayerId, LayerId>();
  const layers: Layer[] = [];
  const roots: LayerId[] = [];

  const templates = new Set<LayerId>();
  const templateInstanceDescendants = new Set<LayerId>();
  const linked = new Set<LayerId>();

  for (const node of source) {
    const component = node.componentId ?? node.variantOf;
    let layer = node;

    if (node.parent !== null && templates.has(node.parent)) {
      templates.add(node.id);

      const insideNestedInstance =
        node.instanceOf !== undefined || templateInstanceDescendants.has(node.parent);

      if (insideNestedInstance) templateInstanceDescendants.add(node.id);

      const keepSlot =
        !insideNestedInstance && node.contentSlot !== undefined && node.sourceNodeId === undefined;

      layer = {
        ...ordinaryLayer(node),
        sourceNodeId: node.slotId ?? node.id,
        ...(keepSlot && { contentSlot: node.contentSlot }),
      };
    } else if (component) {
      templates.add(node.id);
      layer = {
        ...ordinaryLayer(node),
        instanceOf: component,
        variantProps: node.variantProps ?? {},
      };
    } else if (node.instanceOf || (node.parent !== null && linked.has(node.parent))) {
      linked.add(node.id);
    } else if (
      node.sourceNodeId !== undefined ||
      node.slotId !== undefined ||
      node.contentSlot !== undefined
    ) {
      layer = ordinaryLayer(node);
    }

    const id = fresh();
    const parent = layer.parent === null ? undefined : remapped.get(layer.parent);
    remapped.set(layer.id, id);

    if (parent === undefined) {
      roots.push(id);
      const placed = place(layer);

      const base =
        placed.parent === null
          ? Struct.omit(layer, ["pins"])
          : Struct.omit(layer, ["pins", "breakpoints", "activeBreakpoint"]);

      layers.push({ ...base, ...placed, id });
    } else {
      layers.push({ ...layer, id, parent });
    }
  }

  return { layers, roots };
}

/** Read branches in tree order from maps of a file's layers and of the children of each parent. */
export function branchReader<Id extends string>(
  byId: ReadonlyMap<Id, Layer>,
  children: ReadonlyMap<LayerId, readonly Layer[]>,
): (id: Id) => readonly Layer[] | undefined {
  return (id: Id): readonly Layer[] | undefined => {
    const root = byId.get(id);

    if (root === undefined) return undefined;

    const branch: Layer[] = [];
    const stack: Layer[] = [root];

    while (stack.length > 0) {
      const current = stack.pop();

      if (current === undefined) break;
      branch.push(current);
      const direct = children.get(current.id);

      if (direct === undefined) continue;

      for (let index = direct.length - 1; index >= 0; index--) {
        const child = direct[index];

        if (child !== undefined) stack.push(child);
      }
    }

    return branch;
  };
}

/**
 * Indexes every layer across all pages once and returns a lookup for any layer's full subtree.
 * Matches exact raw IDs and yields original layer references in root-first, sibling-ordered traversal.
 */
export function indexBranches(file: DesignFile): (id: string) => readonly Layer[] | undefined {
  const byId = new Map<string, Layer>();
  const children = new Map<LayerId, Layer[]>();

  for (const page of file.pages) {
    for (const layer of page.layers) {
      byId.set(layer.id, layer);

      if (layer.parent !== null) {
        const siblings = children.get(layer.parent);

        if (siblings === undefined) children.set(layer.parent, [layer]);
        else siblings.push(layer);
      }
    }
  }

  return branchReader(byId, children);
}
