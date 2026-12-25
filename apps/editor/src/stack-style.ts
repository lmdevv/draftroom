import { FillPaint, ImageFill, isShaderFill, type Layer } from "@draftroom/core";
import { Option, Predicate, Schema } from "effect";
import type { CSSProperties } from "react";
import { orderedFills, primaryIndex } from "./fill-stack.ts";
import { gradientCss, isGradient } from "./gradients.ts";
import { imageStyle } from "./image-fill.ts";
import { shaderStyle } from "./shader-render.ts";
import { paintColor } from "./paint-css.ts";

type SurfaceSize = { readonly width: number; readonly height: number };

const defaultSurfaceSize: SurfaceSize = { width: 128, height: 128 };

/** Render a paint as an image so solid colors can also appear between other fills. */
export function paintSurface(
  { fill, fillOpacity }: FillPaint,
  variable?: string,
  size: SurfaceSize = defaultSurfaceSize,
  pixelRatio = 1,
  time?: number,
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

  if (isShaderFill(fill))
    return shaderStyle(fill, size.width, size.height, fillOpacity, pixelRatio, time);

  return imageStyle(fill, fillOpacity);
}

function composite(
  rows: readonly FillPaint[],
  primary?: number,
  variable?: string,
  size: SurfaceSize = defaultSurfaceSize,
  pixelRatio = 1,
  time?: number,
) {
  const surfaces = rows.flatMap((row, index) =>
    row.fillEnabled
      ? [paintSurface(row, index === primary ? variable : undefined, size, pixelRatio, time)]
      : [],
  );

  if (surfaces.length === 0) return { backgroundImage: "none" };

  return {
    backgroundImage: surfaces.map((item) => item.backgroundImage).join(", "),
    backgroundSize: surfaces.map((item) => item.backgroundSize).join(", "),
    backgroundOrigin: surfaces.map((item) => item.backgroundOrigin).join(", "),
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
  };
}

/** Keep paint ordering identical across canvas, raster, web and CSS token output. */
export function stackStyle(
  node: Layer,
  variable?: string,
  pixelRatio = 1,
  time?: number,
): CSSProperties {
  const surface = composite(
    orderedFills(node),
    primaryIndex(node),
    variable,
    { width: node.width, height: node.height },
    pixelRatio,
    time,
  );

  return node.kind === "Text"
    ? { ...surface, color: "transparent", backgroundClip: "text" }
    : surface;
}

/** An empty stack remains a normal single fill after the last extra row is removed. */
export function hasStack(node: Layer) {
  return (
    node.fillStack !== undefined &&
    (node.fillStack.above.length > 0 || node.fillStack.below.length > 0)
  );
}

const wirePaint = Schema.Struct({
  ...FillPaint.fields,
  fill: Schema.Union([
    FillPaint.fields.fill,
    Schema.Struct({ ...ImageFill.fields, src: Schema.Null }),
  ]),
});

const stack = Schema.fromJsonString(
  Schema.Struct({
    paints: Schema.Array(wirePaint),
    primary: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
);

/** HTML contains visible paints only. The associated raster bytes live in CSS. */
export function stackMetadata(node: Layer) {
  const paints: (typeof wirePaint.Type)[] = [];
  let primary = 0;

  for (const [index, row] of orderedFills(node).entries()) {
    if (!row.fillEnabled) continue;

    if (index === primaryIndex(node)) primary = paints.length;
    const { fill } = row;
    paints.push(
      !Predicate.isString(fill) && fill.kind === "image"
        ? { ...row, fill: { ...fill, src: null } }
        : row,
    );
  }

  return JSON.stringify({ paints, primary });
}

/** Accept metadata only when it reconstructs the exported inline background. */
export function importStack(element: HTMLElement) {
  const value = element.getAttribute("data-draftroom-fills");

  if (value === null) return undefined;
  const parsed = Schema.decodeOption(stack)(value);

  if (Option.isNone(parsed)) return undefined;

  const urls = element.style.backgroundImage.matchAll(
    /data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*/g,
  );

  const rows: FillPaint[] = [];

  for (const row of parsed.value.paints) {
    const { fill } = row;

    if (!row.fillEnabled) return undefined;

    if (!Predicate.isString(fill) && fill.kind === "image") {
      const src = urls.next().value?.[0];

      if (fill.src !== null || !Schema.is(ImageFill.fields.src)(src)) return undefined;
      rows.push({ ...row, fill: { ...fill, src } });
    } else if (isShaderFill(fill)) {
      const src = urls.next().value?.[0];

      if (src === undefined) return undefined;
      rows.push({ ...row, fill });
    } else rows.push({ ...row, fill });
  }

  const index = parsed.value.primary;
  const primary = rows[index];

  if (!primary) return undefined;
  const width = Number.parseFloat(element.style.width);
  const height = Number.parseFloat(element.style.height);

  const size =
    Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
      ? { width, height }
      : defaultSurfaceSize;

  const style = document.createElement("div").style;
  style.backgroundImage = composite(rows, undefined, undefined, size).backgroundImage;

  if (!style.backgroundImage || style.backgroundImage !== element.style.backgroundImage)
    return undefined;

  return { ...primary, fillStack: { above: rows.slice(0, index), below: rows.slice(index + 1) } };
}
