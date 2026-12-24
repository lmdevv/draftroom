import type { ReactNode } from "react";
import {
  visibleStroke,
  typographyOf,
  type Command,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { axis, flowAxis, type Scene } from "./geometry.ts";
import { frameStyle, layerStyle } from "./layer-style.ts";
import { textBox, typeStyle } from "./typography.ts";

/** Inline text editing overlay mounted in place of static copy for one text layer. */
export type InlineTextEditor = {
  /** Identifier of the text layer currently open for inline editing. */
  readonly id: LayerId;

  /** Renders the interactive inline editor element for the active text layer. */
  readonly render: (layer: Layer) => ReactNode;
};

/**
 * Render the visible layer tree under `parent` using canvas DOM structure and styles.
 *
 * Shared between the interactive canvas and offscreen sheet measurement so layout
 * geometry and computed CSS stay identical.
 */
export function renderTree(
  scene: Scene,
  parent: LayerId | null,
  selection: ReadonlySet<LayerId>,
  zoom: number,
  editor: InlineTextEditor | null,
  pending: Command | null,
): ReactNode {
  const container = parent === null ? undefined : scene.byId.get(parent);
  const projection = parent === null ? { "--canvas-pixel": String(1 / zoom) + "px" } : undefined;

  return scene.children.get(parent)?.map((node) => {
    if (node.hidden) return null;
    const flow = flowAxis(container, node);
    const text = node.kind === "Text";
    const type = text ? typographyOf(node) : undefined;
    const selected = selection.has(node.id);
    const frame = node.kind === "Frame";
    const direction = axis(node);
    const border = visibleStroke(node.border)?.width ?? 0;

    return (
      <div
        key={node.id}
        className={"object" + (frame ? " frame" : "")}
        data-responsive={
          node.widthSizing !== undefined || node.heightSizing !== undefined ? true : undefined
        }
        data-transparent={node.fillEnabled === false ? true : undefined}
        data-group={node.group}
        data-drop-target={
          pending?.kind === "reparent" && pending.parent === node.id ? true : undefined
        }
        data-insertion={pending?.kind === "insert" && pending.id === node.id ? flow : undefined}
        data-id={node.id}
        data-kind={node.kind}
        data-name={node.name}
        style={{
          ...projection,
          ...layerStyle(node, container),
          pointerEvents: node.locked ? "none" : undefined,
          fontSize: node.fontSize,
          fontWeight: node.bold ? 800 : 400,
        }}
      >
        {frame && parent === null && node.group !== true ? (
          <span
            className="caption"
            style={{
              fontSize: 11 / zoom,
              left: -border,
              bottom: "calc(100% + " + String(7 / zoom + border) + "px)",
            }}
          >
            {node.name}
          </span>
        ) : null}
        {editor?.id === node.id ? (
          editor.render(node)
        ) : type !== undefined ? (
          <span
            className="copy"
            data-final-line={node.text === "" || node.text.endsWith("\n") ? true : undefined}
            style={{ ...typeStyle(type), ...textBox(type) }}
          >
            {node.text}
          </span>
        ) : null}
        {frame ? (
          <div
            className="contents"
            data-layout={direction}
            data-overflow={node.overflow}
            style={{
              position: direction === undefined ? "absolute" : "relative",
              height:
                direction === undefined || node.heightSizing?.mode === "hug" ? undefined : "100%",
              ...frameStyle(node),
            }}
          >
            {renderTree(scene, node.id, selection, zoom, editor, pending)}
          </div>
        ) : null}
        {selected ? <SelectionBounds layer={node} zoom={zoom} /> : null}
      </div>
    );
  });
}

/** The grip identifies its target even when rendered outside the artwork. */
export function SelectionBounds({ layer, zoom }: { layer: Layer; zoom: number }) {
  return (
    <span className="bounds" style={{ inset: -(visibleStroke(layer.border)?.width ?? 0) }}>
      {layer.locked ? null : (
        <span
          className="grip"
          data-resize={layer.id}
          style={{ transform: "translate(50%,50%) scale(" + String(1 / zoom) + ")" }}
        />
      )}
    </span>
  );
}
