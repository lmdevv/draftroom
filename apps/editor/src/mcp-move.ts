import { Effect } from "effect";
import {
  activePage,
  commit,
  descendants,
  type DesignFile,
  type LayerId,
  type Sheet,
} from "@draftroom/core";
import { relocate } from "./hierarchy.ts";
import { editable, indexFile, pageSheet, reject, replaceLayers, type Page } from "./mcp-pages.ts";
import { commitShown, measureSheet } from "./measure-sheet.tsx";
import { keepEmptiedStacks } from "./stack-size.ts";
import type { EditCall } from "./mcp-protocol.ts";

type Move = Extract<EditCall, { name: "move_nodes" }>["arguments"]["moves"][number];

/** Resolve a move in the layout produced by all prior moves, before committing history. */
const moveOne = Effect.fn("mcp.moveOne")(function* (
  file: DesignFile,
  live: Page,
  stage: HTMLElement,
  move: Move,
) {
  const { owners, roots, summaries } = indexFile(file);
  const id = move.nodeId;
  const from = owners.get(id);

  if (from === undefined) return yield* reject("Missing layer");
  const source = pageSheet(file, from);
  const layer = yield* editable(source)(id);
  const relative = "before" in move ? move.before : "after" in move ? move.after : null;

  if (relative === id) return yield* reject("Cannot position relative to self");
  const target = "parentId" in move ? move.parentId : relative;

  const pageRoot =
    target === null || (target === "root" && !owners.has(target)) ? from : roots.get(target);

  const to = target === null ? from : (pageRoot ?? owners.get(target));

  if (to === undefined) return yield* reject("Missing destination");
  let dest = pageSheet(file, to);
  const sibling = relative === null ? undefined : yield* editable(dest)(relative);

  const parent =
    "parentId" in move
      ? pageRoot === undefined
        ? move.parentId
        : null
      : (sibling?.parent ?? null);

  const siblings = dest.layers.filter((item) => item.parent === parent && item.id !== id);

  const index =
    "parentId" in move
      ? Math.max(0, Math.min(siblings.length, move.index ?? siblings.length))
      : siblings.findIndex((item) => item.id === relative) + ("after" in move ? 1 : 0);

  const sourceRoot = summaries.get(from.id)?.rootNodeId;
  const destRoot = summaries.get(to.id)?.rootNodeId;

  if (sourceRoot === undefined || destRoot === undefined) return yield* reject("Missing page");
  const branch = descendants(source, new Set([id]));
  let design = file;

  const before = siblings[index]?.id ?? null;

  if (from !== to || layer.parent !== parent) {
    if (layer.parent !== parent) {
      const origin = yield* measureSheet(source, from.layers === live.layers ? stage : undefined);

      const destination =
        from === to
          ? origin
          : yield* measureSheet(dest, to.layers === live.layers ? stage : undefined);

      const scene =
        from === to
          ? origin.scene
          : {
              byId: new Map([...origin.scene.byId, ...destination.scene.byId]),
              scroll: new Map([...origin.scene.scroll, ...destination.scene.scroll]),
              children: new Map([...origin.scene.children, ...destination.scene.children]),
              svgGroups: new Set([...origin.scene.svgGroups, ...destination.scene.svgGroups]),
            };

      const command = relocate(
        scene,
        id,
        parent,
        { x: 0, y: 0 },
        from === to ? { before } : undefined,
      );

      if (command === null) return yield* reject("Invalid parent");

      const combined: Sheet =
        from === to ? source : { ...source, layers: [...source.layers, ...dest.layers] };

      const shown = () => scene.byId;
      const moved = yield* commit(combined, command, shown);

      if (from === to) dest = keepEmptiedStacks(source, moved, shown);
      else
        dest = yield* commit(
          dest,
          { kind: "add", layers: moved.layers.filter((item) => branch.has(item.id)), before },
          shown,
        );
    } else {
      dest = yield* commit(dest, {
        kind: "add",
        layers: source.layers.filter((item) => branch.has(item.id)),
        before,
      });
    }

    if (from !== to) {
      const remaining = yield* commitShown(
        source,
        [{ kind: "remove", ids: new Set([id]) }],
        from.layers === live.layers ? stage : undefined,
      );

      design = replaceLayers(file, from.id, remaining.layers);
    }
  } else {
    dest = yield* commit(dest, { kind: "insert", id, before });
  }

  return {
    design: replaceLayers(design, to.id, dest.layers),
    previous: layer.parent ?? sourceRoot,
    resolved: { nodeId: id, parentId: parent ?? destRoot, index },
  };
});

/** Return final child order once per affected parent, even across multiple moves of one node. */
export const reorder = Effect.fn("mcp.reorder")(function* (
  file: DesignFile,
  stage: HTMLElement,
  moves: readonly Move[],
) {
  let design = file;
  const live = activePage(file);
  const affected = new Set<LayerId>();
  const changed = new Set<LayerId>();
  const resolved = [];

  for (const move of moves) {
    const step = yield* Effect.scoped(moveOne(design, live, stage, move));
    design = step.design;
    affected.add(step.previous);
    affected.add(step.resolved.parentId);
    changed.add(move.nodeId);
    resolved.push(step.resolved);
  }

  const { owners, roots } = indexFile(design);

  const affectedParents = Array.from(affected, (parentId) => {
    const root = roots.get(parentId);
    const page = root ?? owners.get(parentId);
    const parent = root === undefined ? parentId : null;

    const children =
      page?.layers.filter((item) => item.parent === parent).map((item) => item.id) ?? [];

    return { parentId, children };
  });

  return {
    kind: "move",
    design,
    changed: [...changed],
    removed: [],
    moves: resolved,
    affectedParents,
  } as const;
});
