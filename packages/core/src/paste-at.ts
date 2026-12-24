import { Effect, Schema } from "effect";
import { documentSchema, type Layer, type LayerId, type Sheet } from "./model.ts";

/** Determines whether pasted branches are inserted after each target or replace it. */
export type PasteMode = "overlay" | "replace";

type BuiltBranch = {
  readonly layers: readonly Layer[];
  readonly roots: readonly LayerId[];
};

type PasteResult = {
  readonly sheet: Sheet;
  readonly roots: readonly LayerId[];
};

type Plan = {
  readonly targets: readonly Layer[];
  readonly children: ReadonlyMap<LayerId | null, readonly Layer[]>;
  readonly orphans: readonly Layer[];
};

type WalkStep =
  | { readonly kind: "node"; readonly layer: Layer }
  | { readonly kind: "insert"; readonly built: BuiltBranch };

class PasteTargetError extends Schema.TaggedError<
  PasteTargetError,
  { readonly brand: unique symbol }
>()("PasteTargetError", { reason: Schema.String }) {}

const decodeSheet = Schema.decodeEffect(documentSchema);

function planTargets(
  layers: readonly Layer[],
  selection: ReadonlySet<LayerId>,
  mode: PasteMode,
): Plan | PasteTargetError {
  if (selection.size === 0) {
    return new PasteTargetError({ reason: "Paste target selection is empty" });
  }

  const found = new Set<LayerId>();
  const seen = new Set<LayerId>();
  const protectedIds = new Set<LayerId>();
  const coveredIds = new Set<LayerId>();
  const targets: Layer[] = [];
  const children = new Map<LayerId | null, Layer[]>();
  const orphans: Layer[] = [];

  for (const layer of layers) {
    const isProtectedSelf = layer.hidden || layer.locked;
    const hasProtectedAncestor = layer.parent !== null && protectedIds.has(layer.parent);

    if (isProtectedSelf || hasProtectedAncestor) protectedIds.add(layer.id);

    if (selection.has(layer.id)) {
      found.add(layer.id);

      if (isProtectedSelf) {
        return new PasteTargetError({ reason: "Cannot paste at a locked or hidden layer" });
      }

      if (hasProtectedAncestor) {
        return new PasteTargetError({
          reason: "Cannot paste at a layer inside a locked or hidden ancestor",
        });
      }
    }

    const inSelectedSubtree = layer.parent !== null && coveredIds.has(layer.parent);

    if (inSelectedSubtree) {
      coveredIds.add(layer.id);

      if (mode === "replace" && isProtectedSelf) {
        return new PasteTargetError({
          reason: "Cannot replace a layer containing locked or hidden descendants",
        });
      }
    } else if (selection.has(layer.id) && !coveredIds.has(layer.id)) {
      targets.push(layer);
      coveredIds.add(layer.id);
    }

    if (layer.parent === null || seen.has(layer.parent)) {
      const siblings = children.get(layer.parent);

      if (siblings === undefined) children.set(layer.parent, [layer]);
      else siblings.push(layer);
    } else {
      orphans.push(layer);
    }

    seen.add(layer.id);
  }

  if (found.size !== selection.size) {
    return new PasteTargetError({ reason: "Paste target selection contains missing layers" });
  }

  return { targets, children, orphans };
}

function appendBranch(layers: Layer[], roots: LayerId[], built: BuiltBranch) {
  for (const item of built.layers) layers.push(item);

  for (const rootId of built.roots) roots.push(rootId);
}

function assembleLayers(
  plan: Plan,
  mode: PasteMode,
  builtByTarget: ReadonlyMap<LayerId, BuiltBranch>,
) {
  // Keep any malformed out-of-order or missing-parent nodes ahead of DFS so documentSchema rejects them.
  const layers: Layer[] = [...plan.orphans];
  const roots: LayerId[] = [];
  const stack: WalkStep[] = [];

  function visitChildren(parent: LayerId | null) {
    const branch = plan.children.get(parent);

    if (branch === undefined) return;

    for (let index = branch.length - 1; index >= 0; index--) {
      const layer = branch[index];

      if (layer !== undefined) stack.push({ kind: "node", layer });
    }
  }

  visitChildren(null);

  while (stack.length > 0) {
    const step = stack.pop();

    if (step === undefined) break;

    if (step.kind === "insert") {
      appendBranch(layers, roots, step.built);
      continue;
    }

    const { layer } = step;
    const built = builtByTarget.get(layer.id);

    if (built !== undefined && mode === "replace") {
      appendBranch(layers, roots, built);
      continue;
    }

    layers.push(layer);

    if (built !== undefined) stack.push({ kind: "insert", built });

    visitChildren(layer.id);
  }

  return { layers, roots };
}

/** Validate all destinations before building any branches. Commit only a valid combined tree. */
export const pasteAtTargets = Effect.fn("paste.atTargets")(function* (
  sheet: Sheet,
  selection: ReadonlySet<LayerId>,
  mode: PasteMode,
  build: (target: Layer) => BuiltBranch,
) {
  const plan = planTargets(sheet.layers, selection, mode);

  if (plan instanceof PasteTargetError) return yield* plan;

  const builtByTarget = new Map<LayerId, BuiltBranch>();

  for (const target of plan.targets) {
    const built = build(target);

    if (built.layers.length === 0 || built.roots.length === 0) {
      return yield* new PasteTargetError({ reason: "Paste payload cannot be empty" });
    }

    builtByTarget.set(target.id, built);
  }

  const assembled = assembleLayers(plan, mode, builtByTarget);
  const checked = yield* decodeSheet({ ...sheet, layers: assembled.layers });
  const result: PasteResult = { sheet: checked, roots: assembled.roots };

  return result;
});
