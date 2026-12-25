import { Struct } from "effect";
import type { Layer, Point } from "@draftroom/core";
import { paddingBox, type Scene } from "./geometry.ts";

type NonGridLayout = Extract<
  NonNullable<Layer["layout"]>,
  { readonly direction: "free" | "row" | "column" }
>;

/** Flex layout configuration supporting gap and padding canvas handles. */
export type FlexLayout = Omit<NonGridLayout, "direction"> & {
  readonly direction: "row" | "column";
};

/** Identifier of one interactive spacing handle on a flex frame. */
export type SpacingHandleKind =
  | "padding-top"
  | "padding-right"
  | "padding-bottom"
  | "padding-left"
  | "gap"
  | "line-gap";

/** Explicit four-sided padding values resolved from a flex layout. */
export type PaddingSides = {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
};

/** Positioned handle pill and shaded highlight band in the frame's padding-box coordinates. */
export type SpacingControl = {
  readonly id: string;
  readonly kind: SpacingHandleKind;
  readonly orientation: "horizontal" | "vertical";
  readonly x: number;
  readonly y: number;
  readonly band: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly label: string;
  readonly value: number;
};

/** Return the flex layout only for editable non-group flex frames. */
export function flexLayoutOf(layer: Layer | undefined): FlexLayout | undefined {
  if (
    layer === undefined ||
    layer.kind !== "Frame" ||
    layer.group === true ||
    layer.locked ||
    layer.hidden
  )
    return undefined;

  const layout = layer.layout;

  if (layout === undefined || (layout.direction !== "row" && layout.direction !== "column"))
    return undefined;

  return { ...layout, direction: layout.direction };
}

/** Resolve all four padding edges from a flex layout. */
export function paddingOf(layout: FlexLayout): PaddingSides {
  return {
    top: layout.padding,
    right: layout.paddingSides?.right ?? layout.padding,
    bottom: layout.paddingSides?.bottom ?? layout.padding,
    left: layout.paddingSides?.left ?? layout.padding,
  };
}

/** Write four padding edges back to a flex layout, collapsing to uniform `padding` when equal. */
export function withPadding(layout: FlexLayout, sides: PaddingSides): FlexLayout {
  const top = Math.max(0, Math.round(sides.top));
  const right = Math.max(0, Math.round(sides.right));
  const bottom = Math.max(0, Math.round(sides.bottom));
  const left = Math.max(0, Math.round(sides.left));

  if (top === right && top === bottom && top === left) {
    return { ...Struct.omit(layout, ["paddingSides"]), padding: top };
  }

  return { ...layout, padding: top, paddingSides: { right, bottom, left } };
}

type ChildRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

function groupLines(children: readonly ChildRect[], row: boolean, wrapped: boolean): ChildRect[][] {
  if (children.length === 0) return [];

  if (!wrapped) return [[...children]];

  const lines: ChildRect[][] = [];

  for (const child of children) {
    const current = lines.at(-1);
    const previous = current?.at(-1);
    const start = row ? child.x : child.y;
    const prevStart = previous === undefined ? -Infinity : row ? previous.x : previous.y;

    if (current === undefined || start < prevStart - 0.5) lines.push([child]);
    else current.push(child);
  }

  return lines;
}

/** Compute every gap and padding handle position in the frame's padding-box coordinates. */
export function spacingControls(
  scene: Scene,
  frame: Layer,
  zoom: number,
): readonly SpacingControl[] {
  const layout = flexLayoutOf(frame);

  if (layout === undefined) return [];
  const { width, height } = paddingBox(frame);

  if (width <= 0 || height <= 0) return [];
  const safeZoom = Math.max(0.05, zoom);
  const minInset = 10 / safeZoom;
  const pad = paddingOf(layout);
  const controls: SpacingControl[] = [];

  const clampY = (value: number) => Math.max(0, Math.min(height, value));
  const clampX = (value: number) => Math.max(0, Math.min(width, value));

  const topY = clampY(Math.min(height / 4, Math.max(minInset, pad.top / 2)));
  const bottomY = clampY(height - Math.min(height / 4, Math.max(minInset, pad.bottom / 2)));
  const leftX = clampX(Math.min(width / 4, Math.max(minInset, pad.left / 2)));
  const rightX = clampX(width - Math.min(width / 4, Math.max(minInset, pad.right / 2)));

  controls.push(
    {
      id: "padding-top",
      kind: "padding-top",
      orientation: "horizontal",
      x: width / 2,
      y: topY,
      band: { x: 0, y: 0, width, height: Math.min(height, pad.top) },
      label: "Top padding",
      value: pad.top,
    },
    {
      id: "padding-right",
      kind: "padding-right",
      orientation: "vertical",
      x: rightX,
      y: height / 2,
      band: {
        x: Math.max(0, width - pad.right),
        y: 0,
        width: Math.min(width, pad.right),
        height,
      },
      label: "Right padding",
      value: pad.right,
    },
    {
      id: "padding-bottom",
      kind: "padding-bottom",
      orientation: "horizontal",
      x: width / 2,
      y: bottomY,
      band: {
        x: 0,
        y: Math.max(0, height - pad.bottom),
        width,
        height: Math.min(height, pad.bottom),
      },
      label: "Bottom padding",
      value: pad.bottom,
    },
    {
      id: "padding-left",
      kind: "padding-left",
      orientation: "vertical",
      x: leftX,
      y: height / 2,
      band: { x: 0, y: 0, width: Math.min(width, pad.left), height },
      label: "Left padding",
      value: pad.left,
    },
  );

  const scroll = scene.scroll.get(frame.id) ?? { x: 0, y: 0 };

  const flowChildren: ChildRect[] = [];

  for (const entry of scene.children.get(frame.id) ?? []) {
    const child = scene.byId.get(entry.id) ?? entry;

    if (child.hidden || child.pins != null) continue;
    flowChildren.push({
      x: child.x - scroll.x,
      y: child.y - scroll.y,
      width: child.width,
      height: child.height,
    });
  }

  const row = layout.direction === "row";
  const wrapped = layout.wrap?.enabled === true;
  const lines = groupLines(flowChildren, row, wrapped);
  let gapIndex = 0;

  for (const line of lines) {
    for (let index = 0; index + 1 < line.length; index += 1) {
      const first = line[index];
      const second = line[index + 1];

      if (first === undefined || second === undefined) continue;

      if (row) {
        const startX = first.x + first.width;
        const endX = second.x;
        const top = Math.min(first.y, second.y);
        const bottom = Math.max(first.y + first.height, second.y + second.height);

        controls.push({
          id: "gap-" + String(gapIndex++),
          kind: "gap",
          orientation: "vertical",
          x: (startX + endX) / 2,
          y: (top + bottom) / 2,
          band: {
            x: Math.min(startX, endX),
            y: top,
            width: Math.abs(endX - startX),
            height: Math.max(0, bottom - top),
          },
          label: "Gap",
          value: layout.gap,
        });
      } else {
        const startY = first.y + first.height;
        const endY = second.y;
        const left = Math.min(first.x, second.x);
        const right = Math.max(first.x + first.width, second.x + second.width);

        controls.push({
          id: "gap-" + String(gapIndex++),
          kind: "gap",
          orientation: "horizontal",
          x: (left + right) / 2,
          y: (startY + endY) / 2,
          band: {
            x: left,
            y: Math.min(startY, endY),
            width: Math.max(0, right - left),
            height: Math.abs(endY - startY),
          },
          label: "Gap",
          value: layout.gap,
        });
      }
    }
  }

  if (layout.wrap?.enabled === true && lines.length > 1) {
    for (let lineIndex = 0; lineIndex + 1 < lines.length; lineIndex += 1) {
      const current = lines[lineIndex];
      const next = lines[lineIndex + 1];

      if (current === undefined || next === undefined) continue;

      if (row) {
        const currentBottom = Math.max(...current.map((item) => item.y + item.height));
        const nextTop = Math.min(...next.map((item) => item.y));
        const left = Math.min(...current.map((item) => item.x), ...next.map((item) => item.x));

        const right = Math.max(
          ...current.map((item) => item.x + item.width),
          ...next.map((item) => item.x + item.width),
        );

        controls.push({
          id: "line-gap-" + String(lineIndex),
          kind: "line-gap",
          orientation: "horizontal",
          x: (left + right) / 2,
          y: (currentBottom + nextTop) / 2,
          band: {
            x: left,
            y: Math.min(currentBottom, nextTop),
            width: Math.max(0, right - left),
            height: Math.abs(nextTop - currentBottom),
          },
          label: "Line gap",
          value: layout.wrap.gap,
        });
      } else {
        const currentRight = Math.max(...current.map((item) => item.x + item.width));
        const nextLeft = Math.min(...next.map((item) => item.x));
        const top = Math.min(...current.map((item) => item.y), ...next.map((item) => item.y));

        const bottom = Math.max(
          ...current.map((item) => item.y + item.height),
          ...next.map((item) => item.y + item.height),
        );

        controls.push({
          id: "line-gap-" + String(lineIndex),
          kind: "line-gap",
          orientation: "vertical",
          x: (currentRight + nextLeft) / 2,
          y: (top + bottom) / 2,
          band: {
            x: Math.min(currentRight, nextLeft),
            y: top,
            width: Math.abs(nextLeft - currentRight),
            height: Math.max(0, bottom - top),
          },
          label: "Line gap",
          value: layout.wrap.gap,
        });
      }
    }
  }

  return controls;
}

/** Result of dragging one spacing handle in the frame's local coordinate system. */
export type SpacingDragResult = {
  readonly layout: FlexLayout;
  readonly value: number;
  readonly reading: string;
};

/** Compute the next flex layout and readout for a local-space handle drag. */
export function dragSpacingLayout(
  layout: FlexLayout,
  kind: SpacingHandleKind,
  localDelta: Point,
  options: { readonly symmetric?: boolean; readonly allSides?: boolean } = {},
): SpacingDragResult {
  const row = layout.direction === "row";

  if (kind === "gap") {
    const delta = row ? localDelta.x : localDelta.y;
    const gap = Math.max(0, Math.round(layout.gap + delta));

    return {
      layout: { ...layout, gap },
      value: gap,
      reading: "Gap · " + String(gap) + "px",
    };
  }

  if (kind === "line-gap" && layout.wrap !== undefined) {
    const delta = row ? localDelta.y : localDelta.x;
    const gap = Math.max(0, Math.round(layout.wrap.gap + delta));

    return {
      layout: { ...layout, wrap: { ...layout.wrap, gap } },
      value: gap,
      reading: "Line gap · " + String(gap) + "px",
    };
  }

  const allSides = options.allSides === true;
  const symmetric = options.symmetric === true;
  const current = paddingOf(layout);
  let next = { ...current };
  let value = current.top;
  let label = "Padding";

  switch (kind) {
    case "padding-top":
      value = Math.max(0, Math.round(current.top + localDelta.y));
      label = allSides ? "Padding" : symmetric ? "Padding Y" : "Top padding";
      next = allSides
        ? { top: value, right: value, bottom: value, left: value }
        : symmetric
          ? { ...current, top: value, bottom: value }
          : { ...current, top: value };
      break;
    case "padding-bottom":
      value = Math.max(0, Math.round(current.bottom - localDelta.y));
      label = allSides ? "Padding" : symmetric ? "Padding Y" : "Bottom padding";
      next = allSides
        ? { top: value, right: value, bottom: value, left: value }
        : symmetric
          ? { ...current, top: value, bottom: value }
          : { ...current, bottom: value };
      break;
    case "padding-left":
      value = Math.max(0, Math.round(current.left + localDelta.x));
      label = allSides ? "Padding" : symmetric ? "Padding X" : "Left padding";
      next = allSides
        ? { top: value, right: value, bottom: value, left: value }
        : symmetric
          ? { ...current, left: value, right: value }
          : { ...current, left: value };
      break;
    case "padding-right":
      value = Math.max(0, Math.round(current.right - localDelta.x));
      label = allSides ? "Padding" : symmetric ? "Padding X" : "Right padding";
      next = allSides
        ? { top: value, right: value, bottom: value, left: value }
        : symmetric
          ? { ...current, left: value, right: value }
          : { ...current, right: value };
      break;
    case "line-gap":
      break;
  }

  return {
    layout: withPadding(layout, next),
    value,
    reading: label + " · " + String(value) + "px",
  };
}
