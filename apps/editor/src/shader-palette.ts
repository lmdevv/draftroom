import {
  isShaderFill,
  orderedFills,
  shaderDefinition,
  withShaderColor,
  withShaderColorToken,
  type Layer,
  type LayerId,
  type ShaderFill,
  type ShaderKind,
} from "@draftroom/core";
import { Equal, Predicate } from "effect";
import { paintPatch } from "./fill-stack.ts";
import { editLayers } from "./inspector-selection.ts";
import { session } from "./session.ts";
import { extractImagePalette } from "./shader-color-extract.ts";

/** The color parameters that a palette fills, front color first. */
function paletteKeys(kind: ShaderKind): readonly string[] {
  return shaderDefinition(kind)
    .params.filter(
      (param) => param.type === "color" && param.key !== "colorBack" && param.key !== "colorShadow",
    )
    .map((param) => param.key);
}

/** The slot that a single picked color goes to: the top color of the list, or the front color. */
export function frontColorSlot(shader: ShaderFill): string | undefined {
  // The panel lists the last color first.
  return shader.colors === undefined
    ? paletteKeys(shader.kind)[0]
    : "colors." + String(shader.colors.length - 1);
}

/** Whether a shader has colors that a picture can fill. */
export function takesPalette(kind: ShaderKind): boolean {
  return shaderDefinition(kind).colors !== undefined || paletteKeys(kind).length > 0;
}

/** Give a shader the colors of a palette. The new colors follow no token. */
function withPalette(shader: ShaderFill, palette: readonly string[]): ShaderFill {
  if (palette.length === 0) return shader;
  const limits = shaderDefinition(shader.kind).colors;

  if (limits !== undefined) {
    const count = Math.min(limits.max, Math.max(limits.min, palette.length));

    const colors = Array.from(
      { length: count },
      (_, index) => palette[index % palette.length] ?? "#000000",
    );

    let next: ShaderFill = { ...shader, colors };

    for (const slot of Object.keys(shader.colorTokens ?? {}))
      if (slot.startsWith("colors.")) next = withShaderColorToken(next, slot, null);

    return next;
  }

  let next = shader;

  for (const [index, key] of paletteKeys(shader.kind).entries()) {
    const picked = palette[index % palette.length];
    const current = next.params[key];

    if (picked === undefined) continue;
    const opacity = Predicate.isString(current) ? current.slice(7) : "";
    next = withShaderColorToken(withShaderColor(next, key, picked + opacity), key, null);
  }

  return next;
}

/** A shader as someone saw it when they started something slow, such as loading a picture. */
export type SeenShader = {
  readonly layer: LayerId;
  /** Which paint of the layer it is, front first. */
  readonly index: number;
  readonly fill: ShaderFill;
};

/** Find the shaders behind the paints at this index. */
export function seenShaders(layers: readonly Layer[], index: number): readonly SeenShader[] {
  return layers.flatMap((layer) => {
    const fill = orderedFills(layer)[index]?.fill;

    return fill !== undefined && isShaderFill(fill) ? [{ layer: layer.id, index, fill }] : [];
  });
}

/**
 * Change shaders some time after they were seen, as one undo step. The change applies to what the
 * layers show now, so edits made meanwhile stay. A shader that was removed or replaced is left out.
 */
export function editSeenShaders(
  seen: readonly SeenShader[],
  change: (current: ShaderFill, before: ShaderFill) => ShaderFill,
): void {
  const byLayer = new Map(seen.map((item) => [item.layer, item]));
  const layers = session.get().sheet.layers.filter((layer) => byLayer.has(layer.id));

  editLayers(layers, (layer) => {
    const before = byLayer.get(layer.id);

    if (before === undefined) return {};
    const rows = orderedFills(layer);
    const moved = rows.findIndex((row) => row.fill === before.fill);
    const index = moved < 0 ? before.index : moved;
    const current = rows[index]?.fill;

    if (current === undefined || !isShaderFill(current) || current.kind !== before.fill.kind)
      return {};
    const next = change(current, before.fill);

    return next === current ? {} : paintPatch(layer, index, { fill: next, fillEnabled: true });
  });
}

const sameColors = (first: ShaderFill, second: ShaderFill) =>
  Equal.equals(first.colors, second.colors) &&
  paletteKeys(first.kind).every((key) => first.params[key] === second.params[key]);

/**
 * Fill the colors of shaders from a picture. A shader keeps its colors when someone changed them
 * while the picture loaded, or when `applies` says that the picture no longer belongs to it.
 */
export async function takePalette(
  seen: readonly SeenShader[],
  src: string,
  applies: (current: ShaderFill, before: ShaderFill) => boolean = () => true,
): Promise<void> {
  const [first] = seen;

  if (first === undefined) return;
  const limits = shaderDefinition(first.fill.kind).colors;

  const count =
    limits === undefined
      ? Math.max(1, paletteKeys(first.fill.kind).length)
      : Math.min(limits.max, Math.max(limits.min, first.fill.colors?.length ?? 4));

  const palette = await extractImagePalette(src, count);

  editSeenShaders(seen, (current, before) =>
    sameColors(current, before) && applies(current, before)
      ? withPalette(current, palette)
      : current,
  );
}
