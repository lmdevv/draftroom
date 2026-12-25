import { Equal } from "effect";
import type { ModeValue } from "./model.ts";

export type Token<Id extends string, Value> = ModeValue<Value> & {
  readonly id: Id;
  readonly name: string;
  readonly alias?: Id;
};

/** Resolve forward references without a recursive call per link. A missing root or cycle invalidates the graph. */
export function aliasRoots<T extends { id: string; alias?: string }>(items: readonly T[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const roots = new Map<string, T>();

  if (byId.size !== items.length) return undefined;

  for (const item of items) {
    if (roots.has(item.id)) continue;
    const path = new Set<string>();
    let root = item;

    while (root.alias !== undefined) {
      if (path.has(root.id)) return undefined;
      path.add(root.id);
      const next = roots.get(root.alias) ?? byId.get(root.alias);

      if (!next) return undefined;
      root = next;
    }

    roots.set(root.id, root);

    for (const id of path) roots.set(id, root);
  }

  return roots;
}

/** Bound layers and previews read cached values. Reject stale snapshots when opening a file. */
export function validAliases(items: readonly Token<string, unknown>[]) {
  if (!items.some((item) => item.alias !== undefined)) return true;
  const roots = aliasRoots(items);

  return (
    roots !== undefined &&
    items.every((item) => {
      const root = roots.get(item.id);

      return (
        root === item ||
        (root !== undefined &&
          Equal.equals(root.value, item.value) &&
          Equal.equals(root.overrides, item.overrides))
      );
    })
  );
}
