import { parseOpaqueCssColor, type Color } from "@draftroom/core";
import type { ReactElement } from "react";
import { ColorSwatchButton } from "./color-swatch.tsx";
import type { ColorPanelTarget } from "./color-panel-target.ts";
import { ColorPicker, type PaintPanel } from "./color-picker.tsx";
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
  first,
  enabled,
  panel,
  onCommit,
}: {
  readonly label: string;
  readonly value: Color | undefined;
  /** The first layer's color, where the picker starts when the layers differ. */
  readonly first: Color;
  readonly enabled: boolean;
  readonly panel: PaintPanel & Pick<ColorPanelTarget, "id" | "onCommit">;
  readonly onCommit: (color: Color) => void;
}): ReactElement {
  if (value !== undefined)
    return (
      <ColorPicker
        label={label}
        enabled={enabled}
        value={value}
        panel={panel}
        onCommit={onCommit}
      />
    );

  return (
    <div className="field mixed-color">
      <ColorSwatchButton
        ariaLabel={label + " color"}
        title="Mixed"
        target={{ ...panel, label, value: first, mixed: true }}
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
          const color = parseOpaqueCssColor(e.currentTarget.value, {
            allowBareHex: true,
            loose: true,
          });

          if (color !== undefined) onCommit(color);
          e.currentTarget.value = "";
        }}
      />
    </div>
  );
}
