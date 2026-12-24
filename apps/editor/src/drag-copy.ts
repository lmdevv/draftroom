import {
  apply,
  copyLayers,
  descendants,
  type Command,
  type Layer,
  type LayerId,
  type Sheet,
} from "@draftroom/core";

type Addition = Extract<Command, { kind: "add" }>;

export type CopyCommit = {
  readonly command: Addition;
  readonly roots: readonly LayerId[];
  readonly sources: readonly Layer[];
};

export type CopyDrop = CopyCommit & { readonly kind: "copy"; readonly marker: Command };

/** Allocate IDs once per drag, including when the modifier is released and pressed again. */
export function prepareCopies(
  doc: Sheet,
  moving: ReadonlyMap<LayerId, Layer>,
  fresh: () => LayerId,
) {
  const included = descendants(doc, new Set(moving.keys()));
  const source = doc.layers.filter((item) => included.has(item.id));
  const sources = source.filter((item) => moving.has(item.id));

  const { layers, roots } = copyLayers(source, fresh, ({ parent, x, y, pins }) => ({
    parent,
    x,
    y,
    pins: pins ?? null,
  }));

  const rootIds = new Set(roots);
  const positions = new Map<LayerId, number>();

  for (const [index, layer] of layers.entries()) {
    if (rootIds.has(layer.id)) positions.set(layer.id, index);
  }

  function place(motion: Command): CopyDrop | null {
    const placed = [...layers];
    let marker = motion;

    // The move owns stack pinning and Fill sizing. Reuse only the final positions of its roots.
    const positioned =
      motion.kind === "reparent"
        ? apply(doc, motion).layers.filter((item) => moving.has(item.id))
        : sources;

    for (const [index, root] of positioned.entries()) {
      const id = roots[index];

      if (id === undefined) return null;
      const at = positions.get(id);

      if (at === undefined) return null;
      const edit = motion.kind === "change" ? motion.edits.get(root.id) : undefined;
      placed[at] = { ...root, ...edit, id };

      if (motion.kind === "insert") marker = { ...motion, id };
    }

    const command: Addition = {
      kind: "add",
      layers: placed,
      before: motion.kind === "insert" ? motion.before : null,
    };

    return { kind: "copy", command, marker, roots, sources };
  }

  return { rootIds, place };
}
