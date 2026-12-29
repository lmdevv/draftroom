import { zoomAt, type Camera, type Point } from "@draftroom/core";

/** Cursor and deltas are in viewport-local CSS pixels. */
export type WheelInput = {
  readonly at: Point;
  readonly deltaX: number;
  readonly deltaY: number;
  /** A trackpad pinch reports finer steps than a wheel turned with Command or Ctrl held. */
  readonly zoom: "pinch" | "wheel" | null;
  readonly horizontal: boolean;
};

export type WheelOptions = {
  readonly zoom: boolean;
  readonly invert: boolean;
};

// Measured in Paper: a pinch of 100 multiplies zoom by 4.8. A wheel moves at about a quarter of
// that speed, and one event never counts for more than 30.
const zoomPerPixel = 0.0156883;

const wheelZoomShare = 0.275;

const wheelZoomLimit = 30;

// Paper moves the canvas 1.5 times as far as a trackpad swipe, and exactly as far as a wheel notch.
const swipeSpeed = 1.5;

const longestSwipe = 100;

function zoomWheel(camera: Camera, at: Point, deltaY: number, kind: "pinch" | "wheel"): Camera {
  if (deltaY === 0) return camera;

  const travel =
    kind === "pinch"
      ? deltaY
      : Math.max(-wheelZoomLimit, Math.min(wheelZoomLimit, deltaY * wheelZoomShare));

  const next = zoomAt(camera, at, Math.exp(-travel * zoomPerPixel));

  return next.zoom === camera.zoom ? camera : next;
}

/** Shift and pinch override wheel preferences. Only plain vertical input can be inverted. */
export function wheelCamera(camera: Camera, input: WheelInput, options: WheelOptions): Camera {
  if (input.zoom !== null) return zoomWheel(camera, input.at, input.deltaY, input.zoom);

  const speed =
    Math.max(Math.abs(input.deltaX), Math.abs(input.deltaY)) <= longestSwipe ? swipeSpeed : 1;

  if (input.horizontal) {
    const deltaX = input.deltaX !== 0 ? input.deltaX : input.deltaY;
    const x = camera.x - deltaX * speed;

    return x === camera.x ? camera : { ...camera, x };
  }

  if (options.zoom && input.deltaX === 0)
    return zoomWheel(camera, input.at, options.invert ? -input.deltaY : input.deltaY, "wheel");

  const x = camera.x - input.deltaX * speed;
  const y = camera.y - input.deltaY * speed;

  return x === camera.x && y === camera.y ? camera : { ...camera, x, y };
}
