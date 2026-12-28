import { useEffect, useEffectEvent, useRef, type ReactElement } from "react";
import type { Color, DesignFile } from "@draftroom/core";
import { ColorPicker } from "./color-picker.tsx";
import { colorPreview } from "./color-preview.ts";
import { tokenColorPreview, type EditedColorToken } from "./token-preview.ts";

/**
 * The color of a token form. A drag in the picker shows on every layer that uses the token, and
 * the released color stays previewed on the canvas until the form saves or is discarded.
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
  const mounted = useRef(true);
  const previewing = useRef(false);

  function showDraft(color: Color) {
    if (!mounted.current || token === undefined) return;
    const { layers, pageFill } = tokenColorPreview(design, token, color);

    if (layers.size > 0 || pageFill !== undefined) {
      previewing.current = true;
      colorPreview.setAll(layers, pageFill);
    } else if (previewing.current) {
      previewing.current = false;
      colorPreview.clear();
    }
  }

  const syncDraft = useEffectEvent(() => showDraft(value));

  useEffect(() => {
    mounted.current = true;
    syncDraft();
  }, [design, token?.id, token?.modeId, value]);

  useEffect(
    () => () => {
      mounted.current = false;

      if (previewing.current) {
        previewing.current = false;
        colorPreview.clear();
      }
    },
    [],
  );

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
          if (mounted.current && color !== undefined && token !== undefined) {
            previewing.current = true;
            const { layers, pageFill } = tokenColorPreview(design, token, color);
            colorPreview.setAll(layers, pageFill);
          }
        },
        onCancelPreview: () => showDraft(value),
      }}
      onCommit={(next) => {
        showDraft(next);
        onCommit(next);
      }}
    />
  );
}
