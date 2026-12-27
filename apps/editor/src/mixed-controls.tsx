import { parseOpaqueCssColor, type Color } from "@draftroom/core";
import type { ReactElement } from "react";
import { ColorSwatchButton, type ColorPanelChange } from "./color-panel.tsx";
import { ColorPicker } from "./color-picker.tsx";
import { colorPreview } from "./color-preview.ts";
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
  opacity,
  slotId,
  onPreview,
  onCommitPaint,
  onCommit,
}: {
  readonly label: string;
  readonly value: Color | undefined;
  readonly enabled: boolean;
  readonly opacity?: number;
  readonly slotId?: string;
  readonly onPreview?: (next: ColorPanelChange) => void;
  readonly onCommitPaint?: (next: ColorPanelChange, mergeKey?: string) => void;
  readonly onCommit: (color: Color) => void;
}): ReactElement {
  if (value !== undefined)
    return (
      <ColorPicker
        label={label}
        enabled={enabled}
        value={value}
        {...(opacity !== undefined && { opacity })}
        {...(slotId !== undefined && { slotId })}
        {...(onPreview !== undefined && { onPreview })}
        {...(onCommitPaint !== undefined && { onCommitPaint })}
        onCommit={onCommit}
      />
    );

  return (
    <div className="field mixed-color">
      <ColorSwatchButton
        ariaLabel={label + " color"}
        title="Mixed"
        target={{
          id: slotId ?? "mixed:" + label,
          label,
          value: "#000000",
          mixed: true,
          ...(opacity !== undefined && { opacity }),
          ...(onPreview !== undefined && { onPreview }),
          onCancelPreview: () => colorPreview.clear(),
          onCommit: (next, mergeKey) => {
            if (onCommitPaint !== undefined) onCommitPaint(next, mergeKey);
            else onCommit(next.color);
          },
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
