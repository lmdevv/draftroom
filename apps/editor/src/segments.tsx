import "./segments.css";
import type { ReactElement, ReactNode } from "react";
import type { Choice } from "./inspector-fields.tsx";

type Segment<T extends string> = Choice<T> & { readonly icon?: ReactNode };

/** Row of buttons that picks one of a few short choices. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  /** The current choice, or `undefined` when the selected layers differ. */
  readonly value: T | undefined;
  readonly options: readonly Segment<T>[];
  readonly onChange: (next: T) => void;
}): ReactElement {
  return (
    <fieldset
      className="segments"
      aria-label={label}
      title={value === undefined ? "Mixed" : undefined}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-label={option.icon === undefined ? undefined : option.label}
          title={option.label}
          aria-pressed={option.value === value}
          onClick={() => {
            if (option.value !== value) onChange(option.value);
          }}
        >
          {option.icon ?? option.label}
        </button>
      ))}
    </fieldset>
  );
}
