import {
  parseCssColor,
  parseShadowCss,
  splitDropShadows,
  type Layer,
  type ParsedCssColor,
} from "@draftroom/core";

// CSS declarations are already parsed. Normalize their colors with the browser’s CSS parser.
let colorContext: OffscreenCanvasRenderingContext2D | null = null;

// Canvas ignores invalid fillStyle assignments. Retry a matching color with a different
// starting value so an unsupported declaration inherits instead of hiding the text.
const firstProbe = "#010203";

const secondProbe = "#040506";

/** Preserve the authored color space and channel values when normalizing translucent CSS paints. */
export function importColor(value: string): ParsedCssColor | undefined {
  const parsed = parseCssColor(value);

  if (parsed !== undefined) return parsed;
  const trimmed = value.trim();

  // Canvas would resolve currentcolor to black.
  if (trimmed === "" || trimmed.toLowerCase() === "currentcolor") return undefined;

  if (!("OffscreenCanvas" in globalThis)) return undefined;

  // CSSOM has already normalized channels. Read the alpha before canvas quantizes it.
  const rgba = /^rgba\((\d+, \d+, \d+), ([\d.]+)\)$/.exec(trimmed);
  const css = rgba ? "rgb(" + rgba[1] + ")" : trimmed;
  colorContext ??= new OffscreenCanvas(1, 1).getContext("2d");

  if (colorContext === null) return undefined;
  colorContext.fillStyle = firstProbe;
  colorContext.fillStyle = css;
  let normalized = colorContext.fillStyle;

  if (normalized === firstProbe) {
    colorContext.fillStyle = secondProbe;
    colorContext.fillStyle = css;
    normalized = colorContext.fillStyle;

    if (normalized === secondProbe) return undefined;
  }

  if (/^#[0-9a-f]{6}$/.test(normalized))
    return { color: normalized, opacity: rgba ? Number(rgba[2]) : 1 };
  colorContext.clearRect(0, 0, 1, 1);
  colorContext.fillRect(0, 0, 1, 1);
  const pixel = colorContext.getImageData(0, 0, 1, 1).data;

  return {
    color:
      "#" +
      Array.from(pixel.slice(0, 3), (channel) => channel.toString(16).padStart(2, "0")).join(""),
    opacity: (pixel[3] ?? 0) / 255,
  };
}

/** Leave opaque strokes compatible with documents saved before separate paint opacity. */
export function importStroke(
  width: number,
  { color, opacity }: { readonly color: string; readonly opacity: number },
) {
  return opacity === 1 ? { width, color } : { width, color, opacity };
}

/** Split a CSS list without splitting its rgb() and rgba() components. */
export function paintList(body: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < body.length; i++) {
    if (body[i] === "(") depth++;

    if (body[i] === ")") depth--;

    if (depth < 0 || depth > 1) return undefined;

    if (body[i] === "," && depth === 0) {
      parts.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }

  if (depth !== 0) return undefined;
  parts.push(body.slice(start).trim());

  return parts;
}

type ImportedShadows = Pick<Layer, "shadows" | "shadowType"> & {
  /** What remains of `filter` after its leading drop shadows. */
  readonly filter: string;
  /** Some shadow used another unit, or the element mixed both outer types. */
  readonly skipped: boolean;
};

/** Read pixel shadows from `box-shadow` and from the `drop-shadow()` functions that start `filter`. */
export function importShadows(
  style: { readonly boxShadow: string; readonly filter: string },
  current: ParsedCssColor,
): ImportedShadows {
  const color = (value: string) =>
    value.toLowerCase() === "currentcolor" ? current : importColor(value);

  const boxes = parseShadowCss(style.boxShadow, color);
  const { shadows, rest } = splitDropShadows(style.filter);
  const drops = parseShadowCss(shadows, color);
  const skipped = boxes === undefined || drops === undefined;
  const boxed = boxes ?? [];

  if (drops === undefined || drops.length === 0)
    return { filter: rest, skipped, ...(boxed.length > 0 && { shadows: boxed }) };

  // A layer has one type of outer shadow. Keep the box shadow and report the other one.
  if (boxed.some((shadow) => !shadow.inset)) return { filter: rest, skipped: true, shadows: boxed };

  return { filter: rest, skipped, shadows: [...drops, ...boxed], shadowType: "drop" };
}
