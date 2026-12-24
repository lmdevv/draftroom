import { ArrowLeftRight, Eye, EyeOff } from "lucide-react";
import { strokeOf, strokePatch, visibleStroke, type Layer, type LayerId } from "@draftroom/core";
import { OpacityInput, SpacingInput, update } from "./inspector-fields.tsx";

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
  layers,
  selection,
  swap,
}: {
  layers: readonly Layer[];
  selection: ReadonlySet<LayerId>;
  swap: () => void;
}) {
  const first = layers[0];

  if (first === undefined) return null;
  const single = layers.length === 1 && first.group !== true;
  const text = first.kind === "Text";
  const fill = first.fillEnabled !== false;
  const stroke = strokeOf(first);
  const enabled = visibleStroke(stroke) !== undefined;
  const width = stroke.width > 0 ? stroke.width : 1;

  return (
    <>
      <section>
        <div className="fill-head">
          <h2>{single ? (text ? "Color" : "Fill") : "Opacity"}</h2>
          {layers.some((layer) => layer.group !== true) ? (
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
                onChange={(e) =>
                  update(first.id, { fill: e.currentTarget.value, fillEnabled: true })
                }
              />
              {first.fill.slice(1).toUpperCase()}
            </label>
          ) : null}
          <OpacityInput layers={layers} selection={selection} />
        </div>
      </section>
      {single ? (
        <section>
          <div className="fill-head">
            <h2>{text ? "Text stroke" : "Border"}</h2>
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
                onChange={(e) =>
                  update(first.id, strokePatch(first, { color: e.currentTarget.value, width }))
                }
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
