import { ColorPicker } from "./color-picker.tsx";
import type { ColorPanelTokenTarget } from "./color-panel-target.ts";
import { colorPreview } from "./color-preview.ts";
import { ColorTokenControl } from "./color-token-control.tsx";
import { newShadow, type DesignFile, type Layer, type Shadow } from "@draftroom/core";
import { Struct } from "effect";
import { ArrowUp, ArrowDown, Eye, EyeOff, Minus, Plus } from "lucide-react";
import { editLayers, layerEdits, shared } from "./inspector-selection.ts";
import { NumberField } from "./inspector-fields.tsx";
import { ReorderHandle, useReorderDrag } from "./reorder-list.tsx";
import { session } from "./session.ts";
import { ShadowTypeMenu } from "./shadow-type-menu.tsx";

const metrics = [
  ["x", "X"],
  ["y", "Y"],
  ["blur", "Blur"],
  ["spread", "Spread"],
] as const;

const outerNames = { box: "Box shadow", drop: "Drop shadow", mixed: "Outer shadow" } as const;

/** Edit the stack in CSS paint order. Hidden entries retain all their settings. */
export function ShadowControls({
  design,
  layers,
  shadows,
}: {
  design: DesignFile;
  layers: readonly Layer[];
  shadows: NonNullable<Layer["shadows"]>;
}) {
  const type = shared(layers, (layer) => layer.shadowType ?? "box");
  const dropped = type === "drop";

  const save = (next: readonly Shadow[], mergeKey?: string) =>
    editLayers(layers, () => ({ shadows: next }), mergeKey);

  const moveShadow = (from: number, to: number) => {
    const item = shadows[from];

    if (item === undefined || from === to || to < 0 || to >= shadows.length) return;
    save(shadows.toSpliced(from, 1).toSpliced(to, 0, item));
  };

  const reorder = useReorderDrag(shadows.length, moveShadow);

  const previewShadows = (next: readonly Shadow[]) =>
    colorPreview.setLayers(layerEdits(layers, () => ({ shadows: next })));

  return (
    <section className="shadow-controls">
      <div className="fill-head">
        <h2>Shadows</h2>
        <ShadowTypeMenu layers={layers} />
        <button
          className="fill-toggle"
          title="Add shadow"
          aria-label="Add shadow"
          onClick={() =>
            // A path has no box, so a box shadow on one would never paint.
            editLayers(layers, (layer) => ({
              shadows: [...shadows, newShadow],
              ...(layer.kind === "Path" &&
                layer.shadowType === undefined &&
                shadows.length === 0 && { shadowType: "drop" as const }),
            }))
          }
        >
          <Plus />
        </button>
      </div>
      <div className="shadow-list" ref={reorder.listRef}>
        {shadows.map((shadow, index) => {
          const name = "Shadow " + String(index + 1);

          const change = (patch: Partial<Shadow>, mergeKey?: string, detachToken = false) => {
            const base =
              detachToken || (patch.color !== undefined && patch.colorToken === undefined)
                ? Struct.omit(shadow, ["colorToken"])
                : shadow;

            save(shadows.with(index, { ...base, ...patch }), mergeKey);
          };

          const move = (to: number) => moveShadow(index, to);

          const shadowTokenTarget: ColorPanelTokenTarget = {
            label: name + " token",
            binding: shadow.colorToken,
            tokens: design.colorTokens ?? [],
            onSelect: (tokenId, resolved) => change({ color: resolved, colorToken: tokenId }),
            onDetach: () => change({}, undefined, true),
            onCreate: (id, tokenName) =>
              session.createAndLinkColorToken({
                id,
                name: tokenName,
                value: shadow.color,
                edits: (tokenId) =>
                  layerEdits(layers, () => ({
                    shadows: shadows.with(index, {
                      ...shadow,
                      color: shadow.color,
                      colorToken: tokenId,
                    }),
                  })),
              }),
          };

          return (
            <fieldset
              key={name}
              aria-label={name}
              className="inspector-set reorder-row"
              data-shadow-index={index}
              {...reorder.rowProps(index)}
            >
              <div className="fill-head">
                <ReorderHandle
                  className="shadow-handle"
                  {...reorder.handleProps(index, "Reorder shadow " + String(index + 1))}
                />
                <strong>{name}</strong>
                <button
                  className="fill-toggle"
                  title="Move up"
                  aria-label="Move up"
                  disabled={index === 0}
                  onClick={() => move(index - 1)}
                >
                  <ArrowUp />
                </button>
                <button
                  className="fill-toggle"
                  title="Move down"
                  aria-label="Move down"
                  disabled={index === shadows.length - 1}
                  onClick={() => move(index + 1)}
                >
                  <ArrowDown />
                </button>
                <button
                  className="fill-toggle"
                  title={shadow.visible ? "Hide shadow" : "Show shadow"}
                  aria-label="Show shadow"
                  aria-pressed={shadow.visible}
                  onClick={() => change({ visible: !shadow.visible })}
                >
                  {shadow.visible ? <Eye /> : <EyeOff />}
                </button>
                <button
                  className="fill-toggle"
                  title="Remove shadow"
                  aria-label="Remove shadow"
                  onClick={() => save(shadows.toSpliced(index, 1))}
                >
                  <Minus />
                </button>
              </div>
              <div className={shadow.visible ? "fields" : "fields fill-off"}>
                <label className="field frame-select">
                  <span>Type</span>
                  <select
                    aria-label={name + " type"}
                    value={shadow.inset ? "inner" : "drop"}
                    onChange={(event) => change({ inset: event.currentTarget.value === "inner" })}
                  >
                    <option value="drop">{outerNames[type ?? "mixed"]}</option>
                    <option value="inner">Inner shadow</option>
                  </select>
                </label>
                {metrics.map(([key, caption]) =>
                  // CSS drop shadows cannot spread. The saved value returns with a box shadow.
                  key === "spread" && dropped && !shadow.inset ? null : (
                    <NumberField
                      key={key}
                      label={name + " " + caption}
                      caption={caption}
                      value={shadow[key]}
                      min={key === "blur" ? 0 : Number.MIN_SAFE_INTEGER}
                      onCommit={(value) => change({ [key]: value })}
                    />
                  ),
                )}
                <div className="color-token-row">
                  <ColorPicker
                    label={name}
                    value={shadow.color}
                    panel={{
                      id: "shadow:" + String(index),
                      opacity: shadow.opacity,
                      place: {
                        others: shadows.toSpliced(index, 1),
                        settings: Struct.omit(shadow, ["color", "colorToken", "opacity"]),
                      },
                      onPreview: (next) =>
                        previewShadows(
                          shadows.with(index, {
                            ...(next.color !== undefined
                              ? Struct.omit(shadow, ["colorToken"])
                              : shadow),
                            ...next,
                          }),
                        ),
                      onCommit: change,
                      token: shadowTokenTarget,
                    }}
                    onCommit={(color) => change({ color })}
                  />
                  <ColorTokenControl {...shadowTokenTarget} value={shadow.color} design={design} />
                </div>
                <NumberField
                  label={name + " opacity"}
                  caption="α %"
                  percentage
                  max={100}
                  value={shadow.opacity * 100}
                  onCommit={(value) => change({ opacity: value / 100 })}
                />
              </div>
            </fieldset>
          );
        })}
      </div>
    </section>
  );
}
