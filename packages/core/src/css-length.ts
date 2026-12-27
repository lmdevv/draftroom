import { isCssMath, parseCssMath } from "./css-math.ts";
import type { Layer } from "./model.ts";
import { automaticLineHeight, lineHeightFactor, typographyOf } from "./typography.ts";

/** What relative CSS units are measured against, in pixels. */
export type CssLengthContext = {
  readonly fontSize?: number | undefined;
  readonly rootFontSize?: number | undefined;
  readonly lineHeight?: number | undefined;
  readonly viewportWidth?: number | undefined;
  readonly viewportHeight?: number | undefined;
  /** What 100% is. Without it, a value with a percentage has no size in pixels. */
  readonly percentBasis?: number | undefined;
};

/** The size of text in a browser that nobody styled. */
const defaultFontSize = 16;

/** The window that `vw` and `vh` mean where there is none, such as on the MCP server. */
const defaultViewport = { width: 1440, height: 900 };

/** Read a CSS length in pixels. Any other unit gives undefined. */
export function pixels(value: string): number | undefined {
  if (!/^-?(?:\d+\.?\d*|\.\d+)px$/.test(value)) return undefined;
  const n = Number.parseFloat(value);

  return Number.isFinite(n) ? n : undefined;
}

/** True when a margin value is a literal CSS zero (`0` or `0px`). */
export function isZeroCssLength(value: string): boolean {
  return /^[+-]?0(?:\.0+)?(?:px)?$/i.test(value.trim());
}

/** Pixels without floating-point noise or a negative zero. */
export function tidyPixels(value: number): number {
  const rounded = Number(value.toFixed(4));

  return Object.is(rounded, -0) ? 0 : rounded;
}

const inch = 96;

/** Text on the canvas runs from left to right, so the inline axis is the horizontal one. */
function unitPixels(amount: number, unit: string, ctx: CssLengthContext): number | undefined {
  const root = ctx.rootFontSize ?? defaultFontSize;
  const font = ctx.fontSize ?? defaultFontSize;
  const width = ctx.viewportWidth ?? defaultViewport.width;
  const height = ctx.viewportHeight ?? defaultViewport.height;

  switch (unit) {
    case "px":
      return amount;
    case "%":
      return ctx.percentBasis === undefined ? undefined : (amount / 100) * ctx.percentBasis;
    case "rem":
      return amount * root;
    case "em":
    case "ic":
      return amount * font;
    case "ch":
    case "ex":
      return amount * font * 0.5;
    case "lh":
      return amount * (ctx.lineHeight ?? automaticLineHeight(font));
    case "rlh":
      return amount * automaticLineHeight(root);
    case "in":
      return amount * inch;
    case "cm":
      return (amount * inch) / 2.54;
    case "mm":
      return (amount * inch) / 25.4;
    case "q":
      return (amount * inch) / 101.6;
    case "pt":
      return (amount * inch) / 72;
    case "pc":
      return (amount * inch) / 6;
    case "vw":
    case "svw":
    case "dvw":
    case "lvw":
    case "vi":
    case "svi":
    case "dvi":
    case "lvi":
      return (amount / 100) * width;
    case "vh":
    case "svh":
    case "dvh":
    case "lvh":
    case "vb":
    case "svb":
    case "dvb":
    case "lvb":
      return (amount / 100) * height;
    case "vmin":
      return (amount / 100) * Math.min(width, height);
    case "vmax":
      return (amount / 100) * Math.max(width, height);
    default:
      return undefined;
  }
}

/** Resolve a CSS length or calculation to pixels, or undefined when it is not one. */
export function resolveCssPixels(value: string, ctx: CssLengthContext = {}): number | undefined {
  const text = value.trim();
  const direct = pixels(text);

  if (direct !== undefined) return direct;
  const inPixels = (amount: number, unit: string) => unitPixels(amount, unit, ctx);

  if (isCssMath(text)) {
    const result = parseCssMath(text, inPixels);

    return result?.kind === "length" ? tidyPixels(result.value) : undefined;
  }

  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))([a-z]+|%)?$/i.exec(text);

  if (match?.[1] === undefined) return undefined;
  const amount = Number.parseFloat(match[1]);

  if (match[2] === undefined) return amount === 0 ? 0 : undefined;
  const result = inPixels(amount, match[2].toLowerCase());

  return result === undefined ? undefined : tidyPixels(result);
}

/** Work out every calculation in the value that has no percentage in it. */
function withoutMath(value: string): string {
  let result = "";
  let rest = value;

  for (;;) {
    const at = rest.search(/\b(?:calc|min|max|clamp)\(/i);

    if (at < 0) return result + rest;
    let end = rest.indexOf("(", at) + 1;

    for (let open = 1; end < rest.length && open > 0; end += 1) {
      if (rest[end] === "(") open += 1;
      else if (rest[end] === ")") open -= 1;
    }

    const call = rest.slice(at, end);
    const size = resolveCssPixels(call);
    result += rest.slice(0, at) + (size === undefined ? call : String(size) + "px");
    rest = rest.slice(end);
  }
}

/**
 * Write the relative lengths in a CSS value as pixels. Everyone in a room then sees the same
 * drawing, whatever their window is, and so does every export. Percentages stay, because they
 * follow the parent.
 */
export function settleCssLengths(value: string, ctx: CssLengthContext): string {
  const settled = value.replace(
    /(?<![\w.#-])([+-]?(?:\d+(?:\.\d+)?|\.\d+))([a-z]+)(?![\w(-])/gi,
    (whole, amount: string, unit: string) => {
      if (unit.toLowerCase() === "px") return whole;
      const size = unitPixels(Number.parseFloat(amount), unit.toLowerCase(), ctx);

      return size === undefined ? whole : String(tidyPixels(size)) + "px";
    },
  );

  return settled === value ? value : withoutMath(settled);
}

/** What `em` and `lh` mean on a layer. Only text has a font of its own. */
export function layerLengthContext(layer: Layer): CssLengthContext {
  if (layer.kind !== "Text") return {};
  const { fontSize } = layer;

  return {
    fontSize,
    lineHeight: lineHeightFactor(typographyOf(layer).lineHeight, fontSize) * fontSize,
  };
}
