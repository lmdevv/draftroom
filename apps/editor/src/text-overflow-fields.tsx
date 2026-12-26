import type { ReactElement } from "react";
import type { Typography } from "@draftroom/core";
import { SelectField, type Choice } from "./inspector-fields.tsx";

const overflowOptions: readonly Choice<Typography["overflow"]>[] = [
  { value: "visible", label: "Visible" },
  { value: "clip", label: "Clip" },
  { value: "ellipsis", label: "Ellipsis" },
  { value: "clamp", label: "Clamp" },
];

function MaxLinesInput({ value, onCommit }: { value: number; onCommit: (next: number) => void }) {
  return (
    <label className="field type-field">
      <span>Max lines</span>
      <input
        type="number"
        min={1}
        max={1000}
        step={1}
        aria-label="Max lines"
        key={value}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (e.currentTarget.validity.badInput) {
            e.currentTarget.value = String(value);

            return;
          }

          const raw = e.currentTarget.value.trim();
          const next = Number(raw);

          if (raw === "" || !Number.isInteger(next) || next < 1 || next > 1000) {
            e.currentTarget.value = String(value);

            return;
          }

          e.currentTarget.value = String(next);

          if (next !== value) onCommit(next);
        }}
      />
    </label>
  );
}

/** Choose how text beyond its box is cut off, and after how many lines. */
export function OverflowFields({
  label,
  typography,
  onChange,
}: {
  readonly label: string;
  readonly typography: Typography;
  readonly onChange: (next: Typography) => void;
}): ReactElement {
  return (
    <>
      <SelectField
        label={label}
        value={typography.overflow}
        options={overflowOptions}
        onChange={(overflow) => onChange({ ...typography, overflow })}
      />
      {typography.overflow === "clamp" ? (
        <MaxLinesInput
          value={typography.lines}
          onCommit={(lines) => onChange({ ...typography, lines })}
        />
      ) : null}
    </>
  );
}
