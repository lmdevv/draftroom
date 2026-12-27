import { Predicate } from "effect";
import { toSrgbHex, type Color } from "./color.ts";
import type { Patch } from "./index.ts";
import {
  isShaderFill,
  type BorderEdge,
  type ColorToken,
  type Fill,
  type FillPaint,
  type Layer,
  type LayerId,
} from "./model.ts";
import { visibleOutline } from "./outline.ts";
import { edgeVisible, visibleStroke } from "./paints.ts";
import { shaderDefinition, type ShaderFill, type ShaderParamValue } from "./shaders.ts";
import { typographyOf } from "./typography.ts";

/** One distinct color used across a selection, with its layer count and any bound token names. */
export type SelectionColorEntry = {
  readonly color: Color;
  readonly layerCount: number;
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

/** A shader color can end in two digits for transparency. The panel edits only the color part. */
const opaqueLength = 7;

function shaderColor(value: ShaderParamValue | undefined): Color | undefined {
  if (!Predicate.isString(value) || value.toLowerCase().slice(opaqueLength) === "00")
    return undefined;

  return value.slice(0, opaqueLength);
}

function shaderColorKeys(fill: ShaderFill): readonly string[] {
  return shaderDefinition(fill.kind)
    .params.filter((param) => param.type === "color")
    .map((param) => param.key);
}

/** An underline color shows only where the text or one of its runs is underlined. */
function visibleUnderlineColor(layer: Layer): Color | undefined {
  const type = typographyOf(layer);

  const underlined =
    type.decoration === "underline" ||
    (layer.runs ?? []).some((run) => run.decoration === "underline" || run.href !== undefined);

  return underlined ? type.underline?.color : undefined;
}

/** Collect editable roots and their visible, unlocked descendants in document order. */
export function selectionColorScope(
  allLayers: readonly Layer[],
  roots: readonly Layer[],
): readonly Layer[] {
  const rootIds = new Set(roots.map((layer) => layer.id));
  const included = new Set<LayerId>();
  const result: Layer[] = [];

  for (const layer of allLayers) {
    if (layer.hidden || layer.locked) continue;

    if (rootIds.has(layer.id) || (layer.parent !== null && included.has(layer.parent))) {
      included.add(layer.id);
      result.push(layer);
    }
  }

  return result;
}

type Border = NonNullable<Layer["border"]>;

type Visit = (color: Color, place: string) => Color;

function visitFill(fill: Fill, place: string, visit: Visit): Fill {
  if (Predicate.isString(fill)) return visit(fill, place);

  if (isGradient(fill)) {
    const stops = fill.stops.map((stop, index) => {
      const color = visit(stop.color, place + "/stop/" + String(index));

      return color === stop.color ? stop : { ...stop, color };
    });

    return stops.some((stop, index) => stop !== fill.stops[index]) ? { ...fill, stops } : fill;
  }

  if (!isShaderFill(fill)) return fill;

  const recolor = (value: string, name: string) => {
    const color = shaderColor(value);

    if (color === undefined) return value;
    const next = visit(color, place + "/shader/" + name);

    return next === color ? value : toSrgbHex(next) + value.slice(opaqueLength);
  };

  const colors = fill.colors?.map((value, index) => recolor(value, String(index)));
  const params = { ...fill.params };

  for (const key of shaderColorKeys(fill)) {
    const value = params[key];

    if (Predicate.isString(value)) params[key] = recolor(value, key);
  }

  const changed =
    shaderColorKeys(fill).some((key) => params[key] !== fill.params[key]) ||
    (colors ?? []).some((color, index) => color !== fill.colors?.[index]);

  if (!changed) return fill;

  return colors === undefined ? { ...fill, params } : { ...fill, params, colors };
}

function visitStack(paints: readonly FillPaint[], place: string, visit: Visit) {
  const next = paints.map((paint, index) => {
    if (!paint.fillEnabled) return paint;
    const fill = visitFill(paint.fill, place + "/" + String(index), visit);

    return fill === paint.fill ? paint : { ...paint, fill };
  });

  return next.some((paint, index) => paint !== paints[index]) ? next : paints;
}

function visitBorder(border: Border, visit: Visit): Border {
  const tint = (edge: BorderEdge, side: string) =>
    edgeVisible(edge) ? visit(edge.color, "border/" + side) : edge.color;

  const color = tint(border, "top");
  const next = color === border.color ? border : { ...border, color };

  if (border.sides === undefined) return next;
  const { sides } = border;
  const right = tint(sides.right, "right");
  const bottom = tint(sides.bottom, "bottom");
  const left = tint(sides.left, "left");

  if (right === sides.right.color && bottom === sides.bottom.color && left === sides.left.color)
    return next;

  return {
    ...next,
    sides: {
      right: { ...sides.right, color: right },
      bottom: { ...sides.bottom, color: bottom },
      left: { ...sides.left, color: left },
    },
  };
}

/** Visit every visible color of a layer in the order they are listed, and collect the changes. */
function visitLayer(layer: Layer, visit: Visit): Patch | undefined {
  if (layer.group === true || layer.hidden || layer.locked) return undefined;
  let patch: Patch = {};

  if (layer.fillEnabled !== false) {
    const fill = visitFill(layer.fill, "fill", visit);

    if (fill !== layer.fill) patch = { ...patch, fill };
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

  if (layer.kind === "Text") {
    const stroke = visibleStroke(layer.textStroke);

    if (stroke !== undefined) {
      const color = visit(stroke.color, "text-stroke");

      if (color !== stroke.color) patch = { ...patch, textStroke: { ...stroke, color } };
    }

    const runs = layer.runs?.map((run) => {
      if (run.color === undefined) return run;
      const color = visit(run.color, "run/" + String(run.start) + "-" + String(run.end));

      return color === run.color ? run : { ...run, color };
    });

    if (runs?.some((run, index) => run !== layer.runs?.[index]) === true)
      patch = { ...patch, runs };
    const underline = visibleUnderlineColor(layer);

    if (underline !== undefined) {
      const color = visit(underline, "underline");
      const type = typographyOf(layer);

      if (color !== underline)
        patch = { ...patch, typography: { ...type, underline: { ...type.underline, color } } };
    }
  }

  const outline = visibleOutline(layer.outline);

  if (outline !== undefined) {
    const color = visit(outline.color, "outline");

    if (color !== outline.color) patch = { ...patch, outline: { ...outline, color } };
  }

  const shadows = layer.shadows?.map((shadow, index) => {
    if (!shadow.visible) return shadow;
    const color = visit(shadow.color, "shadow/" + String(index));

    return color === shadow.color ? shadow : { ...shadow, color };
  });

  if (shadows?.some((shadow, index) => shadow !== layer.shadows?.[index]) === true)
    patch = { ...patch, shadows };

  return Object.keys(patch).length > 0 ? patch : undefined;
}

const useKey = (layer: Layer, place: string) => layer.id + "/" + place;

/** The name of the use that a layer's own fill has in {@link SelectionColorEntry}. */
export function ownFillUse(id: LayerId): string {
  return id + "/fill";
}

type Use = { readonly key: string; readonly layerId: LayerId; readonly token: string | undefined };

function entryOf(color: Color, uses: readonly Use[], held: boolean): SelectionColorEntry {
  const names = uses.flatMap(({ token }) => (token === undefined ? [] : [token]));

  return {
    color,
    layerCount: new Set(uses.map(({ layerId }) => layerId)).size,
    tokenNames: Array.from(new Set(names)),
    uses: new Set(uses.map(({ key }) => key)),
    held,
  };
}

/**
 * List every distinct color used across fills, gradients, borders, outlines, shadows, text and runs.
 *
 * `held` names uses that stay in an entry of their own, also when another use has the same color.
 * They stop being held once they no longer share one color.
 */
export function collectSelectionColors(
  layers: readonly Layer[],
  tokens?: readonly ColorToken[],
  held: ReadonlySet<string> = new Set(),
): readonly SelectionColorEntry[] {
  const tokenById = new Map((tokens ?? []).map((token) => [token.id, token.name]));
  const buckets = new Map<string, { readonly color: Color; readonly uses: Use[] }>();

  for (const layer of layers) {
    const fillToken = layer.fillToken === undefined ? undefined : tokenById.get(layer.fillToken);
    const solid = Predicate.isString(layer.fill);

    visitLayer(layer, (color, place) => {
      const bucket = buckets.get(colorKey(color)) ?? { color, uses: [] };
      buckets.set(colorKey(color), bucket);
      bucket.uses.push({
        key: useKey(layer, place),
        layerId: layer.id,
        token: solid && place === "fill" ? fillToken : undefined,
      });

      return color;
    });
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

/**
 * Build a single atomic change map replacing every visible use of `from` with `to`
 * across the given selection scope, or only the given uses of it.
 */
export function replaceSelectionColor(
  layers: readonly Layer[],
  from: Color,
  to: Color,
  uses?: ReadonlySet<string>,
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();
  const target = colorKey(from);

  if (target === colorKey(to)) return edits;

  for (const layer of layers) {
    const patch = visitLayer(layer, (color, place) =>
      colorKey(color) === target && uses?.has(useKey(layer, place)) !== false ? to : color,
    );

    if (patch !== undefined) edits.set(layer.id, patch);
  }

  return edits;
}
