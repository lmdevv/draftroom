import { applyMatrix, identityMatrix, layerMatrix, mulMatrix, type LayerId } from "@draftroom/core";
import { worldMatrix, type Scene } from "./geometry.ts";
import type { TransformHandle } from "./handle-motion.ts";

const handles = [
  { id: "nw", left: "0%", top: "0%", u: -1, v: -1 },
  { id: "n", left: "50%", top: "0%", u: 0, v: -1 },
  { id: "ne", left: "100%", top: "0%", u: 1, v: -1 },
  { id: "e", left: "100%", top: "50%", u: 1, v: 0 },
  { id: "sw", left: "0%", top: "100%", u: -1, v: 1 },
  { id: "s", left: "50%", top: "100%", u: 0, v: 1 },
  { id: "w", left: "0%", top: "50%", u: -1, v: 0 },
  { id: "se", left: "100%", top: "100%", u: 1, v: 1 },
  { id: "rotate", left: "50%", top: "calc(-26 * var(--canvas-pixel))", u: 0, v: 0 },
] satisfies readonly { id: TransformHandle; left: string; top: string; u: number; v: number }[];

/** Only controls rendered by the selection can start a transform. */
export function handleAt(target: EventTarget) {
  if (!(target instanceof HTMLElement)) return undefined;

  return handles.find((handle) => handle.id === target.dataset.handle)?.id;
}

const cursors = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];

/** Align cursor directions with the nearest screen axis through rotated and flipped ancestors. */
export function TransformHandles({
  layer,
  zoom,
  scene,
}: {
  layer?: LayerId;
  zoom: number;
  scene: Scene;
}) {
  const node = layer === undefined ? undefined : scene.byId.get(layer);

  // SelectionBounds counter-flips the layer's own flip, leaving ancestor transforms + layer rotation.
  const boundsMatrix =
    node === undefined
      ? identityMatrix
      : mulMatrix(worldMatrix(scene, node.parent), layerMatrix({ rotation: node.rotation }));

  return handles.map(({ id, left, top, u, v }) => {
    let cursor = "grab";

    if (id !== "rotate") {
      const dir = applyMatrix(boundsMatrix, { x: u, y: v });
      const degrees = (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
      const index = ((Math.round(degrees / 45) % cursors.length) + cursors.length) % cursors.length;
      cursor = cursors[index] ?? "ew-resize";
    }

    const style = {
      left,
      top,
      "--grip-cursor": cursor,
      "--grip-zoom": zoom,
      transform: "translate(-50%,-50%) scale(" + String(1 / zoom) + ")",
    };

    return (
      <span
        key={id}
        className={id === "rotate" ? "rotation-grip" : "grip"}
        data-handle={id}
        data-resize={id === "rotate" ? undefined : layer}
        style={style}
      />
    );
  });
}
