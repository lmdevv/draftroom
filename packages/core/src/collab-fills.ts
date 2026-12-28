import { Schema, Struct } from "effect";
import {
  FillId,
  FillListId,
  FillWrite,
  type FillOp,
  type FillRow,
  type LayerFieldSet,
  type LayerFieldsRecord,
  type LayerRecord,
  type OpId,
  type RemovedFill,
  type StoredFill,
} from "./collab-schema.ts";
import { Fill, type FillPaint, type Layer, type LayerId } from "./model.ts";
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

type FillStackSource = Pick<
  LayerFieldsRecord,
  | "fill"
  | "fillEnabled"
  | "fillOpacity"
  | "fillBlendMode"
  | "fillToken"
  | "fillStack"
  | "tokenBindings"
>;

/** A layer's own paint, with the opacity link that the layer keeps next to its other links. */
function ownPaint(fields: FillStackSource): StoredFill {
  const link = fields.tokenBindings?.fillOpacity;

  return {
    ...Struct.pick(fields, ownFillKeys),
    ...(link !== undefined && { fillOpacityToken: link }),
  };
}

function withOwnPaint(fields: LayerFieldsRecord, own: StoredFill): LayerFieldsRecord {
  const { fillOpacityToken, ...paint } = own;
  const links = Struct.omit({ ...fields.tokenBindings }, ["fillOpacity"]);

  const tokenBindings =
    fillOpacityToken === undefined ? links : { ...links, fillOpacity: fillOpacityToken };

  return {
    ...Struct.omit(fields, [...ownFillKeys, "tokenBindings"]),
    ...paint,
    ...(Object.keys(tokenBindings).length > 0 && { tokenBindings }),
  };
}

const sameFillValue = Schema.toEquivalence(Fill);

const sameFillWrite = Schema.toEquivalence(FillWrite);

export type FillList = {
  /** The replacement that made this list, unless it is the one the layer started with. */
  readonly list: FillListId | null;
  /** The paint that the layer's own fill fields hold. */
  readonly primary: FillId;
  /** Front to back. */
  readonly rows: readonly FillRow[];
};

export type FillRows = FillList & { readonly removed: readonly RemovedFill[] };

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

/** The paints of a layer with their names and order, front to back. */
export function readRows(record: LayerRecord): FillRows {
  const { above, primary, below, removed, list = null } = placesOf(record);
  const { fields } = record;
  const places = [...above, primary, ...below];

  const paints: readonly StoredFill[] = [
    ...(fields.fillStack?.above ?? []),
    ownPaint(fields),
    ...(fields.fillStack?.below ?? []),
  ];

  const rows = paints.flatMap((paint, index) => {
    const place = places[index];

    return place === undefined ? [] : [{ id: place.id, order: place.order, paint }];
  });

  return { list, rows, primary: primary.id, removed };
}

function rowPaint({ paint }: FillRow): FillPaint {
  const { fill, fillEnabled = true, fillOpacity = 1, fillBlendMode, fillToken } = paint;

  return {
    fill,
    fillEnabled,
    fillOpacity,
    ...(fillBlendMode !== undefined && { fillBlendMode }),
    ...(fillToken !== undefined && { fillToken }),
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
      ...withOwnPaint(Struct.omit(record.fields, ["fillStack"]), primary.paint),
      ...(rows.length > 1 && {
        fillStack: { above: above.map(rowPaint), below: below.map(rowPaint) },
      }),
    },
    fills: {
      above: above.map(rowPlace),
      primary: rowPlace(primary),
      below: below.map(rowPlace),
      removed: next.removed,
      ...(next.list !== null && { list: next.list }),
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

    case "fillOpacityToken": {
      const rest = Struct.omit(paint, ["fillOpacityToken"]);

      return write.value === null ? rest : { ...rest, fillOpacityToken: write.value };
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
    case "fillOpacityToken":
      return { field, value: paint.fillOpacityToken ?? null };
  }

  return field satisfies never;
}

function writeEntry<Entry extends FillRow>(entry: Entry, id: FillId, write: FillWrite): Entry {
  return entry.id === id ? { ...entry, paint: writePaint(entry.paint, write) } : entry;
}

function moveEntry<Entry extends FillRow>(entry: Entry, id: FillId, order: OrderKey): Entry {
  return entry.id === id ? { ...entry, order } : entry;
}

/** One named paint row tracked across edits. */
export type NamedFill<Id extends string = string> = {
  readonly id: Id;
  readonly paint: StoredFill;
};

/** A layer's paints paired with stable names, front to back. */
export type NamedFills<Id extends string = string> = {
  readonly primary: Id;
  readonly rows: readonly NamedFill<Id>[];
};

/** Removing the layer's own fill promotes the next paint below it, or else the one above. */
function heirOf<Row extends NamedFill<Id>, Id extends string>({
  rows,
  primary,
}: {
  readonly rows: readonly Row[];
  readonly primary: Id;
}): Row | undefined {
  const index = rows.findIndex((row) => row.id === primary);

  return rows[index + 1] ?? rows[index - 1];
}

/** The stable names of a layer's paints, front to back like the paints themselves. */
export function fillIds(record: LayerRecord): readonly FillId[] {
  const { above, primary, below } = placesOf(record);

  return [...above, primary, ...below].map(({ id }) => id);
}

/** The paint that the layer's own fill fields currently hold. */
export function primaryFill(record: LayerRecord): FillId {
  return placesOf(record).primary.id;
}

function applyReplacement(
  record: LayerRecord,
  state: FillRows,
  { list, primary, rows }: Extract<FillOp, { op: "layer.fill.replace" }>,
): LayerRecord {
  const next = new Map(rows.map((row) => [row.id, row]));

  if (!next.has(primary)) return record;

  return writeRows(record, {
    list,
    primary,
    rows: [...next.values()],
    removed: [...state.removed, ...state.rows]
      .filter((entry) => !next.has(entry.id))
      .slice(-maxRemovedFills),
  });
}

/** Apply one fill operation. Paints that are gone keep taking writes until they are restored. */
export function applyFillOp(record: LayerRecord, op: FillOp): LayerRecord {
  const state = readRows(record);

  if (op.op === "layer.fill.replace") return applyReplacement(record, state, op);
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
        ...state,
        rows: state.rows.filter((entry) => entry !== row),
        primary: heir?.id ?? state.primary,
        removed: [...state.removed, removed].slice(-maxRemovedFills),
      });
    }

    case "layer.fill.restore": {
      const source = gone ?? op.copy;

      if (row !== undefined || source === undefined) return record;
      const lead = state.rows.find((entry) => entry.id === state.primary);

      // Only the layer's own fill can follow an opacity token, so a paint that does keeps the place.
      // One that follows a color token does too, because older apps cannot read such a link on
      // another fill.
      const leads =
        source.primary === true &&
        lead?.paint.fillToken === undefined &&
        lead?.paint.fillOpacityToken === undefined;

      return writeRows(record, {
        ...state,
        rows: [...state.rows, { id: op.fill, order: source.order, paint: source.paint }],
        primary: leads ? op.fill : state.primary,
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

function wantedFills(fields: FillStackSource): readonly WantedFill[] {
  const { above = [], below = [] } = fields.fillStack ?? {};

  return [
    ...above.map(extraFill),
    { primary: true, paint: ownPaint(fields) },
    ...below.map(extraFill),
  ];
}

export function samePaint(a: StoredFill, b: StoredFill): boolean {
  return (
    sameFillValue(a.fill, b.fill) &&
    (a.fillEnabled ?? true) === (b.fillEnabled ?? true) &&
    (a.fillOpacity ?? 1) === (b.fillOpacity ?? 1) &&
    (a.fillBlendMode ?? "normal") === (b.fillBlendMode ?? "normal")
  );
}

/** Whether an edit removed the layer's own fill, so that another paint took its place. */
function lostPrimary<Id extends string>(
  state: NamedFills<Id>,
  wanted: readonly WantedFill[],
): boolean {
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
export function matchRows<Row extends NamedFill<Id>, Id extends string>(
  { rows, primary }: { readonly rows: readonly Row[]; readonly primary: Id },
  wanted: readonly WantedFill[],
): readonly (Row | undefined)[] {
  const matched = Array.from<Row | undefined>({ length: wanted.length });
  const left = new Set(rows);

  const pair = (row: Row | undefined, index: number, exact: boolean): boolean => {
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

/**
 * Reconcile stable fill names for a layer outside a room using the room's fill matching rules.
 *
 * Existing fills keep their names across reorders, edits, undo and redo, while new fills receive
 * fresh names from `nextId` and removed fills drop theirs.
 */
export function reconcileFillNames(
  previous: NamedFills | undefined,
  layer: Layer,
  nextId: () => string,
): NamedFills {
  const wanted = wantedFills(layer);

  if (previous === undefined) {
    return {
      primary: firstFill,
      rows: wanted.map(({ primary, paint }) => ({
        id: primary ? firstFill : nextId(),
        paint,
      })),
    };
  }

  const heir = lostPrimary(previous, wanted) ? heirOf(previous) : undefined;

  const state: NamedFills =
    heir === undefined
      ? previous
      : {
          primary: heir.id,
          rows: previous.rows.filter((row) => row.id !== previous.primary),
        };

  const matched = matchRows(state, wanted);

  const rows = wanted.map(({ primary, paint }, index) => ({
    id: matched[index]?.id ?? (primary ? firstFill : nextId()),
    paint,
  }));

  const primaryIndex = wanted.findIndex((entry) => entry.primary);

  return {
    primary: rows[primaryIndex]?.id ?? firstFill,
    rows,
  };
}

/**
 * Whether an edit replaced the whole list. One paint came, went, moved or changed in a single edit.
 * Tools that restyle several paints in place keep their fills or swap one color for another.
 */
function replacesList(state: FillRows, wanted: readonly WantedFill[], removals: number): boolean {
  const matched = matchRows(state, wanted);
  const came = matched.filter((row) => row === undefined).length;
  const went = state.rows.length - (wanted.length - came) + removals;

  const changed = wanted.flatMap((entry, index) => {
    const row = matched[index];

    return row === undefined || samePaint(row.paint, entry.paint)
      ? []
      : [{ before: row.paint.fill, after: entry.paint.fill }];
  });

  if (came + went > 1) return true;

  if (came + went === 1) return changed.length > 0;
  const recolored = changed.filter(({ before, after }) => !sameFillValue(before, after));
  const [first] = recolored;

  return recolored.some(
    ({ before, after }) =>
      first !== undefined &&
      !(sameFillValue(before, first.before) && sameFillValue(after, first.after)),
  );
}

/**
 * The operations that a local edit sends. A replaced list travels as one operation. Any other edit
 * goes to the paints it touched, and the layer's own fill fields are left to the caller.
 */
export function diffFills(
  id: LayerId,
  before: LayerRecord,
  next: LayerFieldsRecord,
  opId: OpId,
): readonly FillOp[] {
  if (before.fields.fillStack === next.fillStack) return [];
  const wanted = wantedFills(next);
  const start = readRows(before);
  const lost = lostPrimary(start, wanted);

  const state = lost
    ? readRows(applyFillOp(before, { op: "layer.fill.remove", id, fill: start.primary }))
    : start;

  if (!replacesList(state, wanted, lost ? 1 : 0)) return planFillOps(id, before, next, opId);

  const orders = initialOrderKeys(wanted.length);
  const name = opId.clientId + "-" + String(opId.seq);

  const rows = wanted.flatMap(({ primary, paint }, index) => {
    const order = orders[index];
    // The layer's own fill keeps its name, so a color someone picks at the same time still lands.
    const fill = primary ? start.primary : FillId.make(name + "-" + String(index));

    return order === undefined ? [] : [{ id: fill, order, paint }];
  });

  return [
    {
      op: "layer.fill.replace",
      id,
      list: FillListId.make(name),
      primary: start.primary,
      rows,
    },
  ];
}

/** The operations that turn a layer's paints into those of `next`, except for its own fill fields. */
function planFillOps(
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

    // The room may still store the color from before a token change. It counts once the link ends.
    const detached = row.paint.fillToken !== undefined && entry.paint.fillToken === undefined;

    for (const field of ownFillKeys) {
      const write = readPaint(entry.paint, field);

      if ((detached && field === "fill") || !sameFillWrite(readPaint(row.paint, field), write))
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
  return everyFill(record).find((entry) => entry.id === id)?.paint;
}

/** The paints of a layer, followed by the removed ones that a room still keeps. */
export function everyFill(record: LayerRecord): readonly FillRow[] {
  const { rows, removed } = readRows(record);

  return [...rows, ...removed];
}

/** The layer's fields with its first paint in the fill fields, even after another took its place. */
export function firstFillFields(record: LayerRecord): LayerFieldsRecord {
  const { rows, primary, removed } = readRows(record);

  if (primary === firstFill) return record.fields;
  const first = [...rows, ...removed].find((entry) => entry.id === firstFill);

  return first === undefined ? record.fields : withOwnPaint(record.fields, first.paint);
}

/** The write that makes the opacity link of a layer's own fill the one in `next`. */
export function diffOpacityLink(
  before: LayerFieldsRecord,
  next: LayerFieldsRecord,
): FillWrite | undefined {
  const write = readPaint(ownPaint(next), "fillOpacityToken");

  return sameFillWrite(readPaint(ownPaint(before), "fillOpacityToken"), write) ? undefined : write;
}

/**
 * Write every token link of a layer at once, as older versions do. The opacity link in it belongs
 * to the paint that the layer started with, even after another one took its place.
 */
export function replaceTokenLinks(
  record: LayerRecord,
  tokenBindings: LayerFieldsRecord["tokenBindings"],
): LayerRecord {
  const rest = Struct.omit(record.fields, ["tokenBindings"]);
  const fields = tokenBindings === undefined ? rest : { ...rest, tokenBindings };

  if (primaryFill(record) === firstFill) return { ...record, fields };

  return applyFillOp(
    { ...record, fields: withOwnPaint(fields, ownPaint(record.fields)) },
    {
      op: "layer.fill.set",
      id: record.id,
      fill: firstFill,
      write: { field: "fillOpacityToken", value: tokenBindings?.fillOpacity ?? null },
    },
  );
}

/** The opacity of one paint and the list it is in, to notice whether someone changed either. */
export function opacityState(record: LayerRecord, fill: FillId): string {
  const { list, rows, removed } = readRows(record);
  const entry = [...rows, ...removed].find((row) => row.id === fill);

  return JSON.stringify([list, entry?.paint.fillOpacity ?? 1]);
}

/** One register of a layer paint that an undo can write back. */
export type FillDelta =
  | {
      readonly kind: "layer.fill.alive";
      readonly id: LayerId;
      readonly fill: FillId;
      readonly expected: boolean;
      readonly restore: boolean;
      /** The list this happened in. The paint does not come back into another one. */
      readonly list: FillListId | null;
      readonly copy: RemovedFill;
      /** For the layer's own fill: the fill that took its place, when that one was linked already. */
      readonly linkedHeir?: FillId;
    }
  | {
      readonly kind: "layer.fill.order";
      readonly id: LayerId;
      readonly fill: FillId;
      readonly list: FillListId | null;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    }
  | {
      readonly kind: "layer.fill.write";
      readonly id: LayerId;
      readonly fill: FillId;
      readonly expected: FillWrite;
      readonly restore: FillWrite;
      /** For a link that an undo brings back: the value it drives, as this edit left it. */
      readonly drives?: string;
    }
  | {
      readonly kind: "layer.fill.list";
      readonly id: LayerId;
      readonly expected: FillList;
      readonly restore: FillList;
    };

const copyRow = ({ id, order, paint }: FillRow, primary: boolean): RemovedFill => ({
  id,
  order,
  paint,
  ...(primary && { primary: true }),
});

/** Capture what an undo of `op` has to write back. */
export function captureFillDelta(before: LayerRecord, op: FillOp): FillDelta | undefined {
  const { list, primary, rows, removed } = readRows(before);

  if (op.op === "layer.fill.replace")
    return {
      kind: "layer.fill.list",
      id: op.id,
      expected: { list: op.list, primary: op.primary, rows: op.rows },
      restore: { list, primary, rows },
    };

  const row = rows.find((entry) => entry.id === op.fill);
  const gone = removed.find((entry) => entry.id === op.fill);
  const entry = row ?? gone;
  const target = { id: op.id, fill: op.fill };

  if (op.op === "layer.fill.add")
    return {
      kind: "layer.fill.alive",
      ...target,
      expected: true,
      restore: false,
      list,
      copy: { id: op.fill, order: op.order, paint: op.paint },
    };

  if (entry === undefined) return undefined;

  switch (op.op) {
    case "layer.fill.remove":
    case "layer.fill.restore": {
      const heir = op.fill === primary ? heirOf({ rows, primary }) : undefined;

      return {
        kind: "layer.fill.alive",
        ...target,
        expected: op.op === "layer.fill.restore",
        restore: row !== undefined,
        list,
        copy: gone ?? copyRow(entry, op.fill === primary),
        ...(heir?.paint.fillToken !== undefined && { linkedHeir: heir.id }),
      };
    }

    case "layer.fill.order":
      return {
        kind: "layer.fill.order",
        ...target,
        list,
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

function sameList(a: FillList, b: FillList): boolean {
  return (
    a.rows.length === b.rows.length &&
    a.rows.every((row, index) => {
      const other = b.rows[index];

      return (
        other !== undefined &&
        (row.id === a.primary) === (other.id === b.primary) &&
        row.paint.fillToken === other.paint.fillToken &&
        row.paint.fillOpacityToken === other.paint.fillOpacityToken &&
        samePaint(row.paint, other.paint)
      );
    })
  );
}

const storedFillKeys = [...ownFillKeys, "fillOpacityToken"] as const;

/** A value and the token it follows belong together. */
const linkedFields: readonly (readonly FillWrite["field"][])[] = [
  ["fill", "fillToken"],
  ["fillOpacity", "fillOpacityToken"],
];

/** The restored version of a paint, with what someone wrote to it since the replacement. */
function undoRow(row: FillRow, written: FillRow | undefined, now: FillRow | undefined): FillRow {
  if (now === undefined || written === undefined) return now ?? row;

  const changed = (field: FillWrite["field"]) =>
    !sameFillWrite(readPaint(now.paint, field), readPaint(written.paint, field));

  const paint = storedFillKeys.reduce((result, field) => {
    const linked = linkedFields.find((pair) => pair.includes(field)) ?? [field];

    return writePaint(result, readPaint(linked.some(changed) ? now.paint : row.paint, field));
  }, row.paint);

  return { id: row.id, order: now.order === written.order ? row.order : now.order, paint };
}

/** Undo a replacement of the whole list, unless someone replaced it with another list since. */
function undoReplacement(
  current: FillRows,
  { id, expected, restore }: Extract<FillDelta, { kind: "layer.fill.list" }>,
): { readonly op: FillOp; readonly inverse: FillDelta } | undefined {
  // Two people may write the same list. As with other fields, only the value counts then.
  const repeated = sameList(current, expected);

  if (!repeated && current.list !== expected.list) return undefined;
  const written = new Map(expected.rows.map((row) => [row.id, row]));
  const now = new Map([...current.removed, ...current.rows].map((row) => [row.id, row]));
  const back = restore.rows.map((row) => undoRow(row, written.get(row.id), now.get(row.id)));
  const known = new Set([...written.keys(), ...back.map((row) => row.id)]);
  // Paints that other people added since stay in the list.
  const added = repeated ? [] : current.rows.filter((row) => !known.has(row.id));
  const rows = [...back, ...added];

  return {
    op: {
      op: "layer.fill.replace",
      id,
      list: restore.list,
      primary: restore.primary,
      rows: rows.map(({ id: fill, order, paint }) => ({ id: fill, order, paint })),
    },
    inverse: {
      kind: "layer.fill.list",
      id,
      expected: { ...restore, rows: back },
      restore: {
        list: current.list,
        primary: current.primary,
        rows: current.rows.filter((row) => !added.includes(row)),
      },
    },
  };
}

/**
 * Undo one captured register, unless someone changed it since.
 *
 * @param unchanged - The caller compared the value already.
 */
export function undoFillDelta(
  current: LayerRecord,
  delta: FillDelta,
  unchanged = false,
): { readonly op: FillOp; readonly inverse: FillDelta } | undefined {
  const state = readRows(current);

  if (delta.kind === "layer.fill.list") return undoReplacement(state, delta);
  const row = state.rows.find((entry) => entry.id === delta.fill);
  const gone = state.removed.find((entry) => entry.id === delta.fill);
  const entry = row ?? gone;
  const target = { id: delta.id, fill: delta.fill };

  switch (delta.kind) {
    case "layer.fill.alive": {
      if ((row !== undefined) !== delta.expected) return undefined;

      if (delta.restore && state.list !== delta.list) return undefined;

      const copy =
        row === undefined ? (gone ?? delta.copy) : copyRow(row, row.id === state.primary);

      // A restored fill does not take the place of a linked one, so say which fill is the main one.
      const takesPlace = delta.restore && delta.linkedHeir === state.primary;

      const restored: FillOp = takesPlace
        ? {
            op: "layer.fill.replace",
            id: delta.id,
            list: state.list,
            primary: delta.fill,
            rows: [...state.rows, { id: delta.fill, order: copy.order, paint: copy.paint }],
          }
        : { op: "layer.fill.restore", ...target, copy };

      return {
        op: delta.restore ? restored : { op: "layer.fill.remove", ...target },
        inverse: {
          ...delta,
          expected: delta.restore,
          restore: delta.expected,
          list: state.list,
          copy,
        },
      };
    }

    case "layer.fill.order":
      if (entry?.order !== delta.expected) return undefined;

      // The layer's own fill keeps its name in another list, but not its place.
      if (row !== undefined && state.list !== delta.list) return undefined;

      return {
        op: { op: "layer.fill.order", ...target, value: delta.restore },
        inverse: { ...delta, expected: delta.restore, restore: delta.expected },
      };
    case "layer.fill.write":
      if (
        entry === undefined ||
        (!unchanged && !sameFillWrite(readPaint(entry.paint, delta.expected.field), delta.expected))
      )
        return undefined;

      return {
        op: { op: "layer.fill.set", ...target, write: delta.restore },
        inverse: { ...delta, expected: delta.restore, restore: delta.expected },
      };
  }

  return delta satisfies never;
}
