import { formatCssColor, type Layer } from "@draftroom/core";

/** Preserve fractional opacity separately from the editable color. */
export function paintColor({
  color,
  opacity = 1,
}: {
  readonly color: string;
  readonly opacity?: number;
}): string {
  return formatCssColor(color, opacity);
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
