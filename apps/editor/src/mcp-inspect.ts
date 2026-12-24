import { Effect, Schema } from "effect";
import {
  type DesignFile,
  toWorld,
  typographyOf,
  type LayerId,
  type Layer,
  type Sheet,
  type PageId,
  type Camera,
} from "@draftroom/core";
import { indexFile, layoutsFor } from "./mcp-pages.ts";
import type { MeasuredSheet } from "./measure-sheet.tsx";
import { relativePose } from "./hierarchy.ts";
import { renderBranch } from "./export-html.ts";
import { exportJsx } from "./export-jsx.ts";
import { screenshot } from "./raster.ts";
import { findNodes, SearchScopeNotFound } from "./mcp-search.ts";
import type { ReadCall } from "./mcp-protocol.ts";

export type Inspection = {
  design: DesignFile;
  sheet: Sheet;
  selection: ReadonlySet<LayerId>;
  camera: Camera;
  stage: HTMLElement;
};

class NodeNotFound extends Schema.TaggedError<NodeNotFound, { readonly brand: unique symbol }>()(
  "NodeNotFound",
  { nodeId: Schema.String },
) {}

class NodeHidden extends Schema.TaggedError<NodeHidden, { readonly brand: unique symbol }>()(
  "NodeHidden",
  { nodeId: Schema.String },
) {}

function renderedStyles(element: HTMLElement | undefined) {
  if (element === undefined) return null;
  const box = getComputedStyle(element);
  const content = element.querySelector(":scope > .contents, :scope > .copy");
  const inner = content === null ? box : getComputedStyle(content);

  return {
    position: box.position,
    width: box.width,
    height: box.height,
    opacity: box.opacity,
    backgroundColor: box.backgroundColor,
    border: box.border,
    borderRadius: box.borderRadius,
    transform: box.transform,
    color: inner.color,
    display: inner.display,
    flexDirection: inner.flexDirection,
    alignItems: inner.alignItems,
    justifyContent: inner.justifyContent,
    padding: inner.padding,
    gap: inner.gap,
    overflow: inner.overflow,
    fontFamily: inner.fontFamily,
    fontSize: inner.fontSize,
    fontWeight: inner.fontWeight,
    fontStyle: inner.fontStyle,
    lineHeight: inner.lineHeight,
    letterSpacing: inner.letterSpacing,
    textAlign: inner.textAlign,
    textTransform: inner.textTransform,
  };
}

function inspectPage({ scene, elements }: MeasuredSheet, pageId: PageId, active: boolean) {
  function summary(node: Layer) {
    const layer = scene.byId.get(node.id) ?? node;
    const { id, name, parent, kind, width, height, x, y, rotation } = layer;
    const pose = relativePose(scene, layer, null, { x: 0, y: 0 });

    return {
      id,
      pageId,
      worldX: pose.x,
      worldY: pose.y,
      width,
      height,
      x,
      y,
      name,
      parent,
      kind,
      geometry: { x, y, width, height, rotation },
      world: { ...pose, width, height },
      rendered: active && elements.has(id),
      measured: elements.has(id),
      childCount: scene.children.get(id)?.length ?? 0,
    };
  }

  function subtree(node: Layer, depth: number, full: boolean): Schema.JsonObject {
    const { x, y, width, height, rotation } = node;

    const entry = full
      ? { ...node, ...summary(node), savedGeometry: { x, y, width, height, rotation } }
      : summary(node);

    if (depth === 0) return entry;

    const children = (scene.children.get(node.id) ?? []).map((child) =>
      subtree(child, depth - 1, full),
    );

    return { ...entry, children };
  }

  const roots = scene.children.get(null) ?? [];

  return { summary, subtree, roots, scene, elements, pageId };
}

/** Resolve all IDs against a single file revision and retain the caller's order. */
export const inspect = Effect.fn("mcp.inspect")(function* (call: ReadCall, view: Inspection) {
  const { design, stage, camera, selection } = view;

  if (call.name === "find_nodes") return yield* findNodes(design, call.arguments);
  const document = { name: design.name, version: design.version };
  const { pages, owners, layers, roots, sources, summaries } = indexFile(design);
  const layout = layoutsFor(design, stage);

  const inspectSource = Effect.fn("mcp.inspectSource")(function* (pageId: PageId) {
    const source = sources.get(pageId);

    if (source === undefined) return yield* new SearchScopeNotFound();

    return inspectPage(yield* layout(source), pageId, pageId === design.activePageId);
  });

  if (call.name === "get_basic_info") {
    const pageId = call.arguments.pageId ?? design.activePageId;
    const page = summaries.get(pageId);
    const source = sources.get(pageId);

    if (page === undefined || source === undefined) return yield* new SearchScopeNotFound();
    const tree = yield* inspectSource(pageId);
    const artboards = tree.roots.filter((layer) => layer.kind === "Frame" && layer.group !== true);

    const fonts = source.layers
      .filter((node) => node.kind === "Text")
      .map((node) => typographyOf(node).family);

    return {
      data: {
        document,
        page,
        pages,
        fontFamilies: Array.from(new Set(fonts)),
        artboards: artboards.map(tree.summary),
        roots: tree.roots.map(tree.summary),
      },
    };
  }

  if (call.name === "get_selection") {
    const page = summaries.get(design.activePageId);

    if (page === undefined) return yield* new SearchScopeNotFound();
    const tree = yield* inspectSource(page.id);

    const viewport = {
      ...toWorld(camera, { x: 0, y: 0 }),
      width: stage.clientWidth / camera.zoom,
      height: stage.clientHeight / camera.zoom,
      zoom: camera.zoom,
    };

    const selected = view.sheet.layers.filter((layer) => selection.has(layer.id));

    return { data: { document, page, selection: selected.map(tree.summary), viewport } };
  }

  if (call.name === "get_screenshot" || call.name === "get_jsx") {
    const { nodeId } = call.arguments;
    const source = owners.get(nodeId);

    if (source === undefined) return yield* new NodeNotFound({ nodeId });
    const { scene, elements } = yield* inspectSource(source.id);
    const node = scene.byId.get(nodeId);

    if (node === undefined) return yield* new NodeNotFound({ nodeId });

    if (!elements.has(nodeId)) return yield* new NodeHidden({ nodeId });

    if (call.name === "get_screenshot")
      return yield* screenshot(scene, node, call.arguments.scale ?? 1, call.arguments.region);
    const { selected, props } = yield* renderBranch(scene, node, "jsx");

    return {
      data: { nodeId, pageId: source.id, jsx: exportJsx(selected, props, call.arguments.styles) },
    };
  }

  const nodes: Schema.JsonObject[] = [];
  const notFound: LayerId[] = [];
  const used = new Set<PageId>();

  let depth = Infinity;

  if (call.name === "get_children") depth = 1;

  if (call.name === "get_tree_summary") depth = call.arguments.depth ?? Infinity;

  for (const id of call.arguments.nodeIds) {
    const source = owners.get(id) ?? roots.get(id);

    if (source === undefined) {
      notFound.push(id);
      continue;
    }

    used.add(source.id);
    const tree = yield* inspectSource(source.id);
    const pageId = source.id;
    const node = layers.get(id);

    if (call.name === "get_computed_styles") {
      nodes.push({ id, pageId, styles: renderedStyles(tree.elements.get(id)) });
    } else if (node !== undefined) {
      nodes.push(tree.subtree(node, depth, call.name === "get_node_info"));
    } else {
      const root = { id, pageId, name: source.name, kind: "Page", childCount: tree.roots.length };
      nodes.push(
        depth === 0
          ? root
          : {
              ...root,
              children: tree.roots.map((child) =>
                tree.subtree(child, depth - 1, call.name === "get_node_info"),
              ),
            },
      );
    }
  }

  if (nodes.length === 0) return yield* new NodeNotFound({ nodeId: call.arguments.nodeIds[0] });
  const [only] = used;
  const page = used.size === 1 && only !== undefined ? (summaries.get(only) ?? null) : null;

  return { data: { document, page, nodes, notFound } };
});
