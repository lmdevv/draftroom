import { RichText } from "./rich-text.tsx";
import { PathArt } from "./path-art.tsx";
import { ShaderFillCanvas } from "./shader-fill.tsx";
import { hasStack } from "./stack-style.ts";
import { borderInsets, borderOverlay } from "./borders.ts";
import { memo, type ReactNode } from "react";
import {
  dropShadows,
  isShaderFill,
  layerFlipCss,
  typographyOf,
  type Command,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { ancestry, axis, flowAxis, type Scene } from "./geometry.ts";
import { TransformHandles } from "./transform-handles.tsx";
import { frameStyle, layerStyle } from "./layer-style.ts";
import { copyStyle } from "./typography.ts";

/** Inline text editing overlay mounted in place of static copy for one text layer. */
export type InlineTextEditor = {
  /** Identifier of the text layer currently open for inline editing. */
  readonly id: LayerId;

  /** Renders the interactive inline editor element for the active text layer. */
  readonly render: (layer: Layer) => ReactNode;
};

const emptyIds: ReadonlySet<LayerId> = new Set();

type AncestorFlags = {
  readonly selected: ReadonlySet<LayerId>;
  readonly edited: ReadonlySet<LayerId>;
  readonly pending: ReadonlySet<LayerId>;
};

function addAncestors(target: Set<LayerId>, scene: Scene, id: LayerId | null) {
  let cursor = id === null ? undefined : scene.byId.get(id)?.parent;

  while (cursor !== undefined && cursor !== null && !target.has(cursor)) {
    target.add(cursor);
    cursor = scene.byId.get(cursor)?.parent;
  }
}

function ancestorFlags(
  scene: Scene,
  selection: ReadonlySet<LayerId>,
  editor: InlineTextEditor | null,
  pending: Command | null,
): AncestorFlags {
  const selected = new Set<LayerId>();

  for (const id of selection) addAncestors(selected, scene, id);

  const edited = new Set<LayerId>();

  if (editor !== null) addAncestors(edited, scene, editor.id);

  const pendingTargets = new Set<LayerId>();

  if (pending?.kind === "reparent" && pending.parent !== null)
    addAncestors(pendingTargets, scene, pending.parent);
  else if (pending?.kind === "insert") addAncestors(pendingTargets, scene, pending.id);

  return { selected, edited, pending: pendingTargets };
}

function sameBranchLayers(first: Scene, second: Scene, id: LayerId): boolean {
  if (first === second) return true;

  const left = first.children.get(id);
  const right = second.children.get(id);

  if (left === right) return true;

  if (left === undefined || right === undefined || left.length !== right.length) return false;

  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];

    if (a !== b) return false;

    if (a?.kind === "Frame" && !sameBranchLayers(first, second, a.id)) return false;
  }

  return true;
}

/** A drop shadow would also follow the outline that the canvas draws around an artboard. */
const plainArtboard = { "--artboard-shadow": "0 0 transparent" };

type LayerBranchProps = {
  readonly scene: Scene;
  readonly node: Layer;
  readonly container: Layer | undefined;
  readonly selected: boolean;
  readonly subtreeSelected: boolean;
  readonly selection: ReadonlySet<LayerId>;
  readonly activeZoom: number;
  readonly handles: boolean;
  readonly editor: InlineTextEditor | null;
  readonly dropTarget: boolean;
  readonly insertion: "row" | "column" | undefined;
  readonly pending: Command | null;
  readonly ancestors: AncestorFlags;
};

function sameBranch(prev: LayerBranchProps, next: LayerBranchProps): boolean {
  if (
    prev.node !== next.node ||
    prev.container !== next.container ||
    prev.selected !== next.selected ||
    prev.subtreeSelected !== next.subtreeSelected ||
    prev.activeZoom !== next.activeZoom ||
    prev.handles !== next.handles ||
    prev.editor !== next.editor ||
    prev.dropTarget !== next.dropTarget ||
    prev.insertion !== next.insertion ||
    prev.pending !== next.pending
  )
    return false;

  if (next.selected && prev.scene !== next.scene) {
    const prevAncestors = ancestry(prev.scene, next.node.id);
    const nextAncestors = ancestry(next.scene, next.node.id);

    if (
      prevAncestors.length !== nextAncestors.length ||
      prevAncestors.some((item, index) => {
        const nextItem = nextAncestors[index];

        return (
          nextItem === undefined ||
          item.rotation !== nextItem.rotation ||
          item.flipX !== nextItem.flipX ||
          item.flipY !== nextItem.flipY
        );
      })
    )
      return false;
  }

  if (next.subtreeSelected && prev.selection !== next.selection) return false;

  if (next.node.kind === "Frame" && !sameBranchLayers(prev.scene, next.scene, next.node.id))
    return false;

  return true;
}

const LayerBranch = memo(function LayerBranch({
  scene,
  node,
  container,
  selected,
  selection,
  activeZoom,
  handles,
  editor,
  dropTarget,
  insertion,
  pending,
  ancestors,
}: LayerBranchProps) {
  const text = node.kind === "Text";
  const type = text ? typographyOf(node) : undefined;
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

  const style = layerStyle(node, container, {
    liveShader: liveShader !== undefined,
    canvas: true,
  });

  const edge = borderOverlay(node);

  const paint =
    style.boxShadow === undefined
      ? style
      : { ...style, "--layer-shadow": style.boxShadow, boxShadow: undefined };

  return (
    <div
      className={"object" + (frame ? " frame" : "")}
      data-responsive={
        node.widthSizing !== undefined || node.heightSizing !== undefined ? true : undefined
      }
      data-transparent={node.fillEnabled === false ? true : undefined}
      data-group={node.group}
      data-drop-target={dropTarget ? true : undefined}
      data-insertion={insertion}
      data-id={node.id}
      data-kind={node.kind}
      data-name={node.name}
      style={{
        ...paint,
        ...(dropShadows(node).length > 0 && plainArtboard),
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
          style={copyStyle(node)}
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
          {renderChildren(
            scene,
            node.id,
            selection,
            activeZoom,
            editor,
            pending,
            handles,
            ancestors,
          )}
        </div>
      ) : null}
      {edge ? <span aria-hidden="true" data-border={node.border?.placement} style={edge} /> : null}
      {selected ? (
        <SelectionBounds scene={scene} layer={node} zoom={activeZoom} handles={handles} />
      ) : null}
    </div>
  );
}, sameBranch);

function renderChildren(
  scene: Scene,
  parent: LayerId | null,
  selection: ReadonlySet<LayerId>,
  zoom: number,
  editor: InlineTextEditor | null,
  pending: Command | null,
  handles: boolean,
  ancestors: AncestorFlags,
  visibleRoots?: ReadonlySet<LayerId>,
): ReactNode {
  const siblings = scene.children.get(parent);

  if (siblings === undefined) return null;
  const container = parent === null ? undefined : scene.byId.get(parent);
  const items: ReactNode[] = [];

  for (const node of siblings) {
    if (node.hidden) continue;

    if (parent === null && visibleRoots !== undefined && !visibleRoots.has(node.id)) continue;

    const selected = selection.has(node.id);
    const subtreeSelected = ancestors.selected.has(node.id);
    const activeSelection = selected || subtreeSelected;

    const activeEditor =
      editor !== null && (editor.id === node.id || ancestors.edited.has(node.id)) ? editor : null;

    const dropTarget = pending?.kind === "reparent" && pending.parent === node.id;

    const insertion =
      pending?.kind === "insert" && pending.id === node.id ? flowAxis(container, node) : undefined;

    const subtreePending = ancestors.pending.has(node.id) ? pending : null;

    items.push(
      <LayerBranch
        key={node.id}
        scene={scene}
        node={node}
        container={container}
        selected={selected}
        subtreeSelected={subtreeSelected}
        selection={subtreeSelected ? selection : emptyIds}
        activeZoom={activeSelection ? zoom : 1}
        handles={activeSelection ? handles : false}
        editor={activeEditor}
        dropTarget={dropTarget}
        insertion={insertion}
        pending={subtreePending}
        ancestors={ancestors}
      />,
    );
  }

  return items;
}

/**
 * Render the visible layer tree under `parent` using canvas DOM structure and styles.
 *
 * Shared between the interactive canvas and offscreen sheet measurement so layout
 * geometry and computed CSS stay identical. Unchanged branches skip re-rendering across
 * pan, zoom, and single-layer drag updates, and optional `visibleRoots` culls offscreen roots.
 */
export function renderTree(
  scene: Scene,
  parent: LayerId | null,
  selection: ReadonlySet<LayerId>,
  zoom: number,
  editor: InlineTextEditor | null,
  pending: Command | null,
  handles = selection.size === 1,
  visibleRoots?: ReadonlySet<LayerId>,
): ReactNode {
  const ancestors = ancestorFlags(scene, selection, editor, pending);

  return renderChildren(
    scene,
    parent,
    selection,
    zoom,
    editor,
    pending,
    handles,
    ancestors,
    visibleRoots,
  );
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
      style={{
        top: -inset.top,
        right: -inset.right,
        bottom: -inset.bottom,
        left: -inset.left,
        transform: layerFlipCss(layer),
      }}
    >
      {handles && !layer.locked ? (
        <TransformHandles scene={scene} layer={layer.id} zoom={zoom} />
      ) : null}
    </span>
  );
}
