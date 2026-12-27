import { Predicate, Struct } from "effect";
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
import { isUnderlineVisible, typographyOf, visibleUnderlinePaint } from "./typography.ts";

/** One distinct color used across a selection, with its layer count, owners, shared opacity and bound tokens. */
export type SelectionColorEntry = {
  readonly color: Color;
  /** Shared opacity in `[0, 1]` when every use matches, or `undefined` when opacities are mixed. */
  readonly opacity: number | undefined;
  readonly layerCount: number;
  readonly layerIds: readonly LayerId[];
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

/** A shader color can end in two digits for transparency. */
const opaqueLength = 7;

function shaderColor(value: ShaderParamValue | undefined): Color | undefined {
  if (!Predicate.isString(value) || value.toLowerCase().slice(opaqueLength) === "00")
    return undefined;

  return value.slice(0, opaqueLength);
}

function shaderOpacity(value: ShaderParamValue | undefined): number {
  if (!Predicate.isString(value) || value.length < opaqueLength + 2) return 1;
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

function shaderColorKeys(fill: ShaderFill): readonly string[] {
  return shaderDefinition(fill.kind)
    .params.filter((param) => param.type === "color")
    .map((param) => param.key);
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

type Bucket = {
  readonly color: Color;
  opacity: number | "mixed" | undefined;
  readonly layers: Set<LayerId>;
  readonly tokenNames: Set<string>;
};

function recordPaintColors(
  fill: Fill,
  fillOpacity: number,
  layerId: LayerId,
  add: (color: Color, layerId: LayerId, opacity: number, tokenName?: string) => void,
  tokenName?: string,
  tokenById?: ReadonlyMap<string, string>,
) {
  if (Predicate.isString(fill)) {
    add(fill, layerId, fillOpacity, tokenName);

    return;
  }

  if (isGradient(fill)) {
    for (const stop of fill.stops) add(stop.color, layerId, stop.opacity);

    return;
  }

  if (isShaderFill(fill)) {
    if (fill.colors !== undefined) {
      for (const [index, value] of fill.colors.entries()) {
        const color = shaderColor(value);
        const boundId = fill.colorTokens?.["colors." + String(index)];
        const boundName = boundId === undefined ? undefined : tokenById?.get(boundId);

        if (color !== undefined) add(color, layerId, shaderOpacity(value), boundName);
      }
    }

    for (const key of shaderColorKeys(fill)) {
      const value = fill.params[key];
      const color = shaderColor(value);
      const boundId = fill.colorTokens?.[key];
      const boundName = boundId === undefined ? undefined : tokenById?.get(boundId);

      if (color !== undefined) add(color, layerId, shaderOpacity(value), boundName);
    }
  }
}

/**
 * List every distinct color used across fills, gradients, borders, outlines, shadows, text and runs.
 * Ordered by usage count descending, breaking ties in scope encounter order (contents before frame).
 */
export function collectSelectionColors(
  layers: readonly Layer[],
  tokens?: readonly ColorToken[],
): readonly SelectionColorEntry[] {
  const tokenById = new Map((tokens ?? []).map((token) => [token.id, token.name]));
  const buckets = new Map<string, Bucket>();

  function add(color: Color, layerId: LayerId, opacity: number, tokenName?: string) {
    const key = colorKey(color);
    const clamped = Math.max(0, Math.min(1, opacity));
    let bucket = buckets.get(key);

    if (bucket === undefined) {
      bucket = { color, opacity: clamped, layers: new Set(), tokenNames: new Set() };
      buckets.set(key, bucket);
    } else if (
      bucket.opacity !== "mixed" &&
      bucket.opacity !== undefined &&
      Math.round(bucket.opacity * 100) !== Math.round(clamped * 100)
    ) {
      bucket.opacity = "mixed";
    }

    bucket.layers.add(layerId);

    if (tokenName !== undefined) bucket.tokenNames.add(tokenName);
  }

  for (const layer of layers) {
    if (layer.group === true || layer.hidden || layer.locked) continue;

    if (layer.fillEnabled !== false) {
      const tokenName = layer.fillToken === undefined ? undefined : tokenById.get(layer.fillToken);

      recordPaintColors(layer.fill, layer.fillOpacity ?? 1, layer.id, add, tokenName, tokenById);
    }

    if (layer.fillStack !== undefined) {
      for (const paint of [...layer.fillStack.above, ...layer.fillStack.below]) {
        if (paint.fillEnabled)
          recordPaintColors(paint.fill, paint.fillOpacity, layer.id, add, undefined, tokenById);
      }
    }

    const border = visibleStroke(layer.border);

    if (border !== undefined) {
      if (border.sides === undefined || edgeVisible(border))
        add(border.color, layer.id, border.opacity ?? 1);

      if (border.sides !== undefined) {
        for (const edge of [border.sides.right, border.sides.bottom, border.sides.left]) {
          if (edgeVisible(edge)) add(edge.color, layer.id, edge.opacity ?? 1);
        }
      }
    }

    if (layer.kind === "Text") {
      const textStroke = visibleStroke(layer.textStroke);

      if (textStroke !== undefined) add(textStroke.color, layer.id, textStroke.opacity ?? 1);

      for (const run of layer.runs ?? []) {
        if (run.color !== undefined) add(run.color, layer.id, run.colorOpacity ?? 1);
      }

      const underline = visibleLayerUnderline(layer);

      if (underline !== undefined) add(underline.color, layer.id, underline.opacity);
    }

    const outline = visibleOutline(layer.outline);

    if (outline !== undefined) add(outline.color, layer.id, outline.opacity ?? 1);

    for (const shadow of layer.shadows ?? []) {
      if (shadow.visible) add(shadow.color, layer.id, shadow.opacity);
    }
  }

  return Array.from(buckets.values(), ({ color, opacity, layers: owners, tokenNames }) => ({
    color,
    opacity: opacity === "mixed" ? undefined : opacity,
    layerCount: owners.size,
    layerIds: Array.from(owners),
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

      const underline = visibleLayerUnderline(layer);

      if (underline !== undefined && colorKey(underline.color) === targetKey) {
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

function replaceOpacityInFill(
  fill: Fill,
  targetKey: string,
  nextOpacity: number,
): Fill | undefined {
  if (isGradient(fill)) {
    const stops = fill.stops.map((stop) =>
      colorKey(stop.color) === targetKey && stop.opacity !== nextOpacity
        ? { ...stop, opacity: nextOpacity }
        : stop,
    );

    return stops.some((stop, index) => stop !== fill.stops[index]) ? { ...fill, stops } : undefined;
  }

  if (isShaderFill(fill)) {
    const params = { ...fill.params };

    const replace = (value: string) => {
      const color = shaderColor(value);

      return color === undefined || colorKey(color) !== targetKey
        ? value
        : withShaderOpacity(color, nextOpacity);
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

    return colors === undefined ? { ...fill, params } : { ...fill, params, colors };
  }

  return undefined;
}

function replaceOpacityInStack(
  paints: readonly FillPaint[],
  targetKey: string,
  nextOpacity: number,
): readonly FillPaint[] | undefined {
  const updated = paints.map((paint) => {
    if (!paint.fillEnabled) return paint;

    if (Predicate.isString(paint.fill)) {
      return colorKey(paint.fill) === targetKey && paint.fillOpacity !== nextOpacity
        ? { ...paint, fillOpacity: nextOpacity }
        : paint;
    }

    const nextFill = replaceOpacityInFill(paint.fill, targetKey, nextOpacity);

    return nextFill === undefined ? paint : { ...paint, fill: nextFill };
  });

  return updated.some((paint, index) => paint !== paints[index]) ? updated : undefined;
}

/**
 * Build a single atomic change map updating the opacity of every visible use of `color`
 * across the given selection scope.
 */
export function replaceSelectionColorOpacity(
  layers: readonly Layer[],
  color: Color,
  opacity: number,
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();
  const targetKey = colorKey(color);
  const clamped = Math.max(0, Math.min(1, opacity));

  for (const layer of layers) {
    if (layer.group === true || layer.hidden || layer.locked) continue;
    let patch: Patch | undefined;

    const assign = (update: Patch) => {
      patch = patch === undefined ? update : { ...patch, ...update };
    };

    if (layer.fillEnabled !== false) {
      if (Predicate.isString(layer.fill)) {
        if (colorKey(layer.fill) === targetKey && (layer.fillOpacity ?? 1) !== clamped) {
          assign({ fillOpacity: clamped });
        }
      } else {
        const nextFill = replaceOpacityInFill(layer.fill, targetKey, clamped);

        if (nextFill !== undefined) assign({ fill: nextFill });
      }
    }

    if (layer.fillStack !== undefined) {
      const above = replaceOpacityInStack(layer.fillStack.above, targetKey, clamped);
      const below = replaceOpacityInStack(layer.fillStack.below, targetKey, clamped);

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
        colorKey(border.color) === targetKey &&
        (border.opacity ?? 1) !== clamped
      ) {
        borderChanged = true;
        nextBorder = { ...nextBorder, opacity: clamped };
      }

      if (border.sides !== undefined) {
        const right =
          edgeVisible(border.sides.right) &&
          colorKey(border.sides.right.color) === targetKey &&
          (border.sides.right.opacity ?? 1) !== clamped
            ? { ...border.sides.right, opacity: clamped }
            : border.sides.right;

        const bottom =
          edgeVisible(border.sides.bottom) &&
          colorKey(border.sides.bottom.color) === targetKey &&
          (border.sides.bottom.opacity ?? 1) !== clamped
            ? { ...border.sides.bottom, opacity: clamped }
            : border.sides.bottom;

        const left =
          edgeVisible(border.sides.left) &&
          colorKey(border.sides.left.color) === targetKey &&
          (border.sides.left.opacity ?? 1) !== clamped
            ? { ...border.sides.left, opacity: clamped }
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

      if (
        textStroke !== undefined &&
        colorKey(textStroke.color) === targetKey &&
        (textStroke.opacity ?? 1) !== clamped
      ) {
        assign({ textStroke: { ...textStroke, opacity: clamped } });
      }

      const underline = visibleLayerUnderline(layer);

      if (
        underline !== undefined &&
        colorKey(underline.color) === targetKey &&
        underline.opacity !== clamped
      ) {
        const type = typographyOf(layer);
        const baseUnderline = Struct.omit(type.underline ?? {}, ["opacity"]);

        assign({
          typography: {
            ...type,
            underline: clamped === 1 ? baseUnderline : { ...baseUnderline, opacity: clamped },
          },
        });
      }

      const nextRuns = layer.runs?.map((run) => {
        if (
          run.color === undefined ||
          colorKey(run.color) !== targetKey ||
          (run.colorOpacity ?? 1) === clamped
        )
          return run;

        const opaque = Struct.omit(run, ["colorOpacity"]);

        return clamped === 1 ? opaque : { ...opaque, colorOpacity: clamped };
      });

      if (nextRuns?.some((run, index) => run !== layer.runs?.[index]) === true)
        assign({ runs: nextRuns });
    }

    const outline = visibleOutline(layer.outline);

    if (
      outline !== undefined &&
      colorKey(outline.color) === targetKey &&
      (outline.opacity ?? 1) !== clamped
    ) {
      assign({ outline: { ...outline, opacity: clamped } });
    }

    if (layer.shadows !== undefined) {
      const nextShadows = layer.shadows.map((shadow) =>
        shadow.visible && colorKey(shadow.color) === targetKey && shadow.opacity !== clamped
          ? { ...shadow, opacity: clamped }
          : shadow,
      );

      if (nextShadows.some((shadow, index) => shadow !== layer.shadows?.[index]))
        assign({ shadows: nextShadows });
    }

    if (patch !== undefined) edits.set(layer.id, patch);
  }

  return edits;
}
