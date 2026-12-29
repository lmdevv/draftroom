import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { LayerId, type Layer, type Point } from "@draftroom/core";
import { Check, Layers } from "lucide-react";
import { ancestry, canvasLayer, type Scene } from "./geometry.ts";
import { pointerTarget } from "./selection.ts";

/** The layers under one point of the canvas, topmost first. */
export type Picker = Point & { readonly layers: readonly Layer[] };

/** Resolve the browser's painted stack, including ancestors of visible overflow. */
export function layersAt(stage: HTMLElement, scene: Scene, point: Point): Picker {
  const found = new Map<LayerId, Layer>();
  const parents = new Map<LayerId, Layer>();

  for (const element of document.elementsFromPoint(point.x, point.y)) {
    if (!stage.contains(element)) continue;
    const id = canvasLayer(element)?.dataset.id;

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

/** The layer that a click at this point would select, looking through the handles above the canvas. */
export function layerAt(
  stage: HTMLElement,
  scene: Scene,
  point: Point,
  selection: ReadonlySet<LayerId>,
  mode: "shallow" | "deep",
): Layer | undefined {
  for (const element of document.elementsFromPoint(point.x, point.y)) {
    const id = stage.contains(element) ? canvasLayer(element)?.dataset.id : undefined;

    const target =
      id === undefined ? undefined : pointerTarget(scene, LayerId.make(id), selection, mode);

    if (target !== undefined) return target;
  }

  return undefined;
}

/**
 * The selection a right-click acts on. A click inside a selected layer keeps the whole selection, any
 * other layer is selected first, and the empty canvas gives an empty selection.
 */
export function menuSelection(
  stage: HTMLElement,
  scene: Scene,
  point: Point,
  selection: ReadonlySet<LayerId>,
  mode: "shallow" | "deep",
): ReadonlySet<LayerId> {
  for (const element of document.elementsFromPoint(point.x, point.y)) {
    if (!stage.contains(element)) continue;
    const found = canvasLayer(element)?.dataset.id;

    if (found === undefined) continue;
    const id = LayerId.make(found);

    if (ancestry(scene, id).some((layer) => selection.has(layer.id))) return selection;
    const target = pointerTarget(scene, id, selection, mode);

    if (target !== undefined) return new Set([target.id]);
  }

  return new Set();
}

/** Let a user pick a layer that others cover. */
export function LayerPicker({
  picker,
  selection,
  choose,
  dismiss,
}: {
  readonly picker: Picker;
  readonly selection: ReadonlySet<LayerId>;
  readonly choose: (id: LayerId) => void;
  readonly dismiss: () => void;
}) {
  const ref = useRef<HTMLFieldSetElement>(null);

  useLayoutEffect(() => {
    const popup = ref.current;

    if (popup === null) return;

    if (!popup.matches(":popover-open")) popup.showPopover();
    popup.style.left =
      String(Math.max(0, Math.min(picker.x, window.innerWidth - popup.offsetWidth))) + "px";
    popup.style.top =
      String(Math.max(0, Math.min(picker.y, window.innerHeight - popup.offsetHeight))) + "px";
    popup.querySelector("button")?.focus();
  }, [picker]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    event.stopPropagation();

    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const buttons = [...(ref.current?.querySelectorAll("button") ?? [])];
      const index = buttons.findIndex((button) => button === event.currentTarget);
      const step = event.key === "ArrowDown" ? 1 : -1;
      buttons[(index + step + buttons.length) % buttons.length]?.focus();
    }
  }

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
        <Layers size={14} aria-hidden="true" />
        Layers at pointer
      </h2>
      {picker.layers.map((layer) => (
        <button key={layer.id} type="button" onKeyDown={onKeyDown} onClick={() => choose(layer.id)}>
          <span>{layer.name}</span>
          {selection.has(layer.id) ? <Check size={14} aria-hidden="true" /> : null}
        </button>
      ))}
    </fieldset>
  );
}
