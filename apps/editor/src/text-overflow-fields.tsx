import type { ReactElement } from "react";
import type { Typography } from "@draftroom/core";
import { SelectField, type Choice } from "./inspector-fields.tsx";
import { shared } from "./inspector-selection.ts";

const overflowOptions: readonly Choice<Typography["overflow"]>[] = [
  { value: "visible", label: "Visible" },
  { value: "clip", label: "Clip" },
  { value: "ellipsis", label: "Ellipsis" },
  { value: "clamp", label: "Clamp" },
];

function MaxLinesInput({
  value,
  onCommit,
}: {
  value: number | undefined;
  onCommit: (next: number) => void;
}) {
  return (
    <label className="field type-field">
      <span>Max lines</span>
      <input
        type="number"
        min={1}
        max={1000}
        step={1}
        aria-label="Max lines"
        key={value ?? "mixed"}
        title={value === undefined ? "Mixed" : undefined}
        placeholder={value === undefined ? "–" : undefined}
        defaultValue={value ?? ""}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (e.currentTarget.validity.badInput) {
            e.currentTarget.value = String(value ?? "");

            return;
          }

          const raw = e.currentTarget.value.trim();
          const next = Number(raw);

          if (raw === "" || !Number.isInteger(next) || next < 1 || next > 1000) {
            e.currentTarget.value = String(value ?? "");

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
  types,
  change,
}: {
  readonly label: string;
  /** Type style of each edited layer or token. */
  readonly types: readonly Typography[];
  readonly change: (edit: (type: Typography) => Typography) => void;
}): ReactElement {
  const clamped = types.filter((type) => type.overflow === "clamp");

  return (
    <>
      <SelectField
        label={label}
        value={shared(types, (type) => type.overflow)}
        options={overflowOptions}
        onChange={(overflow) => change((type) => ({ ...type, overflow }))}
      />
      {clamped.length === 0 ? null : (
        <MaxLinesInput
          value={shared(clamped, (type) => type.lines)}
          onCommit={(lines) =>
            change((type) => (type.overflow === "clamp" ? { ...type, lines } : type))
          }
        />
      )}
    </>
  );
}
