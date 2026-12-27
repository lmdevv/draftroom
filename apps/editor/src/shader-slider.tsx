import { useRef, useState, type ReactElement } from "react";
import type { ShaderNumberUnit } from "@draftroom/core";
import { NumberInput } from "./number-input.tsx";

const snapFraction = 0.025;

/** Compute a clean precision step-rounded value with snapping to the neutral mark. */
export function snapSliderValue(
  raw: number,
  min: number,
  max: number,
  step: number,
  neutral?: number,
): number {
  const clamped = Math.min(max, Math.max(min, raw));

  if (neutral !== undefined && max > min) {
    const threshold = (max - min) * snapFraction;

    if (Math.abs(clamped - neutral) <= threshold) return neutral;
  }

  const decimals = step < 0.01 ? 4 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  const factor = 10 ** decimals;

  return Math.round(clamped * factor) / factor + 0;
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
}: Props): ReactElement {
  const dragging = useRef(false);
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

  function commitRaw(next: number) {
    const clamped = Math.min(max, Math.max(min, next));
    const settled = integer ? Math.round(clamped) : clamped;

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
              const snapped = snapSliderValue(raw, min, max, step, mark);

              if (dragging.current) {
                setDraft(snapped);
              } else {
                commitRaw(snapped);
              }
            }}
            onPointerUp={() => {
              dragging.current = false;

              if (draft !== null) {
                commitRaw(draft);
                setDraft(null);
              }
            }}
            onBlur={() => {
              dragging.current = false;

              if (draft !== null) {
                commitRaw(draft);
                setDraft(null);
              }
            }}
            onDoubleClick={() => {
              if (mark !== undefined) {
                setDraft(null);
                commitRaw(mark);
              }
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
