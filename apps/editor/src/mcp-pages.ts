import { Effect, Schema, Array as Arr } from "effect";
import type { DesignFile, Layer, LayerId, PageId, Sheet } from "@draftroom/core";
import { ancestry, indexScene } from "./geometry.ts";
import { describePages } from "./mcp-search.ts";
import { measureSheet, type MeasuredSheet } from "./measure-sheet.tsx";

export type Page = DesignFile["pages"][number];

export function pageSheet(file: DesignFile, page: Page): Sheet {
  return { version: 1, name: file.name, layers: page.layers };
}

/** Layer and synthetic root IDs share one namespace across the entire file. */
export function indexFile(file: DesignFile) {
  const pages = describePages(file);
  const owners = new Map<LayerId, Page>();
  const layers = new Map<LayerId, Layer>();
  const roots = new Map<LayerId, Page>();
  const sources = new Map(file.pages.map((page) => [page.id, page]));
  const summaries = new Map<PageId, Extract<(typeof pages)[number], { type: "page" }>>();

  for (const page of pages) {
    if (page.type !== "page") continue;
    summaries.set(page.id, page);
    const source = sources.get(page.id);

    if (source !== undefined) roots.set(page.rootNodeId, source);
  }

  for (const page of file.pages)
    for (const layer of page.layers) {
      owners.set(layer.id, page);
      layers.set(layer.id, layer);
    }

  return { pages, summaries, owners, layers, roots, sources };
}

/** Measure a page at most once per revision. The caller owns the lifetime of offscreen elements. */
export function layoutsFor(file: DesignFile, stage: HTMLElement) {
  const measured = new Map<PageId, MeasuredSheet>();

  return Effect.fn("mcp.layout")(function* (page: Page) {
    const existing = measured.get(page.id);

    if (existing !== undefined) return existing;

    const result = yield* measureSheet(
      pageSheet(file, page),
      page.id === file.activePageId ? stage : undefined,
    );

    measured.set(page.id, result);

    return result;
  });
}

class InvalidEdit extends Schema.TaggedError<InvalidEdit, { readonly brand: unique symbol }>()(
  "InvalidEdit",
  { reason: Schema.String },
) {}

export function reject(reason: string) {
  return new InvalidEdit({ reason });
}

export function editable(sheet: Sheet) {
  const scene = indexScene(sheet);

  return (id: LayerId) => {
    const node = scene.byId.get(id);

    if (node === undefined) return Effect.fail(reject("Missing layer"));

    if (ancestry(scene, id).some((item) => item.hidden || item.locked))
      return Effect.fail(reject("Protected layer"));

    return Effect.succeed(node);
  };
}

/** Replace one tree without changing which page the user sees. */
export function replaceLayers(file: DesignFile, id: PageId, layers: readonly Layer[]): DesignFile {
  return {
    ...file,
    pages: Arr.map(file.pages, (page) => (page.id === id ? { ...page, layers } : page)),
  };
}
