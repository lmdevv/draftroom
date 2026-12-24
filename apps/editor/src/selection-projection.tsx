import type { ReactNode } from "react";
import { visibleStroke, type LayerId } from "@draftroom/core";
import { radiusStyle } from "./corners.ts";
import { axis, type Scene } from "./geometry.ts";
import { GradientHandles } from "./gradient-handles.tsx";
import { LayoutGuides } from "./guide-overlay.tsx";
import { SelectionBounds } from "./render-tree.tsx";

type Handles = "transform" | "gradient" | "none";

function renderBranch(
  scene: Scene,
  parent: LayerId | null,
  selected: ReadonlySet<LayerId>,
  guided: ReadonlySet<LayerId>,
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

    if (!isSelected && !hasGuides && !hasProjectedDescendant) continue;
    const node = scene.byId.get(child.id);

    if (node === undefined || node.hidden) continue;
    const border = visibleStroke(node.border)?.width ?? 0;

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
          transform: "rotate(" + String(node.rotation) + "deg)",
          border: border === 0 ? undefined : String(border) + "px solid transparent",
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
            {renderBranch(scene, node.id, selected, guided, ancestors, zoom, handles)}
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
            {handles === "gradient" ? <GradientHandles layer={node} zoom={zoom} /> : null}
          </>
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
  zoom,
  handles,
}: {
  readonly scene: Scene;
  readonly selected: ReadonlySet<LayerId>;
  readonly guided: ReadonlySet<LayerId>;
  readonly zoom: number;
  readonly handles: Handles;
}): ReactNode {
  const ancestors = new Set<LayerId>();

  for (const id of selected.union(guided)) {
    let parent = scene.byId.get(id)?.parent ?? null;

    while (parent !== null && !ancestors.has(parent)) {
      ancestors.add(parent);
      parent = scene.byId.get(parent)?.parent ?? null;
    }
  }

  return renderBranch(scene, null, selected, guided, ancestors, zoom, handles);
}
