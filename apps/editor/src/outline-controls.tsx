import type { ReactElement } from "react";
import { Struct } from "effect";
import { Eye, EyeOff, Pipette } from "lucide-react";
import {
  outlineOf,
  outlineStyles,
  visibleOutline,
  type DesignFile,
  type Layer,
  type Outline,
  type PaintChannel,
} from "@draftroom/core";
import type { ColorPanelChange, ColorPanelTokenTarget } from "./color-panel-target.ts";
import { colorPreview } from "./color-preview.ts";
import { ColorTokenControl } from "./color-token-control.tsx";
import { SharedColor } from "./mixed-controls.tsx";
import {
  dispatchEdits,
  editLayers,
  layerEdits,
  savePaints,
  shared,
} from "./inspector-selection.ts";
import { NumberField, SelectField } from "./inspector-fields.tsx";
import { session } from "./session.ts";

const styleChoices = outlineStyles.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

/** Inspector panel for editing a layer's CSS outline separately from its border. */
export function OutlineControls({
  design,
  layers,
  sample,
  setColor,
}: {
  readonly design: DesignFile;
  readonly layers: readonly Layer[];
  readonly sample: (channel: PaintChannel) => void;
  readonly setColor: (channel: PaintChannel, color: string) => void;
}): ReactElement {
  const enabled = shared(layers, (layer) => visibleOutline(layer.outline) !== undefined);
  const firstColor = outlineOf(layers[0]?.outline).color;

  function outlineEdits(
    patchOf: (layer: Layer) => Partial<Outline>,
    enableWidth = false,
    detachToken = false,
  ) {
    return layerEdits(layers, (layer) => {
      const current = outlineOf(layer.outline);
      const patch = patchOf(layer);
      const width = enableWidth && current.width === 0 ? 1 : (patch.width ?? current.width);

      const base =
        detachToken || (patch.color !== undefined && patch.colorToken === undefined)
          ? Struct.omit(current, ["colorToken"])
          : current;

      const shown =
        patch.width !== undefined || patch.offset !== undefined || enableWidth
          ? { enabled: true }
          : {};

      return { outline: { ...base, ...shown, ...patch, width } };
    });
  }

  function change(patch: Partial<Outline>) {
    dispatchEdits(outlineEdits(() => patch));
  }

  /** A new color also shows the outline. An opacity leaves a hidden outline hidden. */
  const paintOutline = (next: ColorPanelChange) =>
    outlineEdits(() => next, next.color !== undefined);

  const tokenBinding = shared(layers, (layer) => outlineOf(layer.outline).colorToken);

  const tokenMixed =
    tokenBinding === undefined &&
    layers.some((layer) => outlineOf(layer.outline).colorToken !== undefined);

  const outlineTokenTarget: ColorPanelTokenTarget = {
    label: "Outline token",
    binding: tokenBinding,
    mixed: tokenMixed,
    tokens: design.colorTokens ?? [],
    onSelect: (tokenId, resolved) =>
      dispatchEdits(outlineEdits(() => ({ color: resolved, colorToken: tokenId }), true)),
    onDetach: () => dispatchEdits(outlineEdits(() => ({}), false, true)),
    onCreate: (id, name) =>
      session.createAndLinkColorToken({
        id,
        name,
        value: firstColor,
        edits: (tokenId) => outlineEdits(() => ({ color: firstColor, colorToken: tokenId }), true),
      }),
  };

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
        <div className="color-token-row">
          <SharedColor
            enabled={enabled !== false}
            label="Outline"
            value={shared(layers, (layer) => outlineOf(layer.outline).color)}
            first={firstColor}
            panel={{
              id: "outline",
              opacity: outlineOf(layers[0]?.outline).opacity ?? 1,
              opacityMixed:
                shared(layers, (layer) => outlineOf(layer.outline).opacity ?? 1) === undefined,
              onPreview: (next) => colorPreview.setLayers(paintOutline(next)),
              onCommit: (next, mergeKey) => dispatchEdits(paintOutline(next), mergeKey),
              capture: () =>
                savePaints(layers, (layer) => {
                  const { color, colorToken, opacity = 1 } = outlineOf(layer.outline);

                  return {
                    color,
                    opacity,
                    ...(colorToken !== undefined && { fillToken: colorToken }),
                  };
                }),
              onRestore: (saved) =>
                dispatchEdits(
                  outlineEdits((layer) => {
                    const savedPaint = saved.get(layer.id);

                    if (savedPaint === undefined) return {};

                    return {
                      ...(savedPaint.color !== undefined && { color: savedPaint.color }),
                      ...(savedPaint.opacity !== undefined && { opacity: savedPaint.opacity }),
                      ...(savedPaint.fillToken !== undefined && {
                        colorToken: savedPaint.fillToken,
                      }),
                    };
                  }),
                ),
              token: outlineTokenTarget,
            }}
            onCommit={(color) => setColor("outline", color)}
          />
          <ColorTokenControl {...outlineTokenTarget} value={firstColor} design={design} />
        </div>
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
