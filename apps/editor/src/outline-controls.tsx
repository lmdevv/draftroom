import type { ReactElement } from "react";
import { Eye, EyeOff, Pipette } from "lucide-react";
import {
  outlineOf,
  outlineStyles,
  visibleOutline,
  type Layer,
  type Outline,
  type PaintChannel,
} from "@draftroom/core";
import { SharedColor } from "./mixed-controls.tsx";
import { editLayers, shared } from "./inspector-selection.ts";
import { NumberField, SelectField } from "./inspector-fields.tsx";

const styleChoices = outlineStyles.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

/** Inspector panel for editing a layer's CSS outline separately from its border. */
export function OutlineControls({
  layers,
  sample,
  setColor,
}: {
  readonly layers: readonly Layer[];
  readonly sample: (channel: PaintChannel) => void;
  readonly setColor: (channel: PaintChannel, color: string) => void;
}): ReactElement {
  const enabled = shared(layers, (layer) => visibleOutline(layer.outline) !== undefined);

  function change(patch: Partial<Outline>) {
    const shown = patch.width === undefined && patch.offset === undefined ? {} : { enabled: true };
    editLayers(layers, (layer) => ({
      outline: { ...outlineOf(layer.outline), ...shown, ...patch },
    }));
  }

  return (
    <section>
      <div className="fill-head">
        <h2>Outline</h2>
        <button
          type="button"
          className="fill-toggle"
          aria-label="Sample outline"
          title="Sample outline"
          onClick={() => sample("outline")}
        >
          <Pipette aria-hidden="true" />
        </button>
        <button
          type="button"
          className="fill-toggle"
          aria-label="Show outline"
          aria-pressed={enabled ?? "mixed"}
          title={enabled === true ? "Hide outline" : "Show outline"}
          onClick={() =>
            editLayers(layers, (layer) => {
              const outline = outlineOf(layer.outline);

              return {
                outline: { ...outline, width: outline.width || 1, enabled: enabled !== true },
              };
            })
          }
        >
          {enabled === true ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
        </button>
      </div>
      <div className="fields paint-fields stroke-fields">
        <SharedColor
          enabled={enabled !== false}
          label="Outline"
          value={shared(layers, (layer) => outlineOf(layer.outline).color)}
          onCommit={(color) => setColor("outline", color)}
        />
        <NumberField
          label="Outline width"
          caption="Width"
          value={shared(layers, (layer) => outlineOf(layer.outline).width)}
          min={0}
          onCommit={(width) => change({ width })}
        />
        <NumberField
          label="Outline opacity"
          caption="α %"
          percentage
          value={shared(layers, (layer) => (outlineOf(layer.outline).opacity ?? 1) * 100)}
          min={0}
          max={100}
          onCommit={(percent) => change({ opacity: percent / 100 })}
        />
        <SelectField
          label="Outline style"
          options={styleChoices}
          value={shared(layers, (layer) => outlineOf(layer.outline).style ?? "solid")}
          onChange={(style) => change({ style })}
        />
        <NumberField
          label="Outline offset"
          caption="Offset"
          value={shared(layers, (layer) => outlineOf(layer.outline).offset ?? 0)}
          min={-1000}
          onCommit={(offset) => change({ offset })}
        />
      </div>
    </section>
  );
}
