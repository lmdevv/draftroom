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
import { colorPreview } from "./color-preview.ts";
import { SharedColor } from "./mixed-controls.tsx";
import { editLayers, layerEdits, shared } from "./inspector-selection.ts";
import { NumberField, SelectField } from "./inspector-fields.tsx";
import { session } from "./session.ts";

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

  function outlineEdits(patch: Partial<Outline>, enableWidth = false) {
    return layerEdits(layers, (layer) => {
      const current = outlineOf(layer.outline);
      const width = enableWidth && current.width === 0 ? 1 : (patch.width ?? current.width);

      const shown =
        patch.width !== undefined || patch.offset !== undefined || enableWidth
          ? { enabled: true }
          : {};

      return { outline: { ...current, ...shown, ...patch, width } };
    });
  }

  function change(patch: Partial<Outline>, mergeKey?: string) {
    const edits = outlineEdits(patch);

    if (edits.size > 0)
      session.dispatch(
        { kind: "change", edits },
        mergeKey === undefined ? {} : { merge: mergeKey },
      );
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
          slotId="outline"
          enabled={enabled !== false}
          label="Outline"
          value={shared(layers, (layer) => outlineOf(layer.outline).color)}
          opacity={shared(layers, (layer) => outlineOf(layer.outline).opacity ?? 1) ?? 1}
          onPreview={({ color, opacity }) =>
            colorPreview.setLayers(
              outlineEdits({ color, ...(opacity !== undefined && { opacity }) }, true),
            )
          }
          onCommitPaint={({ color, opacity }, mergeKey) => {
            const edits = outlineEdits({ color, ...(opacity !== undefined && { opacity }) }, true);

            if (edits.size > 0)
              session.dispatch(
                { kind: "change", edits },
                mergeKey === undefined ? {} : { merge: mergeKey },
              );
          }}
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
