import { Predicate, Struct } from "effect";
import { borderInsets, borderStyle, paintedBorder } from "./borders.ts";
import { radiusStyle } from "./corners.ts";
import { hasStack, imageStyle, stackStyle, type ShaderSurface } from "./fill-css.ts";
import { formatFilterCss } from "./filters.ts";
import { boxShadowCss, layerFilterCss } from "./shadows.ts";
import { textWrapCss, verticalAlignCss } from "./text-layout.ts";
import { cssDeclarations } from "./css-declarations.ts";
import { isShaderFill, type Layer } from "./model.ts";
import {
  hasFlexItemSizing,
  mergeLayerTransformCss,
  parseItemPlacementStyles,
  type ItemPlacementStyles,
} from "./item-styles.ts";
import { otherStyleCssProperties } from "./other-style-css.ts";
import { activeOtherStyles } from "./other-styles.ts";
import { outlineCss } from "./outline.ts";
import { gradientCss, isGradient, paintColor } from "./paint-css.ts";
import { edgeVisible, visibleStroke } from "./paints.ts";
import { formatPercent, formatSignedPercent, parentContentBox } from "./resize.ts";
import { stretchShares } from "./stretch.ts";
import type { ShaderFill } from "./shaders.ts";
import { typeCss } from "./type-style.ts";
import { typographyOf, type Typography } from "./typography.ts";

/** Returns the flow axis for direct children, or undefined for free positioning. */
export function axis(frame: Layer | undefined): "row" | "column" | undefined {
  const layout = frame?.layout;

  if (layout?.direction === "grid")
    return layout.grid.autoFlow.startsWith("column") ? "column" : "row";
  const direction = layout?.direction;

  return direction === "free" ? undefined : direction;
}

/** Pinned children use parent coordinates even in a flow container. */
export function flowAxis(parent: Layer | undefined, child: Layer): "row" | "column" | undefined {
  return child.pins == null ? axis(parent) : undefined;
}

/** Whether a stack has no visible child in its flow. */
export function isHollow(layer: Layer, children: readonly Layer[] | undefined) {
  return (
    axis(layer) !== undefined &&
    (children ?? []).every((child) => child.hidden || child.pins != null)
  );
}

function relativeDimensionCss(percent: number, roundRelative: boolean): string {
  const formatted = formatPercent(percent);

  return roundRelative && percent !== 100 ? "round(" + formatted + ", 1px)" : formatted;
}

function scalePinCss(percent: number, roundRelative: boolean): string {
  const formatted = formatSignedPercent(percent);

  return roundRelative ? "round(" + formatted + ", 0.5px)" : formatted;
}

/** Flex growth is meaningful only along the parent's main axis. */
function sizeStyle(
  layer: Layer,
  parent: Layer | undefined,
  hollow: boolean,
  roundRelative: boolean,
  item: ItemPlacementStyles,
) {
  const flow = flowAxis(parent, layer);
  const intrinsic = layer.kind === "Text" || (axis(layer) !== undefined && !hollow);
  const width = layer.widthSizing;
  const height = layer.heightSizing;
  const fillX = parent !== undefined && width?.mode === "fill";
  const fillY = parent !== undefined && height?.mode === "fill";
  const relX = parent !== undefined && width?.mode === "relative" ? width.percent : undefined;
  const relY = parent !== undefined && height?.mode === "relative" ? height.percent : undefined;
  const grid = flow !== undefined && parent?.layout?.direction === "grid";
  const grow = flow === "row" ? fillX : flow === "column" && fillY;
  const stretch = flow === "row" ? fillY : flow === "column" && fillX;
  const fillSize = flow === undefined ? "100%" : "auto";
  const flexManaged = !grid && hasFlexItemSizing(item);

  const hasAspect = item.aspectRatio !== undefined && item.aspectRatio.toLowerCase() !== "auto";

  // A shrinking item stops at its content, as in CSS. Everything else may go down to one pixel.
  const content =
    flexManaged &&
    item.flexShrink !== 0 &&
    (layer.kind === "Text" || (axis(layer) !== undefined && layer.overflow === "visible"));

  const autoWidth = hasAspect && width?.mode === "hug" && height?.mode !== "hug";
  const autoHeight = hasAspect && height?.mode === "hug" && width?.mode !== "hug";

  return {
    flex: grid
      ? undefined
      : flexManaged
        ? `${String(item.flexGrow ?? (grow ? 1 : 0))} ${String(item.flexShrink ?? 1)} ${item.flexBasis ?? "auto"}`
        : grow
          ? "1 1 0px"
          : "none",
    gridColumn: grid ? layer.gridCell?.column : undefined,
    gridRow: grid ? layer.gridCell?.row : undefined,
    justifySelf: grid && fillX ? "stretch" : item.justifySelf,
    alignSelf: (grid ? fillY : stretch) ? "stretch" : item.alignSelf,
    width: fillX
      ? fillSize
      : relX !== undefined
        ? relativeDimensionCss(relX, roundRelative)
        : intrinsic && width?.mode === "hug"
          ? "max-content"
          : autoWidth
            ? "auto"
            : layer.width,
    height: fillY
      ? fillSize
      : relY !== undefined
        ? relativeDimensionCss(relY, roundRelative)
        : intrinsic && height?.mode === "hug"
          ? "max-content"
          : autoHeight
            ? "auto"
            : layer.height,
    minWidth: width?.min ?? item.minWidth ?? (content && flow === "row" ? "auto" : 1),
    minHeight: height?.min ?? item.minHeight ?? (content && flow === "column" ? "auto" : 1),
    maxWidth: width?.max ?? item.maxWidth,
    maxHeight: height?.max ?? item.maxHeight,
  };
}

/** The editor mounts a shader in the area inside the border, so its picture fills that area too. */
function shaderPaint(node: Layer, fill: ShaderFill, shader: ShaderSurface) {
  const { top, right, bottom, left } = borderInsets(node.border);
  const opacity = node.fillOpacity ?? 1;

  if (node.kind === "Text" || Math.max(top, right, bottom, left) === 0)
    return shader(fill, { width: node.width, height: node.height }, opacity);

  const area = {
    width: Math.max(1, node.width - left - right),
    height: Math.max(1, node.height - top - bottom),
  };

  return {
    ...shader(fill, area, opacity),
    backgroundOrigin: "padding-box",
    backgroundClip: "padding-box" as const,
  };
}

type LayerStyleOptions = {
  /** Leave out a shader fill that a mounted component paints by itself. */
  readonly liveShader?: boolean;
  /** Nothing flows in this stack, so a fitted side keeps its last size instead of closing up. */
  readonly hollow?: boolean;
  /** Withhold extra CSS that would interfere with editing on the live canvas. */
  readonly canvas?: boolean;
  /** Round relative percentage dimensions to whole pixels, matching the live canvas. */
  readonly roundRelative?: boolean;
};

/** Keep positioning, paint and layout consistent between the stage and standalone HTML. */
export function layerStyle(
  node: Layer,
  parent: Layer | undefined,
  shader: ShaderSurface,
  options: LayerStyleOptions = {},
) {
  const free = flowAxis(parent, node) === undefined;

  const backdrop = formatFilterCss(node.filters, "backdrop");
  const roundRelative = options.canvas === true || options.roundRelative === true;
  const inner = free && parent !== undefined ? parentContentBox(parent, false) : undefined;

  const scaleX =
    inner !== undefined && node.pins?.horizontal === "scale"
      ? stretchShares(node, "horizontal", inner.width)
      : undefined;

  const scaleY =
    inner !== undefined && node.pins?.vertical === "scale"
      ? stretchShares(node, "vertical", inner.height)
      : undefined;

  const active = activeOtherStyles(node.otherStyles, node.otherStylesDisabled);
  const item = parseItemPlacementStyles(active);
  const sized = sizeStyle(node, parent, options.hollow === true, roundRelative, item);

  const otherCss = Struct.omit(otherStyleCssProperties(active, options.canvas === true), [
    "flexGrow",
    "flexShrink",
    "flexBasis",
  ]);

  const placement = {
    ...otherCss,
    position: free ? ("absolute" as const) : ("relative" as const),
    ...sized,
    width: scaleX !== undefined ? undefined : sized.width,
    height: scaleY !== undefined ? undefined : sized.height,
    zIndex: item.zIndex ?? (node.pins != null && axis(parent) !== undefined ? 1 : undefined),
    left:
      scaleX !== undefined ? scalePinCss(scaleX.start, roundRelative) : free ? node.x : undefined,
    right: scaleX !== undefined ? scalePinCss(scaleX.end, roundRelative) : undefined,
    top:
      scaleY !== undefined ? scalePinCss(scaleY.start, roundRelative) : free ? node.y : undefined,
    bottom: scaleY !== undefined ? scalePinCss(scaleY.end, roundRelative) : undefined,
    transform: mergeLayerTransformCss(node, item.transform),
    opacity: node.opacity,
    filter: layerFilterCss(node),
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

  const raster =
    fill !== undefined && isShaderFill(fill) && (text || options.liveShader !== true)
      ? shaderPaint(node, fill, shader)
      : undefined;

  const solid = Predicate.isString(fill)
    ? paintColor({ color: fill, opacity: node.fillOpacity ?? 1 })
    : undefined;

  return {
    ...placement,
    alignContent: text ? verticalAlignCss(node) : undefined,
    boxShadow: boxShadowCss(node),
    ...borderStyle(node.border),
    color: text ? (solid ?? "transparent") : undefined,
    backgroundImage: gradient,
    ...(image && imageStyle(image, node.fillOpacity)),
    backgroundClip:
      text && (image || raster || gradient !== undefined) ? ("text" as const) : undefined,
    ...raster,
    ...(stacked && stackStyle(node, shader)),
    paintOrder: glyphs === undefined || glyphs.order === "above" ? undefined : "stroke",
    WebkitTextStrokeWidth: glyphs === undefined ? undefined : String(glyphs.width) + "px",
    WebkitTextStrokeColor: glyphs ? paintColor(glyphs) : undefined,
    borderRadius: node.kind === "Ellipse" ? "50%" : radiusStyle(node.radius),
    backgroundColor: text ? undefined : solid,
  };
}

/** Inner layout shared by live frames and exported containers. */
export function frameStyle(node: Layer) {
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
    } as const;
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
  } as const;
}

/** Parts of a layer's saved CSS that depend on what the host can load or rasterize. */
export type StyleHost = {
  readonly shader: ShaderSurface;
  readonly fontFamily: (family: Typography["family"]) => string;
};

/**
 * List the CSS declarations that `find_nodes` searches, by kebab-case property name.
 *
 * Centered and outside borders paint on an overlay, so the search reports the painted border
 * instead of the transparent space reserved on the layer.
 */
export function savedStyles(
  node: Layer,
  parent: Layer | undefined,
  children: readonly Layer[] | undefined,
  host: StyleHost,
): ReadonlyMap<string, string> {
  const hollow = isHollow(node, children);
  const styles = new Map(cssDeclarations(layerStyle(node, parent, host.shader, { hollow })));

  const add = (declarations: Iterable<readonly [string, string]>) => {
    for (const [name, value] of declarations) styles.set(name, value);
  };

  if (node.kind === "Text") {
    add(cssDeclarations({ fontSize: node.fontSize }));
    const type = typographyOf(node);
    add(cssDeclarations(typeCss(type, host.fontFamily)));
    add(cssDeclarations(textWrapCss(node, type)));
  }

  if (node.kind === "Frame") add(cssDeclarations(frameStyle(node)));

  const border = visibleStroke(node.border);

  if (border === undefined) return styles;

  if (border.placement === "center" || border.placement === "outside") {
    styles.delete("border-width");
    styles.delete("border-style");
    add(cssDeclarations(paintedBorder(border)));
  }

  if (!border.sides) {
    styles.set("border-color", paintColor(border));

    return styles;
  }

  if (edgeVisible(border)) {
    styles.set("border-color", paintColor(border));
    styles.set("border-top-color", paintColor(border));
  }

  for (const [side, edge] of Object.entries(border.sides)) {
    if (edgeVisible(edge)) styles.set("border-" + side + "-color", paintColor(edge));
  }

  return styles;
}
