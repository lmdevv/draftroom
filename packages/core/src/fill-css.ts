import { Predicate } from "effect";
import { isShaderFill, type FillPaint, type ImageFill, type Layer } from "./model.ts";
import { gradientCss, isGradient, paintColor } from "./paint-css.ts";
import type { ShaderFill } from "./shaders.ts";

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
  const primary = {
    fill: layer.fill,
    fillEnabled: layer.fillEnabled ?? true,
    fillOpacity: layer.fillOpacity ?? 1,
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

/** Composite visible paints from front to back into one CSS background. */
export function stackSurface(
  rows: readonly FillPaint[],
  shader: ShaderSurface,
  size: SurfaceSize = defaultSurfaceSize,
  primary?: number,
  variable?: string,
) {
  const surfaces = rows.flatMap((row, index) =>
    row.fillEnabled
      ? [paintSurface(row, shader, size, index === primary ? variable : undefined)]
      : [],
  );

  if (surfaces.length === 0) return { backgroundImage: "none" } as const;

  return {
    backgroundImage: surfaces.map((item) => item.backgroundImage).join(", "),
    backgroundSize: surfaces.map((item) => item.backgroundSize).join(", "),
    backgroundOrigin: surfaces.map((item) => item.backgroundOrigin).join(", "),
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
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
