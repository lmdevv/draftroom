import { clampZoom, type Camera, type LayerId } from "@draftroom/core";
import { ancestry, type Scene } from "./geometry.ts";
import { enclosingBox, relativePose } from "./hierarchy.ts";

function selectionBounds(scene: Scene, ids: ReadonlySet<LayerId>) {
  const boxes = [];

  for (const id of ids) {
    const layer = scene.byId.get(id);

    if (layer === undefined || ancestry(scene, id).some((ancestor) => ancestor.hidden)) continue;
    const pose = relativePose(scene, layer, null, { x: 0, y: 0 });
    boxes.push({ ...pose, width: layer.width, height: layer.height });
  }

  return boxes;
}

/** Fit rotated bounds in the measured scene. An empty selection leaves the camera alone. */
export function fit(
  scene: Scene,
  width: number,
  height: number,
  target: "page" | ReadonlySet<LayerId>,
): Camera | undefined {
  const items =
    target === "page"
      ? [...scene.byId.values()].filter((layer) => layer.parent === null && !layer.hidden)
      : selectionBounds(scene, target);

  if (items.length === 0)
    return target === "page" ? { x: width / 2, y: height / 2, zoom: 1 } : undefined;

  // Leave room for the canvas controls above and the taller drawing toolbar below.
  const box = enclosingBox(items);
  const scale = Math.min((width - 110) / box.width, (height - 145) / box.height);
  const zoom = clampZoom(target === "page" ? Math.min(1, scale) : scale);

  return {
    x: width / 2 - (box.x + box.width / 2) * zoom,
    y: height / 2 - 18 - (box.y + box.height / 2) * zoom,
    zoom,
  };
}
