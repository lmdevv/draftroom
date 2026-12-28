import {
  formatPercent,
  stretchPercent,
  type Layer,
  type LayerId,
  type Patch,
} from "@draftroom/core";
import { useEffect, useEffectEvent, useId, useRef, useState, type ReactElement } from "react";
import type { Scene } from "./geometry.ts";
import { editLayers, shared } from "./inspector-selection.ts";
import { limitNumber, readSizeInput, wrapDegrees, type SizeFieldValue } from "./number-entry.ts";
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
  overridden,
  onChange,
}: {
  label: string;
  value: T | undefined;
  options: readonly Choice<T>[];
  shortcut?: string;
  overridden?: boolean;
  onChange: (next: T) => void;
}) {
  return (
    <label
      className="field frame-select"
      data-overridden={overridden === true ? "true" : undefined}
      title={overridden === true ? label + " overridden from main component" : undefined}
    >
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

function formatSizeDisplay(value: SizeFieldValue): string {
  if (value.kind === "relative") {
    return formatPercent(limitNumber(value.percent, { min: 0, decimals: 2 }));
  }

  return String(limitNumber(value.value, { decimals: Math.abs(value.value) < 0.01 ? 6 : 2 }));
}

function readLayerSizeValue(layer: Layer, field: "width" | "height", scene: Scene): SizeFieldValue {
  const pinAxis = field === "width" ? "horizontal" : "vertical";

  if (layer.parent !== null && layer.pins?.[pinAxis] === "scale") {
    const parent = scene.byId.get(layer.parent);
    const percent = parent && stretchPercent(layer, pinAxis, parent);

    if (percent !== undefined) return { kind: "relative", percent };
  }

  const sizing = layer[field === "width" ? "widthSizing" : "heightSizing"];

  if (sizing?.mode === "relative" && layer.parent !== null) {
    return { kind: "relative", percent: sizing.percent };
  }

  return { kind: "fixed", value: layer[field] };
}

type ScrubState = {
  readonly startX: number;
  readonly base: SizeFieldValue;
  readonly layers: readonly Layer[];
  moved: boolean;
};

function sameSize(a: SizeFieldValue, b: SizeFieldValue) {
  return a.kind === "relative"
    ? b.kind === "relative" && a.percent === b.percent
    : b.kind === "fixed" && a.value === b.value;
}

function movedSize(base: SizeFieldValue, by: number): SizeFieldValue {
  return base.kind === "relative"
    ? { kind: "relative", percent: limitNumber(base.percent + by, { min: 0, decimals: 2 }) }
    : { kind: "fixed", value: limitNumber(base.value + by, { min: 1, decimals: 2 }) };
}

/**
 * Width or height field supporting fixed pixels, relative percentages (e.g. `50%`),
 * proportional pin shares, math expressions, arrow stepping and mixed selections. Dragging the
 * label previews a size and saves it on release, so a drag is one undo step however long it lasts.
 */
export function SizeInput({
  label,
  field,
  scene,
  layers,
  nudge,
  overridden,
  onPreview,
  onCommit,
}: {
  readonly label: string;
  readonly field: "width" | "height";
  readonly scene: Scene;
  readonly layers: readonly Layer[];
  readonly nudge?: NudgeSettings["steps"];
  readonly overridden?: boolean;
  /** Shows a size without saving it, or the saved one again for null. */
  readonly onPreview: (
    layers: readonly Layer[],
    field: "width" | "height",
    next: SizeFieldValue | null,
  ) => void;
  readonly onCommit: (
    layers: readonly Layer[],
    field: "width" | "height",
    next: SizeFieldValue,
  ) => void;
}): ReactElement | null {
  const [draft, setDraft] = useState<string | null>(null);
  const fresh = useRef(false);
  const scrub = useRef<ScrubState | null>(null);
  const [dragged, setDragged] = useState<SizeFieldValue | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function cancelScrub() {
    if (scrub.current === null) return;
    scrub.current = null;
    setDragged(null);
    onPreview(layers, field, null);
  }

  const interruptScrub = useEffectEvent(cancelScrub);
  const scrubbing = dragged !== null;

  useEffect(() => {
    if (!scrubbing) return undefined;

    function handleKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      interruptScrub();
    }

    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("blur", interruptScrub);

    return () => {
      window.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("blur", interruptScrub);
      interruptScrub();
    };
  }, [scrubbing]);

  if (layers.length === 0) return null;

  const current = dragged ?? shared(layers, (layer) => readLayerSizeValue(layer, field, scene));
  const shown = current === undefined ? "" : formatSizeDisplay(current);

  const numericCurrent =
    current === undefined
      ? undefined
      : current.kind === "relative"
        ? current.percent
        : current.value;

  function commitValue(next: SizeFieldValue | undefined) {
    if (next === undefined || (current !== undefined && sameSize(next, current))) return;
    onCommit(layers, field, next);
  }

  function finish() {
    if (draft === null) return;
    setDraft(null);

    if (draft.trim() === shown) return;
    commitValue(readSizeInput(draft, current));
  }

  function step(direction: number, shift: boolean) {
    const from = draft === null ? current : readSizeInput(draft, current);

    if (from === undefined) return;
    setDraft(null);

    if (from.kind === "relative") {
      const distance = shift ? 10 : 1;
      const percent = limitNumber(from.percent + direction * distance, { min: 0, decimals: 2 });
      commitValue({ kind: "relative", percent });

      return;
    }

    const distance = nudge ? (shift ? nudge.large : nudge.small) : shift ? 10 : 1;
    const value = limitNumber(from.value + direction * distance, { min: 1, decimals: 2 });
    commitValue({ kind: "fixed", value });
  }

  return (
    <label
      className="field"
      data-overridden={overridden === true ? "true" : undefined}
      title={
        overridden === true
          ? (field === "width" ? "Width" : "Height") + " overridden from main component"
          : undefined
      }
    >
      <span
        className={current !== undefined ? "scrub-label" : undefined}
        onPointerDown={(event) => {
          if (current === undefined || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          scrub.current = {
            startX: event.clientX,
            base: current,
            layers,
            moved: false,
          };
        }}
        onPointerMove={(event) => {
          const active = scrub.current;

          if (active === null) return;
          const dx = event.clientX - active.startX;

          if (!active.moved && Math.abs(dx) < 2) return;
          active.moved = true;
          const factor = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
          const next = movedSize(active.base, Math.round(dx) * factor);
          setDragged(next);
          onPreview(active.layers, field, next);
        }}
        onPointerUp={(event) => {
          const active = scrub.current;
          scrub.current = null;

          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);

          if (active === null) return;

          if (!active.moved) {
            inputRef.current?.focus();
            inputRef.current?.select();

            return;
          }

          setDragged(null);

          if (dragged === null || sameSize(dragged, active.base))
            onPreview(active.layers, field, null);
          else onCommit(active.layers, field, dragged);
        }}
        onPointerCancel={cancelScrub}
      >
        {label}
      </span>
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        role="spinbutton"
        aria-label={field}
        aria-valuenow={numericCurrent}
        aria-valuetext={
          current === undefined ? "Mixed" : current.kind === "relative" ? shown : undefined
        }
        aria-valuemin={current?.kind === "relative" ? 0 : 1}
        title={current === undefined ? "Mixed" : undefined}
        placeholder={current === undefined ? "–" : undefined}
        value={draft ?? shown}
        onPointerDown={(event) => {
          fresh.current = event.currentTarget !== document.activeElement;
        }}
        onClick={(event) => {
          const input = event.currentTarget;

          if (fresh.current && input.selectionStart === input.selectionEnd) input.select();
          fresh.current = false;
        }}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          switch (event.key) {
            case "Enter":
            case "Escape":
              event.currentTarget.blur();

              return;
            case "ArrowUp":
              event.preventDefault();
              step(1, event.shiftKey);

              return;
            case "ArrowDown":
              event.preventDefault();
              step(-1, event.shiftKey);

              return;
            default:
          }
        }}
        onBlur={finish}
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
