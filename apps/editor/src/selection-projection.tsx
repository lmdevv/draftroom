import { Predicate } from "effect";
import { paintLayer } from "./fill-stack.ts";
import type { ReactNode } from "react";
import { borderInsets, borderSpace, innerRadius } from "./borders.ts";
import {
  layerFlipCss,
  layerItemStyles,
  layerTransformCss,
  mergeLayerTransformCss,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { radiusStyle } from "./corners.ts";
import { axis, type Scene } from "./geometry.ts";
import { pinLines } from "./pin-lines.ts";
import { GradientHandles } from "./gradient-handles.tsx";
import { LayoutGuides } from "./guide-overlay.tsx";
import { TransformHandles } from "./transform-handles.tsx";
import { SpacingHandles } from "./spacing-handles.tsx";
import type { SpacingHandleKind } from "./spacing-handles.ts";

type Handles = "transform" | { readonly gradientIndex: number } | "none";

function isInstanceLayer(layer: Layer): boolean {
  return layer.instanceOf !== undefined || layer.sourceNodeId !== undefined;
}

function SelectionBounds({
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
      data-bounds={layer.id}
      data-instance={isInstanceLayer(layer) ? "true" : undefined}
      style={{
        top: -inset.top,
        right: -inset.right,
        bottom: -inset.bottom,
        left: -inset.left,
        transform: layerFlipCss(layer),
      }}
    >
      {handles && !layer.locked ? (
        <TransformHandles scene={scene} layer={layer.id} size={layer} zoom={zoom} />
      ) : null}
    </span>
  );
}

/** Dashed lines from the only selected layer to the sides of its frame that hold it. */
function PinLines({ layer, frame, zoom }: { layer: Layer; frame: Layer; zoom: number }) {
  const inset = borderInsets(frame.border);

  const inside = {
    width: frame.width - inset.left - inset.right,
    height: frame.height - inset.top - inset.bottom,
  };

  return (
    <svg
      className="pin-lines"
      data-instance={isInstanceLayer(layer) ? "true" : undefined}
      aria-hidden="true"
    >
      {pinLines(layer, inside, zoom).map(({ from, to }) => (
        <line
          key={[from.x, from.y, to.x, to.y].join(" ")}
          x1={from.x}
          y1={from.y}
          x2={to.x}
          y2={to.y}
          strokeWidth={1 / zoom}
          strokeDasharray={3 / zoom}
        />
      ))}
    </svg>
  );
}

function renderBranch(
  scene: Scene,
  parent: LayerId | null,
  selected: ReadonlySet<LayerId>,
  guided: ReadonlySet<LayerId>,
  spacingTarget: LayerId | undefined,
  spacingActive: SpacingHandleKind | undefined,
  ancestors: ReadonlySet<LayerId>,
  zoom: number,
  handles: Handles,
  clipped: boolean,
): ReactNode {
  const siblings = scene.children.get(parent);

  if (siblings === undefined) return null;
  const container = parent === null ? undefined : scene.byId.get(parent);
  const scroll = parent === null ? undefined : scene.scroll.get(parent);
  const offsetX = scroll?.x ?? 0;
  const offsetY = scroll?.y ?? 0;
  const items: ReactNode[] = [];

  for (const child of siblings) {
    const isSelected = selected.has(child.id);
    const hasProjectedDescendant = ancestors.has(child.id);

    const hasGuides = guided.has(child.id);
    const hasSpacing = spacingTarget === child.id;

    if (!isSelected && !hasGuides && !hasSpacing && !hasProjectedDescendant) continue;
    const node = scene.byId.get(child.id);

    if (node === undefined || node.hidden) continue;

    const pinned = node.pins != null || axis(container) === undefined;
    const item = layerItemStyles(node);

    if (
      isSelected &&
      handles === "transform" &&
      container !== undefined &&
      container.group !== true &&
      pinned
    )
      items.push(<PinLines key="pins" layer={node} frame={container} zoom={zoom} />);

    items.push(
      <div
        key={node.id}
        style={{
          position: "absolute",
          left: node.x - offsetX,
          top: node.y - offsetY,
          width: node.width,
          height: node.height,
          ...(pinned && {
            marginTop: item.marginTop,
            marginRight: item.marginRight,
            marginBottom: item.marginBottom,
            marginLeft: item.marginLeft,
            marginInlineStart: item.marginInlineStart,
            marginInlineEnd: item.marginInlineEnd,
            marginBlockStart: item.marginBlockStart,
            marginBlockEnd: item.marginBlockEnd,
            translate: item.translate,
          }),
          zIndex:
            item.zIndex ?? (node.pins != null && axis(container) !== undefined ? 1 : undefined),
          transform: pinned
            ? mergeLayerTransformCss(node, item.transform)
            : layerTransformCss(node),
          ...borderSpace(node.border),
          borderRadius: hasProjectedDescendant ? radiusStyle(node.radius) : undefined,
        }}
      >
        {hasGuides ? <LayoutGuides frame={node} zoom={zoom} /> : null}
        {hasProjectedDescendant ? (
          <div
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: innerRadius(node),
              overflow: clipped && node.overflow !== "visible" ? "hidden" : "visible",
            }}
          >
            {renderBranch(
              scene,
              node.id,
              selected,
              guided,
              spacingTarget,
              spacingActive,
              ancestors,
              zoom,
              handles,
              clipped,
            )}
          </div>
        ) : null}
        {isSelected ? (
          <>
            <SelectionBounds
              scene={scene}
              layer={node}
              zoom={zoom}
              handles={handles === "transform"}
            />
            {!Predicate.isString(handles) ? (
              <GradientHandles layer={paintLayer(node, handles.gradientIndex)} zoom={zoom} />
            ) : null}
          </>
        ) : null}
        {hasSpacing ? (
          <SpacingHandles scene={scene} layer={node} zoom={zoom} activeKind={spacingActive} />
        ) : null}
      </div>,
    );
  }

  return items;
}

/**
 * Draw guides and selection bounds outside the layers, so that opacity and filters leave them alone,
 * while following ancestor transforms, borders and scroll offsets. Frames clip only the guides.
 */
export function SelectionProjection({
  scene,
  selected,
  guided,
  spacingTarget,
  spacingActive,
  zoom,
  handles,
  clipped,
}: {
  readonly scene: Scene;
  readonly selected: ReadonlySet<LayerId>;
  readonly guided: ReadonlySet<LayerId>;
  readonly spacingTarget?: LayerId | undefined;
  readonly spacingActive?: SpacingHandleKind | undefined;
  readonly zoom: number;
  readonly handles: Handles;
  readonly clipped: boolean;
}): ReactNode {
  const ancestors = new Set<LayerId>();

  const targets =
    spacingTarget === undefined
      ? selected.union(guided)
      : selected.union(guided).union(new Set([spacingTarget]));

  for (const id of targets) {
    let parent = scene.byId.get(id)?.parent ?? null;

    while (parent !== null && !ancestors.has(parent)) {
      ancestors.add(parent);
      parent = scene.byId.get(parent)?.parent ?? null;
    }
  }

  return renderBranch(
    scene,
    null,
    selected,
    guided,
    spacingTarget,
    spacingActive,
    ancestors,
    zoom,
    handles,
    clipped,
  );
}
