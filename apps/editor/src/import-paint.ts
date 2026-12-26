import { parseCssColor, type ImportedColor, type Layer } from "@draftroom/core";

// CSS declarations are already parsed. Normalize their colors with the browser’s CSS parser.
let colorContext: OffscreenCanvasRenderingContext2D | null = null;

// Canvas ignores invalid fillStyle assignments. Retry a matching color with a different
// starting value so an unsupported declaration inherits instead of hiding the text.
const firstProbe = "#010203";

const secondProbe = "#040506";

/** Preserve the authored color space and channel values when normalizing translucent CSS paints. */
export function importColor(value: string): ImportedColor | undefined {
  const parsed = parseCssColor(value);

  if (parsed !== undefined) return parsed;

  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();

  // Canvas would resolve the first to black and map the second into the sRGB gamut.
  if (lower === "currentcolor" || lower.startsWith("color(display-p3 ")) return undefined;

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

/** Accept complete, normalized pixel stacks only. Unsupported units must trigger an omission. */
export function importShadows(
  value: string,
  current: { readonly color: string; readonly opacity: number },
): Layer["shadows"] {
  if (["", "none", "initial"].includes(value)) return [];
  const parts = paintList(value);

  if (!parts) return undefined;
  const shadows: NonNullable<Layer["shadows"]>[number][] = [];

  for (const part of parts) {
    const match =
      /^(?:([a-z]+|(?:rgba?|color)\([^)]+\)) )?(-?[\d.]+)px (-?[\d.]+)px(?: ([\d.]+)px(?: (-?[\d.]+)px)?)?( inset)?$/i.exec(
        part,
      );

    if (!match) return undefined;
    const [, name, x, y, blur, spread, inset] = match;

    const paint = name === undefined || name === "currentcolor" ? current : importColor(name);

    if (!paint) return undefined;
    shadows.push({
      ...paint,
      x: Number(x),
      y: Number(y),
      blur: Number(blur ?? 0),
      spread: Number(spread ?? 0),
      inset: inset !== undefined,
      visible: true,
    });
  }

  return shadows;
}
