import { Schema, Struct } from "effect";
import {
  FillId,
  FillWrite,
  type FillOp,
  type LayerFieldSet,
  type LayerFieldsRecord,
  type LayerRecord,
  type OpId,
  type RemovedFill,
  type StoredFill,
} from "./collab-schema.ts";
import { Fill, type FillPaint, type LayerId } from "./model.ts";
import {
  compareByOrderThenId,
  initialOrderKeys,
  planOrderKeys,
  type OrderKey,
} from "./order-key.ts";

/**
 * Identity of the paints on one layer in a shared room.
 *
 * The document lists paints by position, so concurrent edits need a stable name for each paint.
 * A room names and orders them like it does layers. The names stay out of the document, and a
 * layer without stored names gets them from the positions of its paints.
 */

/** The paint a layer starts with. A field write to the layer's own fill always means this one. */
export const firstFill = FillId.make("base");

/** Removed paints kept per layer. An undo past this limit restores the paint from its own copy. */
const maxRemovedFills = 16;

const ownFillKeys = [
  "fill",
  "fillEnabled",
  "fillOpacity",
  "fillBlendMode",
  "fillToken",
] as const satisfies readonly (keyof LayerFieldsRecord)[];

const sameFillValue = Schema.toEquivalence(Fill);

const sameFillWrite = Schema.toEquivalence(FillWrite);

type FillRow = {
  readonly id: FillId;
  readonly order: OrderKey;
  readonly paint: StoredFill;
};

type FillRows = {
  /** Front to back. */
  readonly rows: readonly FillRow[];
  /** The paint that the layer's own fill fields hold. */
  readonly primary: FillId;
  readonly removed: readonly RemovedFill[];
};

function placesOf({ fields, fills }: LayerRecord): NonNullable<LayerRecord["fills"]> {
  const above = fields.fillStack?.above.length ?? 0;
  const below = fields.fillStack?.below.length ?? 0;

  if (fills !== undefined && fills.above.length === above && fills.below.length === below)
    return fills;

  const [first, ...rest] = initialOrderKeys(above + 1 + below).map((order, index) => ({
    id: index === above ? firstFill : FillId.make("start-" + String(index)),
    order,
  }));

  if (first === undefined) throw new Error("Expected a place for the layer's own fill");
  const places = [first, ...rest];

  return {
    above: places.slice(0, above),
    primary: places[above] ?? first,
    below: places.slice(above + 1),
    removed: [],
  };
}

function readRows(record: LayerRecord): FillRows {
  const { above, primary, below, removed } = placesOf(record);
  const { fields } = record;
  const places = [...above, primary, ...below];

  const paints: readonly StoredFill[] = [
    ...(fields.fillStack?.above ?? []),
    Struct.pick(fields, ownFillKeys),
    ...(fields.fillStack?.below ?? []),
  ];

  const rows = paints.flatMap((paint, index) => {
    const place = places[index];

    return place === undefined ? [] : [{ id: place.id, order: place.order, paint }];
  });

  return { rows, primary: primary.id, removed };
}

function rowPaint({ paint }: FillRow): FillPaint {
  const { fill, fillEnabled = true, fillOpacity = 1, fillBlendMode } = paint;

  return {
    fill,
    fillEnabled,
    fillOpacity,
    ...(fillBlendMode !== undefined && { fillBlendMode }),
  };
}

const rowPlace = ({ id, order }: FillRow) => ({ id, order });

function writeRows(record: LayerRecord, next: FillRows): LayerRecord {
  const rows = next.rows.toSorted(compareByOrderThenId);
  const split = rows.findIndex((row) => row.id === next.primary);
  const primary = rows[split];

  if (primary === undefined) return record;
  const above = rows.slice(0, split);
  const below = rows.slice(split + 1);

  return {
    ...record,
    fields: {
      ...Struct.omit(record.fields, [...ownFillKeys, "fillStack"]),
      ...primary.paint,
      ...(rows.length > 1 && {
        fillStack: { above: above.map(rowPaint), below: below.map(rowPaint) },
      }),
    },
    fills: {
      above: above.map(rowPlace),
      primary: rowPlace(primary),
      below: below.map(rowPlace),
      removed: next.removed,
    },
  };
}

function writePaint(paint: StoredFill, write: FillWrite): StoredFill {
  switch (write.field) {
    case "fill":
      return { ...paint, fill: write.value };
    case "fillEnabled": {
      const rest = Struct.omit(paint, ["fillEnabled"]);

      return write.value === null ? rest : { ...rest, fillEnabled: write.value };
    }

    case "fillOpacity": {
      const rest = Struct.omit(paint, ["fillOpacity"]);

      return write.value === null ? rest : { ...rest, fillOpacity: write.value };
    }

    case "fillBlendMode": {
      const rest = Struct.omit(paint, ["fillBlendMode"]);

      return write.value === null ? rest : { ...rest, fillBlendMode: write.value };
    }

    case "fillToken": {
      const rest = Struct.omit(paint, ["fillToken"]);

      return write.value === null ? rest : { ...rest, fillToken: write.value };
    }
  }

  return write satisfies never;
}

function readPaint(paint: StoredFill, field: FillWrite["field"]): FillWrite {
  switch (field) {
    case "fill":
      return { field, value: paint.fill };
    case "fillEnabled":
      return { field, value: paint.fillEnabled ?? null };
    case "fillOpacity":
      return { field, value: paint.fillOpacity ?? null };
    case "fillBlendMode":
      return { field, value: paint.fillBlendMode ?? null };
    case "fillToken":
      return { field, value: paint.fillToken ?? null };
  }

  return field satisfies never;
}

function writeEntry<Entry extends FillRow>(entry: Entry, id: FillId, write: FillWrite): Entry {
  return entry.id === id ? { ...entry, paint: writePaint(entry.paint, write) } : entry;
}

function moveEntry<Entry extends FillRow>(entry: Entry, id: FillId, order: OrderKey): Entry {
  return entry.id === id ? { ...entry, order } : entry;
}

/** Removing the layer's own fill promotes the next paint below it, or else the one above. */
function heirOf({ rows, primary }: FillRows): FillRow | undefined {
  const index = rows.findIndex((row) => row.id === primary);

  return rows[index + 1] ?? rows[index - 1];
}

/** The paint that the layer's own fill fields currently hold. */
export function primaryFill(record: LayerRecord): FillId {
  return placesOf(record).primary.id;
}

/** Apply one fill operation. Paints that are gone keep taking writes until they are restored. */
export function applyFillOp(record: LayerRecord, op: FillOp): LayerRecord {
  const state = readRows(record);
  const row = state.rows.find((entry) => entry.id === op.fill);
  const gone = state.removed.find((entry) => entry.id === op.fill);

  switch (op.op) {
    case "layer.fill.add": {
      if (row !== undefined) return record;

      return writeRows(record, {
        ...state,
        rows: [...state.rows, { id: op.fill, order: op.order, paint: op.paint }],
        removed: state.removed.filter((entry) => entry !== gone),
      });
    }

    case "layer.fill.remove": {
      if (row === undefined) return record;
      const heir = row.id === state.primary ? heirOf(state) : undefined;

      if (row.id === state.primary && heir === undefined) return record;

      const removed: RemovedFill = {
        ...row,
        ...(row.id === state.primary && { primary: true }),
      };

      return writeRows(record, {
        rows: state.rows.filter((entry) => entry !== row),
        primary: heir?.id ?? state.primary,
        removed: [...state.removed, removed].slice(-maxRemovedFills),
      });
    }

    case "layer.fill.restore": {
      if (gone === undefined) return record;
      const lead = state.rows.find((entry) => entry.id === state.primary);

      // Only the layer's own fill can follow a color token, so a paint that does keeps the place.
      const leads = gone.primary === true && lead?.paint.fillToken === undefined;

      return writeRows(record, {
        rows: [...state.rows, { id: gone.id, order: gone.order, paint: gone.paint }],
        primary: leads ? gone.id : state.primary,
        removed: state.removed.filter((entry) => entry !== gone),
      });
    }

    case "layer.fill.order":
      return writeRows(record, {
        ...state,
        rows: state.rows.map((entry) => moveEntry(entry, op.fill, op.value)),
        removed: state.removed.map((entry) => moveEntry(entry, op.fill, op.value)),
      });
    case "layer.fill.set":
      return writeRows(record, {
        ...state,
        rows: state.rows.map((entry) => writeEntry(entry, op.fill, op.write)),
        removed: state.removed.map((entry) => writeEntry(entry, op.fill, op.write)),
      });
  }

  return op satisfies never;
}

type WantedFill = { readonly primary: boolean; readonly paint: StoredFill };

const extraFill = (paint: FillPaint): WantedFill => ({ primary: false, paint });

function wantedFills(fields: LayerFieldsRecord): readonly WantedFill[] {
  const { above = [], below = [] } = fields.fillStack ?? {};

  return [
    ...above.map(extraFill),
    { primary: true, paint: Struct.pick(fields, ownFillKeys) },
    ...below.map(extraFill),
  ];
}

function samePaint(a: StoredFill, b: StoredFill): boolean {
  return (
    sameFillValue(a.fill, b.fill) &&
    (a.fillEnabled ?? true) === (b.fillEnabled ?? true) &&
    (a.fillOpacity ?? 1) === (b.fillOpacity ?? 1) &&
    (a.fillBlendMode ?? "normal") === (b.fillBlendMode ?? "normal")
  );
}

/** Whether an edit removed the layer's own fill, so that another paint took its place. */
function lostPrimary(state: FillRows, wanted: readonly WantedFill[]): boolean {
  const heir = heirOf(state);
  const before = state.rows.find((row) => row.id === state.primary);
  const after = wanted.find((entry) => entry.primary);

  if (heir === undefined || before === undefined || after === undefined) return false;

  if (wanted.length >= state.rows.length) return false;

  if (samePaint(before.paint, after.paint) || !samePaint(heir.paint, after.paint)) return false;

  const twinsBefore = state.rows.filter(
    (row) => row !== before && samePaint(row.paint, heir.paint),
  ).length;

  const twinsAfter = wanted.filter(
    (entry) => entry !== after && samePaint(entry.paint, heir.paint),
  ).length;

  return twinsAfter < twinsBefore;
}

/**
 * Find the paint each wanted row came from. An added row often repeats the paint below it, so equal
 * rows pair up from the back first. Rows left over on both sides changed in place.
 */
function matchRows({ rows, primary }: FillRows, wanted: readonly WantedFill[]) {
  const matched = Array.from<FillRow | undefined>({ length: wanted.length });
  const left = new Set(rows);

  const pair = (row: FillRow | undefined, index: number, exact: boolean): boolean => {
    const entry = wanted[index];

    if (row === undefined || entry === undefined) return false;

    if ((row.id === primary) !== entry.primary) return false;

    if (exact && !entry.primary && !samePaint(row.paint, entry.paint)) return false;
    matched[index] = row;
    left.delete(row);

    return true;
  };

  const shared = Math.min(rows.length, wanted.length);
  let tail = 0;

  while (tail < shared && pair(rows.at(-1 - tail), wanted.length - 1 - tail, true)) tail += 1;
  let head = 0;

  while (head < shared - tail && pair(rows[head], head, true)) head += 1;

  for (const exact of [true, false]) {
    for (const index of wanted.keys()) {
      if (matched[index] !== undefined) continue;

      for (const row of left) if (pair(row, index, exact)) break;
    }
  }

  return matched;
}

/** The operations that turn a layer's paints into those of `next`, except for its own fill fields. */
export function planFillOps(
  id: LayerId,
  before: LayerRecord,
  next: LayerFieldsRecord,
  opId: OpId,
): readonly FillOp[] {
  const { fillStack } = before.fields;

  if (fillStack === next.fillStack) return [];
  const wanted = wantedFills(next);
  const start = readRows(before);

  if (start.rows.length === 1 && wanted.length === 1) return [];
  const ops: FillOp[] = [];
  let state = start;

  if (lostPrimary(start, wanted)) {
    const op: FillOp = { op: "layer.fill.remove", id, fill: start.primary };
    ops.push(op);
    state = readRows(applyFillOp(before, op));
  }

  const matched = matchRows(state, wanted);

  const ids = wanted.map(
    (_, index) =>
      matched[index]?.id ??
      FillId.make(opId.clientId + "-" + String(opId.seq) + "-" + String(index)),
  );

  const kept = new Set(ids);

  const orders = planOrderKeys(
    ids,
    new Map(state.rows.filter((row) => kept.has(row.id)).map((row) => [row.id, row.order])),
  );

  for (const [index, entry] of wanted.entries()) {
    const fill = ids[index];
    const order = fill === undefined ? undefined : orders.get(fill);
    const row = matched[index];

    if (fill === undefined || order === undefined) continue;

    if (row === undefined) {
      ops.push({ op: "layer.fill.add", id, fill, order, paint: entry.paint });
      continue;
    }

    if (row.order !== order) ops.push({ op: "layer.fill.order", id, fill, value: order });

    if (entry.primary) continue;

    for (const field of ownFillKeys) {
      const write = readPaint(entry.paint, field);

      if (!sameFillWrite(readPaint(row.paint, field), write))
        ops.push({ op: "layer.fill.set", id, fill, write });
    }
  }

  for (const row of state.rows) {
    if (!kept.has(row.id)) ops.push({ op: "layer.fill.remove", id, fill: row.id });
  }

  return ops;
}

/** Write a whole fill stack while the paints that stay keep their identity. */
export function replaceFillStack(
  record: LayerRecord,
  fillStack: LayerFieldsRecord["fillStack"],
  opId: OpId,
): LayerRecord {
  const rest = Struct.omit(record.fields, ["fillStack"]);
  const next = fillStack === undefined ? rest : { ...rest, fillStack };

  return planFillOps(record.id, record, next, opId).reduce(applyFillOp, record);
}

/** Narrow a layer field write to the ones that belong to the layer's own fill. */
export function ownFillWrite(set: LayerFieldSet): FillWrite | undefined {
  return set.field === "fill" ||
    set.field === "fillEnabled" ||
    set.field === "fillOpacity" ||
    set.field === "fillBlendMode" ||
    set.field === "fillToken"
    ? set
    : undefined;
}

/** The write that clears one of the layer's own fill fields. */
export function ownFillUnset(field: LayerFieldSet["field"]): FillWrite | undefined {
  return field === "fillEnabled" ||
    field === "fillOpacity" ||
    field === "fillBlendMode" ||
    field === "fillToken"
    ? { field, value: null }
    : undefined;
}

/** One paint of a layer by its identity, also after someone removed it. */
export function paintOf(record: LayerRecord, id: FillId): StoredFill | undefined {
  const { rows, removed } = readRows(record);

  return [...rows, ...removed].find((entry) => entry.id === id)?.paint;
}

/** The layer's fields with its first paint in the fill fields, even after another took its place. */
export function firstFillFields(record: LayerRecord): LayerFieldsRecord {
  const { rows, primary, removed } = readRows(record);

  if (primary === firstFill) return record.fields;
  const first = [...rows, ...removed].find((entry) => entry.id === firstFill);

  return first === undefined
    ? record.fields
    : { ...Struct.omit(record.fields, ownFillKeys), ...first.paint };
}

/** One register of a layer paint that an undo can write back. */
export type FillDelta =
  | {
      readonly kind: "layer.fill.alive";
      readonly id: LayerId;
      readonly fill: FillId;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot: { readonly order: OrderKey; readonly paint: StoredFill };
    }
  | {
      readonly kind: "layer.fill.order";
      readonly id: LayerId;
      readonly fill: FillId;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    }
  | {
      readonly kind: "layer.fill.write";
      readonly id: LayerId;
      readonly fill: FillId;
      readonly expected: FillWrite;
      readonly restore: FillWrite;
    };

/** Capture what an undo of `op` has to write back. */
export function captureFillDelta(before: LayerRecord, op: FillOp): FillDelta | undefined {
  const { rows, removed } = readRows(before);
  const row = rows.find((entry) => entry.id === op.fill);
  const entry = row ?? removed.find((gone) => gone.id === op.fill);
  const target = { id: op.id, fill: op.fill };

  if (op.op === "layer.fill.add")
    return {
      kind: "layer.fill.alive",
      ...target,
      expected: true,
      restore: false,
      snapshot: { order: op.order, paint: op.paint },
    };

  if (entry === undefined) return undefined;

  switch (op.op) {
    case "layer.fill.remove":
    case "layer.fill.restore":
      return {
        kind: "layer.fill.alive",
        ...target,
        expected: op.op === "layer.fill.restore",
        restore: row !== undefined,
        snapshot: { order: entry.order, paint: entry.paint },
      };
    case "layer.fill.order":
      return {
        kind: "layer.fill.order",
        ...target,
        expected: op.value,
        restore: entry.order,
      };
    case "layer.fill.set":
      return {
        kind: "layer.fill.write",
        ...target,
        expected: op.write,
        restore: readPaint(entry.paint, op.write.field),
      };
  }

  return op satisfies never;
}

/** Undo one captured register, unless someone changed it since. */
export function undoFillDelta(
  current: LayerRecord,
  delta: FillDelta,
): { readonly op: FillOp; readonly inverse: FillDelta } | undefined {
  const { rows, removed } = readRows(current);
  const row = rows.find((entry) => entry.id === delta.fill);
  const entry = row ?? removed.find((gone) => gone.id === delta.fill);
  const target = { id: delta.id, fill: delta.fill };

  switch (delta.kind) {
    case "layer.fill.alive": {
      if ((row !== undefined) !== delta.expected) return undefined;
      const { order, paint } = entry ?? delta.snapshot;

      const inverse: FillDelta = {
        kind: "layer.fill.alive",
        ...target,
        expected: delta.restore,
        restore: delta.expected,
        snapshot: { order, paint },
      };

      if (!delta.restore) return { op: { op: "layer.fill.remove", ...target }, inverse };

      return {
        op:
          entry === undefined
            ? { op: "layer.fill.add", ...target, order, paint }
            : { op: "layer.fill.restore", ...target },
        inverse,
      };
    }

    case "layer.fill.order":
      if (entry?.order !== delta.expected) return undefined;

      return {
        op: { op: "layer.fill.order", ...target, value: delta.restore },
        inverse: { ...delta, expected: delta.restore, restore: delta.expected },
      };
    case "layer.fill.write":
      if (
        entry === undefined ||
        !sameFillWrite(readPaint(entry.paint, delta.expected.field), delta.expected)
      )
        return undefined;

      return {
        op: { op: "layer.fill.set", ...target, write: delta.restore },
        inverse: { ...delta, expected: delta.restore, restore: delta.expected },
      };
  }

  return delta satisfies never;
}
