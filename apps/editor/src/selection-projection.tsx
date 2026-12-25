import { Predicate } from "effect";
import { paintLayer } from "./fill-stack.ts";
import type { ReactNode } from "react";
import { borderSpace } from "./borders.ts";
import { layerTransformCss, type LayerId } from "@draftroom/core";
import { radiusStyle } from "./corners.ts";
import { axis, type Scene } from "./geometry.ts";
import { GradientHandles } from "./gradient-handles.tsx";
import { LayoutGuides } from "./guide-overlay.tsx";
import { SelectionBounds } from "./render-tree.tsx";
import { SpacingHandles } from "./spacing-handles.tsx";
import type { SpacingHandleKind } from "./spacing-handles.ts";

type Handles = "transform" | { readonly gradientIndex: number } | "none";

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

    items.push(
      <div
        key={node.id}
        style={{
          position: "absolute",
          left: node.x - offsetX,
          top: node.y - offsetY,
          width: node.width,
          height: node.height,
          zIndex: node.pins != null && axis(container) !== undefined ? 1 : undefined,
          transform: layerTransformCss(node),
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
              borderRadius: "inherit",
              overflow: node.overflow === "visible" ? "visible" : "hidden",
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
 * Project guides and selection bounds outside transparent layer subtrees while preserving
 * ancestor transforms, borders, scroll offsets, and frame overflow clipping.
 */
export function SelectionProjection({
  scene,
  selected,
  guided,
  spacingTarget,
  spacingActive,
  zoom,
  handles,
}: {
  readonly scene: Scene;
  readonly selected: ReadonlySet<LayerId>;
  readonly guided: ReadonlySet<LayerId>;
  readonly spacingTarget?: LayerId | undefined;
  readonly spacingActive?: SpacingHandleKind | undefined;
  readonly zoom: number;
  readonly handles: Handles;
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
  );
}
