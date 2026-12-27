import { Predicate } from "effect";
import {
  activeOtherStyles,
  automaticLineHeight,
  axis,
  borderInsets,
  dropShadows,
  flowAxis,
  isShaderFill,
  itemOrder,
  layerItemStyles,
  placingProperties,
  typographyOf,
  visibleStroke,
  type Layer,
} from "@draftroom/core";
import type { Scene } from "./geometry.ts";

type Side = "width" | "height";

type Placed = { readonly scene: Scene; readonly parent: Layer; readonly node: Layer };

const slack = 0.5;

const measured = (scene: Scene, layer: Layer) => scene.byId.get(layer.id) ?? layer;

function childrenOf(scene: Scene, layer: Layer): readonly Layer[] {
  return (scene.children.get(layer.id) ?? []).filter((child) => !child.hidden);
}

function flowChildren(scene: Scene, layer: Layer): readonly Layer[] {
  return childrenOf(scene, layer).filter((child) => flowAxis(layer, child) !== undefined);
}

const sizingOf = (layer: Layer, side: Side) =>
  side === "width" ? layer.widthSizing : layer.heightSizing;

function paddingSum(layer: Layer, side: Side): number {
  const { layout } = layer;

  if (layout === undefined || layout.direction === "free") return 0;
  const { padding, paddingSides: sides } = layout;

  return side === "width"
    ? (sides?.right ?? padding) + (sides?.left ?? padding)
    : padding + (sides?.bottom ?? padding);
}

function insetSum(layer: Layer, side: Side): number {
  const inset = borderInsets(layer.border);

  return side === "width" ? inset.left + inset.right : inset.top + inset.bottom;
}

const narrow = /[\s.,:;'"`|!ijl/()[\]{}]/;

/** Wide letters, and scripts whose signs fill a square. */
const wide = /[MWmw@%\u0250-\uffff]/;

/** A generous line width, because the fonts are not measured here. */
function lineWidth(text: string, layer: Layer): number {
  const type = typographyOf(layer);
  const spacing = Number.parseFloat(type.letterSpacing) || 0;
  const shown = type.transform === "none" ? text : text.toUpperCase();

  const ems = Array.from(shown).reduce((sum, letter) => {
    if (wide.test(letter)) return sum + 1.1;

    if (narrow.test(letter)) return sum + 0.4;

    return sum + (letter === letter.toLowerCase() ? 0.7 : 0.85);
  }, 0);

  const track = type.letterSpacing.endsWith("%") ? (spacing / 100) * layer.fontSize : spacing;

  return ems * layer.fontSize + Math.max(0, track) * shown.length;
}

function lineHeightOf(layer: Layer): number {
  const { lineHeight } = typographyOf(layer);
  const leading = Number.parseFloat(lineHeight);

  if (lineHeight === "auto") return automaticLineHeight(layer.fontSize);

  if (lineHeight.endsWith("px")) return leading;

  return layer.fontSize * (lineHeight.endsWith("%") ? leading / 100 : leading);
}

/** Whether a clamped text could show more lines in its box than it may. */
export function showsClampedLines(scene: Scene, node: Layer): boolean {
  const layer = measured(scene, node);
  const { lines } = typographyOf(layer);
  const paragraphs = layer.text.split("\n");
  const width = layer.width - insetSum(layer, "width");
  const height = layer.height - insetSum(layer, "height");

  return (
    height > lines * lineHeightOf(layer) + slack &&
    (paragraphs.length > lines || paragraphs.some((line) => lineWidth(line, layer) > width))
  );
}

function textSize(layer: Layer, side: Side, width: number): number {
  const type = typographyOf(layer);

  if (type.overflow === "clip" || type.overflow === "ellipsis") return 0;
  const lines = layer.text.split("\n");

  if (side === "width") {
    // Every other label may break anywhere, so it can shrink to one letter.
    const parts =
      layer.textWrap === "none" ? lines : layer.keepWords === true ? layer.text.split(/\s+/) : [];

    return Math.max(0, ...parts.map((part) => lineWidth(part, layer)));
  }

  const count = lines.reduce(
    (sum, line) => sum + Math.max(1, Math.ceil(lineWidth(line, layer) / Math.max(1, width))),
    0,
  );

  return lineHeightOf(layer) * (type.overflow === "clamp" ? Math.min(type.lines, count) : count);
}

/** The most room that a layer's content can claim before a browser lets it shrink. */
function contentSize(scene: Scene, node: Layer, side: Side): number {
  const layer = measured(scene, node);

  // Browsers give a drawing without a size of its own 300 pixels.
  if (layer.path !== undefined) return Number.POSITIVE_INFINITY;

  if (layer.kind === "Text") return textSize(layer, side, layer.width) + insetSum(layer, side);

  if (layer.overflow === "scroll") return insetSum(layer, side);
  const children = flowChildren(scene, node);

  if (children.length === 0) return insetSum(layer, side) + paddingSum(layer, side);

  const sizes = children.map((child) => {
    const sizing = sizingOf(child, side);

    return sizing?.mode === "fill"
      ? Math.max(sizing.min ?? 0, contentSize(scene, child, side))
      : measured(scene, child)[side];
  });

  const { layout } = node;
  const along = axis(node) === (side === "width" ? "row" : "column");
  const stacked = layout?.direction === "grid" || (along && layout?.wrap?.enabled !== true);

  const inner = stacked
    ? sizes.reduce((sum, size) => sum + size, 0) + (layout?.gap ?? 0) * (sizes.length - 1)
    : Math.max(...sizes);

  return inner + insetSum(layer, side) + paddingSum(layer, side);
}

const rigidTracks = /^(?:repeat\(\d+,\s*minmax\(0(?:px)?,\s*1fr\)\)|\d[\d.]*px(?:\s+\d[\d.]*px)*)$/;

/**
 * The minimum that a filling child must state. The canvas lets every layer shrink to one pixel, but
 * a browser keeps a flex or grid item at least as large as its content, and an empty one at zero.
 */
export function fillMinimum({ scene, parent, node }: Placed, side: Side): 0 | 1 | undefined {
  const sizing = sizingOf(node, side);

  if (sizing?.mode !== "fill" || sizing.min != null) return undefined;

  if (parent.layout?.direction === "grid") {
    const { columns, rows } = parent.layout.grid;

    if (rigidTracks.test((side === "width" ? columns : rows).trim())) return undefined;
  } else if (axis(parent) !== (side === "width" ? "row" : "column")) return undefined;
  const size = measured(scene, node)[side];

  if (size <= 1) return 1;

  return contentSize(scene, node, side) > size + slack ? 0 : undefined;
}

/**
 * Whether clipping must also stop a tall child from moving the baseline of this frame, which
 * `overflow: clip` does not do.
 */
export function clipsBaseline(scene: Scene, node: Layer): boolean {
  const parent = node.parent === null ? undefined : scene.byId.get(node.parent);

  return (
    parent?.layout?.align.endsWith("baseline") === true &&
    contentSize(scene, node, "height") > measured(scene, node).height + slack
  );
}

/** Whether a fitted frame holds anything that a narrow parent could squeeze or wrap. */
function isFlexible(scene: Scene, node: Layer): boolean {
  if (node.layout?.wrap?.enabled === true && axis(node) === "row") return true;

  return flowChildren(scene, node).some(
    (child) =>
      child.widthSizing?.mode === "fill" ||
      (child.widthSizing?.mode === "hug" && isFlexible(scene, child)),
  );
}

/** The widest a fitted frame gets on the canvas, which never wraps or squeezes it. */
function fittedWidth(scene: Scene, node: Layer): number {
  const row = axis(node) === "row";
  const gap = node.layout?.gap ?? 0;
  const widths = flowChildren(scene, node).map((child) => measured(scene, child).width);

  const inner = row
    ? widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, widths.length - 1)
    : Math.max(0, ...widths);

  return Math.max(
    measured(scene, node).width,
    inner + insetSum(node, "width") + paddingSum(node, "width"),
  );
}

/**
 * Whether a fitted frame must state its width. Without one, a browser stretches it over a grid cell
 * and wraps it at the edge of a narrow parent.
 */
export function needsFittedWidth({ scene, parent, node }: Placed): boolean {
  const flow = flowAxis(parent, node);

  if (flow !== undefined && parent.layout?.direction === "grid") return true;

  if (flow === "row" || !isFlexible(scene, node)) return false;
  const outer = measured(scene, parent);
  const available = outer.width - insetSum(parent, "width");

  return (
    fittedWidth(scene, node) >
    available - (flow === undefined ? node.x : paddingSum(parent, "width")) + slack
  );
}

const layered =
  /^(?:isolation|perspective|clip-path|mask|will-change|contain|backface|z-index|translate|transform)/;

function hasLayeredStyle(layer: Layer): boolean {
  return Object.entries(activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled) ?? {}).some(
    ([property, value]) => layered.test(property) && !/^(?:auto|none)$/i.test(value),
  );
}

/**
 * Whether a frame must hold back the `z-index` of its children. Every layer on the canvas stacks by
 * itself. In code, a child could otherwise go behind its parent or over what lies above the parent.
 */
export function needsIsolation(scene: Scene, node: Layer): boolean {
  const contained =
    node.opacity < 1 ||
    Math.abs(node.rotation) > 1e-6 ||
    node.flipX === true ||
    node.flipY === true ||
    (node.filters ?? []).length > 0 ||
    dropShadows(node).length > 0 ||
    (node.blendMode !== undefined && node.blendMode !== "normal") ||
    hasLayeredStyle(node);

  return (
    !contained &&
    childrenOf(scene, node).some((child) => Predicate.isNumber(layerItemStyles(child).zIndex))
  );
}

/** Whether CSS paints a flow child above its siblings that have no position. */
function isRaised(layer: Layer): boolean {
  const { border } = layer;
  const stroke = layer.path === undefined ? visibleStroke(border) : undefined;

  return (
    layer.opacity < 1 ||
    Math.abs(layer.rotation) > 1e-6 ||
    layer.flipX === true ||
    layer.flipY === true ||
    (layer.filters ?? []).length > 0 ||
    dropShadows(layer).length > 0 ||
    (layer.blendMode !== undefined && layer.blendMode !== "normal") ||
    stroke?.placement === "center" ||
    stroke?.placement === "outside" ||
    hasLayeredStyle(layer)
  );
}

function holdsRaised(scene: Scene, node: Layer): boolean {
  return (
    isRaised(node) ||
    // A live shader paints on an element of its own.
    (!Predicate.isString(node.fill) && isShaderFill(node.fill)) ||
    childrenOf(scene, node).some(
      (child) => flowAxis(node, child) === undefined || holdsRaised(scene, child),
    )
  );
}

function paintsOutside(scene: Scene, node: Layer): boolean {
  const layer = measured(scene, node);
  const stroke = visibleStroke(layer.border);

  if (
    Math.abs(layer.rotation) > 1e-6 ||
    (layer.shadows ?? []).some((shadow) => !shadow.inset) ||
    (layer.filters ?? []).length > 0 ||
    layer.outline !== undefined ||
    (stroke !== undefined &&
      (layer.path !== undefined || (stroke.placement ?? "inside") !== "inside"))
  )
    return true;

  if (layer.kind === "Text")
    return (
      typographyOf(layer).overflow === "visible" &&
      (["width", "height"] as const).some(
        (side) =>
          sizingOf(layer, side)?.mode !== "hug" &&
          textSize(layer, side, layer.width) > layer[side] + slack,
      )
    );

  if (layer.kind !== "Frame" || layer.overflow !== "visible") return false;

  return childrenOf(scene, node).some((child) => {
    const box = measured(scene, child);

    return (
      box.x < -slack ||
      box.y < -slack ||
      box.x + box.width > layer.width + slack ||
      box.y + box.height > layer.height + slack ||
      paintsOutside(scene, child)
    );
  });
}

/** Whether two siblings overlap. A negative margin or a translation can do that in a flow. */
function meets(a: Layer, b: Layer): boolean {
  return (
    a.x + slack < b.x + b.width &&
    b.x + slack < a.x + a.width &&
    a.y + slack < b.y + b.height &&
    b.y + slack < a.y + a.height
  );
}

/**
 * Whether a flow child needs a position to stay above an earlier sibling. The canvas positions every
 * layer, so later siblings always win there.
 */
export function needsStacking({ scene, parent, node }: Placed): boolean {
  if (isRaised(node)) return false;

  // An inset outline paints over children without a position.
  if (parent.outline !== undefined && (parent.outline.offset ?? 0) < 0) return true;
  const siblings = flowChildren(scene, parent).toSorted((a, b) => itemOrder(a) - itemOrder(b));

  const before = siblings.slice(
    0,
    siblings.findIndex((child) => child.id === node.id),
  );

  // Grid items may share a cell.
  const overlaps =
    parent.layout?.direction === "grid" && siblings.some((child) => child.gridCell !== undefined);

  // Only these move children over each other. The saved places of a flow can be old.
  const shifted = siblings.some((child) =>
    Object.keys(child.otherStyles ?? {}).some((property) => placingProperties.has(property)),
  );

  return before.some(
    (child) =>
      holdsRaised(scene, child) &&
      (overlaps ||
        (shifted && meets(measured(scene, child), measured(scene, node))) ||
        paintsOutside(scene, child) ||
        paintsOutside(scene, node)),
  );
}
