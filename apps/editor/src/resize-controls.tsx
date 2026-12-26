import { useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { Expand, Shrink } from "lucide-react";
import type { Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { canResize, type ResizeAction } from "./resize-selection.ts";

const actions = [
  { action: "fit", name: "Fit content", key: "R", icon: Shrink },
  { action: "fill", name: "Fill container", key: "F", icon: Expand },
] as const;

function isResponsive(layer: Layer): boolean {
  return layer.widthSizing !== undefined || layer.heightSizing !== undefined;
}

export function ResizeControls({
  scene,
  members,
  resize,
}: {
  readonly scene: Scene;
  readonly members: readonly Layer[];
  readonly resize: (action: ResizeAction) => void;
}) {
  return actions.map(({ action, name, key, icon: Icon }) => {
    const chord = "Alt+Shift+" + key;

    return (
      <button
        type="button"
        key={action}
        aria-label={name}
        title={name + " (Ctrl+" + chord + " / ⌘⌥⇧" + key + ")"}
        aria-keyshortcuts={"Control+" + chord + " Meta+" + chord}
        disabled={!members.some((layer) => canResize(scene, layer, action))}
        onClick={() => resize(action)}
      >
        <Icon />
      </button>
    );
  });
}

type Size = Pick<Layer, "width" | "height">;

/** Layers at their rendered size, measured in local coordinates, apart from zoom and rotation. */
export function useRenderedLayers(
  layers: readonly Layer[],
  stage: RefObject<HTMLElement | null>,
): readonly Layer[] {
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(new Map());

  useLayoutEffect(() => {
    const observer = new ResizeObserver((entries) => {
      setSizes((current) => {
        const next = new Map(current);

        for (const { target, borderBoxSize } of entries) {
          const id = target instanceof HTMLElement ? target.dataset.id : undefined;
          const box = borderBoxSize[0];

          if (id === undefined || box === undefined) continue;
          const { inlineSize: width, blockSize: height } = box;
          const known = next.get(id);

          if (width <= 0 || height <= 0) continue;

          if (known?.width !== width || known.height !== height) next.set(id, { width, height });
        }

        // Keep the old map when nothing moved, so measuring again cannot cause another render.
        return [...next].every(([id, size]) => current.get(id) === size) ? current : next;
      });
    });

    for (const layer of layers) {
      if (!isResponsive(layer)) continue;

      const element = stage.current?.querySelector(
        '.stage [data-id="' + CSS.escape(layer.id) + '"]',
      );

      if (element) observer.observe(element, { box: "border-box" });
    }

    return () => observer.disconnect();
  }, [layers, stage]);

  return layers.map((layer) => {
    const size = isResponsive(layer) ? sizes.get(layer.id) : undefined;

    return size === undefined ? layer : { ...layer, ...size };
  });
}

/** One layer at its rendered size. */
export function useRenderedSize(layer: Layer, stage: RefObject<HTMLElement | null>): Size {
  const layers = useMemo(() => [layer], [layer]);

  return useRenderedLayers(layers, stage)[0] ?? layer;
}

export function RenderedSize({
  layer,
  stage,
}: {
  readonly layer: Layer;
  readonly stage: RefObject<HTMLElement | null>;
}) {
  const size = useRenderedSize(layer, stage);

  return (
    <span className="rendered-size" title="Rendered size in pixels">
      {Math.round(size.width)} × {Math.round(size.height)}
    </span>
  );
}
