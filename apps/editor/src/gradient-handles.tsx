import { paintLayer, paintPatch } from "./fill-stack.ts";
import type { Layer, Point, Command } from "@draftroom/core";
import { paddingBox, insideParent, localPoint, type Scene } from "./geometry.ts";
import { isGradient, type Gradient } from "./gradients.ts";
import { dragGradient, gradientTrack, type GradientHandle } from "./gradient-motion.ts";
import "./gradient-handles.css";

function handleAt(target: EventTarget): GradientHandle | undefined {
  if (!(target instanceof HTMLElement)) return undefined;
  const kind = target.dataset.gradientHandle;

  if (kind === "center" || kind === "angle") return { kind };
  const index = Number(target.dataset.gradientStop);

  return Number.isInteger(index) && index >= 0 ? { kind: "stop", index } : undefined;
}

const percent = (value: number) => String(Number(value.toFixed(1))) + "%";

function reading(handle: GradientHandle, fill: Gradient) {
  if (handle.kind === "stop") {
    const stop = fill.stops[handle.index];

    return stop ? percent(stop.position) : undefined;
  }

  if (handle.kind === "center" && fill.kind !== "linear")
    return percent(fill.x) + " · " + percent(fill.y);

  return fill.kind === "radial" ? undefined : String(Number(fill.angle.toFixed(1))) + "°";
}

/** Capture measured layer coordinates once so previews never accumulate rounding errors. */
export function gradientDrag(
  scene: Scene,
  layer: Layer,
  zoom: number,
  target: EventTarget,
  start: Point,
  index: number,
) {
  const handle = handleAt(target);
  const { fill, fillEnabled } = paintLayer(layer, index);

  if (!handle || !isGradient(fill) || fillEnabled === false) return undefined;
  const { width, height } = paddingBox(layer);
  const track = gradientTrack(fill, width, height, zoom);
  const origin = handle.kind === "stop" ? track.stops[handle.index] : track[handle.kind];

  if (!origin) return undefined;
  const local = localPoint(layer);
  const at = (world: Point) => local(insideParent(scene, layer.parent, world));
  const from = at(start);

  return (end: Point, shift: boolean, free: boolean) => {
    const to = at(end);
    const point = { x: origin.x + (to.x - from.x), y: origin.y + (to.y - from.y) };
    const next = dragGradient(fill, width, height, zoom, handle, point, { shift, free });

    if (next.fill === fill) return null;

    const motion: Command = {
      kind: "change",
      edits: new Map([[layer.id, paintPatch(layer, index, { fill: next.fill })]]),
    };

    return {
      motion,
      guides: null,
      gradient: { snapped: next.snapped, value: reading(handle, next.fill) },
    };
  };
}

// Stack coincident stops perpendicular to the line. Dragging still uses the original track.
function separateStops(track: ReturnType<typeof gradientTrack>, zoom: number) {
  const dx = track.end.x - track.start.x;
  const dy = track.end.y - track.start.y;
  const length = Math.hypot(dx, dy);

  if (length === 0) return track.stops;

  let depth = 0;

  return track.stops.map((point, index) => {
    const previous = track.stops[index - 1];
    depth = previous && previous.x === point.x && previous.y === point.y ? depth + 1 : 0;
    const offset = (depth * (track.angle === undefined ? -18 : 18)) / (length * zoom);

    return { x: point.x - dy * offset, y: point.y + dx * offset };
  });
}

/** Render controls in the measured selection overlay, outside all export and sample trees. */
export function GradientHandles({ layer, zoom }: { layer: Layer; zoom: number }) {
  const { fill } = layer;

  if (!isGradient(fill) || layer.fillEnabled === false) return null;
  const { width, height } = paddingBox(layer);
  const track = gradientTrack(fill, width, height, zoom);
  const { start, end, center, angle } = track;

  const place = (at: Point) => ({
    left: at.x,
    top: at.y,
    transform: "translate(-50%,-50%) scale(" + String(1 / zoom) + ")",
  });

  return (
    <div className="gradient-handles">
      <svg width={width} height={height} aria-hidden="true">
        {fill.kind === "conic" ? (
          <circle cx={center.x} cy={center.y} r={track.radius} />
        ) : (
          <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
        )}
        {angle ? (
          <line
            x1={center.x}
            y1={center.y}
            x2={angle.x}
            y2={angle.y}
            strokeDasharray={String(4 / zoom)}
          />
        ) : null}
      </svg>
      {angle ? (
        <span
          title="Drag to turn the gradient · Shift snaps to 15°"
          data-gradient-handle="angle"
          style={place(angle)}
        />
      ) : null}
      {fill.kind === "linear" ? null : (
        <span title="Drag gradient center" data-gradient-handle="center" style={place(center)} />
      )}
      {separateStops(track, zoom).map((point, index) => (
        <span
          key={index}
          data-gradient-stop={index}
          title={"Stop " + String(index + 1) + " · " + String(fill.stops[index]?.position) + "%"}
          style={{ ...place(point), backgroundColor: fill.stops[index]?.color }}
        />
      ))}
    </div>
  );
}
