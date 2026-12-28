import { useCallback, useMemo, useSyncExternalStore } from "react";
import { patchLayer, type Layer, type LayerId, type PageFill, type Patch } from "@draftroom/core";

type Listener = () => void;

const nothing: ReadonlyMap<LayerId, Patch> = new Map();

let layers = nothing;

let page: PageFill | undefined;

const layerListeners = new Map<LayerId, Set<Listener>>();

const pageListeners = new Set<Listener>();

function showLayers(next: ReadonlyMap<LayerId, Patch>) {
  const before = layers;
  layers = next;

  for (const id of new Set([...before.keys(), ...next.keys()]))
    if (before.get(id) !== next.get(id))
      for (const listener of layerListeners.get(id) ?? []) listener();
}

function showPage(next: PageFill | undefined) {
  if (page === next) return;
  page = next;

  for (const listener of pageListeners) listener();
}

/**
 * What a drag in the color picker shows on the canvas without saving it.
 *
 * Every layer listens for its own changes, so a drag draws only the layers that it recolors.
 */
export const colorPreview = {
  setLayers: (edits: ReadonlyMap<LayerId, Patch>): void => {
    showPage(undefined);
    showLayers(edits);
  },
  /** Shows another fill for the open page. */
  setPageFill: (fill: PageFill): void => {
    showLayers(nothing);
    showPage(fill);
  },
  /** Shows both layer edits and an optional page fill change at once (e.g. live color token edits). */
  setAll: (edits: ReadonlyMap<LayerId, Patch>, fill: PageFill | undefined): void => {
    showLayers(edits);
    showPage(fill);
  },
  clear: (): void => {
    showLayers(nothing);
    showPage(undefined);
  },
  layer: (id: LayerId): Patch | undefined => layers.get(id),
  pageFill: (): PageFill | undefined => page,
  subscribeLayer: (id: LayerId, listener: Listener): (() => void) => {
    const listeners = layerListeners.get(id) ?? new Set();
    layerListeners.set(id, listeners);
    listeners.add(listener);

    return () => {
      listeners.delete(listener);

      if (listeners.size === 0 && layerListeners.get(id) === listeners) layerListeners.delete(id);
    };
  },
  subscribePage: (listener: Listener): (() => void) => {
    pageListeners.add(listener);

    return () => pageListeners.delete(listener);
  },
};

/** The layer as the canvas shows it while a color is dragged. */
export function usePreviewedLayer(layer: Layer): Layer {
  const { id } = layer;

  const subscribe = useCallback(
    (listener: Listener) => colorPreview.subscribeLayer(id, listener),
    [id],
  );

  const patch = useSyncExternalStore(subscribe, () => colorPreview.layer(id));

  return useMemo(() => (patch === undefined ? layer : patchLayer(layer, patch)), [layer, patch]);
}

/** The fill that the canvas shows for the page while its color is dragged. */
export function usePreviewedPageFill(): PageFill | undefined {
  return useSyncExternalStore(colorPreview.subscribePage, colorPreview.pageFill);
}
