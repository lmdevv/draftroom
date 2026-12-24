import type { Layer } from "@draftroom/core";
import { ArrowUp, ArrowDown, Eye, EyeOff, Minus, Plus } from "lucide-react";
import { NumberField, update } from "./inspector-fields.tsx";

type Shadow = NonNullable<Layer["shadows"]>[number];

const initial: Shadow = {
  x: 0,
  y: 4,
  blur: 12,
  spread: 0,
  inset: false,
  visible: true,
  color: "#000000",
  opacity: 0.2,
};

const metrics = [
  ["x", "X"],
  ["y", "Y"],
  ["blur", "Blur"],
  ["spread", "Spread"],
] as const;

/** Edit the stack in CSS paint order. Hidden entries retain all their settings. */
export function ShadowControls({ layer }: { layer: Layer }) {
  const shadows = layer.shadows ?? [];
  const save = (next: readonly Shadow[]) => update(layer.id, { shadows: next });

  return (
    <section className="shadow-controls">
      <div className="fill-head">
        <h2>Shadows</h2>
        <button
          className="fill-toggle"
          title="Add shadow"
          aria-label="Add shadow"
          onClick={() => save([...shadows, initial])}
        >
          <Plus />
        </button>
      </div>
      {shadows.map((shadow, index) => {
        const name = "Shadow " + String(index + 1);

        const change = (patch: Partial<Shadow>) =>
          save(shadows.with(index, { ...shadow, ...patch }));

        const move = (to: number) => save(shadows.toSpliced(index, 1).toSpliced(to, 0, shadow));

        return (
          <fieldset key={name} aria-label={name} className="inspector-set">
            <div className="fill-head">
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
                  <option value="drop">Drop shadow</option>
                  <option value="inner">Inner shadow</option>
                </select>
              </label>
              {metrics.map(([key, caption]) => (
                <NumberField
                  key={key}
                  label={name + " " + caption}
                  caption={caption}
                  value={shadow[key]}
                  min={key === "blur" ? 0 : Number.MIN_SAFE_INTEGER}
                  onCommit={(value) => change({ [key]: value })}
                />
              ))}
              <label className="field">
                <input
                  type="color"
                  aria-label={name + " color"}
                  value={shadow.color}
                  onChange={(event) => change({ color: event.currentTarget.value })}
                />
                {shadow.color.slice(1).toUpperCase()}
              </label>
              <NumberField
                label={name + " opacity"}
                caption="α %"
                max={100}
                value={shadow.opacity * 100}
                onCommit={(value) => change({ opacity: value / 100 })}
              />
            </div>
          </fieldset>
        );
      })}
    </section>
  );
}
