import { useState } from "react";
import { Equal } from "effect";
import {
  changeShaderColor,
  shaderColors,
  shaderColorSlotValue,
  withShaderColor,
  withShaderColorToken,
  type LayerId,
  type ShaderColorRef,
  type ShaderFill,
} from "@draftroom/core";
import type { ColorPanelChange, ColorPanelTarget, SavedPaint } from "./color-panel-target.ts";
import { joinShaderHex, splitShaderHex } from "./shader-hex.ts";

/** Names the fill that holds a color, and what else is in its list. */
export type PaintSlot = { readonly id: string; readonly others: unknown };

type ShaderChange = (shader: ShaderFill, layer: LayerId) => ShaderFill;

/** Changes every selected shader in one undo step. Steps with the same merge key become one. */
export type UpdateShaders = (change: ShaderChange, merge?: string) => void;

/** The shaders that the panel edits, and how to change them. */
export type ShaderEditing = {
  /** The fill that holds the shaders, for the color picker. */
  readonly slot: PaintSlot;
  /** One shader for each layer, in the same order. */
  readonly shaders: readonly ShaderFill[];
  readonly layers: readonly LayerId[];
  readonly update: UpdateShaders;
  /** Shows a change on the canvas without saving it. Null goes back to the saved shaders. */
  readonly preview: (change: ShaderChange | null) => void;
};

/** The picker changes the color, the opacity or both. The other part stays as each shader has it. */
function pickedColor(current: string, { color, opacity }: ColorPanelChange): string {
  const rgb = color ?? current.slice(0, 7);

  return opacity === undefined ? rgb + current.slice(7) : joinShaderHex(rgb, opacity * 100);
}

/** What the picker needs to edit one color of the selected shaders. */
export function shaderColorTarget(
  editing: ShaderEditing,
  color: string,
  label: string,
  id = shaderColorId(editing, color),
): ColorPanelTarget {
  const { slot, shaders, layers, update, preview } = editing;
  const values = shaders.map((shader) => shaderColorSlotValue(shader, color) ?? "#000000");
  const parts = values.map(splitShaderHex);
  const first = parts[0] ?? { rgb: "#000000", alphaPercent: 100 };

  const change =
    (next: ColorPanelChange): ShaderChange =>
    (shader) => {
      const current = shaderColorSlotValue(shader, color);

      return current === undefined
        ? shader
        : withShaderColor(shader, color, pickedColor(current, next));
    };

  return {
    id,
    label,
    value: first.rgb,
    mixed: parts.some(({ rgb }) => rgb !== first.rgb),
    opacity: first.alphaPercent / 100,
    opacityMixed: parts.some(({ alphaPercent }) => alphaPercent !== first.alphaPercent),
    hexOnly: true,
    place: { others: slot.others, settings: null },
    onPreview: (next) => preview(change(next)),
    onCommit: (next, mergeKey) => update(change(next), mergeKey),
    capture: () =>
      new Map(
        shaders.flatMap((shader, index) => {
          const layer = layers[index];
          const part = parts[index];
          const token = shader.colorTokens?.[color];

          if (layer === undefined || part === undefined) return [];

          const saved: SavedPaint = {
            color: part.rgb,
            opacity: part.alphaPercent / 100,
            ...(token !== undefined && { fillToken: token }),
          };

          return [[layer, saved] as const];
        }),
      ),
    onRestore: (saved) =>
      update((shader, layer) => {
        const paint = saved.get(layer);

        return paint === undefined
          ? shader
          : withShaderColorToken(change(paint)(shader, layer), color, paint.fillToken ?? null);
      }),
  };
}

/** Another kind of shader has other colors, even where their names are the same. */
function shaderColorId({ slot, shaders }: ShaderEditing, color: string): string {
  return [slot.id, shaders[0]?.kind, color].join(":");
}

/** The color of a list that the picker was opened for. */
type FollowedColor = {
  /** Its name for the picker, which stays the same when the color moves. */
  readonly id: string;
  /** Where it is now. Undefined when it is gone. */
  readonly slot: string | undefined;
  /** The colors of each shader when the color was last found. */
  readonly seen: readonly (readonly ShaderColorRef[])[];
};

/** Where one shader has the followed color now. */
function followedSlot(
  shader: ShaderFill,
  slot: string,
  before: readonly ShaderColorRef[],
): string | undefined {
  const now = shaderColors(shader);
  const others = (colors: readonly ShaderColorRef[]) => colors.filter((item) => item.slot !== slot);

  // Only this color changed, for example by an undo.
  if (now.length === before.length && Equal.equals(others(now), others(before))) return slot;
  const color = before.find((item) => item.slot === slot);

  return color && changeShaderColor(shader, color, color.color)?.target.slot;
}

function follow(followed: FollowedColor, shaders: readonly ShaderFill[]): FollowedColor {
  const { slot, seen } = followed;

  if (slot === undefined) return followed;
  const now = shaders.map(shaderColors);

  if (Equal.equals(now, seen)) return followed;

  const slots = new Set(
    shaders.map((shader, index) => followedSlot(shader, slot, seen[index] ?? [])),
  );

  const [found] = slots;

  return { ...followed, slot: slots.size === 1 ? found : undefined, seen: now };
}

/**
 * Picker targets for the color list of the selected shaders.
 *
 * An open picker stays with its color when someone adds, removes or reorders the others, and
 * closes when its color is gone.
 */
export function useShaderColorTargets(
  editing: ShaderEditing,
): (color: string, label: string) => ColorPanelTarget {
  const [opened, setOpened] = useState<FollowedColor | null>(null);
  const followed = opened && follow(opened, editing.shaders);

  if (followed !== opened) setOpened(followed);

  return (color, label) => {
    const own = shaderColorId(editing, color);

    const id =
      followed !== null && followed.slot === color
        ? followed.id
        : followed?.id === own
          ? own + ":now"
          : own;

    return {
      ...shaderColorTarget(editing, color, label, id),
      onOpen: () => setOpened({ id, slot: color, seen: editing.shaders.map(shaderColors) }),
    };
  };
}
