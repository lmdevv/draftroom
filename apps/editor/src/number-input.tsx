import { useRef, useState, type ReactElement } from "react";
import { limitNumber, readNumber, type NumberEntry } from "./number-entry.ts";

type Props = Omit<NumberEntry, "current"> & {
  readonly label: string;
  readonly id?: string;
  /** Undefined when the selected layers differ, null when the field is empty. */
  readonly value: number | null | undefined;
  readonly placeholder?: string;
  /** Distance of an arrow key, and of the same key with Shift. */
  readonly steps?: readonly [number, number];
  /** Turn an out-of-range result into a valid one, such as 370 degrees into 10. */
  readonly settle?: (next: number) => number;
  /** Refuse a value and show the old one again. */
  readonly accepts?: (next: number) => boolean;
  readonly onClear?: () => void;
  readonly onCommit: (next: number) => void;
};

/** Two decimals, as in Paper, unless that would show a small setting as zero. */
function display(value: number): string {
  return String(limitNumber(value, { decimals: Math.abs(value) < 0.01 ? 6 : 2 }));
}

const defaultSteps = [1, 10] as const;

/**
 * A number field that accepts math, percentages and units. Enter, Tab and Escape keep what was
 * typed, as in Paper. Arrow keys apply at once. Text that makes no sense restores the old value.
 */
export function NumberInput({
  label,
  id,
  value,
  placeholder,
  steps = defaultSteps,
  settle,
  accepts,
  onClear,
  onCommit,
  ...entry
}: Props): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const fresh = useRef(false);
  const current = value ?? undefined;
  const shown = current === undefined ? "" : display(current);

  function commit(next: number | undefined) {
    if (next === undefined) return;
    const settled = settle === undefined ? next : settle(next);

    if (settled !== current && accepts?.(settled) !== false) onCommit(settled);
  }

  function finish() {
    if (draft === null) return;
    setDraft(null);

    if (draft.trim() === shown) return;

    if (draft.trim() === "") onClear?.();
    else commit(readNumber(draft, { ...entry, current }));
  }

  function step(direction: number, distance: number) {
    const from = draft === null ? current : readNumber(draft, { ...entry, current });

    if (from === undefined) return;
    setDraft(null);
    commit(limitNumber(from + direction * distance, entry));
  }

  return (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      role="spinbutton"
      aria-label={label}
      aria-valuenow={current}
      aria-valuetext={value === undefined ? "Mixed" : undefined}
      aria-valuemin={entry.min}
      aria-valuemax={entry.max}
      title={value === undefined ? "Mixed" : undefined}
      placeholder={value === undefined ? "–" : placeholder}
      value={draft ?? shown}
      onPointerDown={(event) => {
        fresh.current = event.currentTarget !== document.activeElement;
      }}
      onClick={(event) => {
        const input = event.currentTarget;

        // The first click selects everything, but a drag keeps the part it selected.
        if (fresh.current && input.selectionStart === input.selectionEnd) input.select();
        fresh.current = false;
      }}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={(event) => {
        const distance = steps[event.shiftKey ? 1 : 0];

        switch (event.key) {
          case "Enter":
          case "Escape":
            event.currentTarget.blur();

            return;
          case "ArrowUp":
            event.preventDefault();
            step(1, distance);

            return;
          case "ArrowDown":
            event.preventDefault();
            step(-1, distance);

            return;
          default:
        }
      }}
      onBlur={finish}
    />
  );
}
