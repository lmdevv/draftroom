import type { Layer, LayerId, Patch } from "@draftroom/core";
import { session } from "./session.ts";

type Metric = "x" | "y" | "width" | "height" | "rotation" | "fontSize";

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
  shortcut,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly Choice<T>[];
  shortcut?: string;
  onChange: (next: T) => void;
}) {
  return (
    <label className="field frame-select">
      <span>{label}</span>
      <select
        aria-label={label}
        aria-keyshortcuts={shortcut}
        title={shortcut}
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
  const value = layer[field];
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

          const result =
            field === "width" || field === "height" || field === "fontSize"
              ? Math.max(1, next)
              : next;

          e.currentTarget.value = String(result);

          if (result !== layer[field]) update(layer.id, { [field]: result });
        }}
      />
    </label>
  );
}

/** Display a shared percentage only when all selected roots agree. */
export function OpacityInput({
  layers,
  selection,
}: {
  layers: readonly Layer[];
  selection: ReadonlySet<LayerId>;
}) {
  const opacity = layers[0]?.opacity;
  const shared = opacity !== undefined && layers.every((layer) => layer.opacity === opacity);
  const displayed = shared ? Number((opacity * 100).toFixed(2)) : "";

  return (
    <label className="field" title="Layer opacity (0–9)">
      <span>α</span>
      <input
        type="number"
        aria-label="opacity"
        placeholder="Mixed"
        key={displayed}
        defaultValue={displayed}
        min={0}
        max={100}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.value = String(displayed);

          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.valueAsNumber;

          if (!Number.isFinite(next) || next === displayed) {
            e.currentTarget.value = String(displayed);

            return;
          }

          const percent = Math.max(0, Math.min(100, next));
          e.currentTarget.value = String(percent);
          session.setOpacity(selection, { kind: "value", opacity: percent / 100 });
        }}
      />
      %
    </label>
  );
}

/** Commit a bounded inspector value once when the field loses focus. */
export function NumberField({
  caption,
  min = 0,
  max,
  integer = false,
  label,
  value,
  onCommit,
}: {
  label: string;
  caption?: string;
  min?: number;
  max?: number;
  integer?: boolean;
  value: number | undefined;
  onCommit: (next: number) => void;
}) {
  const formatted = value === undefined ? "" : Number(value.toFixed(2));

  return (
    <label className="field">
      <span>{caption ?? (label.endsWith("width") ? "Width" : label)}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={integer ? 1 : "any"}
        aria-label={label}
        key={value ?? "mixed"}
        title={value === undefined ? "Mixed" : undefined}
        placeholder={value === undefined ? "–" : undefined}
        defaultValue={formatted}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.value = String(formatted);

          if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.valueAsNumber;

          if (!Number.isFinite(next) || next === formatted) {
            e.currentTarget.value = String(formatted);

            return;
          }

          const result = Math.min(
            max ?? Infinity,
            Math.max(min, integer ? Math.round(next) : next),
          );

          e.currentTarget.value = String(result);

          if (result !== value) onCommit(result);
        }}
      />
    </label>
  );
}
