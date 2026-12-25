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
import { ColorPicker } from "./color-picker.tsx";
import { NumberField, SelectField, update } from "./inspector-fields.tsx";

const styleChoices = outlineStyles.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

/** Inspector panel for editing a layer's CSS outline separately from its border. */
export function OutlineControls({
  layer,
  sample,
  setColor,
}: {
  readonly layer: Layer;
  readonly sample: (channel: PaintChannel) => void;
  readonly setColor: (channel: PaintChannel, color: string) => void;
}): ReactElement {
  const outline = outlineOf(layer.outline);
  const enabled = visibleOutline(outline) !== undefined;
  const toggleWidth = outline.width > 0 ? outline.width : 1;

  function change(patch: Partial<Outline>) {
    const shown = patch.width === undefined && patch.offset === undefined ? {} : { enabled: true };
    const next: Outline = { ...outline, ...shown, ...patch };
    update(layer.id, { outline: next });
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
          aria-pressed={enabled}
          title={enabled ? "Hide outline" : "Show outline"}
          onClick={() =>
            update(layer.id, { outline: { ...outline, width: toggleWidth, enabled: !enabled } })
          }
        >
          {enabled ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
        </button>
      </div>
      <div className="fields paint-fields stroke-fields">
        <ColorPicker
          enabled={enabled}
          label="Outline"
          value={outline.color}
          onCommit={(color) => setColor("outline", color)}
        />
        <NumberField
          label="Outline width"
          caption="Width"
          value={outline.width}
          min={0}
          onCommit={(width) => change({ width })}
        />
        <NumberField
          label="Outline opacity"
          caption="α %"
          value={(outline.opacity ?? 1) * 100}
          min={0}
          max={100}
          onCommit={(percent) => change({ opacity: percent / 100 })}
        />
        <SelectField
          label="Outline style"
          options={styleChoices}
          value={outline.style ?? "solid"}
          onChange={(style) => change({ style })}
        />
        <NumberField
          label="Outline offset"
          caption="Offset"
          value={outline.offset ?? 0}
          min={-1000}
          onCommit={(offset) => change({ offset })}
        />
      </div>
    </section>
  );
}
