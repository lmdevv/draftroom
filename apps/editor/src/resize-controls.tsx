import { Equal } from "effect";
import { useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { Expand, Shrink } from "lucide-react";
import type { Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { canResize, type ResizeAction } from "./resize-selection.ts";

const actions = [
  { action: "fit", name: "Fit content", key: "R", icon: Shrink },
  { action: "fill", name: "Fill container", key: "F", icon: Expand },
] as const;

function stretches(layer: Layer): boolean {
  return layer.pins?.horizontal === "scale" || layer.pins?.vertical === "scale";
}

function isResponsive(layer: Layer): boolean {
  return layer.widthSizing !== undefined || layer.heightSizing !== undefined || stretches(layer);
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

/** The position on screen along each axis with a Stretch pin. Its saved pixels can be older. */
function stretchedPosition({ pins }: Layer, element: Element): Partial<Pick<Layer, "x" | "y">> {
  const { left, top } = getComputedStyle(element);
  const x = Number.parseFloat(left);
  const y = Number.parseFloat(top);

  return {
    ...(pins?.horizontal === "scale" && Number.isFinite(x) && { x }),
    ...(pins?.vertical === "scale" && Number.isFinite(y) && { y }),
  };
}

type Rendered = Size & Partial<Pick<Layer, "x" | "y">>;

/** Layers at their rendered box, measured in local coordinates, apart from zoom and rotation. */
export function useRenderedLayers(
  layers: readonly Layer[],
  stage: RefObject<HTMLElement | null>,
): readonly Layer[] {
  const [boxes, setBoxes] = useState<ReadonlyMap<string, Rendered>>(new Map());

  useLayoutEffect(() => {
    const elements = new Map<Element, Layer>();
    const sizes = new Map<Element, Size>();

    const observer = new ResizeObserver((entries) => {
      for (const { target, borderBoxSize } of entries) {
        const box = borderBoxSize[0];

        if (box !== undefined && box.inlineSize > 0 && box.blockSize > 0)
          sizes.set(target, { width: box.inlineSize, height: box.blockSize });
      }

      setBoxes((current) => {
        const next = new Map(current);

        for (const [element, layer] of elements) {
          const size = sizes.get(element);

          if (size === undefined) continue;
          const box = { ...size, ...stretchedPosition(layer, element) };

          if (!Equal.equals(current.get(layer.id), box)) next.set(layer.id, box);
        }

        // Keep the old map when nothing moved, so measuring again cannot cause another render.
        return [...next].every(([id, box]) => current.get(id) === box) ? current : next;
      });
    });

    for (const layer of layers) {
      if (!isResponsive(layer)) continue;

      const element = stage.current?.querySelector(
        '.stage [data-id="' + CSS.escape(layer.id) + '"]',
      );

      if (element == null) continue;
      elements.set(element, layer);
      observer.observe(element, { box: "border-box" });

      // A limit can keep the size of a Stretch layer while its parent moves it.
      if (stretches(layer) && element.parentElement !== null)
        observer.observe(element.parentElement, { box: "border-box" });
    }

    return () => observer.disconnect();
  }, [layers, stage]);

  return layers.map((layer) => {
    const box = isResponsive(layer) ? boxes.get(layer.id) : undefined;

    return box === undefined ? layer : { ...layer, ...box };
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
