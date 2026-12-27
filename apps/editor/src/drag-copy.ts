import {
  apply,
  copyLayers,
  descendants,
  inTreeOrder,
  type Command,
  type Layer,
  type LayerId,
  type Sheet,
  type Shown,
} from "@draftroom/core";

type Addition = Extract<Command, { kind: "add" }>;

export type CopyCommit = {
  readonly command: Addition | Extract<Command, { kind: "duplicate" }>;
  readonly roots: readonly LayerId[];
  readonly sources: readonly Layer[];
};

export type CopyDrop = CopyCommit & { readonly kind: "copy"; readonly marker: Command };

/** Allocate IDs once per drag, including when the modifier is released and pressed again. */
export function prepareCopies(
  doc: Sheet,
  moving: ReadonlyMap<LayerId, Layer>,
  fresh: () => LayerId,
  shown: Shown,
) {
  const included = descendants(doc, new Set(moving.keys()));
  const source = inTreeOrder(doc.layers).filter((item) => included.has(item.id));
  const sources = source.filter((item) => moving.has(item.id));

  const { layers, roots } = copyLayers(source, fresh, ({ parent, x, y, pins }) => ({
    parent,
    x,
    y,
    pins: pins ?? null,
  }));

  const rootIds = new Set(roots);

  const origins = new Map(
    roots.flatMap((root, index) => {
      const from = sources[index];

      return from === undefined ? [] : [[root, from.id] as const];
    }),
  );

  const positions = new Map<LayerId, number>();

  for (const [index, layer] of layers.entries()) {
    if (rootIds.has(layer.id)) positions.set(layer.id, index);
  }

  /** A new slot in a stack moves only the layers that flow in it. A copy of any other would cover its source. */
  function copiedBy(motion: Command): readonly { original: Layer; id: LayerId }[] {
    const stack = motion.kind === "insert" ? moving.get(motion.id)?.parent : undefined;

    return sources.flatMap((original, index) => {
      const id = roots[index];
      const stays = stack !== undefined && (original.parent !== stack || original.pins != null);

      return id === undefined || stays ? [] : [{ original, id }];
    });
  }

  function place(motion: Command): CopyDrop | null {
    const copied = copiedBy(motion);
    const branches = descendants({ ...doc, layers }, new Set(copied.map((copy) => copy.id)));
    const placed = [...layers];
    let marker = motion;

    // The move owns stack pinning and Fill sizing. It may also reorder its roots, so match them by ID.
    const moved =
      motion.kind === "reparent"
        ? new Map(apply(doc, motion, shown).layers.map((item) => [item.id, item]))
        : undefined;

    for (const { original, id } of copied) {
      const root = moved === undefined ? original : moved.get(original.id);

      if (root === undefined) return null;
      const at = positions.get(id);

      if (at === undefined) return null;
      const edit = motion.kind === "change" ? motion.edits.get(root.id) : undefined;
      placed[at] = { ...root, ...edit, id };

      if (motion.kind === "insert" && motion.id === original.id) marker = { ...motion, id };
    }

    const added = placed.filter((layer) => branches.has(layer.id));

    const command: CopyCommit["command"] =
      motion.kind === "insert"
        ? { kind: "add", layers: added, before: motion.before }
        : motion.kind === "reparent" && motion.before !== undefined
          ? { kind: "add", layers: added, before: motion.before }
          : { kind: "duplicate", layers: added, sources: origins };

    return {
      kind: "copy",
      command,
      marker,
      roots: copied.map((copy) => copy.id),
      sources: copied.map((copy) => copy.original),
    };
  }

  return { rootIds, place };
}
