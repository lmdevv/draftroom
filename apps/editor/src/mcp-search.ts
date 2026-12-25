import { paintedBorder } from "./borders.ts";
import { Effect, Schema } from "effect";
import {
  visibleStroke,
  LayerId,
  pageList,
  typographyOf,
  type ComponentId,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { bindingReader } from "./mcp-bindings.ts";
import { declarations } from "./export-html.ts";
import { frameStyle, layerStyle } from "./layer-style.ts";
import { typeStyle } from "./typography.ts";
import { importColor } from "./import-paint.ts";
import { paintColor } from "./paint-css.ts";
import type { ReadCall } from "./mcp-protocol.ts";

type Search = Extract<ReadCall, { name: "find_nodes" }>["arguments"];

type Page = DesignFile["pages"][number];

export class SearchScopeNotFound extends Schema.TaggedError<
  SearchScopeNotFound,
  { readonly brand: unique symbol }
>()("SearchScopeNotFound", {}) {}

/** Reserve synthetic page roots without shadowing IDs in imported files. */
export function describePages(file: DesignFile) {
  const ids = new Set(file.pages.flatMap((page) => page.layers.map((layer) => layer.id)));

  return pageList(file).map((entry) => {
    if (entry.type === "divider") return entry;
    const { id, name, layers, icon, fill } = entry;
    let rootNodeId = LayerId.make("page:" + id);

    while (ids.has(rootNodeId)) rootNodeId = LayerId.make(":" + rootNodeId);

    return {
      id,
      name,
      type: entry.type,
      icon: icon ?? null,
      fill: fill ?? null,
      isActive: id === file.activePageId,
      layerCount: layers.length,
      rootNodeId,
    };
  });
}

/** Only an asterisk has special meaning. Match the rest as literal text. */
function matches(pattern: string, value: string) {
  const target = value.toLowerCase();
  const parts = pattern.toLowerCase().split("*");
  const start = parts[0] ?? "";

  if (parts.length === 1) return start === target;
  const end = parts.at(-1) ?? "";

  if (!target.startsWith(start) || !target.endsWith(end)) return false;
  let offset = start.length;

  for (const part of parts.slice(1, -1)) {
    const index = target.indexOf(part, offset);

    if (index < 0) return false;
    offset = index + part.length;
  }

  return offset + end.length <= target.length;
}

function properties(node: Layer, parent: Layer | undefined) {
  const base = layerStyle(node, parent);

  const styles = new Map(declarations(base));

  if (node.kind === "Text") {
    const type = { fontSize: node.fontSize, ...typeStyle(typographyOf(node)) };

    for (const [key, value] of declarations(type)) styles.set(key, value);
  }

  if (node.kind === "Frame") {
    for (const [key, value] of declarations(frameStyle(node))) styles.set(key, value);
  }

  const border = visibleStroke(node.border);

  if (border !== undefined) {
    if (border.placement === "center" || border.placement === "outside") {
      styles.delete("border-width");
      styles.delete("border-style");

      for (const [key, value] of declarations(paintedBorder(border))) styles.set(key, value);
    }

    styles.set("border-color", paintColor(border));

    if (border.sides) {
      styles.set("border-top-color", paintColor(border));

      for (const [key, edge] of Object.entries(border.sides))
        styles.set("border-" + key + "-color", paintColor(edge));
    }
  }

  return styles;
}

function prepareFilter(filter: NonNullable<Search["filters"]>[number]) {
  const key = (filter.styleName ?? "*").replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
  const value = filter.styleValue ?? "*";
  const paint = value.includes("*") ? undefined : importColor(value);
  const color = paint?.opacity === 1 ? paint.color : undefined;

  return { key, value, color };
}

type PreparedSearch = Omit<Search, "filters"> & {
  filters: readonly ReturnType<typeof prepareFilter>[] | undefined;
};

function matchingStyles(
  filters: NonNullable<PreparedSearch["filters"]>,
  node: Layer,
  parent: Layer | undefined,
) {
  const candidates = properties(node, parent);
  const found = new Map<string, string>();

  for (const { key, value, color } of filters) {
    let hit = false;

    for (const [name, raw] of candidates) {
      if (!matches(key, name)) continue;
      const fragment = name === "border" ? candidates.get("border-color") : raw;

      if (matches(value, raw)) {
        found.set(name, raw);
      } else if (color !== undefined && color === fragment?.toLowerCase()) {
        found.set(name, color);
      } else continue;
      hit = true;
    }

    if (!hit) return undefined;
  }

  return Array.from(found, ([styleName, styleValue]) => ({ styleName, styleValue }));
}

type SearchContext = {
  readonly mains: ReadonlyMap<ComponentId, Layer>;
  readonly readBindings: ReturnType<typeof bindingReader> | undefined;
};

function searchPage(
  page: Page,
  query: PreparedSearch,
  root: LayerId | undefined,
  includePage: boolean,
  context: SearchContext,
) {
  const byId = new Map(page.layers.map((item) => [item.id, item]));
  const branch = new Set<LayerId>();
  const results: Schema.JsonObject[] = [];

  for (const item of page.layers) {
    if (root !== undefined) {
      if (item.id !== root && (item.parent === null || !branch.has(item.parent))) continue;
      branch.add(item.id);
    }

    if (query.name !== undefined && !matches(query.name, item.name)) continue;

    if (
      query.textValue !== undefined &&
      (item.kind !== "Text" || !matches(query.textValue, item.text))
    )
      continue;

    const componentRole =
      item.componentId !== undefined
        ? "component"
        : item.variantOf !== undefined
          ? "variant"
          : item.instanceOf !== undefined
            ? "instance"
            : undefined;

    const componentId = item.componentId ?? item.variantOf ?? item.instanceOf;
    const main = componentId === undefined ? undefined : context.mains.get(componentId);

    if (query.componentId !== undefined && componentId !== query.componentId) continue;

    if (query.role !== undefined && componentRole !== query.role) continue;

    if (
      query.componentName !== undefined &&
      (main === undefined || !matches(query.componentName, main.name))
    )
      continue;

    const tokenMatches: Schema.JsonObject[] = [];

    if (context.readBindings !== undefined) {
      const { bindings } = context.readBindings(item);
      let idMatched = query.tokenId === undefined;
      let nameMatched = query.tokenName === undefined;

      for (const [property, binding] of Object.entries(bindings)) {
        const matchesId = query.tokenId !== undefined && binding.id === query.tokenId;
        const matchesName = query.tokenName !== undefined && matches(query.tokenName, binding.name);

        if (matchesId) idMatched = true;

        if (matchesName) nameMatched = true;

        if (matchesId || matchesName) {
          tokenMatches.push({
            tokenProperty: property,
            tokenKind: binding.kind,
            tokenId: binding.id,
            tokenName: binding.name,
          });
        }
      }

      if (!idMatched || !nameMatched) continue;
    }

    const parent = item.parent === null ? undefined : byId.get(item.parent);
    const styles = query.filters === undefined ? [] : matchingStyles(query.filters, item, parent);

    if (styles === undefined) continue;
    const location: string[] = [];
    let top = item;

    while (top.parent !== null) {
      const ancestor = byId.get(top.parent);

      if (ancestor === undefined) break;
      location.push(ancestor.name);
      top = ancestor;
    }

    if (includePage) location.push(page.name);

    const matched: Schema.JsonObject[] = [...styles];

    if (query.textValue !== undefined) matched.push({ textValue: item.text });

    for (const entry of tokenMatches) matched.push(entry);

    const base = {
      id: item.id,
      name: item.name,
      component: item.kind,
      pageId: page.id,
      parentId: item.parent,
      artboardId: top.kind === "Frame" && top.group !== true ? top.id : null,
      location: location.toReversed(),
      matched,
    };

    if (componentId !== undefined && componentRole !== undefined) {
      results.push({
        ...base,
        componentId,
        componentRole,
        componentName: main?.name ?? item.name,
      });
    } else {
      results.push(base);
    }
  }

  return results;
}

/** Search saved properties, including unmounted pages, without changing the active view. */
export const findNodes = Effect.fn("mcp.findNodes")(function* (file: DesignFile, query: Search) {
  const { pageId, nodeId } = query;

  const pageRoot =
    nodeId === undefined
      ? undefined
      : describePages(file).find((page) => page.type === "page" && page.rootNodeId === nodeId);

  const pages = file.pages.filter((page) => {
    if (pageRoot !== undefined) return page.id === pageRoot.id;

    if (nodeId !== undefined) return page.layers.some((node) => node.id === nodeId);

    return pageId === undefined || pageId === page.id;
  });

  if (pages.length === 0) return yield* new SearchScopeNotFound();

  const mains = new Map<ComponentId, Layer>();

  for (const page of file.pages) {
    for (const layer of page.layers) {
      if (layer.componentId !== undefined) mains.set(layer.componentId, layer);
    }
  }

  const context: SearchContext = {
    mains,
    readBindings:
      query.tokenId !== undefined || query.tokenName !== undefined
        ? bindingReader(file)
        : undefined,
  };

  const prepared = { ...query, filters: query.filters?.map(prepareFilter) };

  const nodes = pages.flatMap((page) =>
    searchPage(
      page,
      prepared,
      pageRoot === undefined ? nodeId : undefined,
      nodeId === undefined && pageId === undefined,
      context,
    ),
  );

  return { data: { nodes, total: nodes.length } };
});
