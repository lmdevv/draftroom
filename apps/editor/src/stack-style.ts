import { FillPaint, ImageFill, type Layer } from "@draftroom/core";
import { Option, Predicate, Schema } from "effect";
import type { CSSProperties } from "react";
import { orderedFills, primaryIndex } from "./fill-stack.ts";
import { gradientCss, isGradient } from "./gradients.ts";
import { imageStyle } from "./image-fill.ts";
import { paintColor } from "./paint-css.ts";

/** Render a paint as an image so solid colors can also appear between other fills. */
export function paintSurface({ fill, fillOpacity }: FillPaint, variable?: string) {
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

  return imageStyle(fill, fillOpacity);
}

function composite(rows: readonly FillPaint[], primary?: number, variable?: string) {
  const surfaces = rows.flatMap((row, index) =>
    row.fillEnabled ? [paintSurface(row, index === primary ? variable : undefined)] : [],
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
export function stackStyle(node: Layer, variable?: string): CSSProperties {
  const surface = composite(orderedFills(node), primaryIndex(node), variable);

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
    /data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*/g,
  );

  const rows: FillPaint[] = [];

  for (const row of parsed.value.paints) {
    const { fill } = row;

    if (!row.fillEnabled) return undefined;

    if (!Predicate.isString(fill) && fill.kind === "image") {
      const src = urls.next().value?.[0];

      if (fill.src !== null || !Schema.is(ImageFill.fields.src)(src)) return undefined;
      rows.push({ ...row, fill: { ...fill, src } });
    } else rows.push({ ...row, fill });
  }

  const index = parsed.value.primary;
  const primary = rows[index];

  if (!primary) return undefined;
  const style = document.createElement("div").style;
  style.backgroundImage = composite(rows).backgroundImage;

  if (!style.backgroundImage || style.backgroundImage !== element.style.backgroundImage)
    return undefined;

  return { ...primary, fillStack: { above: rows.slice(0, index), below: rows.slice(index + 1) } };
}
