import {
  firstFill,
  matchRows,
  readRows,
  samePaint,
  type FillDelta,
  type FillList,
  type FillRows,
} from "./collab-fills.ts";
import type { RegisterDelta } from "./collab-replica.ts";
import {
  FillId,
  type FillListId,
  type FillOp,
  type FillRow,
  type PatchOp,
  type Replica,
  type SyncPatch,
} from "./collab-schema.ts";
import type { LayerId } from "./model.ts";
import { OrderKey, orderKeyBetween } from "./order-key.ts";

/**
 * Servers from before fills had names forget the names that each app derived. After such a server is
 * updated, its names can differ from the ones that waiting edits and the undo history use.
 */

/** Translates edits from the fill names of one copy of a room to those of another copy. */
export type FillRenames = {
  readonly patches: (patches: readonly SyncPatch[]) => readonly SyncPatch[];
  readonly deltas: (deltas: readonly RegisterDelta[]) => readonly RegisterDelta[];
};

type LayerRenames = {
  readonly fill: (id: FillId) => FillId;
  readonly order: (key: OrderKey) => OrderKey;
};

type FillPair = { readonly before: FillRow; readonly after: FillRow };

/** Names that come from a position, so they mean different fills in different copies. */
const isPositionName = (id: FillId) => /^start-\d+$/.test(id);

function pairFills(before: FillRows, after: FillRows): readonly FillPair[] {
  const known = new Map([...after.removed, ...after.rows].map((row) => [row.id, row]));

  const pairs = before.rows.flatMap((row): readonly FillPair[] => {
    const same = isPositionName(row.id) ? undefined : known.get(row.id);

    return same === undefined ? [] : [{ before: row, after: same }];
  });

  const paired = new Set(pairs.map((pair) => pair.before.id));
  const rows = before.rows.filter((row) => !paired.has(row.id));
  const open = after.rows.filter((row) => !paired.has(row.id));

  const matched = matchRows(
    { rows, primary: firstFill },
    open.map(({ paint }) => ({ primary: false, paint })),
  );

  return [
    ...pairs,
    ...open.flatMap((row, index): readonly FillPair[] => {
      const match = matched[index];

      if (match === undefined) return [];

      // With as many fills as before, a different one changed in place. Otherwise it is unclear
      // which one it was, and an edit that is lost does less harm than one on the wrong fill.
      return rows.length === open.length || samePaint(match.paint, row.paint)
        ? [{ before: match, after: row }]
        : [];
    }),
  ];
}

function renamesOf(before: FillRows, after: FillRows): LayerRenames {
  const pairs = pairFills(before, after);
  const names = new Map(pairs.map((pair) => [pair.before.id, pair.after.id]));
  const taken = new Set([...after.removed, ...after.rows].map((row) => row.id));
  const orders = new Map(pairs.map((pair) => [pair.before.order, pair.after.order]));
  const keys = [...orders.keys()].toSorted();
  const places = after.rows.map((row) => row.order).toSorted();

  return {
    fill: (id) => {
      const name = names.get(id);

      if (name !== undefined) return name;

      // This fill is gone from the other copy, where its name may mean another fill.
      return isPositionName(id) && taken.has(id) ? FillId.make("old-" + id) : id;
    },
    order: (key) => {
      const known = orders.get(key);

      if (known !== undefined) return known;
      const lower = keys.findLast((item) => item < key);
      const low = lower === undefined ? undefined : orders.get(lower);
      const high = places.find((place) => low === undefined || place > low);

      // The old key goes last, so that fills moved to the same gap keep their order.
      return OrderKey.make(orderKeyBetween(low ?? null, high ?? null) + key);
    },
  };
}

const keepOrder = (key: OrderKey) => key;

const renameRow = <Row extends FillRow>(row: Row, { fill, order }: LayerRenames): Row => ({
  ...row,
  id: fill(row.id),
  order: order(row.order),
});

/** The operation when it changes the fills of a layer. */
function fillOpOf(op: PatchOp): FillOp | undefined {
  if (
    op.op === "layer.fill.add" ||
    op.op === "layer.fill.remove" ||
    op.op === "layer.fill.restore" ||
    op.op === "layer.fill.order" ||
    op.op === "layer.fill.set" ||
    op.op === "layer.fill.replace"
  )
    return op;

  return undefined;
}

function renameOp(op: FillOp, renames: LayerRenames): FillOp {
  switch (op.op) {
    case "layer.fill.add":
      return { ...op, fill: renames.fill(op.fill), order: renames.order(op.order) };
    case "layer.fill.remove":
    case "layer.fill.set":
      return { ...op, fill: renames.fill(op.fill) };
    case "layer.fill.restore":
      return {
        ...op,
        fill: renames.fill(op.fill),
        ...(op.copy !== undefined && { copy: renameRow(op.copy, renames) }),
      };
    case "layer.fill.order":
      return { ...op, fill: renames.fill(op.fill), value: renames.order(op.value) };
    case "layer.fill.replace":
      return {
        ...op,
        primary: renames.fill(op.primary),
        rows: op.rows.map((row) => renameRow(row, renames)),
      };
  }

  return op satisfies never;
}

/** A list that replaced the first one brought its own order, which is the same in every copy. */
const inList = (renames: LayerRenames, list: string | null): LayerRenames =>
  list === null ? renames : { ...renames, order: keepOrder };

const renameList = (value: FillList, renames: LayerRenames): FillList => ({
  list: value.list,
  primary: renames.fill(value.primary),
  rows: value.rows.map((row) => renameRow(row, inList(renames, value.list))),
});

function renameDelta(delta: FillDelta, renames: LayerRenames): FillDelta {
  switch (delta.kind) {
    case "layer.fill.alive":
      return {
        ...delta,
        fill: renames.fill(delta.fill),
        copy: renameRow(delta.copy, inList(renames, delta.list)),
      };
    case "layer.fill.order": {
      const { order } = inList(renames, delta.list);

      return {
        ...delta,
        fill: renames.fill(delta.fill),
        expected: order(delta.expected),
        restore: order(delta.restore),
      };
    }

    case "layer.fill.write":
      return { ...delta, fill: renames.fill(delta.fill) };
    case "layer.fill.list":
      return {
        ...delta,
        expected: renameList(delta.expected, renames),
        restore: renameList(delta.restore, renames),
      };
  }

  return delta satisfies never;
}

/** Find the names that `after` uses for the fills of `before`. */
export function renameFills(before: Replica, after: Replica): FillRenames {
  const found = new Map<LayerId, LayerRenames | undefined>();

  function renamesFor(id: LayerId): LayerRenames | undefined {
    if (found.has(id)) return found.get(id);
    const old = before.layers[id];
    const now = after.layers[id];

    const renames =
      old === undefined || now === undefined ? undefined : renamesOf(readRows(old), readRows(now));

    found.set(id, renames);

    return renames;
  }

  return {
    patches: (patches) => {
      const lists = new Map<LayerId, FillListId | null>();

      return patches.map(({ opId, ops }) => ({
        opId,
        ops: ops.map((op) => {
          const fillOp = fillOpOf(op);
          const renames = fillOp === undefined ? undefined : renamesFor(fillOp.id);

          if (fillOp === undefined || renames === undefined) return op;

          if (fillOp.op === "layer.fill.replace") lists.set(fillOp.id, fillOp.list);

          return renameOp(fillOp, inList(renames, lists.get(fillOp.id) ?? null));
        }),
      }));
    },
    deltas: (deltas) =>
      deltas.map((delta) => {
        if (
          delta.kind !== "layer.fill.alive" &&
          delta.kind !== "layer.fill.order" &&
          delta.kind !== "layer.fill.write" &&
          delta.kind !== "layer.fill.list"
        )
          return delta;
        const renames = renamesFor(delta.id);

        return renames === undefined ? delta : renameDelta(delta, renames);
      }),
  };
}
