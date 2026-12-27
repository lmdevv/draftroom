import { borderOutsets } from "./borders.ts";
import { useLayoutEffect, useRef } from "react";
import { activeBreakpointOf, type Layer } from "@draftroom/core";
import { formatBreakpointWidth } from "./breakpoint-controls.tsx";
import { LayerName } from "./layer-name.tsx";

export function isVisibleArtboard(layer: Layer) {
  return layer.parent === null && layer.kind === "Frame" && layer.group !== true && !layer.hidden;
}

/** Keep the label outside the frame's opacity and clipping, in its rotated coordinate space. */
export function ArtboardTitle({
  working,
  layer,
  zoom,
  selected,
  editing,
  finish,
}: {
  working: boolean;
  layer: Layer;
  zoom: number;
  selected: boolean;
  editing: boolean;
  finish: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const responsive = layer.widthSizing !== undefined || layer.heightSizing !== undefined;
  const activeBreakpoint = activeBreakpointOf(layer);
  useLayoutEffect(() => {
    const element = host.current;

    if (!responsive || !element) return undefined;

    const frame = element.parentElement?.querySelector<HTMLElement>(
      '[data-id="' + CSS.escape(layer.id) + '"]',
    );

    if (!frame) return undefined;

    const sync = () => {
      const style = getComputedStyle(frame);
      element.style.width = style.width;
      element.style.height = style.height;
    };

    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(frame, { box: "border-box" });

    return () => observer.disconnect();
  }, [responsive, layer.id]);

  return (
    <div
      className="caption-host"
      ref={host}
      style={{
        left: layer.x,
        top: layer.y,
        width: responsive ? undefined : layer.width,
        height: responsive ? undefined : layer.height,
        transform: "rotate(" + String(layer.rotation) + "deg)",
      }}
    >
      <div
        className="caption-space"
        style={{
          bottom: "calc(100% + " + String(borderOutsets(layer.border).top) + "px)",
          transform: "scale(" + String(1 / zoom) + ")",
          width: String(zoom * 100) + "%",
        }}
      >
        <span
          className="caption"
          data-artboard={layer.id}
          data-selected={selected || undefined}
          data-instance={layer.instanceOf !== undefined ? "true" : undefined}
          title={
            activeBreakpoint === undefined
              ? layer.name
              : (layer.name || "Untitled") +
                " — " +
                activeBreakpoint.label +
                " (" +
                formatBreakpointWidth(activeBreakpoint.width) +
                "px)"
          }
          style={{
            maxWidth: editing
              ? undefined
              : activeBreakpoint !== undefined
                ? "min(360px, 100%)"
                : "min(280px, 100%)",
            pointerEvents: layer.locked ? "none" : "auto",
          }}
        >
          {working ? (
            <output
              className="caption-activity"
              aria-label={"MCP editing " + (layer.name || "Untitled")}
            >
              MCP
            </output>
          ) : null}
          {editing ? (
            <LayerName layer={layer} field={{ kind: "caption", finish }} />
          ) : activeBreakpoint !== undefined ? (
            <span className="caption-name">{layer.name || "Untitled"}</span>
          ) : (
            layer.name || "Untitled"
          )}
          {!editing && activeBreakpoint !== undefined ? (
            <span className="caption-breakpoint" data-breakpoint-badge={activeBreakpoint.id}>
              {activeBreakpoint.label} · {formatBreakpointWidth(activeBreakpoint.width)}px
            </span>
          ) : null}
        </span>
      </div>
    </div>
  );
}
