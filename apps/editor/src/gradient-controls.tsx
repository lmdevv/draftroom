import { ArrowLeftRight, Minus, Plus } from "lucide-react";
import type { LayerId } from "@draftroom/core";
import { NumberField, SelectField, update, type Choice } from "./inspector-fields.tsx";
import { addStop, gradientCss, type Gradient, type ColorStop } from "./gradients.ts";
import "./gradient-controls.css";

const contours: readonly Choice<"circle" | "ellipse">[] = [
  { value: "ellipse", label: "Ellipse" },
  { value: "circle", label: "Circle" },
];

/** Commit each stop or direction change in one history entry. */
export function GradientControls({ id, gradient }: { id: LayerId; gradient: Gradient }) {
  const { stops } = gradient;
  const apply = (fill: Gradient) => update(id, { fill, fillEnabled: true });
  const setStops = (next: Gradient["stops"]) => apply({ ...gradient, stops: next });

  function edit(index: number, patch: Partial<ColorStop>) {
    const next = stops.map((stop, i) => (i === index ? { ...stop, ...patch } : stop));
    setStops(next.toSorted((a, b) => a.position - b.position));
  }

  return (
    <div className="gradient-editor fields">
      {gradient.kind === "radial" ? (
        <SelectField
          label="Shape"
          value={gradient.contour}
          options={contours}
          onChange={(contour) => apply({ ...gradient, contour })}
        />
      ) : (
        <NumberField
          label="Gradient angle"
          caption="Angle °"
          min={Number.MIN_SAFE_INTEGER}
          value={gradient.angle}
          onCommit={(angle) => apply({ ...gradient, angle })}
        />
      )}
      {gradient.kind === "linear" ? null : (
        <div className="fields gradient-center">
          <NumberField
            label="Gradient center X"
            caption="X %"
            value={gradient.x}
            max={100}
            onCommit={(x) => apply({ ...gradient, x })}
          />
          <NumberField
            label="Gradient center Y"
            caption="Y %"
            value={gradient.y}
            max={100}
            onCommit={(y) => apply({ ...gradient, y })}
          />
        </div>
      )}
      <div className="fill-head">
        <h3>Stops</h3>
        <button
          type="button"
          className="fill-toggle"
          title="Reverse gradient"
          aria-label="Reverse gradient"
          onClick={() =>
            setStops(
              stops.toReversed().map((stop) => ({
                color: stop.color,
                opacity: stop.opacity,
                position: 100 - stop.position,
              })),
            )
          }
        >
          <ArrowLeftRight />
        </button>
        <button
          type="button"
          className="fill-toggle"
          title="Add gradient stop"
          aria-label="Add gradient stop"
          onClick={() => setStops(addStop(stops))}
        >
          <Plus />
        </button>
      </div>
      <div className="gradient-ramp">
        <div style={{ backgroundImage: gradientCss({ kind: "linear", angle: 90, stops }) }} />
        {stops.map((stop, i) => (
          <span
            key={i}
            style={{ left: String(stop.position) + "%", backgroundColor: stop.color }}
          />
        ))}
      </div>
      {stops.map((stop, i) => {
        const name = "Stop " + String(i + 1);

        return (
          <div className="stop-row" key={i}>
            <input
              type="color"
              aria-label={name + " color"}
              title={stop.color}
              value={stop.color}
              onChange={(e) => edit(i, { color: e.currentTarget.value })}
            />
            <NumberField
              label={name + " position"}
              caption="%"
              value={stop.position}
              max={100}
              onCommit={(position) => edit(i, { position })}
            />
            <NumberField
              label={name + " opacity"}
              caption="α"
              value={stop.opacity * 100}
              max={100}
              onCommit={(opacity) => edit(i, { opacity: opacity / 100 })}
            />
            <button
              type="button"
              className="fill-toggle"
              title="Remove stop"
              aria-label={"Remove gradient stop " + String(i + 1)}
              disabled={stops.length <= 2}
              onClick={() => setStops(stops.toSpliced(i, 1))}
            >
              <Minus />
            </button>
          </div>
        );
      })}
    </div>
  );
}
