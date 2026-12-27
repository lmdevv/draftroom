import type { ReactElement } from "react";
import { FlipHorizontal2, FlipVertical2, RotateCcw } from "lucide-react";
import type { Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { shared } from "./inspector-selection.ts";
import { session } from "./session.ts";
import { flipSelection, rotateSelectionQuarter } from "./transform-actions.ts";

function applyEdits(edits: ReturnType<typeof rotateSelectionQuarter>) {
  if (edits.size > 0) session.dispatch({ kind: "change", edits });
}

/** Layout panel actions for rotating by a quarter turn and flipping horizontally or vertically. */
export function TransformControls({
  scene,
  members,
}: {
  readonly scene: Scene;
  readonly members: readonly Layer[];
}): ReactElement | null {
  const first = members[0];

  if (first === undefined) return null;

  return (
    <div className="actions transform-actions" aria-label="Transform">
      <button
        type="button"
        aria-label="Rotate 90°"
        title="Rotate 90° counterclockwise"
        onClick={() => applyEdits(rotateSelectionQuarter(scene, members))}
      >
        <RotateCcw aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Flip horizontal"
        aria-pressed={shared(members, (layer) => layer.flipX === true) ?? "mixed"}
        title="Flip horizontal"
        onClick={() => applyEdits(flipSelection(scene, members, "horizontal"))}
      >
        <FlipHorizontal2 aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Flip vertical"
        aria-pressed={shared(members, (layer) => layer.flipY === true) ?? "mixed"}
        title="Flip vertical"
        onClick={() => applyEdits(flipSelection(scene, members, "vertical"))}
      >
        <FlipVertical2 aria-hidden="true" />
      </button>
    </div>
  );
}
