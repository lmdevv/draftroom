import { RichText } from "./rich-text.tsx";
import { PathArt } from "./path-art.tsx";
import { ShaderFillCanvas } from "./shader-fill.tsx";
import { hasStack } from "./stack-style.ts";
import { borderInsets, borderOverlay } from "./borders.ts";
import type { ReactNode } from "react";
import {
  isShaderFill,
  typographyOf,
  type Command,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { axis, flowAxis, type Scene } from "./geometry.ts";
import { TransformHandles } from "./transform-handles.tsx";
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
  handles = selection.size === 1,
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

    const liveShader =
      !node.path &&
      !text &&
      !hasStack(node) &&
      node.fillEnabled !== false &&
      node.group !== true &&
      isShaderFill(node.fill)
        ? node.fill
        : undefined;

    const style = layerStyle(node, container, { liveShader: liveShader !== undefined });
    const edge = borderOverlay(node);

    const paint =
      style.boxShadow === undefined
        ? style
        : { ...style, "--layer-shadow": style.boxShadow, boxShadow: undefined };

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
          ...paint,
          pointerEvents: node.locked || node.path ? "none" : undefined,
          fontSize: node.fontSize,
          fontWeight: node.bold ? 800 : 400,
        }}
      >
        {liveShader ? (
          <ShaderFillCanvas
            fill={liveShader}
            width={node.width}
            height={node.height}
            opacity={node.fillOpacity ?? 1}
          />
        ) : null}
        {node.path ? <PathArt path={node.path} layer={node} /> : null}
        {editor?.id === node.id ? (
          editor.render(node)
        ) : type !== undefined ? (
          <span
            className="copy"
            data-final-line={node.text === "" || node.text.endsWith("\n") ? true : undefined}
            style={{ ...typeStyle(type, node.runs), ...textBox(type) }}
          >
            <RichText text={node.text} runs={node.runs} type={type} />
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
            {renderTree(scene, node.id, selection, zoom, editor, pending, handles)}
          </div>
        ) : null}
        {edge ? (
          <span aria-hidden="true" data-border={node.border?.placement} style={edge} />
        ) : null}
        {selected ? (
          <SelectionBounds scene={scene} layer={node} zoom={zoom} handles={handles} />
        ) : null}
      </div>
    );
  });
}

/** Keep individual outlines when a shared set of handles surrounds multiple layers. */
export function SelectionBounds({
  scene,
  layer,
  zoom,
  handles,
}: {
  scene: Scene;
  layer: Layer;
  zoom: number;
  handles: boolean;
}) {
  const inset = borderInsets(layer.path ? undefined : layer.border);

  return (
    <span
      className="bounds"
      style={{ top: -inset.top, right: -inset.right, bottom: -inset.bottom, left: -inset.left }}
    >
      {handles && !layer.locked ? (
        <TransformHandles scene={scene} layer={layer.id} zoom={zoom} />
      ) : null}
    </span>
  );
}
