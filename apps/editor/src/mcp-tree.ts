import type { Schema } from "effect";
import { bindingReader } from "./mcp-bindings.ts";
import type { DesignFile, Layer, LayerId, PageId } from "@draftroom/core";
import { relativePose } from "./hierarchy.ts";
import type { MeasuredSheet } from "./measure-sheet.tsx";
import type { ReadCall } from "./mcp-protocol.ts";

type TreeRead = Extract<ReadCall, { name: "get_node_info" | "get_children" | "get_tree_summary" }>;

type TreeNode = Layer | { readonly kind: "Page"; readonly id: LayerId; readonly name: string };

type InspectedPage = ReturnType<typeof inspectPage>;

function summarizeLayer(
  { scene, elements }: MeasuredSheet,
  pageId: PageId,
  active: boolean,
  node: Layer,
) {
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

/** Bind measured sheet data and page metadata for layer summaries and bounded traversals. */
export function inspectPage(sheet: MeasuredSheet, pageId: PageId, active: boolean) {
  const { scene, elements } = sheet;
  const roots = scene.children.get(null) ?? [];

  return {
    scene,
    elements,
    pageId,
    roots,
    summary: (node: Layer) => summarizeLayer(sheet, pageId, active, node),
  };
}

function fullLayerEntry(
  page: InspectedPage,
  node: Layer,
  bindings: ReturnType<typeof bindingReader>,
) {
  const { x, y, width, height, rotation } = node;

  const entry = {
    ...node,
    ...page.summary(node),
    ...bindings(node),
    savedGeometry: { x, y, width, height, rotation },
  };

  return node.kind === "Text" ? { ...entry, textContent: node.text } : entry;
}

function formatDimension(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function formatTextPreview(text: string) {
  const preview = [];

  for (const point of text) {
    if (preview.length === 60) return JSON.stringify(preview.join("")) + "...";
    preview.push(point);
  }

  return JSON.stringify(text);
}

function formatLine(page: InspectedPage, node: TreeNode, level: number) {
  const indent = "  ".repeat(level);
  const label = indent + node.kind + " " + JSON.stringify(node.name) + " (" + node.id + ")";

  if (node.kind === "Page") return label;
  const layer = page.scene.byId.get(node.id) ?? node;
  const dims = formatDimension(layer.width) + "x" + formatDimension(layer.height);
  const preview = node.kind === "Text" ? " " + formatTextPreview(node.text) : "";

  return label + " " + dims + preview;
}

/** One bounded traversal per request. Only summaries charge the requested roots to the limit. */
export function treeReader(call: TreeRead, file: DesignFile) {
  const summary = call.name === "get_tree_summary";
  const full = call.name === "get_node_info";
  const bindings = full ? bindingReader(file) : undefined;
  const depth = summary ? (call.arguments.depth ?? Infinity) : full ? Infinity : 1;
  const summaries: { nodeId: LayerId; summary: string }[] = [];
  let remaining = summary ? 1000 : 500;
  let truncated = false;

  function take() {
    if (remaining === 0) {
      truncated = true;

      return false;
    }

    remaining -= 1;

    return true;
  }

  function read(page: InspectedPage, root: TreeNode) {
    const lines: string[] = [];

    function visit(node: TreeNode, level: number): Schema.JsonObject {
      if (summary) lines.push(formatLine(page, node, level));
      const direct = node.kind === "Page" ? page.roots : (page.scene.children.get(node.id) ?? []);

      const entry =
        node.kind === "Page"
          ? { ...node, pageId: page.pageId, childCount: direct.length }
          : bindings
            ? fullLayerEntry(page, node, bindings)
            : page.summary(node);

      if (level === depth) return entry;

      const children: Schema.JsonObject[] = [];
      const childIds: LayerId[] = [];

      for (const child of direct) {
        if (!take()) break;

        if (full) childIds.push(child.id);
        children.push(visit(child, level + 1));
      }

      return full ? { ...entry, children, childIds } : { ...entry, children };
    }

    const node = visit(root, 0);

    if (summary) summaries.push({ nodeId: root.id, summary: lines.join("\n") });

    return node;
  }

  function result(nodes: Schema.JsonObject[]) {
    if (summary) return { summaries, truncated };

    if (full) return { truncated };

    return { parents: nodes, truncated };
  }

  return { includeRoot: () => !summary || take(), read, result };
}
