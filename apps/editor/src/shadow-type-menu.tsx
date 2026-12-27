import type { ReactElement } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { Layer, ShadowType } from "@draftroom/core";
import { ChoiceMenu, type MenuChoice } from "./choice-menu.tsx";
import { editLayers, shared } from "./inspector-selection.ts";

/** Menu in the Shadows header that switches the outer shadows between box and drop. */
export function ShadowTypeMenu({ layers }: { readonly layers: readonly Layer[] }): ReactElement {
  // A path has no box, so a box shadow on one would never paint.
  const boxes = layers.filter((layer) => layer.kind !== "Path");

  const types: readonly MenuChoice<ShadowType>[] = [
    {
      value: "box",
      label: "Box shadow",
      hint: "Follows the layer's box",
      disabled: boxes.length === 0,
    },
    { value: "drop", label: "Drop shadow", hint: "Follows visible pixels" },
  ];

  return (
    <ChoiceMenu
      label="Shadow settings"
      menuLabel="Shadow type"
      className="fill-toggle"
      icon={<SlidersHorizontal aria-hidden="true" />}
      options={types}
      value={shared(layers, (layer) => layer.shadowType ?? "box")}
      onChange={(shadowType) =>
        editLayers(shadowType === "box" ? boxes : layers, () => ({ shadowType }))
      }
    />
  );
}
