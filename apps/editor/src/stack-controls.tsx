import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine } from "lucide-react";
import type { LayerOrder, LayerId, Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";

const orders = [
  { direction: "back", label: "Send to back", key: "[", icon: ArrowDownToLine },
  { direction: "backward", label: "Send backward", key: "[", icon: ArrowDown },
  { direction: "forward", label: "Bring forward", key: "]", icon: ArrowUp },
  { direction: "front", label: "Bring to front", key: "]", icon: ArrowUpToLine },
] as const;

/**
 * Which way the selected layers can still move. At a boundary all selected siblings may be flush
 * against one end, even in separate branches.
 */
export function orderRoom(scene: Scene, members: readonly Layer[]) {
  const ids = new Set<LayerId>(members.map((layer) => layer.id));
  const parents = new Set(members.map((layer) => layer.parent));
  let up = false;
  let down = false;

  for (const parent of parents) {
    let previous: boolean | undefined;

    for (const layer of scene.children.get(parent) ?? []) {
      const selected = ids.has(layer.id);

      if (previous === true && !selected) up = true;

      if (previous === false && selected) down = true;
      previous = selected;
    }
  }

  return { up, down };
}

export function StackControls({
  scene,
  members,
  order,
}: {
  scene: Scene;
  members: readonly Layer[];
  order: (direction: LayerOrder) => void;
}) {
  const { up, down } = orderRoom(scene, members);

  if (!up && !down) return null;

  return (
    <fieldset className="stack-controls" aria-label="Layer order">
      <span>Order</span>
      {orders.map(({ direction, label, key, icon: Icon }) => {
        const step = direction === "forward" || direction === "backward";
        const shortcut = step ? "Ctrl or Command + " + key : key;

        return (
          <button
            type="button"
            key={direction}
            aria-label={label}
            title={label + " (" + shortcut + ")"}
            aria-keyshortcuts={step ? "Control+" + key + " Meta+" + key : key}
            disabled={direction === "front" || direction === "forward" ? !up : !down}
            onClick={() => order(direction)}
          >
            <Icon />
          </button>
        );
      })}
    </fieldset>
  );
}
