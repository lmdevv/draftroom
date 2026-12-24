import type { Layer } from "@draftroom/core";

/** Preserve fractional opacity separately from the editable sRGB color. */
export function paintColor({
  color,
  opacity = 1,
}: {
  readonly color: string;
  readonly opacity?: number;
}): string {
  if (opacity === 1) return color;
  const rgb = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));

  return "rgba(" + rgb.join(", ") + ", " + String(opacity) + ")";
}

/** CSS draws the first visible shadow in front of the rest. */
export function shadowCss(shadows: Layer["shadows"]): string | undefined {
  const layers = shadows
    ?.filter((shadow) => shadow.visible)
    .map((shadow) => {
      const lengths = [shadow.x, shadow.y, shadow.blur, shadow.spread].map(
        (value) => String(value) + "px",
      );

      return paintColor(shadow) + " " + lengths.join(" ") + (shadow.inset ? " inset" : "");
    });

  return layers === undefined || layers.length === 0 ? undefined : layers.join(", ");
}
