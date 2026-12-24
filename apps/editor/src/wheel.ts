import { zoomAt, type Camera, type Point } from "@draftroom/core";

/** Cursor and deltas are in viewport-local CSS pixels. */
export type WheelInput = {
  readonly at: Point;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly pinch: boolean;
  readonly horizontal: boolean;
};

export type WheelOptions = {
  readonly zoom: boolean;
  readonly invert: boolean;
};

// Preserve the existing pinch curve. A 100 px upward scroll multiplies zoom by about 1.49.
const zoomScaleDivisor = 250;

function zoomWheel(camera: Camera, at: Point, deltaY: number): Camera {
  if (deltaY === 0) return camera;
  const next = zoomAt(camera, at, Math.exp(-deltaY / zoomScaleDivisor));

  return next.zoom === camera.zoom ? camera : next;
}

/** Shift and pinch override wheel preferences. Only plain vertical input can be inverted. */
export function wheelCamera(camera: Camera, input: WheelInput, options: WheelOptions): Camera {
  if (input.pinch) return zoomWheel(camera, input.at, input.deltaY);

  if (input.horizontal) {
    const deltaX = input.deltaX !== 0 ? input.deltaX : input.deltaY;
    const x = camera.x - deltaX;

    return x === camera.x ? camera : { ...camera, x };
  }

  if (options.zoom && input.deltaX === 0)
    return zoomWheel(camera, input.at, options.invert ? -input.deltaY : input.deltaY);

  const x = camera.x - input.deltaX;
  const y = camera.y - input.deltaY;

  return x === camera.x && y === camera.y ? camera : { ...camera, x, y };
}
