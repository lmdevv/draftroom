import { Predicate, Struct } from "effect";
import {
  blendModes,
  isShaderFill,
  type BlendMode,
  type ColorTokenId,
  type FillPaint,
  type ImageFill,
  type Layer,
} from "./model.ts";
import { gradientCss, isGradient, paintColor, type Gradient } from "./paint-css.ts";
import type { ShaderFill } from "./shaders.ts";
import { isFillEnabled } from "./svg-group.ts";

/** Pixel box a paint is rendered for. */
export type SurfaceSize = { readonly width: number; readonly height: number };

/** Background declarations of one paint, ready to be layered with others. */
export type PaintSurface = {
  readonly backgroundImage: string;
  readonly backgroundSize: string;
  readonly backgroundRepeat?: "no-repeat";
  readonly backgroundPosition?: "center";
  readonly backgroundOrigin: string;
};

/** Rasterizes a shader paint. Only a host with a renderer can produce the actual pixels. */
export type ShaderSurface = (fill: ShaderFill, size: SurfaceSize, opacity: number) => PaintSurface;

const defaultSurfaceSize: SurfaceSize = { width: 128, height: 128 };

/** A normalized SVG viewport clips only the raster and leaves children and borders opaque. */
function source(fill: ImageFill, opacity: number) {
  if (!fill.crop && opacity === 1) return fill.src;
  const box = fill.crop ?? { x: 0, y: 0, width: 1, height: 1 };

  const start =
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' +
    String(fill.width) +
    '" height="' +
    String(fill.height) +
    '" viewBox="0 0 1 1" preserveAspectRatio="none"><image x="' +
    String(box.x) +
    '" y="' +
    String(box.y) +
    '" width="' +
    String(box.width) +
    '" height="' +
    String(box.height) +
    '" preserveAspectRatio="none" opacity="' +
    String(opacity) +
    '" xlink:href="';

  return (
    "data:image/svg+xml," + encodeURIComponent(start) + fill.src + encodeURIComponent('"/></svg>')
  );
}

/** Share sizing and clipping across the editor, clipboard and downloadable artwork. */
export function imageStyle(fill: ImageFill, opacity = 1) {
  return {
    backgroundImage: 'url("' + source(fill, opacity) + '")',
    backgroundSize: fill.crop || fill.fit === "fill" ? "100% 100%" : fill.fit,
    backgroundRepeat: "no-repeat",
    backgroundPosition: "center",
    backgroundOrigin: "border-box",
  };
}

/** Position of the original paint, which may be bound to a document color. */
export function primaryIndex(layer: Layer) {
  return layer.fillStack?.above.length ?? 0;
}

/** CSS and the inspector both list the frontmost paint first. */
export function orderedFills(layer: Layer): FillPaint[] {
  const primary: FillPaint = {
    fill: layer.fill,
    fillEnabled: isFillEnabled(layer),
    fillOpacity: layer.fillOpacity ?? 1,
    ...(layer.fillBlendMode !== undefined && { fillBlendMode: layer.fillBlendMode }),
    ...(layer.fillToken !== undefined && { fillToken: layer.fillToken }),
  };

  return layer.fillStack
    ? [...layer.fillStack.above, primary, ...layer.fillStack.below]
    : [primary];
}

/** An empty stack remains a normal single fill after the last extra row is removed. */
export function hasStack(node: Layer) {
  return (
    node.fillStack !== undefined &&
    (node.fillStack.above.length > 0 || node.fillStack.below.length > 0)
  );
}

/** Render a paint as an image so solid colors can also appear between other fills. */
export function paintSurface(
  { fill, fillOpacity }: FillPaint,
  shader: ShaderSurface,
  size: SurfaceSize = defaultSurfaceSize,
  variable?: string,
) {
  if (Predicate.isString(fill)) {
    const ink = variable ?? paintColor({ color: fill, opacity: fillOpacity });

    return {
      backgroundImage: "linear-gradient(" + ink + ", " + ink + ")",
      backgroundSize: "auto",
      backgroundOrigin: "border-box",
    };
  }

  if (isGradient(fill))
    return {
      backgroundImage: gradientCss(fill, fillOpacity),
      backgroundSize: "auto",
      backgroundOrigin: "padding-box",
    };

  if (isShaderFill(fill)) return shader(fill, size, fillOpacity);

  return imageStyle(fill, fillOpacity);
}

/**
 * CSS has Plus Lighter only for whole layers. A browser refuses a `background-blend-mode` list that
 * names it, and the other paints would lose their modes too.
 */
function cssFillMode(mode: BlendMode = "normal"): BlendMode {
  return mode === "plus-lighter" ? "normal" : mode;
}

/** The backmost visible paint has nothing to blend with. Returns -1 when every paint is hidden. */
export function lowestVisibleFill(rows: readonly FillPaint[]): number {
  return rows.findLastIndex((row) => row.fillEnabled);
}

/** Put a paint behind all others. The paint that was at the back keeps showing unblended. */
export function addBackdropFill(layer: Layer, backdrop: ImageFill): Layer {
  const primary = primaryIndex(layer);
  const rows = orderedFills(layer);
  const bottom = lowestVisibleFill(rows);

  const cleared = rows.map((row, index) =>
    index === bottom ? Struct.omit(row, ["fillBlendMode"]) : row,
  );

  return {
    ...(primary === bottom ? Struct.omit(layer, ["fillBlendMode"]) : layer),
    fillStack: {
      above: cleared.slice(0, primary),
      below: [...cleared.slice(primary + 1), { fill: backdrop, fillEnabled: true, fillOpacity: 1 }],
    },
  };
}

/** The `background-blend-mode` of visible paints from front to back, or undefined when all are normal. */
export function fillBlendCss(rows: readonly FillPaint[]): string | undefined {
  const shown = rows.filter((row) => row.fillEnabled);

  const modes = shown.map((row, index) =>
    index === shown.length - 1 ? "normal" : cssFillMode(row.fillBlendMode),
  );

  return modes.some((mode) => mode !== "normal") ? modes.join(", ") : undefined;
}

/** Composite visible paints from front to back into one CSS background. */
export function stackSurface(
  rows: readonly FillPaint[],
  shader: ShaderSurface,
  size: SurfaceSize = defaultSurfaceSize,
  primary?: number,
  variable?: string,
) {
  const entries = rows.flatMap((row, index) =>
    row.fillEnabled
      ? [
          {
            row,
            surface: paintSurface(row, shader, size, index === primary ? variable : undefined),
          },
        ]
      : [],
  );

  if (entries.length === 0) return { backgroundImage: "none" } as const;

  const blend = fillBlendCss(rows);

  return {
    backgroundImage: entries.map((item) => item.surface.backgroundImage).join(", "),
    backgroundSize: entries.map((item) => item.surface.backgroundSize).join(", "),
    backgroundOrigin: entries.map((item) => item.surface.backgroundOrigin).join(", "),
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
    ...(blend !== undefined && { backgroundBlendMode: blend }),
  };
}

/** Modes that work between the paints of one layer. */
export const fillBlendModes: readonly BlendMode[] = blendModes.filter(
  (mode) => mode !== "plus-lighter",
);

const blendModeSet: ReadonlyMap<string, BlendMode> = new Map(
  fillBlendModes.map((mode) => [mode, mode]),
);

/** Parse a comma-separated CSS `background-blend-mode` list into validated blend modes. */
export function parseBackgroundBlendMode(raw: string): readonly BlendMode[] | undefined {
  const trimmed = raw.trim();

  if (trimmed === "") return undefined;
  const result: BlendMode[] = [];

  for (const part of trimmed.split(",")) {
    const mode = blendModeSet.get(part.trim().toLowerCase());

    if (mode === undefined) return undefined;
    result.push(mode);
  }

  return result.length > 0 ? result : undefined;
}

/** Recognize a constant-color `linear-gradient(C, C)` used to layer solid colors in CSS backgrounds. */
export function solidFromGradient(
  gradient: Gradient,
):
  | { readonly color: string; readonly opacity: number; readonly colorToken?: ColorTokenId }
  | undefined {
  if (gradient.kind !== "linear" || gradient.angle !== 180 || gradient.mix !== undefined)
    return undefined;

  if (gradient.stops.length !== 2) return undefined;
  const [first, second] = gradient.stops;

  if (
    first === undefined ||
    second === undefined ||
    first.position !== 0 ||
    second.position !== 100 ||
    first.hint !== undefined ||
    second.hint !== undefined ||
    first.color.toLowerCase() !== second.color.toLowerCase() ||
    first.colorToken !== second.colorToken ||
    first.opacity !== second.opacity
  )
    return undefined;

  return {
    color: first.color,
    opacity: first.opacity,
    ...(first.colorToken !== undefined && { colorToken: first.colorToken }),
  };
}

/** Keep paint ordering identical across canvas, raster, web and CSS token output. */
export function stackStyle(node: Layer, shader: ShaderSurface, variable?: string) {
  const surface = stackSurface(
    orderedFills(node),
    shader,
    { width: node.width, height: node.height },
    primaryIndex(node),
    variable,
  );

  return node.kind === "Text"
    ? { ...surface, color: "transparent", backgroundClip: "text" as const }
    : surface;
}
