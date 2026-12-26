import type { Layer, LayerId, Patch } from "@draftroom/core";
import { useId } from "react";
import { editLayers, shared } from "./inspector-selection.ts";
import { limitNumber, wrapDegrees } from "./number-entry.ts";
import type { NudgeSettings } from "./nudge.ts";
import { NumberInput } from "./number-input.tsx";
import { session } from "./session.ts";
import { placeCorner, resizeFromCorner, turnedCorner } from "./turned-corner.ts";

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

/** Commit a numeric property when editing finishes. */
export function MetricInput({
  label,
  field,
  layers,
  nudge,
}: {
  label: string;
  field: Metric;
  layers: readonly Layer[];
  /** Position and size step by the same distances as the arrow keys on the canvas. */
  nudge?: NudgeSettings["steps"];
}) {
  if (layers.length === 0) return null;

  const read = (layer: Layer) => {
    // Rounding hides the noise of the rotation, so equal positions read as equal.
    if (field === "x" || field === "y")
      return limitNumber(turnedCorner(layer)[field], { decimals: 4 });

    return field === "rotation" ? wrapDegrees(layer.rotation) : layer[field];
  };

  const write = (layer: Layer, next: number): Patch => {
    // A layer that already has this value keeps its hidden decimals.
    if (next === read(layer)) return {};

    if (field === "x" || field === "y") return placeCorner(layer, field, next);

    return field === "width" || field === "height"
      ? resizeFromCorner(layer, field, next)
      : { [field]: next };
  };

  const size = field === "width" || field === "height" || field === "fontSize";

  return (
    <label className="field">
      <span>{label}</span>
      <NumberInput
        label={field}
        value={shared(layers, read)}
        unit={field === "rotation" ? "deg" : "px"}
        {...(size && { min: 1 })}
        {...(nudge && { steps: [nudge.small, nudge.large] as const })}
        {...(field === "rotation" && { settle: wrapDegrees, steps: [1, 15] as const })}
        onCommit={(next) => editLayers(layers, (layer) => write(layer, next))}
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
  const id = useId();

  return (
    <label className="field" title="Layer opacity (0–9)" htmlFor={id}>
      <span>α</span>
      <NumberInput
        id={id}
        label="opacity"
        value={opacity === undefined ? undefined : opacity * 100}
        percentage
        min={0}
        max={100}
        decimals={1}
        onCommit={(next) =>
          session.setOpacity(selection, {
            kind: "value",
            opacity: limitNumber(next / 100, { decimals: 3 }),
          })
        }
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
  percentage = false,
  label,
  value,
  onCommit,
}: {
  label: string;
  caption?: string;
  min?: number;
  max?: number;
  integer?: boolean;
  /** The field holds a percentage, so "50%" is 50 instead of half the current value. */
  percentage?: boolean;
  value: number | undefined;
  onCommit: (next: number) => void;
}) {
  return (
    <label className="field">
      <span>{caption ?? (label.endsWith("width") ? "Width" : label)}</span>
      <NumberInput
        label={label}
        value={value}
        {...(percentage ? { percentage } : { unit: "px" as const })}
        min={min}
        {...(max !== undefined && { max })}
        // Shader settings can be finer than the two decimals on display.
        decimals={integer ? 0 : 6}
        onCommit={onCommit}
      />
    </label>
  );
}
