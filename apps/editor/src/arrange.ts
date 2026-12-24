import { visibleStroke, type Layer, type LayerId, type Patch } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { enclosingBox, relativePose } from "./hierarchy.ts";

export type Arrangement = {
  readonly axis: "x" | "y";
  readonly mode: "start" | "center" | "end" | "distribute";
};

type Span = {
  readonly layer: Layer;
  readonly start: number;
  readonly size: number;
};

// Ignore projection noise when moving between rotated frames.
const epsilon = 1e-9;

function distribute(spans: readonly Span[], shift: (span: Span, delta: number) => void) {
  if (spans.length < 3) return;
  const sorted = spans.toSorted((a, b) => a.start - b.start);
  const first = sorted[0];
  const last = sorted.at(-1);

  if (first === undefined || last === undefined) return;
  const extent = last.start - first.start;
  const preceding = sorted.slice(0, -1);
  const occupied = preceding.reduce((sum, span) => sum + span.size, 0);
  const gap = (extent - occupied) / preceding.length;
  // Equal gaps can reverse the order of tightly overlapping layers. In that
  // case distribute the leading edges instead, keeping both endpoints fixed.
  const evenStarts = preceding.some((span) => span.size + gap <= epsilon);
  let next = first.start;

  for (const span of preceding) {
    shift(span, next - span.start);
    next += evenStarts ? extent / preceding.length : span.size + gap;
  }
}

/** Siblings use parent axes. Selections crossing frames use canvas axes. */
export function arrangementEdits(
  scene: Scene,
  members: readonly Layer[],
  { axis, mode }: Arrangement,
) {
  const edits = new Map<LayerId, Patch>();
  const first = members[0];

  if (first === undefined) return edits;
  const local = members.every((member) => member.parent === first.parent);
  const dimension = axis === "x" ? "width" : "height";

  const spans: Span[] = members.map((member) => {
    const layer = scene.byId.get(member.id) ?? member;
    const pose = local ? layer : relativePose(scene, layer, null, { x: 0, y: 0 });
    const box = enclosingBox([{ ...pose, width: layer.width, height: layer.height }]);

    return { layer, start: box[axis], size: box[dimension] };
  });

  function shift({ layer }: Span, delta: number) {
    if (Math.abs(delta) <= epsilon) return;

    if (local) {
      edits.set(layer.id, { [axis]: layer[axis] + delta });

      return;
    }

    const offset = axis === "x" ? { x: delta, y: 0 } : { x: 0, y: delta };
    const { x, y } = relativePose(scene, layer, layer.parent, offset);
    const movedX = Math.abs(x - layer.x) > epsilon;
    const movedY = Math.abs(y - layer.y) > epsilon;

    if (movedX) edits.set(layer.id, movedY ? { x, y } : { x });
    else if (movedY) edits.set(layer.id, { y });
  }

  if (mode === "distribute") {
    distribute(spans, shift);

    return edits;
  }

  let min = Infinity;
  let max = -Infinity;

  if (members.length === 1) {
    const parent = first.parent === null ? undefined : scene.byId.get(first.parent);

    if (parent === undefined) return edits;
    min = 0;
    max = Math.max(0, parent[dimension] - 2 * (visibleStroke(parent.border)?.width ?? 0));
  } else {
    for (const span of spans) {
      min = Math.min(min, span.start);
      max = Math.max(max, span.start + span.size);
    }
  }

  const fraction = { start: 0, center: 0.5, end: 1 }[mode];

  for (const span of spans) {
    const target = min + (max - min - span.size) * fraction;
    shift(span, target - span.start);
  }

  return edits;
}
