import type { CSSProperties } from "react";
import { applyMatrix, identityMatrix, layerMatrix, mulMatrix, type LayerId } from "@draftroom/core";
import { worldMatrix, type Scene } from "./geometry.ts";
import type { TransformHandle } from "./handle-motion.ts";

const names = ["nw", "n", "ne", "e", "se", "s", "sw", "w", "rotate"] as const;

const edges = [
  { id: "n", u: 0, v: -1 },
  { id: "e", u: 1, v: 0 },
  { id: "s", u: 0, v: 1 },
  { id: "w", u: -1, v: 0 },
] as const satisfies readonly Side[];

const corners = [
  { id: "nw", u: -1, v: -1 },
  { id: "ne", u: 1, v: -1 },
  { id: "se", u: 1, v: 1 },
  { id: "sw", u: -1, v: 1 },
] as const satisfies readonly Side[];

type Side = { readonly id: TransformHandle; readonly u: number; readonly v: number };

type Size = { readonly width: number; readonly height: number };

/** Screen pixels, as measured in Paper: how far an edge and the ring around a corner reach. */
const reach = 9;

const ring = 15;

const smallest = 8;

/** Only controls rendered by the selection can start a transform. */
export function handleAt(target: EventTarget): TransformHandle | undefined {
  if (!(target instanceof HTMLElement)) return undefined;

  return names.find((name) => name === target.dataset.handle);
}

const resizeCursors = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];

/** A curved arrow around the corner. Browsers have no rotation cursor of their own. */
function rotationCursor(degrees: number) {
  const arc = "M5.5 15.5A10 10 0 0 1 15.5 5.5M12.5 2.5l3 3-3 3M2.5 12.5l3 3 3-3";

  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' fill='none' stroke-linecap='round' stroke-linejoin='round'>" +
    ("<g transform='rotate(" + String(Math.round(degrees)) + " 10 10)'>") +
    ("<path d='" + arc + "' stroke='white' stroke-width='4'/>") +
    ("<path d='" + arc + "' stroke='black' stroke-width='1.5'/></g></svg>");

  return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '") 10 10, grab';
}

/** Along one axis: the span of a corner that reaches `outer` past the box and `inner` into it. */
function cornerSpan(direction: number, length: number, inner: number, outer: number) {
  return { start: direction < 0 ? -outer : length - inner, length: inner + outer };
}

/**
 * Resize from anywhere along an edge or at a corner, and rotate from the ring outside a corner. On a
 * small layer the zones reach less far inside, so that its middle can still be dragged.
 */
export function TransformHandles({
  layer,
  size,
  zoom,
  scene,
}: {
  layer?: LayerId;
  size: Size;
  zoom: number;
  scene: Scene;
}) {
  const { width, height } = size;

  if (width * zoom < smallest && height * zoom < smallest) return null;
  const node = layer === undefined ? undefined : scene.byId.get(layer);

  // SelectionBounds counter-flips the layer's own flip, leaving ancestor transforms + layer rotation.
  const boundsMatrix =
    node === undefined
      ? identityMatrix
      : mulMatrix(worldMatrix(scene, node.parent), layerMatrix({ rotation: node.rotation }));

  /** Align cursors with the nearest screen axis through rotated and flipped ancestors. */
  const bearing = (u: number, v: number) => {
    const { x, y } = applyMatrix(boundsMatrix, { x: u, y: v });

    return (Math.atan2(y, x) * 180) / Math.PI;
  };

  const resizeCursor = (u: number, v: number) => {
    const { length } = resizeCursors;
    const index = ((Math.round(bearing(u, v) / 45) % length) + length) % length;

    return resizeCursors[index] ?? "ew-resize";
  };

  const outer = reach / zoom;
  const inX = Math.min(outer, width / 8);
  const inY = Math.min(outer, height / 8);

  const zone = (
    { id, u, v }: Side,
    extent: number,
    cursor: string,
  ): CSSProperties & { readonly "--grip-cursor": string } => {
    const across = u === 0 ? { start: 0, length: width } : cornerSpan(u, width, inX, extent);
    const down = v === 0 ? { start: 0, length: height } : cornerSpan(v, height, inY, extent);

    return {
      left: across.start,
      top: down.start,
      width: across.length,
      height: down.length,
      // Only the side of a corner that points into the layer is square.
      borderRadius:
        id === "rotate" || u === 0 || v === 0
          ? undefined
          : corners
              .map((corner) => (corner.u === -u && corner.v === -v ? "0" : String(outer) + "px"))
              .join(" "),
      "--grip-cursor": cursor,
    };
  };

  const square = Math.min(8, width * zoom * 0.4, height * zoom * 0.4) / zoom;

  return (
    <>
      {edges.map((edge) => (
        <span
          key={edge.id}
          className="grip"
          data-handle={edge.id}
          data-resize={layer}
          style={zone(edge, outer, resizeCursor(edge.u, edge.v))}
        />
      ))}
      {corners.map(({ id, u, v }) => (
        <span
          key={"rotate-" + id}
          className="rotation-grip"
          data-handle="rotate"
          data-corner={id}
          style={zone({ id: "rotate", u, v }, ring / zoom, rotationCursor(bearing(u, v) + 135))}
        />
      ))}
      {corners.map((corner) => (
        <span
          key={corner.id}
          className="grip"
          data-handle={corner.id}
          data-resize={layer}
          style={zone(corner, outer, resizeCursor(corner.u, corner.v))}
        >
          <span
            className="grip-square"
            style={{
              left: (corner.u < 0 ? outer : inX) - square / 2,
              top: (corner.v < 0 ? outer : inY) - square / 2,
              width: square,
              height: square,
            }}
          />
        </span>
      ))}
    </>
  );
}
