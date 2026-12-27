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

/** A radial gradient with explicit width and height radii. */
export type SizedRadialGradient = Extract<
  Gradient,
  { readonly kind: "radial"; readonly radius: unknown }
>;

/** Narrow a layer paint before reading gradient geometry or stops. */
export function isGradient(fill: Layer["fill"]): fill is Gradient {
  return (
    !Predicate.isString(fill) &&
    (fill.kind === "linear" || fill.kind === "radial" || fill.kind === "conic")
  );
}

/** Narrow a radial gradient to one with explicit `{ x, y }` percent radii. */
export function isSizedRadial(gradient: Gradient): gradient is SizedRadialGradient {
  return gradient.kind === "radial" && "radius" in gradient;
}

const HINT_EPSILON = 1e-6;

function geometry(gradient: Gradient) {
  const mix = gradient.mix === undefined ? "" : " in " + gradient.mix;

  if (gradient.kind === "linear") return String(gradient.angle) + "deg" + mix;
  const center = " at " + String(gradient.x) + "% " + String(gradient.y) + "%";

  if (gradient.kind === "conic") return "from " + String(gradient.angle) + "deg" + center + mix;

  const size = isSizedRadial(gradient)
    ? String(gradient.radius.x) + "% " + String(gradient.radius.y) + "%"
    : gradient.contour;

  return size + center + mix;
}

/** Use the same CSS for the stage, gradient controls and standalone output. */
export function gradientCss(gradient: Gradient, opacity = 1): string {
  const items: string[] = [geometry(gradient)];

  for (let index = 0; index < gradient.stops.length; index++) {
    const stop = gradient.stops[index];

    if (stop === undefined) continue;
    items.push(
      paintColor({ color: stop.color, opacity: stop.opacity * opacity }) +
        " " +
        String(stop.position) +
        "%",
    );
    const next = gradient.stops[index + 1];

    if (stop.hint !== undefined && next !== undefined) {
      const middle = (stop.position + next.position) / 2;

      if (Math.abs(stop.hint - middle) > HINT_EPSILON) items.push(String(stop.hint) + "%");
    }
  }

  return gradient.kind + "-gradient(" + items.join(", ") + ")";
}
