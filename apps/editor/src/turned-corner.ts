import type { Layer, Patch, Point } from "@draftroom/core";

type Placed = Pick<Layer, "x" | "y" | "width" | "height" | "rotation">;

/** Where the top-left corner ends up once the layer is turned about its center. */
export function turnedCorner({ x, y, width, height, rotation }: Placed): Point {
  const angle = (rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  return {
    x: x + (width - width * cos + height * sin) / 2,
    y: y + (height - width * sin - height * cos) / 2,
  };
}

/** Move the turned corner along one axis. */
export function placeCorner(layer: Placed, axis: "x" | "y", value: number): Patch {
  return { [axis]: layer[axis] + value - turnedCorner(layer)[axis] };
}

/** Change one side and keep the turned corner where it is. */
export function resizeFromCorner(layer: Placed, side: "width" | "height", value: number): Patch {
  const from = turnedCorner(layer);
  const to = turnedCorner({ ...layer, [side]: value });

  return layer.rotation === 0
    ? { [side]: value }
    : { [side]: value, x: layer.x + from.x - to.x, y: layer.y + from.y - to.y };
}
