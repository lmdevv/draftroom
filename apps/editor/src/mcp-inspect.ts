import { Effect, Schema } from "effect";
import {
  type DesignFile,
  toWorld,
  typographyOf,
  type LayerId,
  type Layer,
  type Sheet,
  type Camera,
} from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { relativePose } from "./hierarchy.ts";
import { renderBranch } from "./export-html.ts";
import { exportJsx } from "./export-jsx.ts";
import { screenshot } from "./raster.ts";
import { describePages, findNodes, SearchScopeNotFound } from "./mcp-search.ts";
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

/** Resolve one request from a single committed React render, including CSS layout and scroll. */
export const inspect = Effect.fn("mcp.inspect")(function* (call: ReadCall, view: Inspection) {
  const { design, selection, camera, stage } = view;

  if (call.name === "find_nodes") return yield* findNodes(design, call.arguments);

  const pageId =
    call.name === "get_basic_info"
      ? (call.arguments.pageId ?? design.activePageId)
      : design.activePageId;

  const pages = describePages(design);
  const page = pages.find((entry) => entry.id === pageId);
  const source = design.pages.find((entry) => entry.id === pageId);

  if (page?.type !== "page" || source === undefined) return yield* new SearchScopeNotFound();
  const sheet = page.isActive ? view.sheet : { ...view.sheet, layers: source.layers };
  const scene = indexScene(sheet, page.isActive ? stage : undefined);
  const roots = scene.children.get(null) ?? [];
  const document = { name: design.name, version: design.version };
  const elements = new Map<string, HTMLElement>();

  if (page.isActive)
    for (const element of stage.querySelectorAll<HTMLElement>(".camera [data-id]")) {
      if (element.dataset.id !== undefined) elements.set(element.dataset.id, element);
    }

  if (call.name === "get_screenshot" || call.name === "get_jsx") {
    const { nodeId } = call.arguments;
    const node = scene.byId.get(nodeId);

    if (node === undefined) return yield* new NodeNotFound({ nodeId });

    if (!elements.has(nodeId)) return yield* new NodeHidden({ nodeId });

    if (call.name === "get_screenshot")
      return yield* screenshot(scene, node, call.arguments.scale ?? 1, call.arguments.region);

    const { selected, props } = yield* renderBranch(scene, node, "jsx");

    return { data: { nodeId, jsx: exportJsx(selected, props, call.arguments.styles) } };
  }

  function summary(node: Layer) {
    const layer = scene.byId.get(node.id) ?? node;
    const { id, name, parent, kind, width, height, x, y, rotation } = layer;
    const pose = relativePose(scene, layer, null, { x: 0, y: 0 });

    return {
      id,
      name,
      parent,
      kind,
      geometry: { x, y, width, height, rotation },
      world: { ...pose, width, height },
      rendered: elements.has(id),
      childCount: scene.children.get(id)?.length ?? 0,
    };
  }

  function subtree(node: Layer, depth: number, full: boolean): Schema.JsonObject {
    const entry = full ? { ...node, ...summary(node) } : summary(node);

    if (depth === 0) return entry;

    const children = (scene.children.get(node.id) ?? []).map((child) =>
      subtree(child, depth - 1, full),
    );

    return { ...entry, children };
  }

  if (call.name === "get_basic_info") {
    const artboards = roots.filter((layer) => layer.kind === "Frame" && layer.group !== true);

    return {
      data: {
        document,
        page,
        pages,
        fontFamilies: Array.from(
          new Set(
            sheet.layers
              .filter((node) => node.kind === "Text")
              .map((node) => typographyOf(node).family),
          ),
        ),
        artboards: artboards.map(summary),
        roots: roots.map(summary),
      },
    };
  }

  if (call.name === "get_selection") {
    const viewport = {
      ...toWorld(camera, { x: 0, y: 0 }),
      width: stage.clientWidth / camera.zoom,
      height: stage.clientHeight / camera.zoom,
      zoom: camera.zoom,
    };

    const selected = sheet.layers.filter((layer) => selection.has(layer.id));

    return { data: { document, page, selection: selected.map(summary), viewport } };
  }

  const stored = new Map(sheet.layers.map((node) => [node.id, node]));
  const nodes: Schema.JsonObject[] = [];

  for (const id of call.arguments.nodeIds) {
    const node = stored.get(id);

    if (node === undefined) return yield* new NodeNotFound({ nodeId: id });

    switch (call.name) {
      case "get_node_info":
        nodes.push(subtree(node, Infinity, true));
        break;
      case "get_tree_summary":
        nodes.push(subtree(node, call.arguments.depth ?? Infinity, false));
        break;
      case "get_children":
        nodes.push(subtree(node, 1, false));
        break;
      case "get_computed_styles":
        nodes.push({ id, styles: renderedStyles(elements.get(id)) });
        break;
    }
  }

  return { data: { document, page, nodes } };
});
