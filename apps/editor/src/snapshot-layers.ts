import { Array as Arr, Struct } from "effect";
import { newLayer, type ImageFill, type Layer, type LayerId, type Point } from "@draftroom/core";

type Layout = NonNullable<Layer["layout"]>;

type Alignment = Layout["align"];

type Packing = NonNullable<Layout["wrap"]>["align"];

type GridLayout = Extract<Layout, { readonly direction: "grid" }>["grid"];

type Sizing = NonNullable<Layer["widthSizing"]>;

/** A measured CSS border box in snapshot document pixels. */
export interface SnapshotBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Resolved pixel widths of the four sides of a CSS box edge. */
export interface SnapshotEdges {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** Cross-axis alignment resolved from computed `align-items` or `align-self`. */
export type SnapshotAlignment = Alignment | "stretch";

/** How a measured child takes part in its parent's flex or grid flow. */
export interface SnapshotItem {
  /** Absolute and fixed boxes leave the flow and keep their measured position. */
  readonly positioned: boolean;
  readonly margin: SnapshotEdges;
  readonly grow: number;
  /** `auto` defers to the container. `other` marks baseline and other unsupported values. */
  readonly alignSelf: SnapshotAlignment | "auto" | "other";
  readonly order: number;
  readonly gridCell: Layer["gridCell"];
}

/** Container layout recognized from computed CSS. Block flow keeps measured child positions. */
export type SnapshotDisplay =
  | { readonly kind: "block" }
  | {
      readonly kind: "flex";
      readonly direction: "row" | "column";
      /** Line packing for wrapped flex lines, or undefined for a single line. */
      readonly wrap: Packing | undefined;
      readonly rowGap: number;
      readonly columnGap: number;
      /** Undefined for distributions Draftroom cannot reproduce. */
      readonly justify: Layout["justify"] | undefined;
      readonly align: SnapshotAlignment | undefined;
    }
  | {
      readonly kind: "grid";
      readonly grid: GridLayout;
      readonly columnGap: number;
      readonly align: SnapshotAlignment;
    };

/** Box paint already converted from computed CSS into native layer fields. */
export type SnapshotPaint = Partial<
  Pick<
    Layer,
    | "fill"
    | "fillEnabled"
    | "fillOpacity"
    | "border"
    | "shadows"
    | "radius"
    | "opacity"
    | "blur"
    | "backdropBlur"
    | "blendMode"
    | "overflow"
  >
>;

/** Text paint and typography resolved from the computed style of the owning element. */
type SnapshotType = Pick<
  Layer,
  "fill" | "fillOpacity" | "fillEnabled" | "textStroke" | "fontSize" | "bold" | "typography"
>;

interface Measured {
  readonly name: string;
  readonly box: SnapshotBox;
  readonly rotation: number;
  readonly item: SnapshotItem;
}

/** An element box that becomes a frame, rectangle or ellipse. */
export interface SnapshotElement extends Measured {
  readonly kind: "element";
  readonly figure: "Frame" | "Rectangle" | "Ellipse";
  readonly paint: SnapshotPaint;
  readonly border: SnapshotEdges;
  readonly padding: SnapshotEdges;
  readonly display: SnapshotDisplay;
  readonly children: readonly SnapshotNode[];
}

/** A run of rendered text measured with a DOM range. */
export interface SnapshotText extends Measured {
  readonly kind: "text";
  readonly text: string;
  /** Single lines measured from their glyphs hug their content so font metrics cannot wrap them. */
  readonly hug: boolean;
  readonly type: SnapshotType;
}

/** An embedded raster image. */
interface SnapshotImage extends Measured {
  readonly kind: "image";
  readonly fill: ImageFill;
  readonly paint: SnapshotPaint;
}

/** Editable vector layers imported from inline or embedded SVG. The first layer is the root. */
interface SnapshotVector extends Measured {
  readonly kind: "vector";
  readonly layers: Arr.NonEmptyReadonlyArray<Layer>;
}

/** A measured node of a rendered web snapshot. */
export type SnapshotNode = SnapshotElement | SnapshotText | SnapshotImage | SnapshotVector;

/** The rendered document at a chosen viewport width. */
export interface SnapshotPage {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly fill: string;
  readonly children: readonly SnapshotNode[];
}

interface Container {
  readonly id: LayerId;
  /** Document position of the padding box, which is the origin of free children. */
  readonly origin: Point;
  /** Content box inside border and padding. */
  readonly inner: SnapshotBox;
  readonly display: SnapshotDisplay;
  readonly layout: Layout | undefined;
  /** In-flow children that grow along the main axis. */
  readonly growers: number;
}

const tolerance = 1;

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function near(a: number, b: number, within = tolerance) {
  return Math.abs(a - b) <= within;
}

function contentBox({ box, border, padding }: SnapshotElement): SnapshotBox {
  return {
    x: box.x + border.left + padding.left,
    y: box.y + border.top + padding.top,
    width: box.width - border.left - border.right - padding.left - padding.right,
    height: box.height - border.top - border.bottom - padding.top - padding.bottom,
  };
}

function uniform(edges: SnapshotEdges) {
  return [edges.right, edges.bottom, edges.left].every((value) => near(value, edges.top, 0.01));
}

function zero(edges: SnapshotEdges) {
  return [edges.top, edges.right, edges.bottom, edges.left].every((value) => value === 0);
}

/** Distance from the start edge for free space distributed by an alignment. */
function lead(mode: Alignment | Layout["justify"], free: number) {
  switch (mode) {
    case "center":
      return free / 2;
    case "end":
      return free;
    case "start":
    case "space-between":
      return 0;
  }

  return mode satisfies never;
}

/** Cross-axis stretching is native fill sizing rather than a container alignment. */
function stretched(child: SnapshotNode, display: SnapshotDisplay, inner: SnapshotBox) {
  if (display.kind !== "flex" || child.item.positioned) return false;
  const self = child.item.alignSelf;
  const align = self === "auto" ? display.align : self;
  const row = display.direction === "row";

  return (
    align === "stretch" &&
    near(row ? child.box.height : child.box.width, row ? inner.height : inner.width, 0.5)
  );
}

/** Accept a single flex line only when Draftroom's flow reproduces every measured position. */
function reproduces(
  node: SnapshotElement,
  items: readonly SnapshotNode[],
  layout: Layout,
  inner: SnapshotBox,
) {
  const row = layout.direction === "row";
  const start = row ? inner.x : inner.y;
  const length = row ? inner.width : inner.height;
  const crossStart = row ? inner.y : inner.x;
  const crossLength = row ? inner.height : inner.width;
  const sizes = items.map((item) => (row ? item.box.width : item.box.height));
  const total = sizes.reduce((sum, size) => sum + size, 0) + layout.gap * (items.length - 1);
  const free = length - total;
  const spread = layout.justify === "space-between" && items.length > 1 && free > 0;
  const spacing = spread ? layout.gap + free / (items.length - 1) : layout.gap;

  let position = start + lead(layout.justify, free);

  for (const [index, item] of items.entries()) {
    const size = sizes[index] ?? 0;

    if (!near(row ? item.box.x : item.box.y, position)) return false;
    position += size + spacing;
    const cross = row ? item.box.height : item.box.width;
    const offset = row ? item.box.y : item.box.x;

    if (stretched(item, node.display, inner)) continue;
    const slack = crossLength - cross;

    if (!near(offset, crossStart + lead(layout.align, slack))) return false;
  }

  return true;
}

/** Infer native auto layout only where it renders the same geometry as the browser. */
function flowLayout(node: SnapshotElement, inner: SnapshotBox): Layout | undefined {
  const { display, padding } = node;

  if (display.kind === "block" || !uniform(padding)) return undefined;
  const items = node.children.filter((child) => !child.item.positioned);

  if (
    items.length === 0 ||
    items.some((item) => !zero(item.item.margin) || item.item.order !== 0 || item.rotation !== 0)
  )
    return undefined;

  if (display.kind === "grid")
    return {
      direction: "grid",
      grid: display.grid,
      gap: display.columnGap,
      padding: padding.top,
      align: display.align === "stretch" ? "start" : display.align,
      justify: "start",
    };

  if (display.justify === undefined || display.align === undefined) return undefined;
  const row = display.direction === "row";

  const layout: Layout = {
    direction: display.direction,
    gap: row ? display.columnGap : display.rowGap,
    padding: padding.top,
    align: display.align === "stretch" ? "start" : display.align,
    justify: display.justify,
  };

  if (display.wrap !== undefined)
    return {
      ...layout,
      wrap: { enabled: true, gap: row ? display.rowGap : display.columnGap, align: display.wrap },
    };

  return reproduces(node, items, layout, inner) ? layout : undefined;
}

function sizing(mode: Sizing["mode"]): Sizing {
  return { mode, min: null, max: null };
}

function placed(layer: Layer, node: SnapshotNode, parent: Container): Layer {
  const { layout } = parent;
  const flow = layout !== undefined && layout.direction !== "free";
  let result = layer;

  if (flow && node.item.positioned)
    return { ...result, pins: { horizontal: "start", vertical: "start" } };

  if (node.kind === "text" && node.hug) result = { ...result, widthSizing: sizing("hug") };

  if (!flow) return result;

  if (layout.direction === "grid") {
    const cell = node.item.gridCell;

    return cell === undefined ? result : { ...result, gridCell: cell };
  }

  const row = layout.direction === "row";
  const grows = node.item.grow > 0 && parent.growers === 1;
  const stretch = stretched(node, parent.display, parent.inner);

  if (row ? grows : stretch) result = { ...result, widthSizing: sizing("fill") };

  if (row ? stretch : grows) result = { ...result, heightSizing: sizing("fill") };

  return result;
}

/**
 * Convert a measured web snapshot into native layers inside a single artboard placed at `at`.
 *
 * Parents precede their children and siblings keep document order. Flex and grid containers
 * become auto layout only when their measured children agree with Draftroom's flow; every other
 * container keeps the browser's measured positions.
 */
export function snapshotLayers(page: SnapshotPage, at: Point, fresh: () => LayerId) {
  const artboard: Layer = {
    ...newLayer(fresh(), "Frame", {
      x: at.x,
      y: at.y,
      width: Math.max(1, round(page.width)),
      height: Math.max(1, round(page.height)),
    }),
    name: page.name,
    fill: page.fill,
    overflow: "hidden",
  };

  const layers: Layer[] = [];

  function visit(node: SnapshotNode, parent: Container) {
    const box = {
      x: round(node.box.x - parent.origin.x),
      y: round(node.box.y - parent.origin.y),
      width: Math.max(1, round(node.box.width)),
      height: Math.max(1, round(node.box.height)),
    };

    if (node.kind === "vector") {
      const [root, ...rest] = node.layers;
      layers.push(placed({ ...root, ...box, parent: parent.id, name: node.name }, node, parent));
      layers.push(...rest);

      return;
    }

    const base = (kind: Layer["kind"]) => ({
      ...newLayer(fresh(), kind, box, parent.id),
      name: node.name,
      rotation: node.rotation,
    });

    if (node.kind === "text") {
      layers.push(placed({ ...base("Text"), ...node.type, text: node.text }, node, parent));

      return;
    }

    if (node.kind === "image") {
      const surface = Struct.omit(node.paint, ["overflow"]);
      const image = { ...base("Rectangle"), ...surface, fill: node.fill, fillEnabled: true };
      layers.push(placed(image, node, parent));

      return;
    }

    if (node.figure !== "Frame") {
      // Only frames clip their contents.
      const surface = Struct.omit(node.paint, ["overflow"]);
      layers.push(placed({ ...base(node.figure), ...surface }, node, parent));

      return;
    }

    const inner = contentBox(node);
    const layout = flowLayout(node, inner);

    let frame: Layer = {
      ...base("Frame"),
      ...node.paint,
      overflow: node.paint.overflow ?? "visible",
    };

    if (layout !== undefined) frame = { ...frame, layout };
    layers.push(placed(frame, node, parent));

    const container: Container = {
      id: frame.id,
      origin: { x: node.box.x + node.border.left, y: node.box.y + node.border.top },
      inner,
      display: node.display,
      layout,
      growers: node.children.filter((child) => !child.item.positioned && child.item.grow > 0)
        .length,
    };

    for (const child of node.children) visit(child, container);
  }

  const canvas = {
    id: artboard.id,
    origin: { x: 0, y: 0 },
    inner: { x: 0, y: 0, width: page.width, height: page.height },
    display: { kind: "block" },
    layout: undefined,
    growers: 0,
  } satisfies Container;

  for (const child of page.children) visit(child, canvas);

  return { layers: Arr.prepend(layers, artboard), root: artboard.id };
}
