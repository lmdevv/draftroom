import { Predicate } from "effect";
import { formatCssColor } from "./color.ts";
import type { ImageFill, Layer } from "./model.ts";
import type { ShaderFill } from "./shaders.ts";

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

/** Only stop-based paints can be edited with the gradient handles. */
export type Gradient = Exclude<Layer["fill"], string | ImageFill | ShaderFill>;

/** Narrow a layer paint before reading gradient geometry or stops. */
export function isGradient(fill: Layer["fill"]): fill is Gradient {
  return (
    !Predicate.isString(fill) &&
    (fill.kind === "linear" || fill.kind === "radial" || fill.kind === "conic")
  );
}

function geometry(gradient: Gradient) {
  if (gradient.kind === "linear") return String(gradient.angle) + "deg";
  const center = " at " + String(gradient.x) + "% " + String(gradient.y) + "%";

  return gradient.kind === "radial"
    ? gradient.contour + center
    : "from " + String(gradient.angle) + "deg" + center;
}

/** Use the same CSS for the stage, gradient controls and standalone output. */
export function gradientCss(gradient: Gradient, opacity = 1): string {
  const stops = gradient.stops.map(
    (stop) =>
      paintColor({ color: stop.color, opacity: stop.opacity * opacity }) +
      " " +
      String(stop.position) +
      "%",
  );

  return gradient.kind + "-gradient(" + [geometry(gradient), ...stops].join(", ") + ")";
}
