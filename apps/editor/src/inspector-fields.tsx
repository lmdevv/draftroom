import type { Layer, LayerId, Patch } from "@draftroom/core";
import type { KeyboardEvent } from "react";
import { editLayers, shared } from "./inspector-selection.ts";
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
  value: T | undefined;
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
        title={value === undefined ? "Mixed" : shortcut}
        value={value ?? ""}
        onChange={(e) => {
          const picked = options.find((option) => option.value === e.currentTarget.value);

          if (picked !== undefined && picked.value !== value) onChange(picked.value);
        }}
      >
        {value === undefined ? (
          <option disabled value="">
            –
          </option>
        ) : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A number input silently drops a leading plus on blur. Mixed fields reject relative edits. */
function finishNumber(e: KeyboardEvent<HTMLInputElement>, displayed: number | "") {
  const input = e.currentTarget;

  if (displayed === "" && e.key === "+" && input.value === "") {
    input.setCustomValidity("Enter an absolute value");
  }

  if (e.key === "Backspace" || e.key === "Delete") input.setCustomValidity("");

  if (e.key === "Escape") input.value = String(displayed);

  if (e.key === "Enter" || e.key === "Escape") input.blur();
}

function readNumber(input: HTMLInputElement, displayed: number | "") {
  const next = input.valueAsNumber;

  if (!Number.isFinite(next) || next === displayed || (displayed === "" && !input.validity.valid)) {
    input.setCustomValidity("");
    input.value = String(displayed);

    return undefined;
  }

  return next;
}

/** Commit a numeric property when editing finishes. */
export function MetricInput({
  label,
  field,
  layers,
}: {
  label: string;
  field: Metric;
  layers: readonly Layer[];
}) {
  const value = shared(layers, (layer) => layer[field]);

  if (layers.length === 0) return null;
  const geometry = field === "x" || field === "y" || field === "width" || field === "height";
  const displayed = value === undefined ? "" : Number(value.toFixed(geometry ? 6 : 2));

  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        aria-label={field}
        key={value ?? "mixed"}
        title={value === undefined ? "Mixed" : undefined}
        placeholder={value === undefined ? "–" : undefined}
        step={geometry || value === undefined ? "any" : 1}
        min={
          value === undefined && (field === "width" || field === "height" || field === "fontSize")
            ? 1
            : undefined
        }
        defaultValue={displayed}
        onKeyDown={(e) => finishNumber(e, displayed)}
        onBlur={(e) => {
          const next = readNumber(e.currentTarget, displayed);

          if (next === undefined) return;

          const result =
            field === "width" || field === "height" || field === "fontSize"
              ? Math.max(1, next)
              : next;

          e.currentTarget.value = String(result);

          editLayers(layers, () => ({ [field]: result }));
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
  const opacity = shared(layers, (layer) => layer.opacity);
  const displayed = opacity !== undefined ? Number((opacity * 100).toFixed(2)) : "";

  return (
    <label className="field" title="Layer opacity (0–9)">
      <span>α</span>
      <input
        type="number"
        aria-label="opacity"
        placeholder={opacity === undefined ? "–" : undefined}
        title={opacity === undefined ? "Mixed" : undefined}
        key={displayed}
        defaultValue={displayed}
        min={0}
        max={100}
        step={opacity === undefined ? "any" : 1}
        onKeyDown={(e) => finishNumber(e, displayed)}
        onBlur={(e) => {
          const next = readNumber(e.currentTarget, displayed);

          if (next === undefined) return;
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
        onKeyDown={(e) => finishNumber(e, formatted)}
        onBlur={(e) => {
          const next = readNumber(e.currentTarget, formatted);

          if (next === undefined) return;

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
