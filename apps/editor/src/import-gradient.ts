import { cssColor } from "./import-type.ts";
import type { ColorStop, Gradient } from "./gradients.ts";

type Location = Pick<ColorStop, "color" | "opacity"> & { position: number | undefined };

const directions: ReadonlyMap<string, number> = new Map([
  ["to top", 0],
  ["to right", 90],
  ["to bottom", 180],
  ["to left", 270],
]);

function stop(value: string): Location | undefined {
  const part = /^([a-z]+|rgba?\([^)]+\))(?: (\d+(?:\.\d+)?)%)?$/i.exec(value);

  if (part === null) return undefined;
  const name = part[1];

  if (name === undefined) return undefined;
  const position = part[2] === undefined ? undefined : Number(part[2]);

  if (position !== undefined && position > 100) return undefined;

  if (name === "transparent") return { color: "#000000", opacity: 0, position };
  const rgba = /^rgba\((\d+, \d+, \d+), ([\d.]+)\)$/.exec(name);
  const color = cssColor(rgba ? "rgb(" + rgba[1] + ")" : name, "opaque");

  if (color === undefined) return undefined;

  return { color, opacity: rgba ? Number(rgba[2]) : 1, position };
}

// CSS distributes omitted stops evenly between their positioned neighbors.
function resolveStops(parts: readonly string[]): ColorStop[] | undefined {
  if (parts.length < 2) return undefined;
  const result: ColorStop[] = [];
  const pending: Location[] = [];
  let start = 0;

  for (const [index, part] of parts.entries()) {
    const current = stop(part);

    if (!current) return undefined;
    pending.push(current);

    const end =
      current.position ?? (index === 0 ? 0 : index === parts.length - 1 ? 100 : undefined);

    if (end === undefined) continue;

    if (end < start) return undefined;

    for (const [i, item] of pending.entries()) {
      result.push({
        ...item,
        position:
          i + 1 === pending.length ? end : start + ((end - start) * (i + 1)) / pending.length,
      });
    }

    start = end;
    pending.length = 0;
  }

  return result;
}

/** Decode the browser's normalized CSS image. Reject extra backgrounds and unsupported units. */
export function importGradient(image: string): Gradient | undefined {
  const match = /^(linear|radial|conic)-gradient\((.*)\)$/.exec(image);

  if (match === null) return undefined;
  const body = match[2];

  if (body === undefined || body === "") return undefined;
  // Normalized rgb() components contain commas of their own.
  const parts: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < body.length; i++) {
    if (body[i] === "(") depth++;

    if (body[i] === ")") depth--;

    if (depth < 0 || depth > 1) return undefined;

    if (body[i] === "," && depth === 0) {
      parts.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }

  if (depth !== 0) return undefined;
  parts.push(body.slice(start).trim());
  const first = parts[0];

  if (first === undefined) return undefined;
  const head = stop(first) === undefined ? first : "";
  const stops = resolveStops(head === "" ? parts : parts.slice(1));

  if (!stops) return undefined;

  if (match[1] === "linear") {
    const angle =
      head === "" ? 180 : (directions.get(head) ?? Number(/^(-?[\d.]+)deg$/.exec(head)?.[1]));

    return Number.isFinite(angle) ? { kind: "linear", angle, stops } : undefined;
  }

  const spec = /^(?:(circle|ellipse)|from (-?[\d.]+)deg)?(?:\s?at ([\d.]+)% ([\d.]+)%)?$/.exec(
    head,
  );

  if (!spec) return undefined;
  const x = Number(spec[3] ?? 50);
  const y = Number(spec[4] ?? 50);

  if (!(x >= 0 && x <= 100 && y >= 0 && y <= 100)) return undefined;

  if (match[1] === "radial" && spec[2] === undefined)
    return { kind: "radial", contour: spec[1] === "circle" ? "circle" : "ellipse", x, y, stops };
  const angle = Number(spec[2] ?? 0);

  return match[1] === "conic" && spec[1] === undefined && Number.isFinite(angle)
    ? { kind: "conic", angle, x, y, stops }
    : undefined;
}
