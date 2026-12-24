import { useLayoutEffect, useState, type RefObject } from "react";
import { Expand, Shrink } from "lucide-react";
import type { Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { canResize, type ResizeAction } from "./resize-selection.ts";

const actions = [
  { action: "fit", name: "Fit content", key: "R", icon: Shrink },
  { action: "fill", name: "Fill container", key: "F", icon: Expand },
] as const;

export function resizeShortcut(event: KeyboardEvent): ResizeAction | undefined {
  if (
    !(event.ctrlKey || event.metaKey) ||
    !event.altKey ||
    !event.shiftKey ||
    event.getModifierState("AltGraph")
  )
    return undefined;

  return actions.find((item) => event.code === "Key" + item.key)?.action;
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

/** Observe layout in local coordinates, independent of camera zoom and rotation. */
export function useRenderedSize(layer: Layer, stage: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<Pick<Layer, "id" | "width" | "height">>();
  const responsive = layer.widthSizing !== undefined || layer.heightSizing !== undefined;
  useLayoutEffect(() => {
    if (!responsive) return undefined;
    const id = layer.id;
    const element = stage.current?.querySelector('.stage [data-id="' + CSS.escape(id) + '"]');

    if (!element) return undefined;

    const observer = new ResizeObserver(([entry]) => {
      const bounds = entry?.borderBoxSize[0];

      if (bounds !== undefined && bounds.inlineSize > 0 && bounds.blockSize > 0)
        setSize({ id, width: bounds.inlineSize, height: bounds.blockSize });
    });

    observer.observe(element, { box: "border-box" });

    return () => observer.disconnect();
  }, [layer, responsive, stage]);

  return responsive && size?.id === layer.id ? size : layer;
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
