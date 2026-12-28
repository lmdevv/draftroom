import {
  borderInsets,
  parentContentBox,
  resolveCssPixels,
  type Layer,
  type LayerId,
} from "@draftroom/core";

/** An imported element that lays out its children as CSS blocks. */
export type BlockParent = {
  /** Its own margins never merge with those of its children, as in a flex item or a clipped box. */
  readonly contained: boolean;
  /** The content passes the least height, so margins merge as if there were none. */
  readonly outgrown?: boolean;
  /** The children whose margins may merge. Inline ones are left out. */
  readonly blocks: ReadonlySet<LayerId>;
};

/** The margins that meet in one place. CSS adds the largest and the most negative of them. */
type Meeting = { readonly most: number; readonly least: number };

type Edges = { readonly top: Meeting; readonly bottom: Meeting };

const nothing: Meeting = { most: 0, least: 0 };

const meeting = (size: number): Meeting => ({ most: Math.max(0, size), least: Math.min(0, size) });

const merge = (a: Meeting, b: Meeting): Meeting => ({
  most: Math.max(a.most, b.most),
  least: Math.min(a.least, b.least),
});

const isNothing = ({ most, least }: Meeting): boolean => most === 0 && least === 0;

const sizeOf = ({ most, least }: Meeting): number => most + least;

const verticalMargins = {
  top: ["margin-top", "margin-block-start"],
  bottom: ["margin-bottom", "margin-block-end"],
} as const;

function marginOf(layer: Layer, side: keyof Edges, percentBasis: number): Meeting {
  const value = verticalMargins[side].map((name) => layer.otherStyles?.[name]).find(Boolean);

  // An automatic margin above or below a block is zero.
  return value === undefined ? nothing : meeting(resolveCssPixels(value, { percentBasis }) ?? 0);
}

function withMargin(layer: Layer, side: keyof Edges, size: number): Layer {
  const styles = Object.entries(layer.otherStyles ?? {}).filter(
    ([name]) => !verticalMargins[side].some((own) => own === name),
  );

  if (size !== 0) styles.push([verticalMargins[side][0], String(size) + "px"]);

  return { ...layer, otherStyles: Object.fromEntries(styles) };
}

/**
 * Draftroom draws a CSS block as a column, and margins never merge in a column. This gives the
 * layers of an import the margins that remain after merging, so both look the same.
 *
 * @param parents - Every block parent, with outer ones before the ones inside them.
 */
export function mergeBlockMargins(
  layers: readonly Layer[],
  parents: ReadonlyMap<LayerId, BlockParent>,
): readonly Layer[] {
  if (parents.size === 0) return layers;
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const edges = new Map<LayerId, Edges>();
  const children = Map.groupBy(layers, (layer) => layer.parent);

  const edgesOf = (layer: Layer): Edges => {
    const known = edges.get(layer.id);

    if (known !== undefined) return known;
    const parent = layer.parent === null ? undefined : byId.get(layer.parent);
    const basis = parent === undefined ? 0 : parentContentBox(parent, true).width;

    return { top: marginOf(layer, "top", basis), bottom: marginOf(layer, "bottom", basis) };
  };

  for (const [id, { contained, outgrown, blocks }] of [...parents].toReversed()) {
    const parent = byId.get(id);
    const inside = (children.get(id) ?? []).filter((layer) => layer.pins == null && !layer.hidden);

    if (parent === undefined || inside.length === 0) continue;

    for (const layer of inside) edges.set(layer.id, edgesOf(layer));

    for (const [index, layer] of inside.entries()) {
      const above = inside[index - 1];

      if (above === undefined || !blocks.has(above.id) || !blocks.has(layer.id)) continue;
      const upper = edgesOf(above);
      const lower = edgesOf(layer);

      if (isNothing(upper.bottom) || isNothing(lower.top)) continue;
      edges.set(above.id, { ...upper, bottom: nothing });
      edges.set(layer.id, { ...lower, top: merge(upper.bottom, lower.top) });
    }

    if (contained) continue;
    const border = borderInsets(parent.border);
    const padding = parent.layout?.padding ?? 0;
    const below = parent.layout?.paddingSides?.bottom ?? padding;
    const first = inside[0];
    const last = inside.at(-1);

    if (first !== undefined && blocks.has(first.id) && border.top === 0 && padding === 0) {
      const own = edgesOf(parent);
      const outer = edgesOf(first);
      edges.set(first.id, { ...outer, top: nothing });
      edges.set(id, { ...own, top: merge(own.top, outer.top) });
    }

    const fits =
      parent.heightSizing?.mode === "hug" && (outgrown === true || parent.heightSizing.min == null);

    if (last !== undefined && blocks.has(last.id) && fits && border.bottom === 0 && below === 0) {
      const own = edgesOf(parent);
      const outer = edgesOf(last);
      edges.set(last.id, { ...outer, bottom: nothing });
      edges.set(id, { ...own, bottom: merge(own.bottom, outer.bottom) });
    }
  }

  return layers.map((layer) => {
    const merged = edges.get(layer.id);

    // Nothing is above the first layer of an import, so its margins have no effect.
    if (merged === undefined || layer.parent === null) return layer;
    const parent = byId.get(layer.parent);
    const basis = parent === undefined ? 0 : parentContentBox(parent, true).width;
    let next = layer;

    for (const side of ["top", "bottom"] as const) {
      const size = sizeOf(merged[side]);
      const automatic = verticalMargins[side].some((name) => layer.otherStyles?.[name] === "auto");

      if (automatic || size !== sizeOf(marginOf(layer, side, basis)))
        next = withMargin(next, side, size);
    }

    return next;
  });
}
