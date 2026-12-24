import { ArrowLeftRight, Eye, EyeOff, Pipette } from "lucide-react";
import {
  paintEdits,
  type PaintChannel,
  strokeOf,
  strokePatch,
  visibleStroke,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { OpacityInput, SpacingInput, update } from "./inspector-fields.tsx";

import { styleCommands, styleKeys, type StyleAction } from "./layer-transfer.ts";
import { session } from "./session.ts";

export function SampleButton({ name, sample }: { name: string; sample: () => void }) {
  return (
    <button type="button" className="fill-toggle" aria-label={name} title={name} onClick={sample}>
      <Pipette aria-hidden="true" />
    </button>
  );
}

function PaintToggle({
  name,
  enabled,
  toggle,
}: {
  name: string;
  enabled: boolean;
  toggle: () => void;
}) {
  return (
    <button
      type="button"
      className="fill-toggle"
      aria-label={"Show " + name}
      aria-pressed={enabled}
      title={(enabled ? "Hide " : "Show ") + name}
      onClick={toggle}
    >
      {enabled ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
    </button>
  );
}

/** A shared swap command applies to each selected layer's own paints. */
export function PaintControls({
  styles,
  layers,
  selection,
  swap,
  sample,
}: {
  styles: (action: StyleAction) => void;
  layers: readonly Layer[];
  selection: ReadonlySet<LayerId>;
  swap: () => void;
  sample: (channel: PaintChannel) => void;
}) {
  const first = layers[0];

  if (first === undefined) return null;
  const single = layers.length === 1 && first.group !== true;
  const text = first.kind === "Text";
  const fill = first.fillEnabled !== false;
  const stroke = strokeOf(first);
  const enabled = visibleStroke(stroke) !== undefined;
  const width = stroke.width > 0 ? stroke.width : 1;
  const editable = layers.some((layer) => layer.group !== true);

  function setColor(channel: PaintChannel, color: string) {
    const edits = paintEdits(layers, channel, color);

    if (edits.size > 0) session.dispatch({ kind: "change", edits });
  }

  return (
    <>
      <section>
        <div className="fill-head">
          <h2>{single ? (text ? "Color" : "Fill") : "Opacity"}</h2>
          {editable ? <SampleButton name="Sample fill" sample={() => sample("fill")} /> : null}
          {editable ? (
            <button
              type="button"
              className="fill-toggle"
              aria-label="Swap fill and stroke"
              aria-keyshortcuts="Shift+X"
              title="Swap fill and stroke (Shift+X)"
              onClick={swap}
            >
              <ArrowLeftRight aria-hidden="true" />
            </button>
          ) : null}
          {single ? (
            <PaintToggle
              name="fill"
              enabled={fill}
              toggle={() => update(first.id, { fillEnabled: !fill })}
            />
          ) : null}
        </div>
        <div className={single ? "fields" : undefined}>
          {single ? (
            <label className={fill ? "field" : "field fill-off"}>
              <input
                type="color"
                aria-label="Color"
                value={first.fill}
                onChange={(e) => setColor("fill", e.currentTarget.value)}
              />
              {first.fill.slice(1).toUpperCase()}
            </label>
          ) : null}
          <OpacityInput layers={layers} selection={selection} />
        </div>
        {editable ? (
          <div className="wrap-actions">
            {styleCommands.map(({ action, label, key }) => (
              <button
                key={action}
                type="button"
                title={label + " (Alt+Shift+" + key + " / ⌘⌥" + key + ")"}
                aria-keyshortcuts={styleKeys(key)}
                disabled={action === "copyStyles" && selection.size !== 1}
                onClick={() => styles(action)}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </section>
      {single ? (
        <section>
          <div className="fill-head">
            <h2>{text ? "Text stroke" : "Border"}</h2>
            <SampleButton
              name={text ? "Sample text stroke" : "Sample border"}
              sample={() => sample("stroke")}
            />
            <PaintToggle
              name={text ? "text stroke" : "border"}
              enabled={enabled}
              toggle={() =>
                update(first.id, strokePatch(first, { ...stroke, width, enabled: !enabled }))
              }
            />
          </div>
          <div className="fields">
            <label className={enabled ? "field" : "field fill-off"}>
              <input
                type="color"
                aria-label={text ? "Text stroke color" : "Border color"}
                value={stroke.color}
                onChange={(e) => setColor("stroke", e.currentTarget.value)}
              />
              {stroke.color.slice(1).toUpperCase()}
            </label>
            <SpacingInput
              label={text ? "Text stroke width" : "Border width"}
              value={stroke.width}
              onCommit={(next) =>
                update(first.id, strokePatch(first, { color: stroke.color, width: next }))
              }
            />
          </div>
        </section>
      ) : null}
    </>
  );
}
