import type { ReactElement } from "react";
import { SlidersHorizontal } from "lucide-react";
import {
  strokeOf,
  strokePatch,
  textStrokeOrderOf,
  type Layer,
  type TextStrokeOrder,
} from "@draftroom/core";
import { ChoiceMenu, type MenuChoice } from "./choice-menu.tsx";
import { editLayers, shared } from "./inspector-selection.ts";

const orders: readonly MenuChoice<TextStrokeOrder>[] = [
  { value: "above", label: "Above fill", hint: "Draws over the text fill" },
  { value: "below", label: "Below fill", hint: "Draws behind the text fill" },
];

/** Menu in the Text stroke row that switches stroke painting above or below the fill. */
export function TextStrokeOrderMenu({
  layers,
}: {
  readonly layers: readonly Layer[];
}): ReactElement {
  return (
    <ChoiceMenu
      label="Text stroke order"
      menuLabel="Text stroke paint order"
      className="fill-toggle"
      icon={<SlidersHorizontal aria-hidden="true" />}
      options={orders}
      value={shared(layers, (layer) => textStrokeOrderOf(layer.textStroke))}
      onChange={(order) =>
        editLayers(layers, (layer) => strokePatch(layer, { ...strokeOf(layer), order }))
      }
    />
  );
}
