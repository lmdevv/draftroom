import { Record as Records } from "effect";
import type {
  LayerRecord,
  NumberVariableRecord,
  PatchOp,
  Replica,
  SyncPatch,
} from "./collab-schema.ts";
import type { FrameLayout } from "./layout.ts";
import type { Layer, LayerId, LayoutOverrides, NumberVariableId, SlotOverrides } from "./model.ts";
import { cssGap } from "./stack-gap.ts";

/**
 * Apps from before `negativeGapVersion` refuse a gap below zero. These functions find one in a room
 * or a patch, and take it out of what is deleted.
 */

const below = (gap: number | undefined) => gap !== undefined && gap < 0;

type Gaps = Pick<LayoutOverrides, "gap" | "wrap">;

const gapsBelow = ({ gap, wrap }: Gaps) => below(gap) || below(wrap?.gap);

const layoutBelow = (layout: FrameLayout | LayoutOverrides | undefined) =>
  layout !== undefined && (gapsBelow(layout) || below(layout.grid?.rowGap));

const overridesBelow = (overrides: Layer["overrides"]) =>
  Object.values(overrides ?? {}).some(({ layout }) => layoutBelow(layout));

const layerBelow = ({ layout, overrides }: Pick<Layer, "layout" | "overrides">) =>
  layoutBelow(layout) || overridesBelow(overrides);

const variableBelow = ({ value, overrides }: Pick<NumberVariableRecord, "value" | "overrides">) =>
  value < 0 || (overrides ?? []).some((entry) => entry.value < 0);

function opBelow(op: PatchOp): boolean {
  if (op.op === "layer.create") return layerBelow(op.fields);

  if (op.op === "layer.set") {
    if (op.set.field === "layout") return layoutBelow(op.set.value);

    return op.set.field === "overrides" && overridesBelow(op.set.value);
  }

  if (op.op === "layer.override.set") {
    const { set } = op;

    if (set.field === "layout.gap") return below(set.value);

    if (set.field === "layout.wrap") return below(set.value?.gap);

    return set.field === "layout.grid" && below(set.value?.rowGap);
  }

  if (op.op === "numberVariable.create") return variableBelow(op);

  if (op.op === "numberVariable.value") return op.value < 0;

  return op.op === "numberVariable.overrides" && (op.value ?? []).some(({ value }) => value < 0);
}

/** Whether a patch writes a gap below zero, or a number variable that only a gap can follow. */
export function namesNegativeGap(patch: Pick<SyncPatch, "ops">): boolean {
  return patch.ops.some(opBelow);
}

/** Whether a room uses a gap below zero now. A deleted layer or variable does not count. */
export function hasNegativeGap(replica: Replica): boolean {
  return (
    Object.values(replica.layers).some(({ alive, fields }) => alive && layerBelow(fields)) ||
    Object.values(replica.numberVariables).some((item) => item.alive && variableBelow(item))
  );
}

function raisedLayout(layout: FrameLayout): FrameLayout {
  const { wrap, grid } = layout;

  return {
    ...layout,
    gap: cssGap(layout.gap),
    ...(wrap !== undefined && { wrap: { ...wrap, gap: cssGap(wrap.gap) } }),
    ...(grid !== undefined && { grid: { ...grid, rowGap: cssGap(grid.rowGap) } }),
  };
}

function raisedOverride(override: SlotOverrides): SlotOverrides {
  const { layout } = override;

  if (layout === undefined) return override;
  const { gap, wrap, grid } = layout;

  return {
    ...override,
    layout: {
      ...layout,
      ...(gap !== undefined && { gap: cssGap(gap) }),
      ...(wrap != null && { wrap: { ...wrap, gap: cssGap(wrap.gap) } }),
      ...(grid != null && { grid: { ...grid, rowGap: cssGap(grid.rowGap) } }),
    },
  };
}

function raisedLayer(record: LayerRecord): LayerRecord {
  const { layout, overrides } = record.fields;

  return {
    ...record,
    fields: {
      ...record.fields,
      ...(layout !== undefined && { layout: raisedLayout(layout) }),
      ...(overrides !== undefined && { overrides: Records.map(overrides, raisedOverride) }),
    },
  };
}

/**
 * Raise the gaps of deleted layers and variables to zero for an app that cannot read them. Only for
 * a room without {@link hasNegativeGap}. With nothing to raise, the same object comes back.
 */
export function withoutDeletedNegativeGaps(replica: Replica): Replica {
  const deleted = Object.values(replica.layers).filter(({ fields }) => layerBelow(fields));
  const dropped = Object.values(replica.numberVariables).filter(variableBelow);

  if (deleted.length === 0 && dropped.length === 0) return replica;
  const layers: Record<LayerId, LayerRecord> = { ...replica.layers };

  const numberVariables: Record<NumberVariableId, NumberVariableRecord> = {
    ...replica.numberVariables,
  };

  for (const record of deleted) layers[record.id] = raisedLayer(record);

  for (const item of dropped)
    numberVariables[item.id] = {
      ...item,
      value: cssGap(item.value),
      ...(item.overrides !== undefined && {
        overrides: item.overrides.map(({ modeId, value }) => ({ modeId, value: cssGap(value) })),
      }),
    };

  return { ...replica, layers, numberVariables };
}
