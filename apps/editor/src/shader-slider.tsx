import { useEffect, useEffectEvent, useRef, useState, type ReactElement } from "react";
import type { ShaderNumberUnit } from "@draftroom/core";
import { NumberInput } from "./number-input.tsx";

/** A dragged slider sticks to its mark within this many screen pixels. */
const snapPixels = 4;

/** Remove the noise that adding steps leaves in a decimal number, and a negative zero. */
export function cleanSliderValue(raw: number, min: number, max: number): number {
  const clamped = Math.min(max, Math.max(min, raw));

  return Math.round(clamped * 1e6) / 1e6 + 0;
}

/**
 * The value of a slider under a dragging pointer, which sticks to the mark when it is right at it.
 *
 * @param width - Width of the track on screen, so that the sticky part does not grow with the range.
 */
export function snapSliderValue(
  raw: number,
  min: number,
  max: number,
  width: number,
  mark?: number,
): number {
  const value = cleanSliderValue(raw, min, max);

  if (mark === undefined || width <= 0) return value;

  return (Math.abs(value - mark) / (max - min)) * width <= snapPixels ? mark : value;
}

/** Determine the neutral dot position on a shader slider track, if strictly inside (min, max). */
export function neutralMarkFor(
  min: number,
  max: number,
  explicitNeutral?: number,
): number | undefined {
  const candidate = explicitNeutral ?? (min < 0 && max > 0 ? 0 : undefined);

  if (candidate === undefined || candidate <= min || candidate >= max) return undefined;

  return candidate;
}

type Props = {
  readonly label: string;
  readonly ariaLabel: string;
  readonly unit: ShaderNumberUnit;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly integer?: boolean;
  readonly neutral?: number;
  readonly value: number | undefined;
  readonly onCommit: (next: number) => void;
  /** Shows a value while the slider is dragged, and null when the drag ends. Nothing is saved. */
  readonly onPreview: (next: number | null) => void;
};

/**
 * Paper-style shader parameter row: label above, slider with a snapping neutral mark,
 * and a formatted percent/degree/number input field. Commits one history entry per drag gesture.
 */
export function ShaderSliderField({
  label,
  ariaLabel,
  unit,
  min,
  max,
  step,
  integer = false,
  neutral,
  value,
  onCommit,
  onPreview,
}: Props): ReactElement {
  const dragging = useRef(false);
  /** The dragged value. The state shows it, and the ref has it when the pointer goes up at once. */
  const latest = useRef<number | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const mark = neutralMarkFor(min, max, neutral);
  const displayed = draft ?? value;
  const sliderValue = displayed ?? mark ?? min;
  const markPercent = mark !== undefined && max > min ? ((mark - min) / (max - min)) * 100 : null;

  const isPercent = unit === "percent";
  const isDegrees = unit === "degrees";

  const fieldValue = displayed === undefined ? undefined : isPercent ? displayed * 100 : displayed;

  const fieldMin = isPercent ? min * 100 : min;
  const fieldMax = isPercent ? max * 100 : max;
  const decimals = integer ? 0 : isPercent ? 1 : isDegrees ? 0 : step < 0.1 ? 2 : 1;

  const fieldSteps: readonly [number, number] = isDegrees
    ? [1, 15]
    : isPercent
      ? [1, 10]
      : step < 1
        ? [step, step * 10]
        : [1, 10];

  const integral = (next: number) => (integer ? Math.round(next) : next);

  /** End a drag. Without a value, everything goes back to how it was. */
  function finish(commit: boolean) {
    const moved = latest.current;
    dragging.current = false;
    latest.current = null;

    if (moved === null) return;
    setDraft(null);
    onPreview(null);

    if (commit) commitRaw(moved);
  }

  const abandon = useEffectEvent(() => {
    if (latest.current !== null) onPreview(null);
  });

  // The panel can go away during a drag, for example when someone else deletes the layer.
  useEffect(() => () => abandon(), []);

  function commitRaw(next: number) {
    const clamped = Math.min(max, Math.max(min, next));
    const settled = integral(clamped);

    if (settled !== value) onCommit(settled);
  }

  return (
    <div className="shader-slider-row">
      <div className="shader-slider-head">
        <span>{label}</span>
      </div>
      <div className="shader-slider-controls">
        <div className="shader-slider-track">
          {markPercent !== null ? (
            <span
              className="shader-neutral-dot"
              data-neutral-mark="true"
              style={{ left: String(markPercent) + "%" }}
              aria-hidden="true"
            />
          ) : null}
          <input
            type="range"
            aria-label={ariaLabel + " slider"}
            title={value === undefined && draft === null ? "Mixed" : undefined}
            min={min}
            max={max}
            step={step}
            value={sliderValue}
            onPointerDown={() => {
              dragging.current = true;
            }}
            onChange={(event) => {
              const raw = Number(event.currentTarget.value);

              if (!Number.isFinite(raw)) return;

              if (!dragging.current) {
                commitRaw(cleanSliderValue(raw, min, max));

                return;
              }

              const { width } = event.currentTarget.getBoundingClientRect();
              const next = integral(snapSliderValue(raw, min, max, width, mark));
              latest.current = next;
              setDraft(next);
              onPreview(next);
            }}
            onPointerUp={() => finish(true)}
            onPointerCancel={() => finish(false)}
            onBlur={() => finish(true)}
            onDoubleClick={() => {
              if (mark !== undefined) commitRaw(mark);
            }}
          />
        </div>
        <label className="field shader-slider-field">
          <NumberInput
            label={ariaLabel}
            value={fieldValue}
            percentage={isPercent}
            {...(isDegrees && { unit: "deg" as const })}
            min={fieldMin}
            max={fieldMax}
            decimals={decimals}
            steps={fieldSteps}
            onCommit={(entered) => {
              const raw = isPercent ? entered / 100 : entered;
              commitRaw(Math.round(raw * 1e6) / 1e6);
            }}
          />
          {isPercent ? <span className="shader-unit">%</span> : null}
          {isDegrees ? <span className="shader-unit">°</span> : null}
        </label>
      </div>
    </div>
  );
}
