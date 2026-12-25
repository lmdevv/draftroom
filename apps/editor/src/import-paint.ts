import { displayP3, type Layer } from "@draftroom/core";

// CSS declarations are already parsed. Normalize their colors with the browser’s CSS parser.
let colorContext: OffscreenCanvasRenderingContext2D | null = null;

// Canvas ignores invalid fillStyle assignments. Retry a matching color with a different
// starting value so an unsupported declaration inherits instead of hiding the text.
const firstProbe = "#010203";

const secondProbe = "#040506";

function byteHex(channel: number) {
  return Math.round(channel).toString(16).padStart(2, "0");
}

function parseHexColor(
  lower: string,
): { readonly color: string; readonly opacity: number } | undefined {
  if (/^#[0-9a-f]{6}$/.test(lower)) return { color: lower, opacity: 1 };

  if (/^#[0-9a-f]{3}$/.test(lower)) {
    const r = lower.charAt(1);
    const g = lower.charAt(2);
    const b = lower.charAt(3);

    return { color: "#" + r + r + g + g + b + b, opacity: 1 };
  }

  if (/^#[0-9a-f]{8}$/.test(lower)) {
    const alpha = Number.parseInt(lower.slice(7, 9), 16) / 255;

    return { color: lower.slice(0, 7), opacity: alpha };
  }

  if (/^#[0-9a-f]{4}$/.test(lower)) {
    const r = lower.charAt(1);
    const g = lower.charAt(2);
    const b = lower.charAt(3);
    const a = lower.charAt(4);

    return {
      color: "#" + r + r + g + g + b + b,
      opacity: Number.parseInt(a + a, 16) / 255,
    };
  }

  return undefined;
}

function parseRgbColor(
  lower: string,
): { readonly color: string; readonly opacity: number } | undefined {
  const comma =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(\d+(?:\.\d+)?|\.\d+)(%?))?\s*\)$/.exec(
      lower,
    );

  const spaced =
    comma ??
    /^rgba?\(\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s*\/\s*(\d+(?:\.\d+)?|\.\d+)(%?))?\s*\)$/.exec(
      lower,
    );

  if (!spaced) return undefined;

  const r = Number(spaced[1]);
  const g = Number(spaced[2]);
  const b = Number(spaced[3]);
  const rawAlpha = spaced[4] === undefined ? 1 : Number(spaced[4]);
  const opacity = spaced[5] === "%" ? rawAlpha / 100 : rawAlpha;

  if (r > 255 || g > 255 || b > 255 || !Number.isFinite(opacity) || opacity < 0 || opacity > 1)
    return undefined;

  return { color: "#" + byteHex(r) + byteHex(g) + byteHex(b), opacity };
}

/** Preserve the authored color space and channel values when normalizing translucent CSS paints. */
export function importColor(
  value: string,
): { readonly color: string; readonly opacity: number } | undefined {
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();

  if (lower === "" || lower === "currentcolor") return undefined;

  if (lower === "transparent") return { color: "#000000", opacity: 0 };

  if (lower.startsWith("#")) return parseHexColor(lower);

  const rgb = parseRgbColor(lower);

  if (rgb !== undefined) return rgb;

  // CSSOM can serialize very small channels in scientific notation. Avoid canvas gamut mapping.
  if (lower.startsWith("color(display-p3 ")) {
    const match =
      /^color\(display-p3 ([\d.e+-]+) ([\d.e+-]+) ([\d.e+-]+)(?: \/ ([\d.e+-]+))?\)$/.exec(lower);

    if (!match) return undefined;

    const r = Number(match[1]),
      g = Number(match[2]),
      b = Number(match[3]),
      opacity = Number(match[4] ?? 1);

    if (![r, g, b, opacity].every((component) => component >= 0 && component <= 1))
      return undefined;

    return { color: displayP3([r, g, b]), opacity };
  }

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
