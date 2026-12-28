import { Predicate, Struct } from "effect";
import { toSrgbHex, type Color } from "./color.ts";
import type { Patch } from "./index.ts";
import {
  isShaderFill,
  type BorderEdge,
  type ColorToken,
  type ColorTokenId,
  type Fill,
  type FillPaint,
  type Layer,
  type LayerId,
} from "./model.ts";
import { visibleOutline } from "./outline.ts";
import { edgeVisible, visibleStroke } from "./paints.ts";
import { shaderColors, withShaderColor } from "./shader-colors.ts";
import { withShaderColorToken, type ShaderFill } from "./shaders.ts";
import { canStyleLayer, isFillEnabled, svgGroupIds } from "./svg-group.ts";
import { isUnderlineVisible, typographyOf, visibleUnderlinePaint } from "./typography.ts";

/** One distinct color used across a selection, with its layer count, owners, shared opacity and bound tokens. */
export type SelectionColorEntry = {
  readonly color: Color;
  /** Shared opacity in `[0, 1]` when every use matches, or `undefined` when opacities are mixed. */
  readonly opacity: number | undefined;
  readonly layerCount: number;
  readonly layerIds: readonly LayerId[];
  /** Shared token ID when every use in this entry is linked to the same color token. */
  readonly sharedTokenId?: ColorTokenId;
  readonly tokenIds: readonly ColorTokenId[];
  readonly tokenNames: readonly string[];
  /** Every place that has this color. A place keeps its name when its color changes. */
  readonly uses: ReadonlySet<string>;
  /** Whether these are the uses that the caller asked to keep apart. */
  readonly held: boolean;
};

function colorKey(color: string): string {
  return color.trim().toLowerCase();
}

function isGradient(fill: Fill): fill is Extract<Fill, { readonly stops: unknown }> {
  return (
    !Predicate.isString(fill) &&
    (fill.kind === "linear" || fill.kind === "radial" || fill.kind === "conic")
  );
}

/** A shader color can end in two digits for transparency. */
const opaqueLength = 7;

function shaderColor(value: string): Color | undefined {
  return value.slice(opaqueLength) === "00" ? undefined : value.slice(0, opaqueLength);
}

function shaderOpacity(value: string): number {
  if (value.length < opaqueLength + 2) return 1;
  const parsed = Number.parseInt(value.slice(opaqueLength, opaqueLength + 2), 16);

  return Number.isFinite(parsed) ? parsed / 255 : 1;
}

function withShaderOpacity(hex: string, opacity: number): string {
  const clamped = Math.max(0, Math.min(1, opacity));

  if (clamped >= 1) return hex;

  const byte = Math.round(clamped * 255)
    .toString(16)
    .padStart(2, "0");

  return hex + byte;
}

/** An underline color shows only where the text or one of its runs is underlined and the color is visible. */
function visibleLayerUnderline(
  layer: Layer,
): { readonly color: Color; readonly opacity: number } | undefined {
  const type = typographyOf(layer);

  const underlined =
    isUnderlineVisible(type) ||
    (type.underline?.enabled !== false &&
      (layer.runs ?? []).some((run) => run.decoration === "underline" || run.href !== undefined));

  return underlined ? visibleUnderlinePaint(type.underline) : undefined;
}

/**
 * Collect editable roots and their visible, unlocked descendants in post-order
 * (contents before their enclosing frame, preserving sibling order).
 */
export function selectionColorScope(
  allLayers: readonly Layer[],
  roots: readonly Layer[],
): readonly Layer[] {
  const rootIds = new Set(roots.map((layer) => layer.id));
  const included = new Map<LayerId, Layer>();
  const childrenOf = new Map<LayerId, Layer[]>();
  const topRoots: Layer[] = [];

  for (const layer of allLayers) {
    if (layer.hidden || layer.locked) continue;

    const parentIncluded = layer.parent !== null && included.has(layer.parent);

    if (!rootIds.has(layer.id) && !parentIncluded) continue;

    included.set(layer.id, layer);

    if (layer.parent !== null && included.has(layer.parent)) {
      const siblings = childrenOf.get(layer.parent);

      if (siblings !== undefined) siblings.push(layer);
      else childrenOf.set(layer.parent, [layer]);
    } else {
      topRoots.push(layer);
    }
  }

  const result: Layer[] = [];

  function visit(layer: Layer) {
    for (const child of childrenOf.get(layer.id) ?? []) visit(child);
    result.push(layer);
  }

  for (const root of topRoots) visit(root);

  return result;
}

type Border = NonNullable<Layer["border"]>;

type Paint = {
  readonly color: Color;
  readonly opacity: number;
  readonly token?: ColorTokenId | null;
};

type Visit = (paint: Paint, place: string) => Paint;

/** Visit an item that holds a color, optional token link, and opacity, where a missing opacity means opaque. */
function visitItem<
  Item extends {
    readonly color: Color;
    readonly colorToken?: ColorTokenId;
    readonly opacity?: number;
  },
>(item: Item, place: string, visit: Visit): Item | Omit<Item, "colorToken"> {
  const opacity = item.opacity ?? 1;

  const before: Paint = {
    color: item.color,
    opacity,
    ...(item.colorToken !== undefined && { token: item.colorToken }),
  };

  const next = visit(before, place);

  if (next.color === item.color && next.opacity === opacity && next.token === before.token)
    return item;

  const base = Struct.omit(item, ["colorToken"]);

  return {
    ...base,
    color: next.color,
    ...(next.opacity !== opacity && { opacity: next.opacity }),
    ...(next.token != null && { colorToken: next.token }),
  };
}

/** Visit a list, and keep the list itself when none of its items changed. */
function visitItems<Item>(
  items: readonly Item[],
  visitOne: (item: Item, index: number) => Item,
): readonly Item[] {
  const next = items.map(visitOne);

  return next.some((item, index) => item !== items[index]) ? next : items;
}

/** Visit the colors of a shader. A new color drops the token link unless `visit` sets one. */
function visitShader(fill: ShaderFill, place: string, visit: Visit): ShaderFill {
  return shaderColors(fill).reduce((shader, { slot, color: value, token }) => {
    const color = shaderColor(value);

    if (color === undefined) return shader;
    const opacity = shaderOpacity(value);

    const before: Paint = {
      color,
      opacity,
      ...(token !== undefined && { token }),
    };

    const next = visit(before, place + "/shader/" + slot);

    if (next.color === color && next.opacity === opacity && next.token === before.token)
      return shader;
    const hex = next.color === color ? color : toSrgbHex(next.color);

    let updated = withShaderColor(
      shader,
      slot,
      next.opacity === opacity
        ? hex + value.slice(opaqueLength)
        : withShaderOpacity(hex, next.opacity),
    );

    if (next.token != null) updated = withShaderColorToken(updated, slot, next.token);
    else if (next.token === null) updated = withShaderColorToken(updated, slot, null);

    return updated;
  }, fill);
}

type Filling = {
  readonly fill: Fill;
  readonly fillOpacity: number;
  readonly fillToken?: ColorTokenId | null;
};

/** Visit the colors of one fill. A solid one shares its opacity and token link with the fill itself. */
function visitFill(
  fill: Fill,
  fillOpacity: number,
  fillToken: ColorTokenId | undefined,
  place: string,
  visit: Visit,
): Filling {
  if (Predicate.isString(fill)) {
    const before: Paint = {
      color: fill,
      opacity: fillOpacity,
      ...(fillToken !== undefined && { token: fillToken }),
    };

    const next = visit(before, place);

    return {
      fill: next.color,
      fillOpacity: next.opacity,
      ...(next.token !== undefined && { fillToken: next.token }),
    };
  }

  if (isGradient(fill)) {
    const stops = visitItems(fill.stops, (stop, index) =>
      visitItem(stop, place + "/stop/" + String(index), visit),
    );

    return { fill: stops === fill.stops ? fill : { ...fill, stops }, fillOpacity };
  }

  return { fill: isShaderFill(fill) ? visitShader(fill, place, visit) : fill, fillOpacity };
}

function visitStack(paints: readonly FillPaint[], place: string, visit: Visit) {
  return visitItems(paints, (paint, index) => {
    if (!paint.fillEnabled) return paint;

    const next = visitFill(
      paint.fill,
      paint.fillOpacity,
      paint.fillToken,
      place + "/" + String(index),
      visit,
    );

    const nextToken = next.fillToken === null ? undefined : next.fillToken;

    if (
      next.fill === paint.fill &&
      next.fillOpacity === paint.fillOpacity &&
      nextToken === paint.fillToken
    )
      return paint;

    const base = Struct.omit(paint, ["fillToken"]);

    return {
      ...base,
      fill: next.fill,
      fillOpacity: next.fillOpacity,
      ...(nextToken !== undefined && { fillToken: nextToken }),
    };
  });
}

function visitBorder(border: Border, visit: Visit): Border {
  const visitEdge = <Edge extends BorderEdge>(edge: Edge, side: string) =>
    edgeVisible(edge) ? visitItem(edge, "border/" + side, visit) : edge;

  const next = visitEdge(border, "top");

  if (border.sides === undefined) return next;
  const { sides } = border;
  const right = visitEdge(sides.right, "right");
  const bottom = visitEdge(sides.bottom, "bottom");
  const left = visitEdge(sides.left, "left");

  if (right === sides.right && bottom === sides.bottom && left === sides.left) return next;

  return { ...next, sides: { right, bottom, left } };
}

function visitText(layer: Layer, visit: Visit): Patch {
  let patch: Patch = {};
  const stroke = visibleStroke(layer.textStroke);

  if (stroke !== undefined) {
    const next = visitItem(stroke, "text-stroke", visit);

    if (next !== stroke) patch = { ...patch, textStroke: next };
  }

  const runs = visitItems(layer.runs ?? [], (run) => {
    if (run.color === undefined) return run;

    const before: Paint = {
      color: run.color,
      opacity: run.colorOpacity ?? 1,
      ...(run.colorToken !== undefined && { token: run.colorToken }),
    };

    const next = visit(before, "run/" + String(run.start) + "-" + String(run.end));

    if (
      next.color === before.color &&
      next.opacity === before.opacity &&
      next.token === before.token
    )
      return run;

    const opaque = {
      ...Struct.omit(run, ["colorOpacity", "colorToken"]),
      color: next.color,
      ...(next.token != null && { colorToken: next.token }),
    };

    return next.opacity === 1 ? opaque : { ...opaque, colorOpacity: next.opacity };
  });

  if (layer.runs !== undefined && runs !== layer.runs && runs.length > 0)
    patch = { ...patch, runs };
  const underline = visibleLayerUnderline(layer);

  if (underline !== undefined) {
    const type = typographyOf(layer);
    const currentToken = type.underline?.colorToken;

    const before: Paint = {
      color: underline.color,
      opacity: underline.opacity,
      ...(currentToken !== undefined && { token: currentToken }),
    };

    const next = visit(before, "underline");

    if (
      next.color !== underline.color ||
      next.opacity !== underline.opacity ||
      next.token !== before.token
    ) {
      const opaque = {
        ...Struct.omit(type.underline ?? {}, ["opacity", "colorToken"]),
        color: next.color,
        ...(next.token != null && { colorToken: next.token }),
      };

      patch = {
        ...patch,
        typography: {
          ...type,
          underline: next.opacity === 1 ? opaque : { ...opaque, opacity: next.opacity },
        },
      };
    }
  }

  return patch;
}

type LayerVisitResult = {
  readonly patch?: Patch;
  readonly detachFillToken: boolean;
};

/** Visit every visible color of a layer in the order they are listed, and collect the changes. */
function visitLayer(layer: Layer, visit: Visit, svgGroups: ReadonlySet<LayerId>): LayerVisitResult {
  if (!canStyleLayer(layer, svgGroups) || layer.hidden || layer.locked)
    return { detachFillToken: false };
  let patch: Patch = {};
  let detachFillToken = false;

  if (isFillEnabled(layer)) {
    const opacity = layer.fillOpacity ?? 1;
    const next = visitFill(layer.fill, opacity, layer.fillToken, "fill", visit);

    if (next.fill !== layer.fill) patch = { ...patch, fill: next.fill };

    if (next.fillOpacity !== opacity) patch = { ...patch, fillOpacity: next.fillOpacity };

    if (next.fillToken === null && layer.fillToken !== undefined) detachFillToken = true;
    else if (next.fillToken != null && next.fillToken !== layer.fillToken)
      patch = { ...patch, fillToken: next.fillToken };
  }

  if (layer.fillStack !== undefined) {
    const above = visitStack(layer.fillStack.above, "above", visit);
    const below = visitStack(layer.fillStack.below, "below", visit);

    if (above !== layer.fillStack.above || below !== layer.fillStack.below)
      patch = { ...patch, fillStack: { above, below } };
  }

  const border = visibleStroke(layer.border);

  if (border !== undefined) {
    const next = visitBorder(border, visit);

    if (next !== border) patch = { ...patch, border: next };
  }

  if (layer.kind === "Text") patch = { ...patch, ...visitText(layer, visit) };
  const outline = visibleOutline(layer.outline);

  if (outline !== undefined) {
    const next = visitItem(outline, "outline", visit);

    if (next !== outline) patch = { ...patch, outline: next };
  }

  if (layer.shadows !== undefined) {
    const shadows = visitItems(layer.shadows, (shadow, index) =>
      shadow.visible ? visitItem(shadow, "shadow/" + String(index), visit) : shadow,
    );

    if (shadows !== layer.shadows) patch = { ...patch, shadows };
  }

  return {
    ...(Object.keys(patch).length > 0 && { patch }),
    detachFillToken,
  };
}

const useKey = (layer: Layer, place: string) => layer.id + "/" + place;

/** The name of the use that a layer's own fill has in {@link SelectionColorEntry}. */
export function ownFillUse(id: LayerId): string {
  return id + "/fill";
}

type Use = {
  readonly key: string;
  readonly layerId: LayerId;
  readonly opacity: number;
  readonly tokenId: ColorTokenId | undefined;
  readonly token: string | undefined;
};

/** The fields show whole percentages, so opacities that look the same count as one. */
function sharedOpacity([first, ...others]: readonly Use[]): number | undefined {
  const percent = (use: Use) => Math.round(use.opacity * 100);

  if (first === undefined || others.some((use) => percent(use) !== percent(first)))
    return undefined;

  return first.opacity;
}

function entryOf(color: Color, uses: readonly Use[], held: boolean): SelectionColorEntry {
  const tokenIds = uses.flatMap(({ tokenId }) => (tokenId === undefined ? [] : [tokenId]));
  const names = uses.flatMap(({ token }) => (token === undefined ? [] : [token]));
  const layerIds = Array.from(new Set(uses.map(({ layerId }) => layerId)));
  const firstTokenId = uses[0]?.tokenId;

  const sharedTokenId =
    firstTokenId !== undefined && uses.every((use) => use.tokenId === firstTokenId)
      ? firstTokenId
      : undefined;

  return {
    color,
    opacity: sharedOpacity(uses),
    layerCount: layerIds.length,
    layerIds,
    ...(sharedTokenId !== undefined && { sharedTokenId }),
    tokenIds: Array.from(new Set(tokenIds)),
    tokenNames: Array.from(new Set(names)),
    uses: new Set(uses.map(({ key }) => key)),
    held,
  };
}

/**
 * List every distinct color used across fills, gradients, borders, outlines, shadows, text and runs.
 * Ordered by usage count descending, breaking ties in scope encounter order (contents before frame).
 *
 * `held` names uses that stay in an entry of their own, also when another use has the same color.
 * They stop being held once they no longer share one color.
 */
export function collectSelectionColors(
  layers: readonly Layer[],
  tokens?: readonly ColorToken[],
  held: ReadonlySet<string> = new Set(),
  svgGroups?: ReadonlySet<LayerId>,
): readonly SelectionColorEntry[] {
  const tokenById = new Map((tokens ?? []).map((token) => [token.id, token.name]));
  const buckets = new Map<string, { readonly color: Color; readonly uses: Use[] }>();
  const resolvedSvgGroups = svgGroups ?? svgGroupIds(layers);

  for (const layer of layers) {
    visitLayer(
      layer,
      (paint, place) => {
        const { color, opacity, token } = paint;
        const bucket = buckets.get(colorKey(color)) ?? { color, uses: [] };
        buckets.set(colorKey(color), bucket);
        const tokenId = token ?? undefined;
        bucket.uses.push({
          key: useKey(layer, place),
          layerId: layer.id,
          opacity: Math.max(0, Math.min(1, opacity)),
          tokenId,
          token: tokenId === undefined ? undefined : tokenById.get(tokenId),
        });

        return paint;
      },
      resolvedSvgGroups,
    );
  }

  return Array.from(buckets.values())
    .flatMap(({ color, uses }) => {
      const kept = uses.filter(({ key }) => held.has(key));
      const rest = uses.filter(({ key }) => !held.has(key));

      if (kept.length === 0 || kept.length < held.size) return [entryOf(color, uses, false)];

      const own = entryOf(color, kept, true);

      return rest.length === 0 ? [own] : [own, entryOf(color, rest, false)];
    })
    .toSorted((left, right) => right.layerCount - left.layerCount);
}

/** Atomic change map plus primary fill-token detachments from Selection colors. */
export type SelectionColorDetach = {
  readonly edits: ReadonlyMap<LayerId, Patch>;
  readonly detachFillTokens: ReadonlySet<LayerId>;
};

function repaintUses(
  layers: readonly Layer[],
  color: Color,
  repaint: (paint: Paint) => Paint,
  uses: ReadonlySet<string> | undefined,
  svgGroups?: ReadonlySet<LayerId>,
): SelectionColorDetach {
  const edits = new Map<LayerId, Patch>();
  const detachFillTokens = new Set<LayerId>();
  const target = colorKey(color);
  const resolvedSvgGroups = svgGroups ?? svgGroupIds(layers);

  for (const layer of layers) {
    const result = visitLayer(
      layer,
      (paint, place) =>
        colorKey(paint.color) === target && uses?.has(useKey(layer, place)) !== false
          ? repaint(paint)
          : paint,
      resolvedSvgGroups,
    );

    if (result.patch !== undefined) edits.set(layer.id, result.patch);

    if (result.detachFillToken) detachFillTokens.add(layer.id);
  }

  return { edits, detachFillTokens };
}

/**
 * Build a single atomic change map replacing every visible use of `from` with `to`
 * across the given selection scope, or only the given uses of it.
 */
export function replaceSelectionColor(
  layers: readonly Layer[],
  from: Color,
  to: Color,
  uses?: ReadonlySet<string>,
  svgGroups?: ReadonlySet<LayerId>,
): ReadonlyMap<LayerId, Patch> {
  if (colorKey(from) === colorKey(to)) return new Map();

  return repaintUses(
    layers,
    from,
    (paint) => ({ ...paint, color: to, token: null }),
    uses,
    svgGroups,
  ).edits;
}

/**
 * Link every visible use of `color` in the selection scope (or only `uses`) to `tokenId`
 * with resolved color `tokenColor` in one atomic edit.
 */
export function bindSelectionColorToken(
  layers: readonly Layer[],
  color: Color,
  tokenId: ColorTokenId,
  tokenColor: Color,
  uses?: ReadonlySet<string>,
  svgGroups?: ReadonlySet<LayerId>,
): ReadonlyMap<LayerId, Patch> {
  return repaintUses(
    layers,
    color,
    (paint) => ({ ...paint, color: tokenColor, token: tokenId }),
    uses,
    svgGroups,
  ).edits;
}

/**
 * Detach every token-linked visible use of `color` in the selection scope (or only `uses`),
 * keeping the resolved colors intact.
 */
export function detachSelectionColorToken(
  layers: readonly Layer[],
  color: Color,
  uses?: ReadonlySet<string>,
  svgGroups?: ReadonlySet<LayerId>,
): SelectionColorDetach {
  return repaintUses(
    layers,
    color,
    (paint) => (paint.token === undefined ? paint : { ...paint, token: null }),
    uses,
    svgGroups,
  );
}

/**
 * Build a single atomic change map updating the opacity of every visible use of `color`
 * across the given selection scope, or only the given uses of it.
 */
export function replaceSelectionColorOpacity(
  layers: readonly Layer[],
  color: Color,
  opacity: number,
  uses?: ReadonlySet<string>,
  svgGroups?: ReadonlySet<LayerId>,
): ReadonlyMap<LayerId, Patch> {
  const clamped = Math.max(0, Math.min(1, opacity));

  return repaintUses(layers, color, (paint) => ({ ...paint, opacity: clamped }), uses, svgGroups)
    .edits;
}
