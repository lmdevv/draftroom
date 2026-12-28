import { RichText } from "./text-runs.tsx";
import { PathArt } from "./path-art.tsx";
import { ShaderFillCanvas } from "./shader-fill.tsx";
import { hasStack } from "./stack-style.ts";
import { borderOverlay, innerMinHeight, innerRadius } from "./borders.ts";
import { memo, useContext, useMemo, type ReactNode } from "react";
import { usePreviewedLayer } from "./color-preview.ts";
import {
  dropShadows,
  isHollow,
  hasSizingOtherStyle,
  isShaderFill,
  leadsOverlap,
  typographyOf,
  visibleStroke,
  type Command,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { axis, flowAxis, paddingBox, type Scene } from "./geometry.ts";
import { contentPerspective, frameStyle, layerStyle } from "./layer-style.ts";
import { drawnPlace } from "./flow-insertion.ts";
import { StillPixelRatio } from "./still-pictures.ts";
import { copyStyle } from "./typography.ts";

/** Inline text editing overlay mounted in place of static copy for one text layer. */
export type InlineTextEditor = {
  /** Identifier of the text layer currently open for inline editing. */
  readonly id: LayerId;

  /** Renders the interactive inline editor element for the active text layer. */
  readonly render: (layer: Layer) => ReactNode;
};

type AncestorFlags = {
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
  editor: InlineTextEditor | null,
  pending: Command | null,
): AncestorFlags {
  const edited = new Set<LayerId>();

  if (editor !== null) addAncestors(edited, scene, editor.id);

  const pendingTargets = new Set<LayerId>();

  if (pending?.kind === "reparent" && pending.parent !== null) {
    if (pending.before !== undefined) pendingTargets.add(pending.parent);
    addAncestors(pendingTargets, scene, pending.parent);
  } else if (pending?.kind === "insert") addAncestors(pendingTargets, scene, pending.id);

  return { edited, pending: pendingTargets };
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
const plainArtboard = { "--artboard-shadow": "initial" };

type Insertion = "row" | "column" | "row-end" | "column-end";

const endInsertion = { row: "row-end", column: "column-end" } as const;

type LayerBranchProps = {
  readonly scene: Scene;
  readonly node: Layer;
  readonly container: Layer | undefined;
  /** The first child of an overlapping stack. A change of its siblings alone can move this. */
  readonly leads: boolean;
  readonly editor: InlineTextEditor | null;
  readonly dropTarget: boolean;
  readonly insertion: Insertion | undefined;
  readonly pending: Command | null;
  readonly ancestors: AncestorFlags;
};

function sameBranch(prev: LayerBranchProps, next: LayerBranchProps): boolean {
  if (
    prev.node !== next.node ||
    prev.container !== next.container ||
    prev.leads !== next.leads ||
    prev.editor !== next.editor ||
    prev.dropTarget !== next.dropTarget ||
    prev.insertion !== next.insertion ||
    prev.pending !== next.pending
  )
    return false;

  if (next.node.kind === "Frame" && !sameBranchLayers(prev.scene, next.scene, next.node.id))
    return false;

  return true;
}

function isTransparentVectorGroup(scene: Scene, node: Layer): boolean {
  if (node.group !== true || node.fillEnabled !== false || visibleStroke(node.border) !== undefined)
    return false;
  const children = scene.children.get(node.id);

  return (
    children !== undefined &&
    children.length > 0 &&
    children.every((child) => child.path !== undefined)
  );
}

const LayerBranch = memo(function LayerBranch({
  scene,
  node: saved,
  container,
  leads,
  editor,
  dropTarget,
  insertion,
  pending,
  ancestors,
}: LayerBranchProps) {
  const still = useContext(StillPixelRatio);
  const node = usePreviewedLayer(saved);

  // A color preview redraws this layer alone. Its children do not depend on its paint.
  const children = useMemo(
    () =>
      saved.kind === "Frame" ? renderChildren(scene, saved.id, editor, pending, ancestors) : null,
    [scene, saved, editor, pending, ancestors],
  );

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
    overlap: { leads },
    hollow: isHollow(node, scene.children.get(node.id)),
    ...(still !== undefined && { pixelRatio: still }),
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
        node.widthSizing !== undefined ||
        node.heightSizing !== undefined ||
        node.pins?.horizontal === "scale" ||
        node.pins?.vertical === "scale" ||
        hasSizingOtherStyle(node)
          ? true
          : undefined
      }
      data-transparent={node.fillEnabled === false ? true : undefined}
      data-group={node.group}
      data-drop-target={dropTarget ? true : undefined}
      data-insertion={insertion}
      data-id={node.id}
      data-kind={node.kind}
      data-name={node.name}
      data-content-slot={node.contentSlot}
      style={{
        ...paint,
        ...(dropShadows(node).length > 0 && plainArtboard),
        pointerEvents:
          node.locked || node.path || isTransparentVectorGroup(scene, node) ? "none" : undefined,
        ...(text && { fontSize: node.fontSize, fontWeight: node.bold ? 800 : 400 }),
      }}
    >
      {liveShader ? (
        <ShaderFillCanvas
          fill={liveShader}
          {...paddingBox(node)}
          opacity={node.fillOpacity ?? 1}
          radius={innerRadius(node)}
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
            minHeight: direction === undefined ? undefined : innerMinHeight(node),
            borderRadius: innerRadius(node),
            ...frameStyle(node),
            ...contentPerspective(node),
          }}
        >
          {children}
          {still === undefined &&
          node.contentSlot !== undefined &&
          node.sourceNodeId !== undefined &&
          (scene.children.get(node.id)?.length ?? 0) === 0 ? (
            <span className="slot-empty-canvas" data-slot-empty="true" aria-hidden="true">
              {node.contentSlot}
            </span>
          ) : null}
        </div>
      ) : null}
      {edge ? <span aria-hidden="true" data-border={node.border?.placement} style={edge} /> : null}
    </div>
  );
}, sameBranch);

function renderChildren(
  scene: Scene,
  parent: LayerId | null,
  editor: InlineTextEditor | null,
  pending: Command | null,
  ancestors: AncestorFlags,
  visibleRoots?: ReadonlySet<LayerId>,
): ReactNode {
  const siblings = scene.children.get(parent);

  if (siblings === undefined) return null;
  const container = parent === null ? undefined : scene.byId.get(parent);

  const reparentBefore =
    pending?.kind === "reparent" && pending.parent === parent ? pending.before : undefined;

  const place = reparentBefore === undefined ? undefined : drawnPlace(siblings, reparentBefore);

  const items: ReactNode[] = [];

  for (const node of siblings) {
    if (node.hidden) continue;

    if (parent === null && visibleRoots !== undefined && !visibleRoots.has(node.id)) continue;

    const activeEditor =
      editor !== null && (editor.id === node.id || ancestors.edited.has(node.id)) ? editor : null;

    const dropTarget = pending?.kind === "reparent" && pending.parent === node.id;

    let insertion: Insertion | undefined;

    if (pending?.kind === "insert" && pending.id === node.id) {
      insertion = flowAxis(container, node);
    } else if (place?.id === node.id) {
      const flow = flowAxis(container, node);
      insertion = flow !== undefined && place.side === "after" ? endInsertion[flow] : flow;
    }

    const subtreePending = ancestors.pending.has(node.id) ? pending : null;

    items.push(
      <LayerBranch
        key={node.id}
        scene={scene}
        node={node}
        container={container}
        leads={leadsOverlap(container, node, siblings)}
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
  editor: InlineTextEditor | null,
  pending: Command | null,
  visibleRoots?: ReadonlySet<LayerId>,
): ReactNode {
  const ancestors = ancestorFlags(scene, editor, pending);

  return renderChildren(scene, parent, editor, pending, ancestors, visibleRoots);
}
