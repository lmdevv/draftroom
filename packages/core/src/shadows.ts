import type { ParsedCssColor } from "./color-input.ts";
import { formatFilterCss } from "./filters.ts";
import type { Layer } from "./model.ts";
import { splitTopLevel } from "./other-styles.ts";
import { paintColor, shadowCss } from "./paint-css.ts";

/** One entry of a layer's shadow stack. */
export type Shadow = NonNullable<Layer["shadows"]>[number];

/** A box shadow outlines the layer's box. A drop shadow follows its visible pixels. */
export type ShadowType = NonNullable<Layer["shadowType"]>;

type ShadowedLayer = Pick<Layer, "shadows" | "shadowType">;

/** Shadow added from the inspector. */
export const newShadow: Shadow = {
  x: 0,
  y: 2,
  blur: 3,
  spread: 0,
  inset: false,
  visible: true,
  color: "#000000",
  opacity: 0.2,
};

/** Visible outer shadows painted by a filter, front to back. */
export function dropShadows(layer: ShadowedLayer): readonly Shadow[] {
  return layer.shadowType === "drop"
    ? (layer.shadows ?? []).filter((shadow) => shadow.visible && !shadow.inset)
    : [];
}

/** CSS `box-shadow` for a layer. Drop shadows leave only the inner ones here. */
export function boxShadowCss(layer: ShadowedLayer): string | undefined {
  return shadowCss(
    layer.shadowType === "drop" ? layer.shadows?.filter((shadow) => shadow.inset) : layer.shadows,
  );
}

/** CSS `drop-shadow()` functions. The filter has no spread, so a saved spread does not paint. */
export function dropShadowCss(layer: ShadowedLayer): string | undefined {
  const functions = dropShadows(layer).map(
    (shadow) =>
      "drop-shadow(" +
      [paintColor(shadow), ...[shadow.x, shadow.y, shadow.blur].map((value) => `${value}px`)].join(
        " ",
      ) +
      ")",
  );

  return functions.length === 0 ? undefined : functions.join(" ");
}

/** The layer's whole `filter`. Shadows come first, so filters treat both shadow types alike. */
export function layerFilterCss(layer: ShadowedLayer & Pick<Layer, "filters">): string | undefined {
  const functions = [dropShadowCss(layer), formatFilterCss(layer.filters, "layer")].filter(
    (value) => value !== undefined,
  );

  return functions.length === 0 ? undefined : functions.join(" ");
}

const pixelLength = /^(?:([+-]?(?:\d+(?:\.\d+)?|\.\d+))px|[+-]?0(?:\.0+)?)$/i;

function parseShadow(
  css: string,
  parseColor: (value: string) => ParsedCssColor | undefined,
): Shadow | undefined {
  const lengths: number[] = [];
  let color: string | undefined;
  let inset = false;

  for (const token of splitTopLevel(css, " ") ?? []) {
    const length = pixelLength.exec(token);

    if (length !== null) lengths.push(Number(length[1] ?? 0));
    else if (token.toLowerCase() === "inset" && !inset) inset = true;
    else if (color === undefined) color = token;
    else return undefined;
  }

  const [x, y, blur = 0, spread = 0, ...rest] = lengths;
  const paint = parseColor(color ?? "currentcolor");

  if (x === undefined || y === undefined || blur < 0 || rest.length > 0 || paint === undefined)
    return undefined;

  return { ...paint, x, y, blur, spread, inset, visible: true };
}

/**
 * Read a CSS `box-shadow` list in pixels.
 *
 * @param parseColor - Reads each color. It receives `currentcolor` for a shadow without one.
 * @returns The shadows, or `undefined` when any part is invalid or uses another unit.
 */
export function parseShadowCss(
  css: string,
  parseColor: (value: string) => ParsedCssColor | undefined,
): readonly Shadow[] | undefined {
  const value = css.trim();

  if (/^(?:|none|initial)$/i.test(value)) return [];
  const shadows: Shadow[] = [];

  for (const part of splitTopLevel(value, ",") ?? [""]) {
    const shadow = parseShadow(part, parseColor);

    if (shadow === undefined) return undefined;
    shadows.push(shadow);
  }

  return shadows;
}

/** A CSS `filter` divided at its first function that is not a drop shadow. */
type SplitFilter = {
  /** Shadows in `box-shadow` list syntax. */
  readonly shadows: string;
  readonly rest: string;
};

/**
 * Separate the `drop-shadow()` functions that start a CSS `filter` from the functions after them.
 *
 * A shadow after another filter stays in `rest`, because it would paint in a different order here.
 */
export function splitDropShadows(css: string): SplitFilter {
  const functions = splitTopLevel(css.trim(), " ") ?? [css];
  const first = functions.findIndex((value) => !/^drop-shadow\(.*\)$/i.test(value));
  const count = first === -1 ? functions.length : first;

  return {
    shadows: functions
      .slice(0, count)
      .map((value) => value.slice("drop-shadow(".length, -1).trim())
      .join(", "),
    rest: functions.slice(count).join(" "),
  };
}
