import { Schema, Struct } from "effect";
import type { LayerFieldSet, LayerRecord, StyleOp } from "./collab-schema.ts";
import type { LayerId } from "./model.ts";
import { normalizeOtherStylesDisabled, OtherStyles } from "./other-styles.ts";

/**
 * Extra CSS of one layer in a shared room.
 *
 * Every style and every on-off switch is a value of its own, so people who change different ones
 * at the same time keep all of their changes. The room stores them in the layer's `otherStyles`
 * and `otherStylesDisabled` fields, which older apps still write as a whole.
 */

type Fields = LayerRecord["fields"];

const isOtherStyles = Schema.is(OtherStyles);

const isOff = (fields: Fields, property: string): boolean =>
  fields.otherStyles?.[property] !== undefined &&
  fields.otherStylesDisabled?.includes(property) === true;

/** Store both fields. Switches of styles that were absent before must not outlive the absence. */
function withStyles(before: Fields, styles: OtherStyles): Fields {
  const rest = Struct.omit(before, ["otherStyles", "otherStylesDisabled"]);
  const kept = before.otherStylesDisabled?.filter((property) => isOff(before, property));
  const disabled = normalizeOtherStylesDisabled(styles, kept);

  return {
    ...rest,
    ...(Object.keys(styles).length > 0 && { otherStyles: styles }),
    ...(disabled !== undefined && { otherStylesDisabled: disabled }),
  };
}

/** Write all styles at once, as older apps do. Styles that were absent before arrive switched on. */
export function replaceStyles(
  record: LayerRecord,
  set: Extract<LayerFieldSet, { readonly field: "otherStyles" }> | undefined,
): LayerRecord {
  return { ...record, fields: withStyles(record.fields, set?.value ?? {}) };
}

/** Apply one style change. A change that no longer fits the layer is ignored. */
export function applyStyleOp(record: LayerRecord, op: StyleOp): LayerRecord {
  const { fields } = record;
  const styles = fields.otherStyles ?? {};

  if (op.op === "layer.style.set") {
    if (op.value === null) {
      const others = Object.entries(styles).filter(([property]) => property !== op.property);

      return { ...record, fields: withStyles(fields, Object.fromEntries(others)) };
    }

    const next = { ...styles, [op.property]: op.value };

    // Two people can each add a style and exceed the limit of a layer together.
    return isOtherStyles(next) ? { ...record, fields: withStyles(fields, next) } : record;
  }

  if (styles[op.property] === undefined) return record;
  const others = (fields.otherStylesDisabled ?? []).filter((property) => property !== op.property);

  const disabled = normalizeOtherStylesDisabled(
    styles,
    op.value ? [...others, op.property] : others,
  );

  const rest = Struct.omit(fields, ["otherStylesDisabled"]);

  return {
    ...record,
    fields: disabled === undefined ? rest : { ...rest, otherStylesDisabled: disabled },
  };
}

/** Changes that turn the styles in the room into those of the edited layer. */
export function planStyleOps(id: LayerId, before: Fields, after: Fields): readonly StyleOp[] {
  const current = before.otherStyles ?? {};
  const next = after.otherStyles ?? {};
  const ops: StyleOp[] = [];

  for (const property of Object.keys(current)) {
    if (next[property] === undefined)
      ops.push({ op: "layer.style.set", id, property, value: null });
  }

  for (const [property, value] of Object.entries(next)) {
    if (current[property] !== value) ops.push({ op: "layer.style.set", id, property, value });
    const off = isOff(after, property);

    if (isOff(before, property) !== off)
      ops.push({ op: "layer.style.off", id, property, value: off });
  }

  return ops;
}

/** What an undo has to write back for one style, and what must still be there for it to do so. */
export type StyleDelta =
  | {
      readonly kind: "layer.style.set";
      readonly id: LayerId;
      readonly property: string;
      readonly expected: string | null;
      readonly restore: string | null;
      /** Whether the restored style was switched off. */
      readonly off: boolean;
    }
  | {
      readonly kind: "layer.style.off";
      readonly id: LayerId;
      readonly property: string;
      readonly expected: boolean;
      readonly restore: boolean;
    };

/** Capture what an undo of `op` has to write back. */
export function captureStyleDelta({ fields }: LayerRecord, op: StyleOp): StyleDelta {
  const { id, property } = op;
  const off = isOff(fields, property);

  return op.op === "layer.style.set"
    ? {
        kind: op.op,
        id,
        property,
        expected: op.value,
        restore: fields.otherStyles?.[property] ?? null,
        off,
      }
    : { kind: op.op, id, property, expected: op.value, restore: off };
}

/** Write one style back, unless someone else changed it since. */
export function undoStyleDelta(
  { fields }: LayerRecord,
  delta: StyleDelta,
): { readonly ops: readonly StyleOp[]; readonly inverse: StyleDelta } | undefined {
  const { id, property } = delta;
  const value = fields.otherStyles?.[property] ?? null;
  const off = isOff(fields, property);

  if (delta.kind === "layer.style.off") {
    if (value === null || off !== delta.expected) return undefined;

    return {
      ops: [{ op: "layer.style.off", id, property, value: delta.restore }],
      inverse: { ...delta, expected: delta.restore, restore: delta.expected },
    };
  }

  if (value !== delta.expected) return undefined;
  const set: StyleOp = { op: "layer.style.set", id, property, value: delta.restore };
  const returnsOff = value === null && delta.restore !== null && delta.off;

  return {
    ops: returnsOff ? [set, { op: "layer.style.off", id, property, value: true }] : [set],
    inverse: { ...delta, expected: delta.restore, restore: delta.expected, off },
  };
}
