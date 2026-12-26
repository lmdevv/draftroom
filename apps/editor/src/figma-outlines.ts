/** Outlines for shapes that Figma's clipboard describes by parameters instead of geometry. */

type FigmaOutline = { readonly path: string; readonly windingRule: "NONZERO" | "EVENODD" };

type ArcData = {
  readonly startingAngle?: number;
  readonly endingAngle?: number;
  readonly innerRadius?: number;
};

type Vector = { readonly x: number; readonly y: number };

const fullTurn = Math.PI * 2;

// Figma allows up to 60 points. The limit only guards against corrupt data.
const maxPoints = 1_000;

function format(value: number): string {
  const clean = Math.abs(value) < 1e-6 ? 0 : Math.round(value * 10_000) / 10_000;

  return String(clean);
}

const pair = ({ x, y }: Vector) => format(x) + " " + format(y);

function onEllipse(width: number, height: number, angle: number, ratio = 1): Vector {
  return {
    x: (width / 2) * (1 + ratio * Math.cos(angle)),
    y: (height / 2) * (1 + ratio * Math.sin(angle)),
  };
}

/** A polygon, or a star when `innerScale` is given. The first point is at the top of the box. */
export function polygonOutline(
  width: number,
  height: number,
  count: number | undefined,
  innerScale?: number,
): FigmaOutline | undefined {
  if (count === undefined || !Number.isInteger(count) || count < 3 || count > maxPoints)
    return undefined;

  const corners = innerScale === undefined ? count : count * 2;

  const points = Array.from({ length: corners }, (_, index) =>
    onEllipse(
      width,
      height,
      (index / corners) * fullTurn - Math.PI / 2,
      index % 2 === 1 && innerScale !== undefined ? innerScale : 1,
    ),
  );

  return { path: "M" + points.map(pair).join(" L") + " Z", windingRule: "NONZERO" };
}

function arcCurves(width: number, height: number, from: number, to: number, ratio: number) {
  const steps = Math.max(1, Math.ceil(Math.abs(to - from) / (Math.PI / 2) - 1e-6));
  const sweep = (to - from) / steps;
  const handle = (4 / 3) * Math.tan(sweep / 4) * ratio;

  return Array.from({ length: steps }, (_, index) => {
    const start = from + sweep * index;
    const end = start + sweep;
    const first = onEllipse(width, height, start, ratio);
    const last = onEllipse(width, height, end, ratio);

    const controls = [
      {
        x: first.x - (width / 2) * handle * Math.sin(start),
        y: first.y + (height / 2) * handle * Math.cos(start),
      },
      {
        x: last.x + (width / 2) * handle * Math.sin(end),
        y: last.y - (height / 2) * handle * Math.cos(end),
      },
      last,
    ];

    return "C" + controls.map(pair).join(" ");
  }).join(" ");
}

/** A pie, arc or ring. Returns undefined for a plain ellipse, which stays an ellipse layer. */
export function arcOutline(
  width: number,
  height: number,
  arc: ArcData | undefined,
): FigmaOutline | undefined {
  if (arc === undefined) return undefined;
  const start = arc.startingAngle ?? 0;
  const end = arc.endingAngle ?? fullTurn;
  const inner = Math.min(1, Math.max(0, arc.innerRadius ?? 0));
  const full = Math.abs(end - start) >= fullTurn - 1e-4;
  const outerStart = "M" + pair(onEllipse(width, height, start));

  if (full) {
    if (inner === 0) return undefined;
    const stop = start + fullTurn;

    const ring = (ratio: number) =>
      "M" +
      pair(onEllipse(width, height, start, ratio)) +
      " " +
      arcCurves(width, height, start, stop, ratio) +
      " Z";

    return { path: ring(1) + " " + ring(inner), windingRule: "EVENODD" };
  }

  if (Math.abs(end - start) < 1e-6) return undefined;
  const outer = arcCurves(width, height, start, end, 1);

  const back =
    inner === 0
      ? "L" + format(width / 2) + " " + format(height / 2)
      : "L" +
        pair(onEllipse(width, height, end, inner)) +
        " " +
        arcCurves(width, height, end, start, inner);

  return { path: [outerStart, outer, back, "Z"].join(" "), windingRule: "NONZERO" };
}

/** The two strokes of a line arrow. `direction` points from the tip back along the line. */
export function arrowhead(tip: Vector, direction: Vector, strokeWeight: number) {
  const length = Math.hypot(direction.x, direction.y);

  if (length === 0) return undefined;
  // Measured in Figma: each arm is 4.5 times as long as the stroke is wide, at 45 degrees.
  const reach = (4.5 * strokeWeight * Math.SQRT1_2) / length;
  const { x, y } = direction;
  const left = { x: tip.x + (x - y) * reach, y: tip.y + (y + x) * reach };
  const right = { x: tip.x + (x + y) * reach, y: tip.y + (y - x) * reach };

  return "M" + pair(left) + " L" + pair(tip) + " L" + pair(right);
}
