import type { Layer } from "@draftroom/core";
import { Predicate } from "effect";
import { Scan } from "lucide-react";
import { expandedCorners } from "./corners.ts";
import { NumberField, update } from "./inspector-fields.tsx";

const fields = [
  ["topLeft", "Top left", "╭"],
  ["topRight", "Top right", "╮"],
  ["bottomLeft", "Bottom left", "╰"],
  ["bottomRight", "Bottom right", "╯"],
] as const;

/** Mirror the canvas positions and link from the top left in one undoable edit. */
export function CornerControls({ layer }: { layer: Layer }) {
  const { id, radius } = layer;
  const uniform = Predicate.isNumber(radius);
  const corners = expandedCorners(radius);
  const set = (next: Layer["radius"]) => update(id, { radius: next });

  return (
    <div className="corner-controls">
      <div className="corner-actions">
        {uniform ? (
          <NumberField label="radius" caption="Radius" value={radius} onCommit={set} />
        ) : (
          <span>Radius</span>
        )}
        <button
          type="button"
          aria-label="Independent corners"
          aria-pressed={!uniform}
          title={uniform ? "Edit corners independently" : "Apply top left radius to all corners"}
          onClick={() => set(uniform ? corners : corners.topLeft)}
        >
          <Scan />
        </button>
        <button
          type="button"
          aria-label="Pill corners"
          title="Pill corners (9999 px)"
          disabled={radius === 9999}
          onClick={() => set(9999)}
        >
          <span className="pill-icon" aria-hidden="true" />
        </button>
      </div>
      {uniform ? null : (
        <div className="fields">
          {fields.map(([key, name, caption]) => (
            <NumberField
              key={key}
              label={name + " radius"}
              caption={caption}
              value={corners[key]}
              onCommit={(next) => set({ ...corners, [key]: next })}
            />
          ))}
        </div>
      )}
    </div>
  );
}
