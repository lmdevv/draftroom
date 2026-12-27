import { toSrgbHex } from "./color.ts";
import {
  isShaderFill,
  tokenValue,
  type ColorToken,
  type ColorTokenId,
  type Fill,
  type Layer,
  type ThemeModeId,
} from "./model.ts";
import {
  sameShaderColor,
  setShaderColorSlot,
  shaderColorSlotValue,
  withShaderColorToken,
  type ShaderFill,
} from "./shaders.ts";

/**
 * Colors of shader fills that follow a color token.
 *
 * A shader keeps the link of each color inside the fill, and any fill of a layer can be a shader.
 * Everything that treats a layer's own color token specially has to do the same for these links.
 */

/** The fields of a layer, or of an override, that hold its fills. */
type Fills = Pick<Layer, "fill" | "fillStack">;

/** Where a fill sits on its layer. */
export type FillPlace =
  | { readonly list: "own" }
  | { readonly list: "above" | "below"; readonly index: number };

type ColorTokens = ReadonlyMap<ColorTokenId, ColorToken>;

/** Rewrite each shader fill of a layer. Without a change, the same object comes back. */
export function mapShaderFills<Item extends Fills>(
  item: Item,
  revise: (fill: ShaderFill, place: FillPlace) => ShaderFill,
): Item {
  const update = (fill: Fill, place: FillPlace) =>
    isShaderFill(fill) ? revise(fill, place) : fill;

  const fill = update(item.fill, { list: "own" });
  const own = fill === item.fill ? item : { ...item, fill };
  const stack = item.fillStack;

  if (stack === undefined) return own;

  const rows = (list: "above" | "below") =>
    stack[list].map((row, index) => {
      const next = update(row.fill, { list, index });

      return next === row.fill ? row : { ...row, fill: next };
    });

  const above = rows("above");
  const below = rows("below");

  const unchanged =
    above.every((row, index) => row === stack.above[index]) &&
    below.every((row, index) => row === stack.below[index]);

  return unchanged ? own : { ...own, fillStack: { above, below } };
}

function shaderFills(item: Fills): readonly ShaderFill[] {
  const rows = [...(item.fillStack?.above ?? []), ...(item.fillStack?.below ?? [])];

  return [item.fill, ...rows.map((row) => row.fill)].filter(isShaderFill);
}

/** Whether any shader color of the layer follows a color token. */
export function hasShaderLinks(item: Fills): boolean {
  return shaderFills(item).some((fill) => fill.colorTokens !== undefined);
}

/** Remove every shader color link of a layer and keep the colors. */
export function withoutShaderLinks<Item extends Fills>(item: Item): Item {
  return mapShaderFills(item, (fill) => {
    if (fill.colorTokens === undefined) return fill;
    const { colorTokens: _links, ...rest } = fill;

    return rest;
  });
}

/**
 * Give every linked shader color the value its token has in this mode.
 *
 * @param lost - Tokens that no longer exist. Their colors take the last value and lose the link.
 */
export function followShaderTokens<Item extends Fills>(
  item: Item,
  tokens: ColorTokens,
  mode: ThemeModeId | null,
  lost?: ColorTokens,
): Item {
  return mapShaderFills(item, (fill) => {
    let next = fill;

    for (const [slot, id] of Object.entries(fill.colorTokens ?? {})) {
      const token = tokens.get(id);
      const last = token ?? lost?.get(id);

      if (last !== undefined)
        next = setShaderColorSlot(next, slot, toSrgbHex(tokenValue(last, mode)));

      if (token === undefined) next = withShaderColorToken(next, slot, null);
    }

    return next;
  });
}

/** Unlink the shader colors for which `keeps` says that their link no longer holds. */
export function keepShaderLinks<Item extends Fills>(
  item: Item,
  keeps: (color: string, token: ColorTokenId) => boolean,
): Item {
  return mapShaderFills(item, (fill) => {
    let next = fill;

    for (const [slot, id] of Object.entries(fill.colorTokens ?? {})) {
      const color = shaderColorSlotValue(fill, slot);

      if (color === undefined || !keeps(color, id)) next = withShaderColorToken(next, slot, null);
    }

    return next;
  });
}

/** Whether a stored shader color shows this value of a token. Opacity belongs to the color. */
export function showsTokenColor(color: string, value: string): boolean {
  return sameShaderColor(toSrgbHex(value), color);
}

/** The fill at a place, or undefined when the layer has no such fill. */
export function fillAt(item: Fills, place: FillPlace): Fill | undefined {
  return place.list === "own" ? item.fill : item.fillStack?.[place.list][place.index]?.fill;
}

/**
 * Show the shader colors of `item` with the values that `other` has wherever both follow the same
 * token. A token resolves differently in each theme mode, so those differences are nobody's edit.
 */
export function alignShaderTokens<Item extends Fills>(item: Item, other: Fills): Item {
  return mapShaderFills(item, (fill, place) => {
    const match = fillAt(other, place);

    if (match === undefined || !isShaderFill(match)) return fill;
    let next = fill;

    for (const [slot, id] of Object.entries(fill.colorTokens ?? {})) {
      const color = shaderColorSlotValue(match, slot);

      if (color !== undefined && match.colorTokens?.[slot] === id)
        next = setShaderColorSlot(next, slot, color);
    }

    return next;
  });
}

/** Whether `stored` has a shader color link that the layer it belongs to no longer has. */
export function lostShaderLinks(stored: Fills, shown: Fills): boolean {
  let lost = false;

  mapShaderFills(stored, (fill, place) => {
    const match = fillAt(shown, place);
    const kept = match !== undefined && isShaderFill(match) ? match.colorTokens : undefined;
    lost ||= Object.entries(fill.colorTokens ?? {}).some(([slot, id]) => kept?.[slot] !== id);

    return fill;
  });

  return lost;
}
