import type { ReactElement } from "react";
import type { Color, DesignFile } from "@draftroom/core";
import { ColorPicker } from "./color-picker.tsx";
import { colorPreview } from "./color-preview.ts";
import { tokenColorEdits, type EditedColorToken } from "./token-preview.ts";

/**
 * The color of a token form. A drag in the picker shows on every layer that uses the token, and
 * the released color waits in the form until it is saved.
 */
export function TokenColorField({
  label,
  design,
  token,
  value,
  onCommit,
}: {
  readonly label: string;
  readonly design: DesignFile;
  /** Left out for a token that does not exist yet. */
  readonly token?: EditedColorToken;
  readonly value: Color;
  readonly onCommit: (value: Color) => void;
}): ReactElement {
  return (
    <ColorPicker
      label={label}
      value={value}
      panel={{
        id: "token:" + label,
        // The window of the Theme tab first, because the picker stands right beside it.
        avoid: () => [
          ...document.querySelectorAll(".theme-popover"),
          ...document.querySelectorAll("aside"),
        ],
        onPreview: ({ color }) => {
          if (color !== undefined && token !== undefined)
            colorPreview.setLayers(tokenColorEdits(design, token, color));
        },
      }}
      onCommit={onCommit}
    />
  );
}
