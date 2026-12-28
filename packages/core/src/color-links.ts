import { Predicate, Struct } from "effect";
import { toSrgbHex, type Color } from "./color.ts";
import {
  isShaderFill,
  tokenValue,
  type Border,
  type BorderEdge,
  type ColorToken,
  type ColorTokenId,
  type Fill,
  type FillPaint,
  type GradientStop,
  type Layer,
  type LayerId,
  type SlotOverrides,
  type ThemeModeId,
} from "./model.ts";
import { isGradient, type Gradient } from "./paint-css.ts";
import type { PageFill } from "./page-fill.ts";
import type { DesignFile } from "./pages.ts";
import type { TextRun } from "./rich-text.ts";
import {
  alignShaderTokens,
  followShaderTokens,
  hasShaderLinks,
  keepShaderLinks,
  lostShaderLinks,
  showsTokenColor,
  withoutShaderLinks,
} from "./shader-links.ts";
import { canStyleLayer } from "./svg-group.ts";
import {
  setShaderColorSlot,
  shaderColorSlotValue,
  withShaderColorToken,
  type ShaderFill,
} from "./shaders.ts";
import type { TextUnderline, Typography } from "./typography.ts";

/**
 * Every color token link across a layer, component override, or page fill.
 *
 * Colors with no stable names (gradient stops, shadows, extra fills, border sides, text runs)
 * keep their token link beside the color itself, just as shader colors do. One traversal drives
 * validation, mode reconciliation, token updates, component alignment, unused checks and room sync.
 */

type ColorTokens = ReadonlyMap<ColorTokenId, ColorToken>;

type ColorItem = { readonly color: Color; readonly colorToken?: ColorTokenId };

type OptionalColorItem = { readonly color?: Color; readonly colorToken?: ColorTokenId };

type ReviseResult = { readonly color: Color; readonly token: ColorTokenId | undefined };

type ReviseColor = (color: Color, token: ColorTokenId, isShader: boolean) => ReviseResult;

/** Whether two stored colors match case-insensitively. */
export function sameTokenColor(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function mapArray<T>(items: readonly T[], fn: (item: T, index: number) => T): readonly T[] {
  const next = items.map(fn);

  return next.some((item, index) => item !== items[index]) ? next : items;
}

function reviseItem<Item extends ColorItem>(
  item: Item,
  revise: ReviseColor,
): Item | Omit<Item, "colorToken"> {
  if (item.colorToken === undefined) return item;
  const { color, token } = revise(item.color, item.colorToken, false);

  if (color === item.color && token === item.colorToken) return item;

  if (token === undefined) return { ...Struct.omit(item, ["colorToken"]), color };

  return { ...item, color, colorToken: token };
}

function reviseOptionalItem<Item extends OptionalColorItem>(
  item: Item,
  revise: ReviseColor,
): Item | Omit<Item, "colorToken"> {
  if (item.colorToken === undefined) return item;

  if (item.color === undefined) return Struct.omit(item, ["colorToken"]);

  const { color, token } = revise(item.color, item.colorToken, false);

  if (color === item.color && token === item.colorToken) return item;

  if (token === undefined) return { ...Struct.omit(item, ["colorToken"]), color };

  return { ...item, color, colorToken: token };
}

function reviseGradient(gradient: Gradient, revise: ReviseColor): Gradient {
  const stops = mapArray(gradient.stops, (stop) => reviseItem(stop, revise));

  return stops === gradient.stops ? gradient : { ...gradient, stops };
}

function reviseShader(fill: ShaderFill, revise: ReviseColor): ShaderFill {
  if (fill.colorTokens === undefined) return fill;
  let next = fill;

  for (const [slot, id] of Object.entries(fill.colorTokens)) {
    const color = shaderColorSlotValue(next, slot);

    if (color === undefined) {
      next = withShaderColorToken(next, slot, null);
      continue;
    }

    const result = revise(color, id, true);

    if (result.color !== color) next = setShaderColorSlot(next, slot, toSrgbHex(result.color));

    if (result.token === undefined) next = withShaderColorToken(next, slot, null);
    else if (result.token !== id) next = withShaderColorToken(next, slot, result.token);
  }

  return next;
}

function reviseFill(fill: Fill, revise: ReviseColor): Fill {
  if (Predicate.isString(fill)) return fill;

  if (isGradient(fill)) return reviseGradient(fill, revise);

  if (isShaderFill(fill)) return reviseShader(fill, revise);

  return fill;
}

type LinkedPaint = Pick<FillPaint, "fill" | "fillToken">;

function reviseFillPaint(paint: FillPaint, revise: ReviseColor): FillPaint {
  const next = reviseLinkedPaint(paint, revise);

  return next === paint ? paint : { ...Struct.omit(paint, ["fillToken"]), ...next };
}

function reviseLinkedPaint(paint: LinkedPaint, revise: ReviseColor): LinkedPaint {
  const nextFill = reviseFill(paint.fill, revise);

  if (paint.fillToken === undefined)
    return nextFill === paint.fill ? paint : { ...paint, fill: nextFill };

  if (!Predicate.isString(nextFill)) {
    const { fillToken: _dropped, ...rest } = paint;

    return { ...rest, fill: nextFill };
  }

  const { color, token } = revise(nextFill, paint.fillToken, false);

  if (color === paint.fill && token === paint.fillToken) return paint;

  if (token === undefined) {
    const { fillToken: _dropped, ...rest } = paint;

    return { ...rest, fill: color };
  }

  return { ...paint, fill: color, fillToken: token };
}

function reviseBorder(border: Border, revise: ReviseColor): Border {
  const top = reviseItem(border, revise);

  if (top.sides === undefined) return top;
  const right = reviseItem(top.sides.right, revise);
  const bottom = reviseItem(top.sides.bottom, revise);
  const left = reviseItem(top.sides.left, revise);

  if (right === top.sides.right && bottom === top.sides.bottom && left === top.sides.left)
    return top;

  return { ...top, sides: { right, bottom, left } };
}

function reviseTypography(typography: Typography, revise: ReviseColor): Typography {
  if (typography.underline?.colorToken === undefined) return typography;
  const underline = reviseOptionalItem(typography.underline, revise);

  return underline === typography.underline ? typography : { ...typography, underline };
}

function hasGradientLinks(gradient: Gradient): boolean {
  return gradient.stops.some((stop) => stop.colorToken !== undefined);
}

function hasFillNestedLinks(fill: Fill, includeShaders: boolean): boolean {
  if (Predicate.isString(fill)) return false;

  if (isGradient(fill)) return hasGradientLinks(fill);

  if (includeShaders && isShaderFill(fill)) return fill.colorTokens !== undefined;

  return false;
}

function hasFillPaintLinks(paint: FillPaint, includeShaders: boolean): boolean {
  return paint.fillToken !== undefined || hasFillNestedLinks(paint.fill, includeShaders);
}

function hasBorderLinks(border: Border | undefined): boolean {
  if (border === undefined) return false;

  return (
    border.colorToken !== undefined ||
    border.sides?.right.colorToken !== undefined ||
    border.sides?.bottom.colorToken !== undefined ||
    border.sides?.left.colorToken !== undefined
  );
}

function hasFillsLinks(
  item: Pick<Layer, "fill" | "fillStack" | "fillToken">,
  includeOwnFillAndShaders: boolean,
): boolean {
  if (includeOwnFillAndShaders && item.fillToken !== undefined) return true;

  if (hasFillNestedLinks(item.fill, includeOwnFillAndShaders)) return true;

  if (item.fillStack !== undefined) {
    for (const row of item.fillStack.above) {
      if (hasFillPaintLinks(row, includeOwnFillAndShaders)) return true;
    }

    for (const row of item.fillStack.below) {
      if (hasFillPaintLinks(row, includeOwnFillAndShaders)) return true;
    }
  }

  return false;
}

/** The fields of a layer (or a replica layer record) that can hold color token links. */
export type ColorLinkFields = Pick<
  Layer,
  | "group"
  | "kind"
  | "fill"
  | "fillToken"
  | "fillStack"
  | "border"
  | "outline"
  | "textStroke"
  | "shadows"
  | "typography"
  | "runs"
>;

/** Whether a gradient fill carries a color token on any stop. */
export function hasNewFillColorLinks(fill: Fill): boolean {
  return hasFillNestedLinks(fill, false);
}

/** Whether a fill paint carries a room version 7 color link (extra fill `fillToken` or gradient stop `colorToken`). */
export function hasNewFillPaintColorLinks(paint: FillPaint): boolean {
  return hasFillPaintLinks(paint, false);
}

/** Whether a border (uniform or single sides) carries any color token link. */
export function hasBorderColorLinks(border: Border | undefined): boolean {
  return hasBorderLinks(border);
}

/** Whether a layer carries any color token link anywhere (fill, stack, gradients, shaders, stroke, outline, shadows, underline, runs). */
export function hasColorLinks(layer: ColorLinkFields): boolean {
  return (
    hasFillsLinks(layer, true) ||
    hasBorderLinks(layer.border) ||
    layer.outline?.colorToken !== undefined ||
    layer.textStroke?.colorToken !== undefined ||
    layer.shadows?.some((shadow) => shadow.colorToken !== undefined) === true ||
    layer.typography?.underline?.colorToken !== undefined ||
    layer.runs?.some((run) => run.colorToken !== undefined) === true
  );
}

/** Whether a layer carries any color token link introduced in room version 7 (everything beyond `fillToken` and shader `colorTokens`). */
export function hasNewColorLinks(layer: ColorLinkFields): boolean {
  return (
    hasFillsLinks(layer, false) ||
    hasBorderLinks(layer.border) ||
    layer.outline?.colorToken !== undefined ||
    layer.textStroke?.colorToken !== undefined ||
    layer.shadows?.some((shadow) => shadow.colorToken !== undefined) === true ||
    layer.typography?.underline?.colorToken !== undefined ||
    layer.runs?.some((run) => run.colorToken !== undefined) === true
  );
}

/** Whether a slot override carries any color token link. */
export function hasOverrideColorLinks(override: SlotOverrides): boolean {
  return (
    (override.fill !== undefined && hasFillsLinks(override.fill, true)) ||
    (override.border != null && hasBorderLinks(override.border)) ||
    override.outline?.colorToken !== undefined ||
    override.textStroke?.colorToken !== undefined ||
    override.shadows?.shadows.some((shadow) => shadow.colorToken !== undefined) === true ||
    override.typography?.typography?.underline?.colorToken !== undefined ||
    override.runs?.some((run) => run.colorToken !== undefined) === true
  );
}

/** Whether a slot override carries any room version 7 color token link. */
export function hasNewOverrideColorLinks(override: SlotOverrides): boolean {
  return (
    (override.fill !== undefined && hasFillsLinks(override.fill, false)) ||
    (override.border != null && hasBorderLinks(override.border)) ||
    override.outline?.colorToken !== undefined ||
    override.textStroke?.colorToken !== undefined ||
    override.shadows?.shadows.some((shadow) => shadow.colorToken !== undefined) === true ||
    override.typography?.typography?.underline?.colorToken !== undefined ||
    override.runs?.some((run) => run.colorToken !== undefined) === true
  );
}

/** Whether a page background fill follows a color token. */
export function hasPageColorLink(page: { readonly fill?: PageFill }): boolean {
  return page.fill?.colorToken !== undefined;
}

function mergeColorLinkFields<
  Target extends ColorLinkFields & { readonly fillToken?: ColorTokenId },
>(target: Target, revised: ColorLinkFields): Target | Omit<Target, "fillToken"> {
  if (revised === target) return target;

  return revised.fillToken === undefined && target.fillToken !== undefined
    ? { ...Struct.omit(target, ["fillToken"]), ...revised }
    : { ...target, ...revised };
}

/** Strip every color link on a layer while preserving all resolved colors. */
function stripColorLinkFields(layer: ColorLinkFields, keepLegacy: boolean): ColorLinkFields {
  if (!(keepLegacy ? hasNewColorLinks(layer) : hasColorLinks(layer))) return layer;

  const strip: ReviseColor = (color, token, isShader) => ({
    color,
    token: keepLegacy && isShader ? token : undefined,
  });

  let next: ColorLinkFields = layer;

  if (!keepLegacy && next.fillToken !== undefined) next = Struct.omit(next, ["fillToken"]);

  const fill = reviseFill(next.fill, strip);

  if (fill !== next.fill) next = { ...next, fill };

  if (next.fillStack !== undefined) {
    const above = mapArray(next.fillStack.above, (row) => reviseFillPaint(row, strip));
    const below = mapArray(next.fillStack.below, (row) => reviseFillPaint(row, strip));

    if (above !== next.fillStack.above || below !== next.fillStack.below)
      next = { ...next, fillStack: { above, below } };
  }

  if (next.border !== undefined) {
    const border = reviseBorder(next.border, strip);

    if (border !== next.border) next = { ...next, border };
  }

  if (next.outline !== undefined) {
    const outline = reviseItem(next.outline, strip);

    if (outline !== next.outline) next = { ...next, outline };
  }

  if (next.textStroke !== undefined) {
    const textStroke = reviseItem(next.textStroke, strip);

    if (textStroke !== next.textStroke) next = { ...next, textStroke };
  }

  if (next.shadows !== undefined) {
    const shadows = mapArray(next.shadows, (shadow) => reviseItem(shadow, strip));

    if (shadows !== next.shadows) next = { ...next, shadows };
  }

  if (next.typography !== undefined) {
    const typography = reviseTypography(next.typography, strip);

    if (typography !== next.typography) next = { ...next, typography };
  }

  if (next.runs !== undefined) {
    const runs = mapArray(next.runs, (run) => reviseOptionalItem(run, strip));

    if (runs !== next.runs) next = { ...next, runs };
  }

  return next;
}

/** Remove every color token link from a layer while keeping all resolved colors. */
export function withoutColorLinks(layer: Layer): Layer {
  const next = withoutShaderLinks(stripColorLinkFields(layer, false));

  return mergeColorLinkFields(layer, next);
}

/** Remove only room version 7 color token links from a layer, preserving `fillToken` and shader links. */
export function withoutNewColorLinks<Item extends ColorLinkFields>(layer: Item): Item {
  const next = stripColorLinkFields(layer, true);

  return next === layer ? layer : { ...layer, ...next };
}

/** Remove only room version 7 color token links from a `Fill` (gradient stops). */
export function withoutNewFillColorLinks(fill: Fill): Fill {
  if (!isGradient(fill) || !hasGradientLinks(fill)) return fill;

  return reviseGradient(fill, (color) => ({ color, token: undefined }));
}

const stripNewColor: ReviseColor = (color, token, isShader) => ({
  color,
  token: isShader ? token : undefined,
});

/** Remove only room version 7 color token links from a `SlotOverrides` record. */
export function withoutNewOverrideColorLinks(override: SlotOverrides): SlotOverrides {
  if (!hasNewOverrideColorLinks(override)) return override;

  let next = override;

  if (next.fill !== undefined && hasFillsLinks(next.fill, false)) {
    const fill = reviseFill(next.fill.fill, stripNewColor);
    let fillOverride = fill === next.fill.fill ? next.fill : { ...next.fill, fill };

    if (fillOverride.fillStack !== undefined) {
      const above = mapArray(fillOverride.fillStack.above, (row) =>
        reviseFillPaint(row, stripNewColor),
      );

      const below = mapArray(fillOverride.fillStack.below, (row) =>
        reviseFillPaint(row, stripNewColor),
      );

      if (above !== fillOverride.fillStack.above || below !== fillOverride.fillStack.below)
        fillOverride = { ...fillOverride, fillStack: { above, below } };
    }

    if (fillOverride !== next.fill) next = { ...next, fill: fillOverride };
  }

  if (next.border != null && hasBorderLinks(next.border)) {
    const border = reviseBorder(next.border, stripNewColor);

    if (border !== next.border) next = { ...next, border };
  }

  if (next.outline?.colorToken !== undefined) {
    const outline = reviseItem(next.outline, stripNewColor);

    if (outline !== next.outline) next = { ...next, outline };
  }

  if (next.textStroke?.colorToken !== undefined) {
    const textStroke = reviseItem(next.textStroke, stripNewColor);

    if (textStroke !== next.textStroke) next = { ...next, textStroke };
  }

  if (next.shadows !== undefined) {
    const shadows = mapArray(next.shadows.shadows, (shadow) => reviseItem(shadow, stripNewColor));

    if (shadows !== next.shadows.shadows) next = { ...next, shadows: { ...next.shadows, shadows } };
  }

  if (next.typography?.typography?.underline?.colorToken !== undefined) {
    const typography = reviseTypography(next.typography.typography, stripNewColor);

    if (typography !== next.typography.typography)
      next = { ...next, typography: { ...next.typography, typography } };
  }

  if (next.runs !== undefined) {
    const runs = mapArray(next.runs, (run) => reviseOptionalItem(run, stripNewColor));

    if (runs !== next.runs) next = { ...next, runs };
  }

  return next;
}

/** Remove the color token link from a page fill while keeping its resolved color. */
export function withoutPageColorLink<Page extends { readonly fill?: PageFill }>(page: Page): Page {
  if (page.fill?.colorToken === undefined) return page;
  const { colorToken: _dropped, ...fill } = page.fill;

  return { ...page, fill };
}

function validLinkedColor(
  color: Color,
  id: ColorTokenId,
  tokens: ColorTokens,
  mode: ThemeModeId | null,
): boolean {
  const token = tokens.get(id);

  return token !== undefined && sameTokenColor(tokenValue(token, mode), color);
}

function validFillLinks(fill: Fill, tokens: ColorTokens, mode: ThemeModeId | null): boolean {
  if (Predicate.isString(fill)) return true;

  if (isGradient(fill)) {
    for (const stop of fill.stops) {
      if (
        stop.colorToken !== undefined &&
        !validLinkedColor(stop.color, stop.colorToken, tokens, mode)
      )
        return false;
    }

    return true;
  }

  if (isShaderFill(fill) && fill.colorTokens !== undefined) {
    for (const [slot, id] of Object.entries(fill.colorTokens)) {
      const token = tokens.get(id);
      const current = shaderColorSlotValue(fill, slot);

      if (token === undefined || current === undefined) return false;

      if (!showsTokenColor(current, tokenValue(token, mode))) return false;
    }
  }

  return true;
}

function validFillPaintLinks(
  paint: FillPaint,
  tokens: ColorTokens,
  mode: ThemeModeId | null,
): boolean {
  if (paint.fillToken !== undefined) {
    if (!Predicate.isString(paint.fill)) return false;

    if (!validLinkedColor(paint.fill, paint.fillToken, tokens, mode)) return false;
  }

  return validFillLinks(paint.fill, tokens, mode);
}

function validBorderLinks(
  border: Border | undefined,
  tokens: ColorTokens,
  mode: ThemeModeId | null,
): boolean {
  if (border === undefined) return true;

  if (
    border.colorToken !== undefined &&
    !validLinkedColor(border.color, border.colorToken, tokens, mode)
  )
    return false;

  if (border.sides !== undefined) {
    for (const side of [border.sides.right, border.sides.bottom, border.sides.left]) {
      if (
        side.colorToken !== undefined &&
        !validLinkedColor(side.color, side.colorToken, tokens, mode)
      )
        return false;
    }
  }

  return true;
}

/** Validate every color token link on a layer against the active mode's resolved token values. */
export function validColorLinks(
  layer: Layer,
  tokens: ColorTokens,
  mode: ThemeModeId | null,
  svgGroups?: ReadonlySet<LayerId>,
): boolean {
  if (!hasColorLinks(layer)) return true;

  if (!canStyleLayer(layer, svgGroups)) return false;

  if (layer.fillToken !== undefined) {
    if (!Predicate.isString(layer.fill)) return false;

    if (!validLinkedColor(layer.fill, layer.fillToken, tokens, mode)) return false;
  }

  if (!validFillLinks(layer.fill, tokens, mode)) return false;

  if (layer.fillStack !== undefined) {
    for (const row of layer.fillStack.above) {
      if (!validFillPaintLinks(row, tokens, mode)) return false;
    }

    for (const row of layer.fillStack.below) {
      if (!validFillPaintLinks(row, tokens, mode)) return false;
    }
  }

  if (!validBorderLinks(layer.border, tokens, mode)) return false;

  if (
    layer.outline?.colorToken !== undefined &&
    !validLinkedColor(layer.outline.color, layer.outline.colorToken, tokens, mode)
  )
    return false;

  if (layer.textStroke?.colorToken !== undefined) {
    if (layer.kind !== "Text") return false;

    if (!validLinkedColor(layer.textStroke.color, layer.textStroke.colorToken, tokens, mode))
      return false;
  }

  if (layer.shadows !== undefined) {
    for (const shadow of layer.shadows) {
      if (
        shadow.colorToken !== undefined &&
        !validLinkedColor(shadow.color, shadow.colorToken, tokens, mode)
      )
        return false;
    }
  }

  if (layer.typography?.underline?.colorToken !== undefined) {
    if (layer.kind !== "Text" || layer.typography.underline.color === undefined) return false;

    if (
      !validLinkedColor(
        layer.typography.underline.color,
        layer.typography.underline.colorToken,
        tokens,
        mode,
      )
    )
      return false;
  }

  if (layer.runs !== undefined) {
    if (layer.kind !== "Text" && layer.runs.some((run) => run.colorToken !== undefined))
      return false;

    for (const run of layer.runs) {
      if (run.colorToken !== undefined) {
        if (run.color === undefined) return false;

        if (!validLinkedColor(run.color, run.colorToken, tokens, mode)) return false;
      }
    }
  }

  return true;
}

/** Validate a page fill's color token link against the document theme mode. */
export function validPageColorLink(
  page: { readonly fill?: PageFill },
  tokens: ColorTokens,
  mode: ThemeModeId | null,
): boolean {
  if (page.fill?.colorToken === undefined) return true;

  return validLinkedColor(page.fill.color, page.fill.colorToken, tokens, mode);
}

function reviseColorLinkFields(layer: ColorLinkFields, revise: ReviseColor): ColorLinkFields {
  let next: ColorLinkFields = layer;

  if (next.fillToken !== undefined) {
    if (!Predicate.isString(next.fill)) {
      next = Struct.omit(next, ["fillToken"]);
    } else {
      const { color, token } = revise(next.fill, next.fillToken, false);

      if (color !== next.fill || token !== next.fillToken) {
        next =
          token === undefined
            ? { ...Struct.omit(next, ["fillToken"]), fill: color }
            : { ...next, fill: color, fillToken: token };
      }
    }
  }

  const fill = reviseFill(next.fill, revise);

  if (fill !== next.fill) next = { ...next, fill };

  if (next.fillStack !== undefined) {
    const above = mapArray(next.fillStack.above, (row) => reviseFillPaint(row, revise));
    const below = mapArray(next.fillStack.below, (row) => reviseFillPaint(row, revise));

    if (above !== next.fillStack.above || below !== next.fillStack.below)
      next = { ...next, fillStack: { above, below } };
  }

  if (next.border !== undefined) {
    const border = reviseBorder(next.border, revise);

    if (border !== next.border) next = { ...next, border };
  }

  if (next.outline !== undefined) {
    const outline = reviseItem(next.outline, revise);

    if (outline !== next.outline) next = { ...next, outline };
  }

  if (next.textStroke !== undefined) {
    const textStroke =
      next.kind === "Text"
        ? reviseItem(next.textStroke, revise)
        : reviseItem(next.textStroke, (color) => ({ color, token: undefined }));

    if (textStroke !== next.textStroke) next = { ...next, textStroke };
  }

  if (next.shadows !== undefined) {
    const shadows = mapArray(next.shadows, (shadow) => reviseItem(shadow, revise));

    if (shadows !== next.shadows) next = { ...next, shadows };
  }

  if (next.typography !== undefined) {
    const typography =
      next.kind === "Text"
        ? reviseTypography(next.typography, revise)
        : reviseTypography(next.typography, (color) => ({ color, token: undefined }));

    if (typography !== next.typography) next = { ...next, typography };
  }

  if (next.runs !== undefined) {
    const runs =
      next.kind === "Text"
        ? mapArray(next.runs, (run) => reviseOptionalItem(run, revise))
        : mapArray(next.runs, (run) =>
            reviseOptionalItem(run, (color) => ({ color, token: undefined })),
          );

    if (runs !== next.runs) next = { ...next, runs };
  }

  return next;
}

function follower(tokens: ColorTokens, mode: ThemeModeId | null, lost?: ColorTokens): ReviseColor {
  return (color, id, isShader) => {
    const token = tokens.get(id);
    const last = token ?? lost?.get(id);

    if (last === undefined) return { color, token: undefined };
    const resolved = tokenValue(last, mode);

    if (isShader) {
      return {
        color: showsTokenColor(color, resolved) ? color : toSrgbHex(resolved),
        token: token === undefined ? undefined : id,
      };
    }

    return {
      color: sameTokenColor(color, resolved) ? color : resolved,
      token: token === undefined ? undefined : id,
    };
  };
}

/**
 * Give every linked color on a layer or replica record the value its token has in this mode.
 *
 * @param lost - Tokens that no longer exist. Their colors take the last value and lose the link.
 */
export function followColorLinkFields(
  layer: ColorLinkFields,
  tokens: ColorTokens,
  mode: ThemeModeId | null,
  lost?: ColorTokens,
  allowGroup?: boolean,
): ColorLinkFields {
  if (!hasColorLinks(layer)) return layer;

  if (layer.group === true && allowGroup !== true)
    return withoutShaderLinks(stripColorLinkFields(layer, false));
  const next = reviseColorLinkFields(layer, follower(tokens, mode, lost));

  return hasShaderLinks(next) ? followShaderTokens(next, tokens, mode, lost) : next;
}

/**
 * Give every linked color on a layer the value its token has in this mode.
 *
 * @param lost - Tokens that no longer exist. Their colors take the last value and lose the link.
 */
export function followColorTokens(
  layer: Layer,
  tokens: ColorTokens,
  mode: ThemeModeId | null,
  lost?: ColorTokens,
  svgGroups?: ReadonlySet<LayerId>,
): Layer {
  return mergeColorLinkFields(
    layer,
    followColorLinkFields(layer, tokens, mode, lost, canStyleLayer(layer, svgGroups)),
  );
}

/** Give a page fill the value its color token has in the document's active theme mode. */
export function followPageColorToken<Page extends { readonly fill?: PageFill }>(
  page: Page,
  tokens: ColorTokens,
  mode: ThemeModeId | null,
  lost?: ColorTokens,
): Page {
  if (page.fill?.colorToken === undefined) return page;
  const fill = reviseItem(page.fill, follower(tokens, mode, lost));

  return fill === page.fill ? page : { ...page, fill };
}

/** Resolve every linked color inside a component instance override for the given theme mode. */
export function followOverrideColorTokens(
  override: SlotOverrides,
  tokens: ColorTokens,
  mode: ThemeModeId | null,
  lost?: ColorTokens,
): SlotOverrides {
  return hasOverrideColorLinks(override)
    ? reviseOverride(override, follower(tokens, mode, lost))
    : override;
}

/** Says which links end, and the color that each of them leaves behind. */
export type LinkRelease = {
  readonly ends: (token: ColorTokenId) => boolean;
  /** Undefined keeps the stored color, for a token that nobody knows. */
  readonly lastColor: (token: ColorTokenId, isShader: boolean) => Color | undefined;
};

function releaser({ ends, lastColor }: LinkRelease): ReviseColor {
  return (color, id, isShader) => {
    if (!ends(id)) return { color, token: id };
    const last = lastColor(id, isShader);

    if (last === undefined) return { color, token: undefined };

    if (isShader)
      return { color: showsTokenColor(color, last) ? color : toSrgbHex(last), token: undefined };

    return { color: sameTokenColor(color, last) ? color : last, token: undefined };
  };
}

/** End some links of a layer, without touching the colors beside the other ones. */
export function releaseColorLinks(
  layer: ColorLinkFields,
  release: LinkRelease,
  allowGroup = false,
): ColorLinkFields {
  if (!hasColorLinks(layer)) return layer;

  if (layer.group === true && !allowGroup)
    return withoutShaderLinks(stripColorLinkFields(layer, false));

  return reviseColorLinkFields(layer, releaser(release));
}

/** End some links of one fill, without touching the colors beside the other ones. */
export function releasePaintColorLinks(paint: LinkedPaint, release: LinkRelease): LinkedPaint {
  return reviseLinkedPaint(paint, releaser(release));
}

/** End some links of an instance override, without touching the colors beside the other ones. */
export function releaseOverrideColorLinks(
  override: SlotOverrides,
  release: LinkRelease,
): SlotOverrides {
  return hasOverrideColorLinks(override) ? reviseOverride(override, releaser(release)) : override;
}

/** End the link of a page background, if it is one that ends. */
export function releasePageColorLink<Page extends { readonly fill?: PageFill }>(
  page: Page,
  release: LinkRelease,
): Page {
  if (page.fill?.colorToken === undefined) return page;
  const fill = reviseItem(page.fill, releaser(release));

  return fill === page.fill ? page : { ...page, fill };
}

function reviseOverride(override: SlotOverrides, revise: ReviseColor): SlotOverrides {
  let next = override;

  if (next.fill !== undefined && hasFillsLinks(next.fill, true)) {
    let fillOverride = next.fill;

    if (fillOverride.fillToken !== undefined) {
      if (!Predicate.isString(fillOverride.fill)) {
        fillOverride = Struct.omit(fillOverride, ["fillToken"]);
      } else {
        const { color, token } = revise(fillOverride.fill, fillOverride.fillToken, false);

        if (color !== fillOverride.fill || token !== fillOverride.fillToken) {
          fillOverride =
            token === undefined
              ? { ...Struct.omit(fillOverride, ["fillToken"]), fill: color }
              : { ...fillOverride, fill: color, fillToken: token };
        }
      }
    }

    const fill = reviseFill(fillOverride.fill, revise);

    if (fill !== fillOverride.fill) fillOverride = { ...fillOverride, fill };

    if (fillOverride.fillStack !== undefined) {
      const above = mapArray(fillOverride.fillStack.above, (row) => reviseFillPaint(row, revise));
      const below = mapArray(fillOverride.fillStack.below, (row) => reviseFillPaint(row, revise));

      if (above !== fillOverride.fillStack.above || below !== fillOverride.fillStack.below)
        fillOverride = { ...fillOverride, fillStack: { above, below } };
    }

    if (fillOverride !== next.fill) next = { ...next, fill: fillOverride };
  }

  if (next.border != null && hasBorderLinks(next.border)) {
    const border = reviseBorder(next.border, revise);

    if (border !== next.border) next = { ...next, border };
  }

  if (next.outline?.colorToken !== undefined) {
    const outline = reviseItem(next.outline, revise);

    if (outline !== next.outline) next = { ...next, outline };
  }

  if (next.textStroke?.colorToken !== undefined) {
    const textStroke = reviseItem(next.textStroke, revise);

    if (textStroke !== next.textStroke) next = { ...next, textStroke };
  }

  if (next.shadows !== undefined) {
    const shadows = mapArray(next.shadows.shadows, (shadow) => reviseItem(shadow, revise));

    if (shadows !== next.shadows.shadows) next = { ...next, shadows: { ...next.shadows, shadows } };
  }

  if (next.typography?.typography?.underline?.colorToken !== undefined) {
    const typography = reviseTypography(next.typography.typography, revise);

    if (typography !== next.typography.typography)
      next = { ...next, typography: { ...next.typography, typography } };
  }

  if (next.runs !== undefined) {
    const runs = mapArray(next.runs, (run) => reviseOptionalItem(run, revise));

    if (runs !== next.runs) next = { ...next, runs };
  }

  return next;
}

/** Unlink every color on a layer for which `keeps` says that its token link no longer holds. */
export function keepColorLinks(
  layer: Layer,
  keeps: (color: string, token: ColorTokenId, isShader: boolean) => boolean,
  svgGroups?: ReadonlySet<LayerId>,
): Layer {
  if (!hasColorLinks(layer)) return layer;

  if (!canStyleLayer(layer, svgGroups)) return withoutColorLinks(layer);

  const next = reviseColorLinkFields(layer, (color, id, isShader) => ({
    color,
    token: keeps(color, id, isShader) ? id : undefined,
  }));

  const settled = hasShaderLinks(next)
    ? keepShaderLinks(next, (color, id) => keeps(color, id, true))
    : next;

  return mergeColorLinkFields(layer, settled);
}

/** Unlink a page fill's color token when `keeps` says that its link no longer holds. */
export function keepPageColorLink<Page extends { readonly fill?: PageFill }>(
  page: Page,
  keeps: (color: string, token: ColorTokenId) => boolean,
): Page {
  if (page.fill?.colorToken === undefined) return page;

  if (keeps(page.fill.color, page.fill.colorToken)) return page;

  return withoutPageColorLink(page);
}

function alignItem<Item extends ColorItem>(item: Item, other: ColorItem | undefined): Item {
  if (
    item.colorToken === undefined ||
    other === undefined ||
    other.colorToken !== item.colorToken ||
    item.color === other.color
  )
    return item;

  return { ...item, color: other.color };
}

function alignOptionalItem<Item extends OptionalColorItem>(
  item: Item,
  other: OptionalColorItem | undefined,
): Item {
  if (
    item.colorToken === undefined ||
    other?.color === undefined ||
    other.colorToken !== item.colorToken ||
    item.color === other.color
  )
    return item;

  return { ...item, color: other.color };
}

function alignGradient(gradient: Gradient, other: Fill | undefined): Gradient {
  if (other === undefined || !isGradient(other)) return gradient;

  const stops = mapArray(gradient.stops, (stop, index) => alignItem(stop, other.stops[index]));

  return stops === gradient.stops ? gradient : { ...gradient, stops };
}

function alignFill(fill: Fill, other: Fill | undefined): Fill {
  if (Predicate.isString(fill) || !isGradient(fill)) return fill;

  return alignGradient(fill, other);
}

function alignFillPaint(paint: FillPaint, other: FillPaint | undefined): FillPaint {
  if (other === undefined) return paint;
  let next = paint;

  if (
    next.fillToken !== undefined &&
    next.fillToken === other.fillToken &&
    Predicate.isString(next.fill) &&
    Predicate.isString(other.fill) &&
    next.fill !== other.fill
  ) {
    next = { ...next, fill: other.fill };
  }

  const fill = alignFill(next.fill, other.fill);

  return fill === next.fill ? next : { ...next, fill };
}

function alignBorder(border: Border, other: Border | undefined): Border {
  if (other === undefined) return border;
  const top = alignItem(border, other);

  if (top.sides === undefined || other.sides === undefined) return top;
  const right = alignItem(top.sides.right, other.sides.right);
  const bottom = alignItem(top.sides.bottom, other.sides.bottom);
  const left = alignItem(top.sides.left, other.sides.left);

  if (right === top.sides.right && bottom === top.sides.bottom && left === top.sides.left)
    return top;

  return { ...top, sides: { right, bottom, left } };
}

/**
 * Show `node` with the colors that `other` has wherever both follow the same color token.
 * A token resolves differently in each theme mode, so those differences are nobody's edit.
 */
export function alignColorTokens(node: Layer, other: Layer): Layer {
  if (!hasColorLinks(node)) return node;
  let next = node;

  if (
    next.fillToken !== undefined &&
    next.fillToken === other.fillToken &&
    Predicate.isString(next.fill) &&
    Predicate.isString(other.fill) &&
    next.fill !== other.fill
  ) {
    next = { ...next, fill: other.fill };
  }

  const fill = alignFill(next.fill, other.fill);

  if (fill !== next.fill) next = { ...next, fill };

  if (next.fillStack !== undefined && other.fillStack !== undefined) {
    const above = mapArray(next.fillStack.above, (row, index) =>
      alignFillPaint(row, other.fillStack?.above[index]),
    );

    const below = mapArray(next.fillStack.below, (row, index) =>
      alignFillPaint(row, other.fillStack?.below[index]),
    );

    if (above !== next.fillStack.above || below !== next.fillStack.below)
      next = { ...next, fillStack: { above, below } };
  }

  next = alignShaderTokens(next, other);

  if (next.border !== undefined) {
    const border = alignBorder(next.border, other.border);

    if (border !== next.border) next = { ...next, border };
  }

  if (next.outline !== undefined) {
    const outline = alignItem(next.outline, other.outline);

    if (outline !== next.outline) next = { ...next, outline };
  }

  if (next.textStroke !== undefined) {
    const textStroke = alignItem(next.textStroke, other.textStroke);

    if (textStroke !== next.textStroke) next = { ...next, textStroke };
  }

  if (next.shadows !== undefined && other.shadows !== undefined) {
    const shadows = mapArray(next.shadows, (shadow, index) =>
      alignItem(shadow, other.shadows?.[index]),
    );

    if (shadows !== next.shadows) next = { ...next, shadows };
  }

  if (next.typography?.underline !== undefined && other.typography?.underline !== undefined) {
    const underline = alignOptionalItem(next.typography.underline, other.typography.underline);

    if (underline !== next.typography.underline)
      next = { ...next, typography: { ...next.typography, underline } };
  }

  if (next.runs !== undefined && other.runs !== undefined) {
    const runs = mapArray(next.runs, (run, index) => {
      const candidate = other.runs?.[index];

      return candidate !== undefined && candidate.start === run.start && candidate.end === run.end
        ? alignOptionalItem(run, candidate)
        : run;
    });

    if (runs !== next.runs) next = { ...next, runs };
  }

  return next;
}

function lostStopLinks(stored: readonly GradientStop[], shown: readonly GradientStop[]): boolean {
  return stored.some(
    (stop, index) => stop.colorToken !== undefined && shown[index]?.colorToken !== stop.colorToken,
  );
}

function lostFillLinks(stored: Fill, shown: Fill | undefined): boolean {
  if (!isGradient(stored) || !hasGradientLinks(stored)) return false;

  return shown === undefined || !isGradient(shown) || lostStopLinks(stored.stops, shown.stops);
}

function lostPaintRowLinks(stored: FillPaint, shown: FillPaint | undefined): boolean {
  if (stored.fillToken !== undefined && shown?.fillToken !== stored.fillToken) return true;

  return lostFillLinks(stored.fill, shown?.fill);
}

/** Whether `stored` has any fill color link (own fill, extra fill, gradient stop, or shader) that `shown` lost. */
export function lostFillColorLinks(
  stored: Pick<Layer, "fill" | "fillStack" | "fillToken">,
  shown: Pick<Layer, "fill" | "fillStack" | "fillToken">,
): boolean {
  if (stored.fillToken !== undefined && shown.fillToken !== stored.fillToken) return true;

  if (lostFillLinks(stored.fill, shown.fill)) return true;

  if (lostShaderLinks(stored, shown)) return true;

  if (stored.fillStack !== undefined) {
    if (
      stored.fillStack.above.some((row, index) =>
        lostPaintRowLinks(row, shown.fillStack?.above[index]),
      ) ||
      stored.fillStack.below.some((row, index) =>
        lostPaintRowLinks(row, shown.fillStack?.below[index]),
      )
    )
      return true;
  }

  return false;
}

function lostEdgeLink(stored: BorderEdge, shown: BorderEdge | undefined): boolean {
  return stored.colorToken !== undefined && shown?.colorToken !== stored.colorToken;
}

/** Whether `stored` has a border color link (uniform or side) that `shown` lost. */
export function lostBorderColorLinks(stored: Border, shown: Border | undefined): boolean {
  if (lostEdgeLink(stored, shown)) return true;

  if (stored.sides !== undefined) {
    return (
      lostEdgeLink(stored.sides.right, shown?.sides?.right) ||
      lostEdgeLink(stored.sides.bottom, shown?.sides?.bottom) ||
      lostEdgeLink(stored.sides.left, shown?.sides?.left)
    );
  }

  return false;
}

/** Whether `stored` has an underline color link that `shown` lost. */
export function lostUnderlineColorLink(
  stored: TextUnderline | undefined,
  shown: TextUnderline | undefined,
): boolean {
  return stored?.colorToken !== undefined && shown?.colorToken !== stored.colorToken;
}

/** Whether `stored` has any shadow color link that `shown` lost. */
export function lostShadowColorLinks(
  stored: readonly { readonly colorToken?: ColorTokenId }[],
  shown: readonly { readonly colorToken?: ColorTokenId }[] | undefined,
): boolean {
  return stored.some(
    (shadow, index) =>
      shadow.colorToken !== undefined && shown?.[index]?.colorToken !== shadow.colorToken,
  );
}

/** Whether `stored` has any text-run color link that `shown` lost. */
export function lostRunColorLinks(
  stored: readonly TextRun[],
  shown: readonly TextRun[] | undefined,
): boolean {
  return stored.some(
    (run, index) => run.colorToken !== undefined && shown?.[index]?.colorToken !== run.colorToken,
  );
}

function collectFillLinks(fill: Fill, into: Set<ColorTokenId>): void {
  if (Predicate.isString(fill)) return;

  if (isGradient(fill)) {
    for (const stop of fill.stops) {
      if (stop.colorToken !== undefined) into.add(stop.colorToken);
    }

    return;
  }

  if (isShaderFill(fill) && fill.colorTokens !== undefined) {
    for (const id of Object.values(fill.colorTokens)) into.add(id);
  }
}

function collectPaintLinks(paint: FillPaint, into: Set<ColorTokenId>): void {
  if (paint.fillToken !== undefined) into.add(paint.fillToken);
  collectFillLinks(paint.fill, into);
}

function collectBorderLinks(border: Border | undefined, into: Set<ColorTokenId>): void {
  if (border === undefined) return;

  if (border.colorToken !== undefined) into.add(border.colorToken);

  if (border.sides !== undefined) {
    if (border.sides.right.colorToken !== undefined) into.add(border.sides.right.colorToken);

    if (border.sides.bottom.colorToken !== undefined) into.add(border.sides.bottom.colorToken);

    if (border.sides.left.colorToken !== undefined) into.add(border.sides.left.colorToken);
  }
}

function collectLayerColorLinks(layer: Layer, into: Set<ColorTokenId>): void {
  if (layer.fillToken !== undefined) into.add(layer.fillToken);
  collectFillLinks(layer.fill, into);

  if (layer.fillStack !== undefined) {
    for (const row of layer.fillStack.above) collectPaintLinks(row, into);

    for (const row of layer.fillStack.below) collectPaintLinks(row, into);
  }

  collectBorderLinks(layer.border, into);

  if (layer.outline?.colorToken !== undefined) into.add(layer.outline.colorToken);

  if (layer.textStroke?.colorToken !== undefined) into.add(layer.textStroke.colorToken);

  if (layer.shadows !== undefined) {
    for (const shadow of layer.shadows) {
      if (shadow.colorToken !== undefined) into.add(shadow.colorToken);
    }
  }

  if (layer.typography?.underline?.colorToken !== undefined)
    into.add(layer.typography.underline.colorToken);

  if (layer.runs !== undefined) {
    for (const run of layer.runs) {
      if (run.colorToken !== undefined) into.add(run.colorToken);
    }
  }

  if (layer.overrides !== undefined) {
    for (const override of Object.values(layer.overrides)) {
      if (override.fill !== undefined) {
        if (override.fill.fillToken !== undefined) into.add(override.fill.fillToken);
        collectFillLinks(override.fill.fill, into);

        if (override.fill.fillStack !== undefined) {
          for (const row of override.fill.fillStack.above) collectPaintLinks(row, into);

          for (const row of override.fill.fillStack.below) collectPaintLinks(row, into);
        }
      }

      if (override.border != null) collectBorderLinks(override.border, into);

      if (override.outline?.colorToken !== undefined) into.add(override.outline.colorToken);

      if (override.textStroke?.colorToken !== undefined) into.add(override.textStroke.colorToken);

      if (override.shadows !== undefined) {
        for (const shadow of override.shadows.shadows) {
          if (shadow.colorToken !== undefined) into.add(shadow.colorToken);
        }
      }

      if (override.typography?.typography?.underline?.colorToken !== undefined)
        into.add(override.typography.typography.underline.colorToken);

      if (override.runs !== undefined) {
        for (const run of override.runs) {
          if (run.colorToken !== undefined) into.add(run.colorToken);
        }
      }
    }
  }
}

/**
 * Every color token ID referenced anywhere in `file` (layers, extra fills, gradients, shaders,
 * borders, outlines, shadows, text strokes, underlines, text runs, component overrides, page fills,
 * and transitively aliased tokens).
 */
export function usedColorTokens(file: DesignFile): ReadonlySet<ColorTokenId> {
  const used = new Set<ColorTokenId>();

  for (const page of file.pages) {
    if (page.fill?.colorToken !== undefined) used.add(page.fill.colorToken);

    for (const layer of page.layers) collectLayerColorLinks(layer, used);
  }

  if (file.colorTokens !== undefined && used.size > 0) {
    const byId = new Map(file.colorTokens.map((token) => [token.id, token]));
    const queue = [...used];

    for (let index = 0; index < queue.length; index++) {
      const id = queue[index];
      const alias = id === undefined ? undefined : byId.get(id)?.alias;

      if (alias !== undefined && !used.has(alias)) {
        used.add(alias);
        queue.push(alias);
      }
    }
  }

  return used;
}

/** Color tokens defined in `file` that no page, layer, override, or active alias references. */
export function unusedColorTokens(file: DesignFile): readonly ColorToken[] {
  if (file.colorTokens === undefined || file.colorTokens.length === 0) return [];
  const used = usedColorTokens(file);

  return file.colorTokens.filter((token) => !used.has(token.id));
}

function collectFillColorBindings(
  prefix: string,
  fill: Fill,
  entries: [string, ColorTokenId][],
): void {
  if (isGradient(fill)) {
    for (const [index, stop] of fill.stops.entries()) {
      if (stop.colorToken !== undefined)
        entries.push([prefix + ".stops[" + String(index) + "]", stop.colorToken]);
    }
  } else if (isShaderFill(fill) && fill.colorTokens !== undefined) {
    for (const [slot, id] of Object.entries(fill.colorTokens)) {
      entries.push([prefix + ".shader." + slot, id]);
    }
  }
}

/**
 * List every color token binding on `layer` as `[propertyKey, tokenId]` pairs in deterministic order
 * for MCP `get_node_info` and `find_nodes`.
 */
export function layerColorBindings(layer: Layer): readonly (readonly [string, ColorTokenId])[] {
  const entries: [string, ColorTokenId][] = [];

  if (layer.fillToken !== undefined) entries.push(["fill", layer.fillToken]);
  collectFillColorBindings("fill", layer.fill, entries);

  if (layer.fillStack !== undefined) {
    for (const [index, row] of layer.fillStack.above.entries()) {
      const key = "fillStack.above[" + String(index) + "]";

      if (row.fillToken !== undefined) entries.push([key, row.fillToken]);
      collectFillColorBindings(key, row.fill, entries);
    }

    for (const [index, row] of layer.fillStack.below.entries()) {
      const key = "fillStack.below[" + String(index) + "]";

      if (row.fillToken !== undefined) entries.push([key, row.fillToken]);
      collectFillColorBindings(key, row.fill, entries);
    }
  }

  if (layer.border !== undefined) {
    if (layer.border.sides === undefined) {
      if (layer.border.colorToken !== undefined) entries.push(["border", layer.border.colorToken]);
    } else {
      if (layer.border.colorToken !== undefined)
        entries.push(["border.top", layer.border.colorToken]);

      if (layer.border.sides.right.colorToken !== undefined)
        entries.push(["border.right", layer.border.sides.right.colorToken]);

      if (layer.border.sides.bottom.colorToken !== undefined)
        entries.push(["border.bottom", layer.border.sides.bottom.colorToken]);

      if (layer.border.sides.left.colorToken !== undefined)
        entries.push(["border.left", layer.border.sides.left.colorToken]);
    }
  }

  if (layer.outline?.colorToken !== undefined) entries.push(["outline", layer.outline.colorToken]);

  if (layer.textStroke?.colorToken !== undefined)
    entries.push(["textStroke", layer.textStroke.colorToken]);

  if (layer.shadows !== undefined) {
    for (const [index, shadow] of layer.shadows.entries()) {
      if (shadow.colorToken !== undefined)
        entries.push(["shadows[" + String(index) + "]", shadow.colorToken]);
    }
  }

  if (layer.typography?.underline?.colorToken !== undefined)
    entries.push(["underline", layer.typography.underline.colorToken]);

  if (layer.runs !== undefined) {
    for (const [index, run] of layer.runs.entries()) {
      if (run.colorToken !== undefined)
        entries.push(["runs[" + String(index) + "]", run.colorToken]);
    }
  }

  return entries;
}
