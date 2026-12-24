import { Predicate } from "effect";
import { ArrowLeftRight, Eye, EyeOff, Pipette } from "lucide-react";
import {
  blendModes,
  ColorTokenId,
  paintEdits,
  type PaintChannel,
  type DesignFile,
  strokeOf,
  strokePatch,
  visibleStroke,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { TokenControls } from "./token-controls.tsx";
import { ShadowControls } from "./shadow-controls.tsx";
import { GradientControls } from "./gradient-controls.tsx";
import { changeFill, gradientCss, type Gradient } from "./gradients.ts";
import {
  OpacityInput,
  NumberField,
  update,
  SelectField,
  type Choice,
} from "./inspector-fields.tsx";

import { styleCommands, styleKeys, type StyleAction } from "./layer-transfer.ts";
import { session } from "./session.ts";

const fills: readonly Choice<Gradient["kind"] | "solid">[] = [
  { value: "solid", label: "Solid" },
  { value: "linear", label: "Linear gradient" },
  { value: "radial", label: "Radial gradient" },
  { value: "conic", label: "Conic gradient" },
];

const blends = blendModes.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1).replaceAll("-", " "),
}));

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

export type GradientMode = { readonly active: boolean; readonly toggle: () => void };

/** A shared swap command applies to each selected layer's own paints. */
export function PaintControls({
  colorTokens,
  gradientMode,
  styles,
  layers,
  selection,
  swap,
  sample,
}: {
  colorTokens: DesignFile["colorTokens"];
  gradientMode: GradientMode;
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
              disabled={
                !layers.some((layer) => layer.group !== true && Predicate.isString(layer.fill))
              }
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
        <div className={single ? "fields paint-fields" : undefined}>
          {single ? (
            <SelectField
              label="Fill type"
              value={Predicate.isString(first.fill) ? "solid" : first.fill.kind}
              options={fills}
              onChange={(kind) =>
                update(first.id, { fill: changeFill(first.fill, kind), fillEnabled: true })
              }
            />
          ) : null}
          {single ? (
            Predicate.isString(first.fill) ? (
              <label className={fill ? "field" : "field fill-off"}>
                <input
                  type="color"
                  aria-label="Color"
                  value={first.fill}
                  onChange={(e) => setColor("fill", e.currentTarget.value)}
                />
                {first.fill.slice(1).toUpperCase()}
              </label>
            ) : (
              <div className={fill ? "gradient-swatch" : "gradient-swatch fill-off"}>
                <div style={{ backgroundImage: gradientCss(first.fill, first.fillOpacity) }} />
              </div>
            )
          ) : null}
          {single ? (
            <NumberField
              label="Fill opacity"
              caption="Fill %"
              value={(first.fillOpacity ?? 1) * 100}
              max={100}
              onCommit={(value) => update(first.id, { fillOpacity: value / 100 })}
            />
          ) : (
            <OpacityInput layers={layers} selection={selection} />
          )}
          {single && !Predicate.isString(first.fill) ? (
            <>
              <button
                className="edit-gradient"
                type="button"
                aria-pressed={gradientMode.active}
                aria-label="Edit gradient on canvas"
                aria-keyshortcuts="G"
                disabled={!fill}
                onClick={gradientMode.toggle}
              >
                {gradientMode.active ? "Done editing" : "Edit on canvas"}
                <kbd>G</kbd>
              </button>
              <GradientControls gradient={first.fill} id={first.id} />
            </>
          ) : null}
        </div>
        {single && Predicate.isString(first.fill) ? (
          <TokenControls<ColorTokenId, string>
            key={JSON.stringify([first.id, first.fillToken])}
            layerId={first.id}
            binding={first.fillToken}
            kind="color"
            tokens={colorTokens ?? []}
            identify={(id) => ColorTokenId.make(id)}
            dispatch={session.colorToken}
            renderFields={(value, change) => (
              <label className="field">
                <input
                  type="color"
                  aria-label="Token color"
                  value={value}
                  onChange={(e) => change(e.currentTarget.value)}
                />
                {value.toUpperCase()}
              </label>
            )}
          />
        ) : null}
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
          <div className="fields paint-fields stroke-fields">
            <label className={enabled ? "field" : "field fill-off"}>
              <input
                type="color"
                aria-label={text ? "Text stroke color" : "Border color"}
                value={stroke.color}
                onChange={(e) => setColor("stroke", e.currentTarget.value)}
              />
              {stroke.color.slice(1).toUpperCase()}
            </label>
            <NumberField
              label={text ? "Text stroke width" : "Border width"}
              value={stroke.width}
              onCommit={(next) =>
                update(first.id, strokePatch(first, { ...stroke, enabled: true, width: next }))
              }
            />
            <NumberField
              label={text ? "Text stroke opacity" : "Border opacity"}
              caption="Opacity %"
              value={(stroke.opacity ?? 1) * 100}
              max={100}
              onCommit={(value) =>
                update(first.id, strokePatch(first, { ...stroke, opacity: value / 100 }))
              }
            />
          </div>
        </section>
      ) : null}
      {single ? (
        <section className="compositing">
          <h2>Layer effects</h2>
          <div className="fields">
            <SelectField
              label="Blend mode"
              options={blends}
              value={first.blendMode ?? "normal"}
              onChange={(blendMode) => update(first.id, { blendMode })}
            />
            <OpacityInput layers={layers} selection={selection} />
            <NumberField
              label="Layer blur"
              caption="Blur"
              value={first.blur ?? 0}
              onCommit={(blur) => update(first.id, { blur })}
            />
            <NumberField
              label="Backdrop blur"
              value={first.backdropBlur ?? 0}
              onCommit={(backdropBlur) => update(first.id, { backdropBlur })}
            />
          </div>
        </section>
      ) : null}
      {single ? <ShadowControls layer={first} /> : null}
    </>
  );
}
