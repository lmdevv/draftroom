import { Equal } from "effect";
import type { Color, ColorToken, ColorTokenId, Layer, LayerId, ThemeMode } from "@draftroom/core";
import { colorPreview } from "./color-preview.ts";

/** Color token binding actions offered inside the floating color picker for a target paint. */
export type ColorPanelTokenTarget = {
  readonly label: string;
  readonly binding: ColorTokenId | undefined;
  readonly mixed?: boolean;
  readonly tokens: readonly ColorToken[];
  readonly mode?: ThemeMode | undefined;
  readonly hexOnly?: boolean;
  readonly onSelect: (tokenId: ColorTokenId, resolvedColor: Color) => void;
  readonly onDetach: () => void;
  readonly onCreate: (id: ColorTokenId, name: string) => string | undefined;
};

/** What the picker changed. A part that was not edited is left out, so it is never written. */
export type ColorPanelChange = {
  readonly color?: Color;
  readonly opacity?: number;
};

/** The paint that a layer had when the picker opened, with the tokens it was linked to. */
export type SavedPaint = {
  /** Left out for a layer that had no color of its own. */
  readonly color?: Color;
  readonly opacity?: number;
  readonly fillToken?: ColorTokenId;
  readonly opacityToken?: NonNullable<Layer["tokenBindings"]>["fillOpacity"];
};

/** The paint of every edited layer when the picker opened. */
export type SavedPaints = ReadonlyMap<LayerId, SavedPaint>;

/**
 * Where a paint sits in a list whose items have no names.
 *
 * The picker stays with the item only while the rest of the list is the same and either the paint
 * or the item's other settings are too. After any other change the place can hold another item.
 */
type ColorPanelPlace = {
  readonly others: unknown;
  readonly settings: unknown;
};

/** What a color swatch gives to the one floating picker, so that it edits the present paint. */
export type ColorPanelTarget = {
  /** Names the paint within the present selection, for example "outline". */
  readonly id: string;
  readonly label: string;
  /** The color, or the first layer's color for layers with unlike colors. */
  readonly value: Color;
  readonly mixed?: boolean;
  /** Only for paints with an opacity from 0 to 1. The first layer's for unlike opacities. */
  readonly opacity?: number;
  readonly opacityMixed?: boolean;
  /** For settings that hold only a six-digit hex color. */
  readonly hexOnly?: boolean;
  readonly place?: ColorPanelPlace;
  /** What must stay visible beside the picker, for a swatch outside the side panels. */
  readonly avoid?: () => readonly Element[];
  readonly onPreview?: (next: ColorPanelChange) => void;
  /** Ends a preview that the canvas preview does not hold. */
  readonly onCancelPreview?: () => void;
  readonly onCommit: (next: ColorPanelChange, mergeKey?: string) => void;
  /** Called when the picker opens for this swatch. */
  readonly onOpen?: () => void;
  /** Remembers the paints for Previous. Without it, Previous commits the first color again. */
  readonly capture?: () => SavedPaints;
  readonly onRestore?: (saved: SavedPaints) => void;
  /** Undo and redo for paints with a history of their own. */
  readonly onStep?: (forward: boolean) => void;
  /** Optional color token link controls exposed inside the floating picker. */
  readonly token?: ColorPanelTokenTarget;
};

/** Drop everything that a drag shows but has not saved. */
export function cancelPreview(target: ColorPanelTarget | undefined): void {
  colorPreview.clear();
  target?.onCancelPreview?.();
}

/** Whether a swatch still edits the paint that it did before. */
export function samePlace(before: ColorPanelTarget, now: ColorPanelTarget): boolean {
  if (!Equal.equals(before.place?.others, now.place?.others)) return false;

  return (
    Equal.equals(before.place?.settings, now.place?.settings) ||
    (before.value === now.value && before.opacity === now.opacity)
  );
}
