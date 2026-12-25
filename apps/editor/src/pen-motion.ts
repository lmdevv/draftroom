import {
  newLayer,
  type Anchor,
  type Layer,
  type Point,
  type LayerId,
  type VectorPath,
} from "@draftroom/core";
import { Struct } from "effect";
import {
  bendSegment,
  nearestOnSegment,
  pathBounds,
  sizedNodes,
  splitSegment,
} from "./path-geometry.ts";

type Side = "incoming" | "outgoing";

type Nodes = readonly Anchor[];

export type Contour = { readonly nodes: Nodes; readonly closed: boolean };

function delta(a: Point, b: Point) {
  return { x: a.x - b.x, y: a.y - b.y };
}

function opposite(p: Point) {
  return { x: -p.x, y: -p.y };
}

function smooth(node: Anchor, direction: Point) {
  return { ...node, incoming: opposite(direction), outgoing: direction };
}

/** Store a tight viewport without disturbing control vectors on either side of an anchor. */
function fit({ nodes, closed }: Contour) {
  const box = pathBounds(nodes, closed);

  const path: VectorPath = {
    width: box.width,
    height: box.height,
    closed,
    nodes: nodes.map((node) => ({ ...node, ...delta(node, box) })),
  };

  return { ...box, path };
}

/** An open pen stroke starts unfilled. A closed shape starts with the current shape default. */
export function drawPath(id: LayerId, parent: LayerId | null, contour: Contour): Layer {
  const box = fit(contour);

  return { ...newLayer(id, "Path", box, parent), ...box, fillEnabled: contour.closed };
}

/** Recenter around the edited bounds without moving intact points in rotated layers. */
export function refitPath(layer: Layer, contour: Contour) {
  const box = fit(contour);
  const angle = (layer.rotation * Math.PI) / 180;

  const dx = box.x + (box.width - layer.width) / 2,
    dy = box.y + (box.height - layer.height) / 2;

  return {
    ...box,
    x: layer.x + (layer.width - box.width) / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: layer.y + (layer.height - box.height) / 2 + dx * Math.sin(angle) + dy * Math.cos(angle),
  };
}

/** Resolve a saved path once at drag start. All motion is relative to that snapshot. */
export function localContour(layer: Layer, path: VectorPath): Contour {
  return { nodes: sizedNodes(path, layer), closed: path.closed };
}

/** A second double-click removes the tangents to restore a corner. */
export function toggleCurve({ nodes, closed }: Contour, index: number) {
  const node = nodes[index];

  if (!node) return nodes;

  if (node.incoming || node.outgoing)
    return nodes.with(index, Struct.omit(node, ["incoming", "outgoing"]));
  const before = nodes[index - 1] ?? (closed ? nodes.at(-1) : node) ?? node;
  const after = nodes[index + 1] ?? (closed ? nodes[0] : node) ?? node;
  const span = delta(after, before);

  return nodes.with(index, smooth(node, { x: span.x / 6, y: span.y / 6 }));
}

type PenTarget = "add" | "node" | "segment" | Side;

/** A segment click inserts an anchor. Dragging it bends the curve through the grab point. */
export function penDrag(nodes: Nodes, index: number, part: PenTarget, origin: Point, zoom: number) {
  const t = part === "segment" ? nearestOnSegment(nodes, index, origin) : 0;
  const start = nodes[index];

  return (point: Point, independent: boolean) => {
    const move = delta(point, origin);
    const moved = Math.hypot(move.x, move.y) * zoom >= 2;

    if (part === "add")
      return { nodes: [...nodes, moved ? smooth(origin, move) : origin], selected: index };

    if (!start) return { nodes, selected: index };

    if (part === "segment")
      return moved
        ? {
            nodes: bendSegment(nodes, index, t, move),
            selected: index,
          }
        : { nodes: splitSegment(nodes, index, t), selected: index + 1 };

    if (!moved) return { nodes, selected: index };

    if (part === "node")
      return {
        nodes: nodes.with(index, { ...start, x: start.x + move.x, y: start.y + move.y }),
        selected: index,
      };
    const offset = delta(point, start);
    const other = part === "incoming" ? "outgoing" : "incoming";

    const anchor =
      independent || !start[other]
        ? { ...start, [part]: offset }
        : { ...start, [part]: offset, [other]: opposite(offset) };

    return { nodes: nodes.with(index, anchor), selected: index };
  };
}
