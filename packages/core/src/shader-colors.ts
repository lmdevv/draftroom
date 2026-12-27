import type { ColorTokenId } from "./model.ts";
import {
  sameShaderColor,
  shaderColorSlotValue,
  shaderDefinition,
  withShaderColorToken,
  type ShaderFill,
} from "./shaders.ts";

/**
 * One color of a shader, by what it is and not only by where it is. Colors in a list move when
 * someone adds, removes or reorders them, so an editor that stays open keeps this and passes it to
 * {@link changeShaderColor}.
 */
export type ShaderColorRef = {
  /** `colors.<index>`, or the key of a color parameter. */
  readonly slot: string;
  readonly color: string;
  readonly token?: ColorTokenId;
};

/** Every color of a shader: first its list, then its color parameters. */
export function shaderColors(fill: ShaderFill): readonly ShaderColorRef[] {
  const slots = [
    ...(fill.colors ?? []).map((_, index) => "colors." + String(index)),
    ...shaderDefinition(fill.kind)
      .params.filter((param) => param.type === "color")
      .map((param) => param.key),
  ];

  return slots.flatMap((slot) => {
    const color = shaderColorSlotValue(fill, slot);
    const token = fill.colorTokens?.[slot];

    if (color === undefined) return [];

    return [token === undefined ? { slot, color } : { slot, color, token }];
  });
}

/**
 * Write a color, with its opacity, into a slot. The color keeps its token link when only its
 * opacity changes, because a token sets no opacity. Any other color replaces the link.
 */
export function withShaderColor(fill: ShaderFill, slot: string, hex: string): ShaderFill {
  const current = shaderColorSlotValue(fill, slot);

  if (current === undefined || current === hex) return fill;
  const index = /^colors\.(\d+)$/.exec(slot)?.[1];

  const next =
    index === undefined || fill.colors === undefined
      ? { ...fill, params: { ...fill.params, [slot]: hex } }
      : { ...fill, colors: fill.colors.with(Number(index), hex) };

  return sameShaderColor(current, hex) ? next : withShaderColorToken(next, slot, null);
}

const isListed = ({ slot }: ShaderColorRef) => slot.startsWith("colors.");

/** Where a color is now, or undefined when it is gone. */
function findColor(
  colors: readonly ShaderColorRef[],
  target: ShaderColorRef,
): ShaderColorRef | undefined {
  const { color, token } = target;
  const own = colors.find((item) => item.slot === target.slot);

  // A color parameter never moves.
  if (!isListed(target)) return own;
  const same = (item: ShaderColorRef) => item.token === token && item.color === color;

  if (own !== undefined && same(own)) return own;
  const moved = colors.filter((item) => isListed(item) && same(item));

  if (moved.length > 0) return moved.length === 1 ? moved[0] : undefined;

  // The token can have a new value, or someone changed the opacity or the link meanwhile.
  return own !== undefined &&
    (sameShaderColor(own.color, color) || (token !== undefined && own.token === token))
    ? own
    : undefined;
}

/**
 * Change one color of a shader that may have changed since the color was read. This is the function
 * for color pickers: it finds the color again, handles its token link as {@link withShaderColor}
 * does, and returns the color to pass next time. Without a result, the color is gone.
 */
export function changeShaderColor(
  fill: ShaderFill,
  target: ShaderColorRef,
  hex: string,
): { readonly fill: ShaderFill; readonly target: ShaderColorRef } | undefined {
  const found = findColor(shaderColors(fill), target);

  if (found === undefined) return undefined;
  const next = withShaderColor(fill, found.slot, hex);
  const token = next.colorTokens?.[found.slot];

  return {
    fill: next,
    target:
      token === undefined
        ? { slot: found.slot, color: hex }
        : { slot: found.slot, color: hex, token },
  };
}
