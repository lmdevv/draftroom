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
import type { ColorPanelChange } from "./color-panel-target.ts";
import { colorPreview } from "./color-preview.ts";
import { SharedColor } from "./mixed-controls.tsx";
import {
  dispatchEdits,
  editLayers,
  layerEdits,
  savePaints,
  shared,
} from "./inspector-selection.ts";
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

  function outlineEdits(patchOf: (layer: Layer) => Partial<Outline>, enableWidth = false) {
    return layerEdits(layers, (layer) => {
      const current = outlineOf(layer.outline);
      const patch = patchOf(layer);
      const width = enableWidth && current.width === 0 ? 1 : (patch.width ?? current.width);

      const shown =
        patch.width !== undefined || patch.offset !== undefined || enableWidth
          ? { enabled: true }
          : {};

      return { outline: { ...current, ...shown, ...patch, width } };
    });
  }

  function change(patch: Partial<Outline>) {
    dispatchEdits(outlineEdits(() => patch));
  }

  /** A new color also shows the outline. An opacity leaves a hidden outline hidden. */
  const paintOutline = (next: ColorPanelChange) =>
    outlineEdits(() => next, next.color !== undefined);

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
          first={outlineOf(layers[0]?.outline).color}
          panel={{
            id: "outline",
            opacity: outlineOf(layers[0]?.outline).opacity ?? 1,
            opacityMixed:
              shared(layers, (layer) => outlineOf(layer.outline).opacity ?? 1) === undefined,
            onPreview: (next) => colorPreview.setLayers(paintOutline(next)),
            onCommit: (next, mergeKey) => dispatchEdits(paintOutline(next), mergeKey),
            capture: () =>
              savePaints(layers, (layer) => {
                const { color, opacity = 1 } = outlineOf(layer.outline);

                return { color, opacity };
              }),
            onRestore: (saved) => dispatchEdits(outlineEdits((layer) => saved.get(layer.id) ?? {})),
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
