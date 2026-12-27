import { Predicate } from "effect";
import { toSrgbHex, type Color } from "./color.ts";
import type { Patch } from "./index.ts";
import {
  isShaderFill,
  type ColorToken,
  type Fill,
  type FillPaint,
  type Layer,
  type LayerId,
} from "./model.ts";
import { visibleOutline } from "./outline.ts";
import { edgeVisible, visibleStroke } from "./paints.ts";
import {
  shaderDefinition,
  withShaderColorToken,
  type ShaderFill,
  type ShaderParamValue,
} from "./shaders.ts";
import { typographyOf } from "./typography.ts";

/** One distinct color used across a selection, with its layer count and any bound token names. */
export type SelectionColorEntry = {
  readonly color: Color;
  readonly layerCount: number;
  readonly tokenNames: readonly string[];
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

type Bucket = {
  readonly color: Color;
  readonly layers: Set<LayerId>;
  readonly tokenNames: Set<string>;
};

function recordPaintColors(
  fill: Fill,
  layerId: LayerId,
  add: (color: Color, layerId: LayerId, tokenName?: string) => void,
  tokenName?: string,
  tokenById?: ReadonlyMap<string, string>,
) {
  if (Predicate.isString(fill)) {
    add(fill, layerId, tokenName);

    return;
  }

  if (isGradient(fill)) {
    for (const stop of fill.stops) add(stop.color, layerId);

    return;
  }

  if (isShaderFill(fill)) {
    if (fill.colors !== undefined) {
      for (const [index, value] of fill.colors.entries()) {
        const color = shaderColor(value);
        const boundId = fill.colorTokens?.["colors." + String(index)];
        const boundName = boundId === undefined ? undefined : tokenById?.get(boundId);

        if (color !== undefined) add(color, layerId, boundName);
      }
    }

    for (const key of shaderColorKeys(fill)) {
      const color = shaderColor(fill.params[key]);
      const boundId = fill.colorTokens?.[key];
      const boundName = boundId === undefined ? undefined : tokenById?.get(boundId);

      if (color !== undefined) add(color, layerId, boundName);
    }
  }
}

/** List every distinct color used across fills, gradients, borders, outlines, shadows, text and runs. */
export function collectSelectionColors(
  layers: readonly Layer[],
  tokens?: readonly ColorToken[],
): readonly SelectionColorEntry[] {
  const tokenById = new Map((tokens ?? []).map((token) => [token.id, token.name]));
  const buckets = new Map<string, Bucket>();

  function add(color: Color, layerId: LayerId, tokenName?: string) {
    const key = colorKey(color);
    let bucket = buckets.get(key);

    if (bucket === undefined) {
      bucket = { color, layers: new Set(), tokenNames: new Set() };
      buckets.set(key, bucket);
    }

    bucket.layers.add(layerId);

    if (tokenName !== undefined) bucket.tokenNames.add(tokenName);
  }

  for (const layer of layers) {
    if (layer.group === true || layer.hidden || layer.locked) continue;

    if (layer.fillEnabled !== false) {
      const tokenName = layer.fillToken === undefined ? undefined : tokenById.get(layer.fillToken);

      recordPaintColors(layer.fill, layer.id, add, tokenName, tokenById);
    }

    if (layer.fillStack !== undefined) {
      for (const paint of [...layer.fillStack.above, ...layer.fillStack.below]) {
        if (paint.fillEnabled) recordPaintColors(paint.fill, layer.id, add, undefined, tokenById);
      }
    }

    const border = visibleStroke(layer.border);

    if (border !== undefined) {
      if (border.sides === undefined || edgeVisible(border)) add(border.color, layer.id);

      if (border.sides !== undefined) {
        for (const edge of [border.sides.right, border.sides.bottom, border.sides.left]) {
          if (edgeVisible(edge)) add(edge.color, layer.id);
        }
      }
    }

    if (layer.kind === "Text") {
      const textStroke = visibleStroke(layer.textStroke);

      if (textStroke !== undefined) add(textStroke.color, layer.id);

      for (const run of layer.runs ?? []) {
        if (run.color !== undefined) add(run.color, layer.id);
      }

      const underline = visibleUnderlineColor(layer);

      if (underline !== undefined) add(underline, layer.id);
    }

    const outline = visibleOutline(layer.outline);

    if (outline !== undefined) add(outline.color, layer.id);

    for (const shadow of layer.shadows ?? []) {
      if (shadow.visible) add(shadow.color, layer.id);
    }
  }

  return Array.from(buckets.values(), ({ color, layers: owners, tokenNames }) => ({
    color,
    layerCount: owners.size,
    tokenNames: Array.from(tokenNames),
  })).toSorted((left, right) => right.layerCount - left.layerCount);
}

function replaceInFill(fill: Fill, targetKey: string, nextColor: Color): Fill | undefined {
  if (Predicate.isString(fill)) {
    return colorKey(fill) === targetKey ? nextColor : undefined;
  }

  if (isGradient(fill)) {
    const stops = fill.stops.map((stop) =>
      colorKey(stop.color) === targetKey ? { ...stop, color: nextColor } : stop,
    );

    return stops.some((stop, index) => stop !== fill.stops[index]) ? { ...fill, stops } : undefined;
  }

  if (isShaderFill(fill)) {
    const hex = toSrgbHex(nextColor);
    const params = { ...fill.params };

    const replace = (value: string) => {
      const color = shaderColor(value);

      return color === undefined || colorKey(color) !== targetKey
        ? value
        : hex + value.slice(opaqueLength);
    };

    for (const key of shaderColorKeys(fill)) {
      const value = params[key];

      if (Predicate.isString(value)) params[key] = replace(value);
    }

    const colors = fill.colors?.map(replace);

    const changed =
      shaderColorKeys(fill).some((key) => params[key] !== fill.params[key]) ||
      (colors ?? []).some((color, index) => color !== fill.colors?.[index]);

    if (!changed) return undefined;

    let updated: ShaderFill =
      colors === undefined ? { ...fill, params } : { ...fill, params, colors };

    if (updated.colorTokens !== undefined) {
      for (const key of shaderColorKeys(fill)) {
        if (params[key] !== fill.params[key]) updated = withShaderColorToken(updated, key, null);
      }

      if (colors !== undefined && fill.colors !== undefined) {
        for (const [index, value] of colors.entries()) {
          if (value !== fill.colors[index])
            updated = withShaderColorToken(updated, "colors." + String(index), null);
        }
      }
    }

    return updated;
  }

  return undefined;
}

function replaceInStack(
  paints: readonly FillPaint[],
  targetKey: string,
  nextColor: Color,
): readonly FillPaint[] | undefined {
  const updated = paints.map((paint) => {
    if (!paint.fillEnabled) return paint;
    const nextFill = replaceInFill(paint.fill, targetKey, nextColor);

    return nextFill === undefined ? paint : { ...paint, fill: nextFill };
  });

  return updated.some((paint, index) => paint !== paints[index]) ? updated : undefined;
}

/**
 * Build a single atomic change map replacing every visible use of `from` with `to`
 * across the given selection scope.
 */
export function replaceSelectionColor(
  layers: readonly Layer[],
  from: Color,
  to: Color,
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();
  const targetKey = colorKey(from);

  if (targetKey === colorKey(to)) return edits;

  for (const layer of layers) {
    if (layer.group === true || layer.hidden || layer.locked) continue;
    let patch: Patch | undefined;

    const assign = (update: Patch) => {
      patch = patch === undefined ? update : { ...patch, ...update };
    };

    if (layer.fillEnabled !== false) {
      const nextFill = replaceInFill(layer.fill, targetKey, to);

      if (nextFill !== undefined) assign({ fill: nextFill });
    }

    if (layer.fillStack !== undefined) {
      const above = replaceInStack(layer.fillStack.above, targetKey, to);
      const below = replaceInStack(layer.fillStack.below, targetKey, to);

      if (above !== undefined || below !== undefined) {
        assign({
          fillStack: {
            above: above ?? layer.fillStack.above,
            below: below ?? layer.fillStack.below,
          },
        });
      }
    }

    const border = visibleStroke(layer.border);

    if (border !== undefined) {
      let borderChanged = false;
      let nextBorder = border;

      if (
        (border.sides === undefined || edgeVisible(border)) &&
        colorKey(border.color) === targetKey
      ) {
        borderChanged = true;
        nextBorder = { ...nextBorder, color: to };
      }

      if (border.sides !== undefined) {
        const right =
          edgeVisible(border.sides.right) && colorKey(border.sides.right.color) === targetKey
            ? { ...border.sides.right, color: to }
            : border.sides.right;

        const bottom =
          edgeVisible(border.sides.bottom) && colorKey(border.sides.bottom.color) === targetKey
            ? { ...border.sides.bottom, color: to }
            : border.sides.bottom;

        const left =
          edgeVisible(border.sides.left) && colorKey(border.sides.left.color) === targetKey
            ? { ...border.sides.left, color: to }
            : border.sides.left;

        if (
          right !== border.sides.right ||
          bottom !== border.sides.bottom ||
          left !== border.sides.left
        ) {
          borderChanged = true;
          nextBorder = { ...nextBorder, sides: { right, bottom, left } };
        }
      }

      if (borderChanged) assign({ border: nextBorder });
    }

    if (layer.kind === "Text") {
      const textStroke = visibleStroke(layer.textStroke);

      if (textStroke !== undefined && colorKey(textStroke.color) === targetKey) {
        assign({ textStroke: { ...textStroke, color: to } });
      }

      const underline = visibleUnderlineColor(layer);

      if (underline !== undefined && colorKey(underline) === targetKey) {
        const type = typographyOf(layer);
        assign({ typography: { ...type, underline: { ...type.underline, color: to } } });
      }

      if (layer.runs !== undefined) {
        const nextRuns = layer.runs.map((run) =>
          run.color !== undefined && colorKey(run.color) === targetKey
            ? { ...run, color: to }
            : run,
        );

        if (nextRuns.some((run, index) => run !== layer.runs?.[index])) assign({ runs: nextRuns });
      }
    }

    const outline = visibleOutline(layer.outline);

    if (outline !== undefined && colorKey(outline.color) === targetKey) {
      assign({ outline: { ...outline, color: to } });
    }

    if (layer.shadows !== undefined) {
      const nextShadows = layer.shadows.map((shadow) =>
        shadow.visible && colorKey(shadow.color) === targetKey ? { ...shadow, color: to } : shadow,
      );

      if (nextShadows.some((shadow, index) => shadow !== layer.shadows?.[index]))
        assign({ shadows: nextShadows });
    }

    if (patch !== undefined) edits.set(layer.id, patch);
  }

  return edits;
}
