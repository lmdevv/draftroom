import { parseOpaqueCssColor } from "@draftroom/core";
import type { ReactElement } from "react";
import { ColorPicker } from "./color-picker.tsx";
import "./mixed-controls.css";

/** A single explicit action replaces unlike lists before individual rows can be edited. */
export function ReplaceMixed({
  name,
  replace,
  source,
}: {
  name: string;
  replace: () => void;
  source: string;
}): ReactElement {
  return (
    <button
      type="button"
      className="replace-mixed"
      title={"Use settings from " + source}
      onClick={replace}
    >
      <span aria-hidden="true">–</span>Replace mixed {name}
    </button>
  );
}

/** Avoid presenting the first color as a shared swatch when the selection has several. */
export function SharedColor({
  label,
  value,
  enabled,
  onCommit,
}: {
  label: string;
  value: string | undefined;
  enabled: boolean;
  onCommit: (color: string) => void;
}): ReactElement {
  if (value !== undefined)
    return <ColorPicker label={label} enabled={enabled} value={value} onCommit={onCommit} />;

  return (
    <div className="field mixed-color">
      <input
        type="color"
        aria-label={label + " color"}
        title="Mixed"
        ref={(input) => {
          if (!input) return undefined;
          const commit = () => onCommit(input.value);
          input.addEventListener("change", commit);

          return () => input.removeEventListener("change", commit);
        }}
      />
      <input
        aria-label={label + " hex"}
        title="Mixed"
        placeholder="–"
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.value = "";

          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const color = parseOpaqueCssColor(e.currentTarget.value, { allowBareHex: true });

          if (color !== undefined) onCommit(color);
          e.currentTarget.value = "";
        }}
      />
    </div>
  );
}
