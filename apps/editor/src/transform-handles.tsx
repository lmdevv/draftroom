import type { LayerId } from "@draftroom/core";
import { ancestry, type Scene } from "./geometry.ts";
import type { TransformHandle } from "./handle-motion.ts";

const handles = [
  { id: "nw", left: "0%", top: "0%", axis: 1 },
  { id: "n", left: "50%", top: "0%", axis: 2 },
  { id: "ne", left: "100%", top: "0%", axis: 3 },
  { id: "e", left: "100%", top: "50%", axis: 0 },
  { id: "sw", left: "0%", top: "100%", axis: 3 },
  { id: "s", left: "50%", top: "100%", axis: 2 },
  { id: "w", left: "0%", top: "50%", axis: 0 },
  { id: "se", left: "100%", top: "100%", axis: 1 },
  { id: "rotate", left: "50%", top: "calc(-26 * var(--canvas-pixel))", axis: 0 },
] satisfies readonly { id: TransformHandle; left: string; top: string; axis: number }[];

/** Only controls rendered by the selection can start a transform. */
export function handleAt(target: EventTarget) {
  if (!(target instanceof HTMLElement)) return undefined;

  return handles.find((handle) => handle.id === target.dataset.handle)?.id;
}

const cursors = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];

/** Align cursor directions with the nearest screen axis through rotated ancestors. */
export function TransformHandles({
  layer,
  zoom,
  scene,
}: {
  layer?: LayerId;
  zoom: number;
  scene: Scene;
}) {
  const degrees =
    layer === undefined ? 0 : ancestry(scene, layer).reduce((sum, item) => sum + item.rotation, 0);

  const turn = Math.round(degrees / 45) % cursors.length;

  return handles.map(({ id, left, top, axis }) => {
    const cursor =
      id === "rotate" ? "grab" : cursors[(axis + turn + cursors.length) % cursors.length];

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
