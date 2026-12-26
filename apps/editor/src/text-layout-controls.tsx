import "./text-layout-controls.css";
import type { ReactElement } from "react";
import {
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  TextQuote,
} from "lucide-react";
import { cssDeclarations, typographyOf, type Layer, type LayerId } from "@draftroom/core";
import { borderInsets } from "./borders.ts";
import { fillerSentence, fillerText } from "./filler-text.ts";
import { editLayers, shared } from "./inspector-selection.ts";
import { Segments } from "./segments.tsx";
import { copyStyle } from "./typography.ts";

/** Lines written into fixed-width text that sets its own height. */
const hugLines = 3;

const verticalAlignments = [
  { value: "top", label: "Top", icon: <AlignVerticalJustifyStart /> },
  { value: "middle", label: "Middle", icon: <AlignVerticalJustifyCenter /> },
  { value: "bottom", label: "Bottom", icon: <AlignVerticalJustifyEnd /> },
] as const;

/** Place text at the top, middle or bottom of a box taller than its lines. */
export function VerticalAlignControl({
  layers,
}: {
  readonly layers: readonly Layer[];
}): ReactElement {
  return (
    <div className="field type-field segments-field">
      <span>Vertical</span>
      <Segments
        label="Vertical alignment"
        value={shared(layers, (layer) => layer.verticalAlign ?? "top")}
        options={verticalAlignments}
        onChange={(verticalAlign) => editLayers(layers, () => ({ verticalAlign }))}
      />
    </div>
  );
}

/** Measure placeholder text with the layer's own fonts and line breaks. */
function boxText(layer: Layer): string {
  if (layer.widthSizing?.mode === "hug") return fillerSentence;
  const copy = document.createElement("span");
  const type = typographyOf(layer);
  // Measure whole lines. Truncation would hide how far the text really runs.
  const open = { ...layer, runs: [], typography: { ...type, overflow: "visible" as const } };

  for (const [name, value] of cssDeclarations({ ...copyStyle(open) }))
    copy.style.setProperty(name, value);
  copy.className = "copy";
  Object.assign(copy.style, {
    position: "fixed",
    visibility: "hidden",
    width: String(layer.width) + "px",
    fontSize: String(layer.fontSize) + "px",
  });
  document.body.append(copy);

  try {
    copy.textContent = "x";
    const line = copy.getBoundingClientRect().height;

    const lines =
      type.overflow === "ellipsis"
        ? 1
        : type.overflow === "clamp"
          ? type.lines
          : layer.heightSizing?.mode === "hug"
            ? hugLines
            : Infinity;

    const height =
      layer.heightSizing?.mode === "hug" ? line * lines : Math.min(layer.height, line * lines);

    return fillerText((text) => {
      copy.textContent = text;

      return (
        copy.getBoundingClientRect().height <= height + 0.5 && copy.scrollWidth <= copy.clientWidth
      );
    });
  } finally {
    copy.remove();
  }
}

/** Replace the text of each layer with placeholder writing that fits its rendered box. */
export function FillerTextButton({
  layers,
  rendered,
}: {
  readonly layers: readonly Layer[];
  readonly rendered: ReadonlyMap<LayerId, Layer>;
}): ReactElement {
  return (
    <button
      type="button"
      className="filler-text"
      onClick={() =>
        editLayers(layers, (layer) => {
          const box = rendered.get(layer.id) ?? layer;
          const inset = borderInsets(layer.border);
          const width = Math.max(1, box.width - inset.left - inset.right);
          const height = Math.max(1, box.height - inset.top - inset.bottom);
          const text = boxText({ ...layer, width, height });

          if (text === layer.text) return {};

          return layer.runs === undefined ? { text } : { text, runs: [] };
        })
      }
    >
      <TextQuote aria-hidden="true" />
      Fill with placeholder text
    </button>
  );
}
