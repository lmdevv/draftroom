import type { Layer, LayerId } from "@draftroom/core";
import type { ReactElement } from "react";
import { ancestry, type Scene } from "./geometry.ts";
import { SelectField } from "./inspector-fields.tsx";
import { editLayers, shared } from "./inspector-selection.ts";

const choices = [
  { label: "Visible", value: "visible" },
  { label: "Hidden", value: "hidden" },
] as const;

/** Hidden roots can be shown again. Locked branches and children of a selected root stay untouched. */
export function LayerVisibility({
  scene,
  selection,
}: {
  scene: Scene;
  selection: ReadonlySet<LayerId>;
}): ReactElement | null {
  const roots: Layer[] = [];

  for (const id of selection) {
    const layer = scene.byId.get(id);

    if (
      !layer ||
      layer.locked ||
      ancestry(scene, layer.parent).some(
        (parent) => parent.locked || parent.hidden || selection.has(parent.id),
      )
    )
      continue;
    roots.push(layer);
  }

  if (!roots.length) return null;

  return (
    <SelectField
      label="Visibility"
      options={choices}
      value={shared(roots, (layer) => (layer.hidden ? "hidden" : "visible"))}
      onChange={(mode) => editLayers(roots, () => ({ hidden: mode === "hidden" }))}
    />
  );
}
