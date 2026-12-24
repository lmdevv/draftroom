import { useLayoutEffect, useRef } from "react";
import { LayerId, type Layer, type Point } from "@draftroom/core";
import { Layers, Check } from "lucide-react";
import { ancestry, type Scene } from "./geometry.ts";

export type Picker = Point & { readonly layers: readonly Layer[] };

/** Resolve the browser's painted stack, including ancestors of visible overflow. */
export function layersAt(stage: HTMLElement, scene: Scene, point: Point): Picker {
  const found = new Map<LayerId, Layer>();
  const parents = new Map<LayerId, Layer>();

  for (const element of document.elementsFromPoint(point.x, point.y)) {
    if (!stage.contains(element)) continue;
    const id = element.closest<HTMLElement>("[data-id]")?.dataset.id;

    if (id === undefined) continue;
    const layers = ancestry(scene, LayerId.make(id));

    if (layers.some((node) => node.hidden || node.locked)) continue;

    const top = layers[0];

    if (top === undefined) continue;
    found.set(top.id, top);

    for (const layer of layers.slice(1)) parents.set(layer.id, layer);
  }

  for (const layer of parents.values()) if (!found.has(layer.id)) found.set(layer.id, layer);

  return { ...point, layers: [...found.values()] };
}

/** Let a user reach obscured layers without disturbing the paint order. */
export function LayerPicker({
  picker,
  selection,
  choose,
  dismiss,
}: {
  picker: Picker;
  selection: ReadonlySet<LayerId>;
  choose: (id: LayerId) => void;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLFieldSetElement>(null);
  useLayoutEffect(() => {
    const popup = ref.current;

    if (popup === null) return;
    popup.showPopover();
    popup.style.left =
      String(Math.max(0, Math.min(picker.x, window.innerWidth - popup.offsetWidth))) + "px";
    popup.style.top =
      String(Math.max(0, Math.min(picker.y, window.innerHeight - popup.offsetHeight))) + "px";
    popup.querySelector("button")?.focus();
  }, [picker]);

  return (
    <fieldset
      className="layer-picker"
      aria-label="Layers at pointer"
      ref={ref}
      popover="auto"
      onToggle={(event) => {
        if (event.newState === "closed") dismiss();
      }}
    >
      <h2>
        <Layers size={14} />
        Layers at pointer
      </h2>
      {picker.layers.map((layer) => (
        <button
          key={layer.id}
          onKeyDown={(event) => {
            event.stopPropagation();

            if (event.key === "Escape") {
              event.preventDefault();
              dismiss();
            }

            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const buttons = [...(ref.current?.querySelectorAll("button") ?? [])];
              const index = buttons.findIndex((button) => button === event.target);
              const step = event.key === "ArrowDown" ? 1 : -1;
              buttons[(index + step + buttons.length) % buttons.length]?.focus();
            }
          }}
          onClick={() => choose(layer.id)}
        >
          <span>{layer.name}</span>
          {selection.has(layer.id) ? <Check size={14} aria-hidden="true" /> : null}
        </button>
      ))}
    </fieldset>
  );
}
