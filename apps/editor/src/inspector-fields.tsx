import type { Layer, LayerId, Patch } from "@draftroom/core";
import { session } from "./session.ts";

type Metric = "x" | "y" | "width" | "height" | "rotation" | "radius" | "fontSize" | "opacity";

export type Choice<T extends string> = { readonly value: T; readonly label: string };

/** Commit a single inspector edit through the document history. */
export function update(id: LayerId, edit: Patch) {
  session.dispatch({ kind: "change", edits: new Map([[id, edit]]) });
}

/** Limit selection to the typed options supplied by the inspector. */
export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly Choice<T>[];
  onChange: (next: T) => void;
}) {
  return (
    <label className="field frame-select">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          const picked = options.find((option) => option.value === e.currentTarget.value);

          if (picked !== undefined && picked.value !== value) onChange(picked.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Commit a numeric property when editing finishes. */
export function MetricInput({
  label,
  field,
  layer,
}: {
  label: string;
  field: Metric;
  layer: Layer;
}) {
  const percent = field === "opacity";
  const value = layer[field] * (percent ? 100 : 1);
  const geometry = field === "x" || field === "y" || field === "width" || field === "height";
  const displayed = Number(value.toFixed(geometry ? 6 : 2));

  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        aria-label={field}
        key={value}
        step={geometry ? "any" : 1}
        defaultValue={displayed}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.valueAsNumber;

          if (!Number.isFinite(next) || next === displayed) {
            e.currentTarget.value = String(displayed);

            return;
          }

          const result = percent
            ? Math.max(0, Math.min(100, next)) / 100
            : field === "width" || field === "height" || field === "fontSize"
              ? Math.max(1, next)
              : field === "radius"
                ? Math.max(0, next)
                : next;

          e.currentTarget.value = String(percent ? result * 100 : result);

          if (result !== layer[field]) update(layer.id, { [field]: result });
        }}
      />
      {percent ? "%" : null}
    </label>
  );
}
