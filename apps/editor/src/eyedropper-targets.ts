import { Equal } from "effect";
import {
  canStyleLayer,
  orderedFills,
  primaryIndex,
  samePaint,
  svgGroupIds,
  type Layer,
  type PaintChannel,
  type Sheet,
} from "@draftroom/core";
import { paintLayer, paintRow } from "./fill-stack.ts";

export type SampleTarget = PaintChannel | "clipboard";

type SampleTargetProblem = "deleted" | "locked" | "changed";

type SampleTargetsResult =
  | { readonly ok: true; readonly layers: readonly Layer[] }
  | { readonly ok: false; readonly reason: SampleTargetProblem };

/** Human-readable notice when a target layer changes or disappears while sampling. */
export function sampleTargetNotice(reason: SampleTargetProblem): string {
  switch (reason) {
    case "deleted":
      return "The target layer was deleted.";
    case "locked":
      return "The target layer was locked.";
    case "changed":
      return "The target fill changed meanwhile.";
  }

  return reason satisfies never;
}

function sameTargetPaint(
  current: Layer,
  expected: Layer,
  target: PaintChannel,
  fillIndex: number | undefined,
): boolean {
  switch (target) {
    case "fill":
      return (
        orderedFills(current).length === orderedFills(expected).length &&
        primaryIndex(current) === primaryIndex(expected) &&
        samePaint(paintLayer(current, fillIndex), paintLayer(expected, fillIndex))
      );
    case "outline":
      return Equal.equals(current.outline, expected.outline);
    case "stroke":
      return (
        Equal.equals(current.border, expected.border) &&
        Equal.equals(current.textStroke, expected.textStroke)
      );
    case "right":
    case "bottom":
    case "left":
      return Equal.equals(current.border, expected.border);
  }

  return target satisfies never;
}

/**
 * Verify that every non-group target layer still exists, is unlocked (including its ancestors),
 * and still holds the paint left by this sampling session. Edits to unrelated layers pass.
 */
export function resolveSampleTargets(
  sheet: Sheet,
  expected: readonly Layer[],
  target: SampleTarget,
  fillIndex: number,
): SampleTargetsResult {
  if (target === "clipboard") return { ok: true, layers: [] };

  const locked = new Set<Layer["id"]>();
  const byId = new Map<Layer["id"], Layer>();

  for (const layer of sheet.layers) {
    byId.set(layer.id, layer);

    if (layer.locked || (layer.parent !== null && locked.has(layer.parent))) {
      locked.add(layer.id);
    }
  }

  const svgGroups = svgGroupIds(sheet.layers);
  const expectedIndex = target === "fill" ? paintRow(expected, fillIndex, svgGroups) : undefined;
  const live: Layer[] = [];

  for (const previous of expected) {
    if (!canStyleLayer(previous, svgGroups)) continue;
    const current = byId.get(previous.id);

    if (current === undefined) return { ok: false, reason: "deleted" };

    if (locked.has(current.id)) return { ok: false, reason: "locked" };

    if (!sameTargetPaint(current, previous, target, expectedIndex)) {
      return { ok: false, reason: "changed" };
    }

    live.push(current);
  }

  return { ok: true, layers: live };
}
