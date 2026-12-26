import { hasStack, stackStyle } from "./stack-style.ts";
import { imageStyle } from "./image-fill.ts";
import { shaderStyle } from "./shader-render.ts";
import { borderStyle } from "./borders.ts";
import { otherStyleCssProperties } from "./other-styles.ts";
import { outlineCss } from "./outline.ts";
import type { CSSProperties } from "react";
import { Predicate } from "effect";
import {
  formatFilterCss,
  isShaderFill,
  layerTransformCss,
  visibleStroke,
  type Layer,
} from "@draftroom/core";
import { paintColor, shadowCss } from "./paint-css.ts";
import { gradientCss, isGradient } from "./gradients.ts";
import { radiusStyle } from "./corners.ts";
import { axis, flowAxis } from "./geometry.ts";
import { sizeStyle } from "./sizing.ts";

type LayerStyleOptions = {
  readonly liveShader?: boolean;
  readonly pixelRatio?: number;
  readonly time?: number;
  readonly canvas?: boolean;
};

/** Keep positioning, paint and layout consistent between the stage and standalone HTML. */
export function layerStyle(
  node: Layer,
  parent: Layer | undefined,
  options: LayerStyleOptions = {},
): CSSProperties {
  const free = flowAxis(parent, node) === undefined;

  const backdrop = formatFilterCss(node.filters, "backdrop");
  const extras = otherStyleCssProperties(node.otherStyles, options.canvas === true);

  const placement: CSSProperties = {
    ...extras,
    position: free ? "absolute" : "relative",
    ...sizeStyle(node, parent),
    zIndex: node.pins != null && axis(parent) !== undefined ? 1 : undefined,
    left: free ? node.x : undefined,
    top: free ? node.y : undefined,
    transform: layerTransformCss(node),
    opacity: node.opacity,
    filter: formatFilterCss(node.filters, "layer"),
    backdropFilter: backdrop,
    WebkitBackdropFilter: backdrop,
    mixBlendMode: node.blendMode,
    ...outlineCss(node.outline),
  };

  if (node.path) return placement;
  const glyphs = visibleStroke(node.textStroke);
  const text = node.kind === "Text";
  const stacked = hasStack(node);
  const fill = stacked || node.fillEnabled === false || node.group === true ? undefined : node.fill;

  const gradient =
    fill !== undefined && isGradient(fill) ? gradientCss(fill, node.fillOpacity) : undefined;

  const image =
    fill !== undefined && !Predicate.isString(fill) && fill.kind === "image" ? fill : undefined;

  const shader =
    fill !== undefined && isShaderFill(fill) && (text || options.liveShader !== true)
      ? fill
      : undefined;

  const solid = Predicate.isString(fill)
    ? paintColor({ color: fill, opacity: node.fillOpacity ?? 1 })
    : undefined;

  return {
    ...placement,
    boxShadow: shadowCss(node.shadows),
    ...borderStyle(node.border),
    color: text ? (solid ?? "transparent") : undefined,
    backgroundImage: gradient,
    ...(image && imageStyle(image, node.fillOpacity)),
    ...(shader &&
      shaderStyle(
        shader,
        node.width,
        node.height,
        node.fillOpacity ?? 1,
        options.pixelRatio,
        options.time,
      )),
    backgroundClip: text && (image || shader || gradient !== undefined) ? "text" : undefined,
    ...(stacked && stackStyle(node, undefined, options.pixelRatio, options.time)),
    paintOrder: glyphs === undefined ? undefined : "stroke",
    WebkitTextStrokeWidth: glyphs === undefined ? undefined : String(glyphs.width) + "px",
    WebkitTextStrokeColor: glyphs ? paintColor(glyphs) : undefined,
    borderRadius: node.kind === "Ellipse" ? "50%" : radiusStyle(node.radius),
    backgroundColor: text ? undefined : solid,
  };
}

/** Inner layout shared by live frames and exported containers. */
export function frameStyle(node: Layer): CSSProperties {
  const direction = axis(node);
  const layout = node.layout;
  const sides = layout?.paddingSides;

  const padding =
    layout && sides
      ? [layout.padding, sides.right, sides.bottom, sides.left]
          .map((value) => String(value) + "px")
          .join(" ")
      : layout?.padding;

  const overflow = node.overflow === "scroll" ? "auto" : (node.overflow ?? "hidden");

  if (layout?.direction === "grid") {
    const { grid } = layout;

    return {
      display: "grid",
      overflow,
      padding,
      gridTemplateColumns: grid.columns,
      gridTemplateRows: grid.rows,
      gridAutoFlow: grid.autoFlow,
      gridAutoColumns: grid.autoColumns,
      gridAutoRows: grid.autoRows,
      gap: String(grid.rowGap) + "px " + String(layout.gap) + "px",
      alignItems: layout.align,
      justifyContent: grid.packColumns ?? "stretch",
      alignContent: grid.packRows ?? "stretch",
    };
  }

  const wrap = direction !== undefined && layout?.wrap?.enabled === true ? layout.wrap : undefined;
  const gap = layout?.gap;

  const spacing =
    wrap && gap !== undefined
      ? (direction === "row" ? [wrap.gap, gap] : [gap, wrap.gap])
          .map((value) => String(value) + "px")
          .join(" ")
      : gap;

  return {
    overflow,
    display: direction === undefined ? undefined : "flex",
    flexDirection: direction,
    padding: direction === undefined ? undefined : padding,
    flexWrap: wrap ? "wrap" : undefined,
    alignContent: wrap?.align,
    gap: spacing,
    alignItems: node.layout?.align,
    justifyContent: node.layout?.justify,
  };
}
