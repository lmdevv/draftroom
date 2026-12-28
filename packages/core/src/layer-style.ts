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
  itemOrder,
  layerItemStyles,
  mergeLayerTransformCss,
  parseAspectRatioValue,
  parseItemPlacementStyles,
  ratioSides,
  type ItemPlacementStyles,
} from "./item-styles.ts";
import { otherStyleCssProperties } from "./other-style-css.ts";
import { activeOtherStyles } from "./other-styles.ts";
import { freePlacement } from "./css-translate.ts";
import { outlineCss } from "./outline.ts";
import {
  cssGap,
  overlapMargins,
  overlapPadding,
  relativeLength,
  savedSpacing,
  type ReadGap,
} from "./stack-gap.ts";
import { gradientCss, isGradient, paintColor } from "./paint-css.ts";
import { edgeVisible, visibleStroke } from "./paints.ts";
import { formatSignedPercent, parentContentBox } from "./resize.ts";
import { stretchShares } from "./stretch.ts";
import type { ShaderFill } from "./shaders.ts";
import { isFillEnabled } from "./svg-group.ts";
import { typeCss } from "./type-style.ts";
import { typographyOf, type Typography } from "./typography.ts";

/** The `z-index` of a layer. An absolute layer in a flow lies above its siblings by default. */
export function stackLevel(layer: Layer, parent: Layer | undefined): number | "auto" | undefined {
  const { zIndex } = layerItemStyles(layer);

  return zIndex ?? (layer.pins != null && axis(parent) !== undefined ? 1 : undefined);
}

/** Children from back to front, as the canvas paints them. Every layer there stacks by itself. */
export function paintOrder(parent: Layer, children: readonly Layer[]): readonly Layer[] {
  const level = (layer: Layer) => {
    const value = stackLevel(layer, parent);

    return value === undefined || value === "auto" ? 0 : value;
  };

  // CSS `order` counts only in the flow.
  const order = (layer: Layer) => (flowAxis(parent, layer) === undefined ? 0 : itemOrder(layer));

  return children.toSorted((a, b) => level(a) - level(b) || order(a) - order(b));
}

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

function relativeDimensionCss(
  parent: Layer | undefined,
  side: "width" | "height",
  percent: number,
  roundRelative: boolean,
): string {
  const size = relativeLength(parent, side, percent);

  return roundRelative && percent !== 100 ? "round(" + size + ", 1px)" : size;
}

function scalePinCss(percent: number, roundRelative: boolean): string {
  const formatted = formatSignedPercent(percent);

  return roundRelative ? "round(" + formatted + ", 0.5px)" : formatted;
}

/** Border and padding of a stack. CSS never makes a box smaller than these. */
function edgeSpace(layer: Layer): Pick<Layer, "width" | "height"> {
  const { layout } = layer;

  if (layout === undefined || axis(layer) === undefined) return { width: 0, height: 0 };
  const border = borderInsets(layer.border);
  const { right, bottom, left } = layout.paddingSides ?? {};
  const top = layout.padding;

  return {
    width: border.left + border.right + (left ?? top) + (right ?? top),
    height: border.top + border.bottom + top + (bottom ?? top),
  };
}

const cssLength = /^(?:[-+.\d]|(?:calc|min|max|clamp)\()/i;

const atLeast = (value: string | undefined, space: number) =>
  value === undefined || space === 0 || !cssLength.test(value)
    ? value
    : `max(${value}, ${String(space)}px)`;

/**
 * Placement styles for the outer box of a stack whose padding is on a box of its own inside.
 * There the padding no longer keeps limits and `flex-basis` from making the layer too small.
 */
export function paddedItemStyles(
  layer: Layer,
  parent: Layer | undefined,
  item: ItemPlacementStyles,
): ItemPlacementStyles {
  const { width, height } = edgeSpace(layer);

  if (width === 0 && height === 0) return item;

  return {
    ...item,
    flexBasis: atLeast(item.flexBasis, flowAxis(parent, layer) === "column" ? height : width),
    minWidth: atLeast(item.minWidth, width),
    maxWidth: atLeast(item.maxWidth, width),
    minHeight: atLeast(item.minHeight, height),
    maxHeight: atLeast(item.maxHeight, height),
  };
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

  // A pinned layer measures the padding box, which stays as it is.
  const measured = flow === undefined ? undefined : parent;
  const { width: autoWidth, height: autoHeight } = ratioSides(layer, item);
  const open = layer.kind !== "Frame" || layer.overflow === "visible";

  // Flex sizing stops at the content, as in CSS. Everything else may go down to one pixel.
  const content =
    flexManaged &&
    open &&
    (layer.kind === "Text" ||
      axis(layer) !== undefined ||
      parseAspectRatioValue(item.aspectRatio) !== undefined);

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
        ? relativeDimensionCss(measured, "width", relX, roundRelative)
        : intrinsic && width?.mode === "hug"
          ? "max-content"
          : autoWidth
            ? "auto"
            : layer.width,
    height: fillY
      ? fillSize
      : relY !== undefined
        ? relativeDimensionCss(measured, "height", relY, roundRelative)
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
  /**
   * How to draw a negative gap of the parent. `leads` comes from `leadsOverlap`. Without this the
   * style has only the margins that the layer has itself.
   */
  readonly overlap?: { readonly leads: boolean; readonly read?: ReadGap | undefined } | undefined;
};

const noShift = { x: 0, y: 0 };

/**
 * Keep positioning, paint and layout consistent between the stage and standalone HTML.
 *
 * @param node - The layer as `drawnLayer` gives it.
 */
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

  const { styles: active, shift } = free
    ? freePlacement(node, parent, options.canvas === true ? "canvas" : "code")
    : { styles: activeOtherStyles(node.otherStyles, node.otherStylesDisabled), shift: noShift };

  const item = parseItemPlacementStyles(active);

  const sized = sizeStyle(
    node,
    parent,
    options.hollow === true,
    roundRelative,
    paddedItemStyles(node, parent, item),
  );

  const otherCss = Struct.omit(otherStyleCssProperties(active, options.canvas === true), [
    "flexGrow",
    "flexShrink",
    "flexBasis",
  ]);

  const { overlap } = options;

  const placement = {
    ...otherCss,
    ...(overlap && overlapMargins(parent, node, item, overlap.leads, overlap.read)),
    position: free ? ("absolute" as const) : ("relative" as const),
    ...sized,
    width: scaleX !== undefined ? undefined : sized.width,
    height: scaleY !== undefined ? undefined : sized.height,
    zIndex: stackLevel(node, parent),
    left:
      scaleX !== undefined
        ? scalePinCss(scaleX.start, roundRelative)
        : free
          ? node.x - shift.x
          : undefined,
    right: scaleX !== undefined ? scalePinCss(scaleX.end, roundRelative) : undefined,
    top:
      scaleY !== undefined
        ? scalePinCss(scaleY.start, roundRelative)
        : free
          ? node.y - shift.y
          : undefined,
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
  const fill = stacked || !isFillEnabled(node) ? undefined : node.fill;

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

/**
 * The `perspective` of a frame for the box around its children, where another box carries the
 * border. CSS shows depth only to direct children, and the middle of both boxes can differ.
 */
export function contentPerspective(node: Layer) {
  const { perspective } = layerItemStyles(node);

  if (perspective === undefined || perspective.toLowerCase() === "none") return undefined;
  const { top, right, bottom, left } = borderInsets(node.border);
  const x = String((right - left) / 2) + "px";
  const y = String((bottom - top) / 2) + "px";

  return { perspective, perspectiveOrigin: `calc(50% + ${x}) calc(50% + ${y})` };
}

/** The padding of a frame as CSS draws it, with the room that a negative gap needs. */
function drawnPadding(node: Layer) {
  const { layout } = node;

  if (layout === undefined) return undefined;
  const { padding, paddingSides } = layout;
  const drawn = overlapPadding(node) ?? (paddingSides && { top: padding, ...paddingSides });

  if (drawn === undefined) return padding;

  return [drawn.top, drawn.right, drawn.bottom, drawn.left]
    .map((value) => String(value) + "px")
    .join(" ");
}

/** Inner layout shared by live frames and exported containers. */
export function frameStyle(node: Layer) {
  const direction = axis(node);
  const layout = node.layout;
  const padding = drawnPadding(node);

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
      gap: String(cssGap(grid.rowGap)) + "px " + String(cssGap(layout.gap)) + "px",
      alignItems: layout.align,
      justifyContent: grid.packColumns ?? "stretch",
      alignContent: grid.packRows ?? "stretch",
    } as const;
  }

  const wrap = direction !== undefined && layout?.wrap?.enabled === true ? layout.wrap : undefined;
  const gap = layout && cssGap(layout.gap);
  const lineGap = wrap && cssGap(wrap.gap);

  const spacing =
    lineGap !== undefined && gap !== undefined
      ? (direction === "row" ? [lineGap, gap] : [gap, lineGap])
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
 *
 * @param node - The layer as `drawnLayer` gives it.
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

  if (node.kind === "Frame") {
    add(cssDeclarations(frameStyle(node)));
    const spacing = savedSpacing(node);

    if (spacing) {
      styles.set("gap", spacing.gap);
      styles.set("padding", spacing.padding);
    }
  }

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
