import { Equal, Predicate, Struct } from "effect";
import type { FillId, LayerRecord, PatchOp, Replica, SyncPatch } from "./collab-schema.ts";
import {
  applyPatch,
  namesContentSlots,
  namesNewColorLinks,
  normalizeReplica,
  shownFills,
  type ShownFills,
} from "./collab-replica.ts";
import { everyFill, firstFill, firstFillFields, paintOf } from "./collab-fills.ts";
import {
  isShaderFill,
  type Fill,
  type Layer,
  type LayerId,
  type PageId,
  type SlotOverrides,
} from "./model.ts";
import { itemStyleProperties, type OtherStyles } from "./other-styles.ts";
import {
  CONTENT_SLOTS_ROOM_VERSION,
  colorLinkVersion,
  itemStylesVersion,
  shaderLinkVersion,
  svgPanelsVersion,
  type RoomVersion,
} from "./room-version.ts";
import { visibleOutline } from "./outline.ts";
import { visibleStroke } from "./paints.ts";
import { svgGroupNumberProperties, svgGroupTokenProperties } from "./svg-group.ts";
import { fillAt, hasShaderLinks, mapShaderFills, type FillPlace } from "./shader-links.ts";
import {
  carryShaderLinks,
  type ShaderFill,
  type ShaderKind,
  type ShaderParamValue,
} from "./shaders.ts";

/**
 * Apps from before {@link shaderLinkVersion} stop at a shader color link and at shader values
 * outside the ranges they know. A room shows them such a shader with plain colors and the nearest
 * value they can read. When they send the shader back, everything they did not change is restored,
 * so nobody loses a link because of who else is in the room.
 */

type Range = {
  readonly min: number;
  readonly max: number;
  /** Turns repeat, so an angle outside the range has an equal one inside it. */
  readonly turns?: true;
};

type Fills = Pick<Layer, "fill" | "fillStack">;

const formerSpeed: Range = { min: 0, max: 4 };

const fullTurn: Range = { min: 0, max: 360, turns: true };

const halfTurns: Range = { min: -180, max: 180, turns: true };

const formerRanges: Partial<Record<ShaderKind, Readonly<Record<string, Range>>>> = {
  "paper-texture": { angle: fullTurn },
  heatmap: { angle: fullTurn },
  "liquid-metal": { angle: fullTurn },
  "gem-smoke": { angle: fullTurn },
  "static-radial-gradient": { focalAngle: fullTurn },
  "fluted-glass": { angle: halfTurns },
  "lens-distortion": { angle: halfTurns },
  "image-dithering": { size: { min: 0.5, max: 40 } },
  dithering: { size: { min: 1, max: 32 } },
  "dot-grid": {
    size: { min: 1, max: 100 },
    gapX: { min: 2, max: 200 },
    gapY: { min: 2, max: 200 },
    strokeWidth: { min: 0, max: 40 },
  },
  waves: { spacing: { min: 0.1, max: 10 } },
};

function within(value: ShaderParamValue, { min, max, turns }: Range): ShaderParamValue {
  if (!Predicate.isNumber(value) || (value >= min && value <= max)) return value;

  if (turns !== true) return Math.min(max, Math.max(min, value));

  return ((((value - min) % 360) + 360) % 360) + min;
}

/** The shader without anything an older app cannot read. An ordinary shader comes back as it is. */
function plainShader(fill: ShaderFill): ShaderFill {
  const { colorTokens, ...unlinked } = fill;
  const ranges = formerRanges[fill.kind] ?? {};
  let changed = colorTokens !== undefined;

  const params = Object.fromEntries(
    Object.entries(fill.params).map(([key, value]) => {
      const range = ranges[key];
      const readable = range === undefined ? value : within(value, range);
      changed ||= readable !== value;

      return [key, readable];
    }),
  );

  const speed = Math.min(formerSpeed.max, Math.max(formerSpeed.min, fill.speed));

  return changed || speed !== fill.speed ? { ...unlinked, params, speed } : fill;
}

const plainFills = <Item extends Fills>(item: Item): Item => mapShaderFills(item, plainShader);

function plainRecord(record: LayerRecord): LayerRecord {
  const own = plainFills(record.fields);
  const fields = withOverrides(own, (value) => plainFills(value));
  const { fills } = record;
  const removed = fills?.removed.map((entry) => ({ ...entry, paint: plainFills(entry.paint) }));

  const withRemoved =
    fills !== undefined &&
    removed !== undefined &&
    removed.some(({ paint }, index) => paint !== fills.removed[index]?.paint)
      ? { ...record, fills: { ...fills, removed } }
      : record;

  return fields === record.fields ? withRemoved : { ...withRemoved, fields };
}

type Overrides = NonNullable<Layer["overrides"]>;

type SlotFill = NonNullable<SlotOverrides["fill"]>;

type ReviseSlot = (value: SlotFill, slot: LayerId) => SlotFill;

/** Rewrite the fills that overrides hold. Without a change, the same object comes back. */
function mapOverrides(overrides: Overrides, revise: ReviseSlot): Overrides {
  const next: Record<LayerId, SlotOverrides> = { ...overrides };
  let changed = false;

  for (const slot of Struct.keys(overrides)) {
    const value = overrides[slot];

    if (value?.fill === undefined) continue;
    const fill = revise(value.fill, slot);

    if (fill === value.fill) continue;
    next[slot] = { ...value, fill };
    changed = true;
  }

  return changed ? next : overrides;
}

/** The same for the overrides of a layer, if it has any. */
function withOverrides<Item extends Pick<Layer, "overrides">>(
  item: Item,
  revise: ReviseSlot,
): Item {
  if (item.overrides === undefined) return item;
  const overrides = mapOverrides(item.overrides, revise);

  return overrides === item.overrides ? item : { ...item, overrides };
}

/** The room with every linked shader color at the value it shows now. The links stay. */
function shownReplica(replica: Replica): Replica {
  const records = Object.values(replica.layers);

  const linked = records.filter(
    ({ fields }) =>
      hasShaderLinks(fields) ||
      Object.values(fields.overrides ?? {}).some(
        ({ fill }) => fill !== undefined && hasShaderLinks(fill),
      ),
  );

  if (linked.length === 0) return replica;
  const design = normalizeReplica(replica);

  const pages = new Map<PageId, ShownFills>(
    design.pages.map((page) => [page.id, shownFills(() => replica, design, page.layers)]),
  );

  const layers: Record<LayerId, LayerRecord> = { ...replica.layers };

  for (const stored of linked) {
    const shown = pages.get(stored.pageId);

    if (shown === undefined) continue;
    const record = shown.onLayer(stored);

    const fields = withOverrides(record.fields, (value, slot) => {
      const set = shown.inOverride(record.id, slot, { field: "fill", value });

      return set.field === "fill" ? set.value : value;
    });

    layers[record.id] = fields === record.fields ? record : { ...record, fields };
  }

  return { ...replica, layers };
}

function plainReplica(replica: Replica): Replica {
  const layers: Record<LayerId, LayerRecord> = { ...replica.layers };
  let changed = false;

  for (const record of Object.values(replica.layers)) {
    const plain = plainRecord(record);

    if (plain === record) continue;
    layers[record.id] = plain;
    changed = true;
  }

  return changed ? { ...replica, layers } : replica;
}

/** The room as an older app can read it. Without anything newer, the same object comes back. */
export function replicaForOlderApp(replica: Replica): Replica {
  return plainReplica(shownReplica(replica));
}

/** Where an operation writes a fill. A new layer or paint has no place yet. */
type FillTarget =
  | { readonly kind: "new" }
  | { readonly kind: "layer"; readonly id: LayerId }
  | { readonly kind: "paint"; readonly id: LayerId; readonly paint: FillId }
  | { readonly kind: "slot"; readonly id: LayerId; readonly slot: LayerId };

/** Rewrite the shaders that an operation carries. Without a change, the same object comes back. */
function mapShaders(
  op: PatchOp,
  revise: (fill: ShaderFill, target: FillTarget, place: FillPlace) => ShaderFill,
): PatchOp {
  const map = <Item extends Fills>(item: Item, target: FillTarget) =>
    mapShaderFills(item, (fill, place) => revise(fill, target, place));

  const inSlot =
    (id: LayerId): ReviseSlot =>
    (value, slot) =>
      map(value, { kind: "slot", id, slot });

  if (op.op === "layer.create") {
    const fields = withOverrides(map(op.fields, { kind: "new" }), inSlot(op.id));

    return fields === op.fields ? op : { ...op, fields };
  }

  if (op.op === "layer.set") {
    const { set, id } = op;

    if (set.field === "overrides") {
      const value = mapOverrides(set.value, inSlot(id));

      return value === set.value ? op : { ...op, set: { field: "overrides", value } };
    }

    if (set.field === "fillStack") {
      // Only the rows matter here, so any own fill does.
      const rows = map({ fill: "#000000", fillStack: set.value }, { kind: "layer", id });

      return rows.fillStack === set.value
        ? op
        : { ...op, set: { field: "fillStack", value: rows.fillStack } };
    }

    if (set.field !== "fill") return op;
    const { fill } = map({ fill: set.value }, { kind: "paint", id, paint: firstFill });

    return fill === set.value ? op : { ...op, set: { field: "fill", value: fill } };
  }

  if (op.op === "layer.fill.add") {
    const paint = map(op.paint, { kind: "paint", id: op.id, paint: op.fill });

    return paint === op.paint ? op : { ...op, paint };
  }

  if (op.op === "layer.fill.set") {
    if (op.write.field !== "fill") return op;
    const { fill } = map({ fill: op.write.value }, { kind: "paint", id: op.id, paint: op.fill });

    return fill === op.write.value ? op : { ...op, write: { field: "fill", value: fill } };
  }

  if (op.op === "layer.fill.restore") {
    if (op.copy === undefined) return op;
    const paint = map(op.copy.paint, { kind: "paint", id: op.id, paint: op.fill });

    return paint === op.copy.paint ? op : { ...op, copy: { ...op.copy, paint } };
  }

  if (op.op === "layer.fill.replace") {
    const rows = op.rows.map((row) => {
      const paint = map(row.paint, { kind: "paint", id: op.id, paint: row.id });

      return paint === row.paint ? row : { ...row, paint };
    });

    return rows.every((row, index) => row === op.rows[index]) ? op : { ...op, rows };
  }

  if (op.op !== "layer.override.set" || op.set.field !== "fill") return op;
  const value = inSlot(op.id)(op.set.value, op.slot);

  return value === op.set.value ? op : { ...op, set: { field: "fill", value } };
}

function mapOps(patch: SyncPatch, revise: (op: PatchOp) => PatchOp): SyncPatch {
  const ops = patch.ops.map(revise);

  return ops.every((op, index) => op === patch.ops[index]) ? patch : { ...patch, ops };
}

function hasItemStyles(styles: OtherStyles | undefined): boolean {
  return Object.keys(styles ?? {}).some((property) => itemStyleProperties.has(property));
}

function overridesItemStyles(overrides: Layer["overrides"]): boolean {
  return Object.values(overrides ?? {}).some(({ otherStyles }) =>
    hasItemStyles(otherStyles?.otherStyles),
  );
}

function setsItemStyles(op: PatchOp): boolean {
  if (op.op === "layer.create")
    return hasItemStyles(op.fields.otherStyles) || overridesItemStyles(op.fields.overrides);

  if (op.op === "layer.style.set" || op.op === "layer.style.off")
    return itemStyleProperties.has(op.property);

  if (op.op === "layer.override.set")
    return op.set.field === "otherStyles" && hasItemStyles(op.set.value.otherStyles);

  if (op.op !== "layer.set") return false;

  if (op.set.field === "otherStyles") return hasItemStyles(op.set.value);

  return op.set.field === "overrides" && overridesItemStyles(op.set.value);
}

/** Whether a patch names a placement style, which apps before {@link itemStylesVersion} refuse. */
export function namesItemStyles(patch: SyncPatch): boolean {
  return patch.ops.some(setsItemStyles);
}

const emptyLayerIds: ReadonlySet<LayerId> = new Set();

function hasSvgNumberBindings(bindings: Layer["numberBindings"], replica?: Replica): boolean {
  if (bindings === undefined) return false;

  for (const prop of Struct.keys(bindings)) {
    const id = bindings[prop];

    if (id === undefined || !svgGroupNumberProperties.has(prop)) continue;

    if (replica === undefined || replica.numberVariables[id]?.alive === true) return true;
  }

  return false;
}

function hasSvgTokenBindings(bindings: Layer["tokenBindings"], replica?: Replica): boolean {
  if (bindings === undefined) return false;

  for (const prop of Struct.keys(bindings)) {
    const id = bindings[prop];

    if (id === undefined || prop === "opacity" || !svgGroupTokenProperties.has(prop)) continue;

    if (replica === undefined || replica.themeTokens?.[id]?.alive === true) return true;
  }

  return false;
}

/** O(N) SVG group detection over alive records in a replica. */
function replicaSvgGroupIds(replica: Replica): ReadonlySet<LayerId> {
  const byParent = new Map<LayerId, LayerRecord[]>();
  const groups: LayerRecord[] = [];

  for (const record of Object.values(replica.layers)) {
    if (!record.alive || replica.pages[record.pageId]?.alive !== true) continue;

    if (record.fields.kind === "Frame" && record.fields.group === true) groups.push(record);

    if (record.parent !== null) {
      const parent = replica.layers[record.parent];

      if (parent?.alive === true && parent.pageId === record.pageId) {
        const siblings = byParent.get(record.parent);

        if (siblings === undefined) byParent.set(record.parent, [record]);
        else siblings.push(record);
      }
    }
  }

  if (groups.length === 0) return emptyLayerIds;
  const memo = new Map<LayerId, boolean>();
  const visiting = new Set<LayerId>();

  const check = (id: LayerId): boolean => {
    const cached = memo.get(id);

    if (cached !== undefined) return cached;

    if (visiting.has(id)) return false;
    visiting.add(id);
    const children = byParent.get(id);

    const ok =
      children !== undefined &&
      children.length > 0 &&
      children.every(
        (child) =>
          child.fields.kind === "Path" ||
          (child.fields.kind === "Frame" && child.fields.group === true && check(child.id)),
      );

    visiting.delete(id);
    memo.set(id, ok);

    return ok;
  };

  const result = new Set<LayerId>();

  for (const group of groups) {
    if (check(group.id)) result.add(group.id);
  }

  return result;
}

function hasGroupSurfaceStyles(
  fields: LayerRecord["fields"],
  fills?: LayerRecord["fills"],
  replica?: Replica,
): boolean {
  if (fields.group !== true) return false;

  if (
    fields.fillEnabled === true ||
    !Predicate.isString(fields.fill) ||
    fields.fillToken !== undefined ||
    fields.fillBlendMode !== undefined ||
    fields.fillStack !== undefined ||
    (fields.shadows !== undefined && fields.shadows.length > 0) ||
    fields.shadowType !== undefined ||
    !Predicate.isNumber(fields.radius) ||
    visibleStroke(fields.border) !== undefined ||
    visibleOutline(fields.outline) !== undefined ||
    hasSvgNumberBindings(fields.numberBindings, replica) ||
    hasSvgTokenBindings(fields.tokenBindings, replica)
  )
    return true;

  return fills !== undefined && (fills.above.length > 0 || fills.below.length > 0);
}

function hasGroupSlotOverrideStyles(override: SlotOverrides, replica?: Replica): boolean {
  return (
    override.fill !== undefined ||
    (override.border !== undefined &&
      (override.border === null || visibleStroke(override.border) !== undefined)) ||
    (override.outline !== undefined &&
      (override.outline === null || visibleOutline(override.outline) !== undefined)) ||
    (override.shadows !== undefined &&
      (override.shadows.shadows.length > 0 || override.shadows.shadowType !== undefined)) ||
    (override.radius !== undefined && !Predicate.isNumber(override.radius)) ||
    hasSvgNumberBindings(override.numberBindings, replica) ||
    hasSvgTokenBindings(override.tokenBindings, replica)
  );
}

/** Whether any alive SVG group or instance override of one in `replica` uses SVG group styles. */
export function hasSvgGroupStylesInReplica(replica: Replica): boolean {
  const svgGroups = replicaSvgGroupIds(replica);

  if (svgGroups.size === 0) return false;

  for (const record of Object.values(replica.layers)) {
    if (!record.alive || replica.pages[record.pageId]?.alive !== true) continue;

    if (svgGroups.has(record.id) && hasGroupSurfaceStyles(record.fields, record.fills, replica))
      return true;

    if (record.fields.overrides !== undefined) {
      for (const slot of Struct.keys(record.fields.overrides)) {
        const value = record.fields.overrides[slot];

        if (value === undefined || !hasGroupSlotOverrideStyles(value, replica)) continue;
        const target = slotRecord(replica, record.id, slot);

        if (target !== undefined && svgGroups.has(target.id)) return true;
      }
    }
  }

  return false;
}

const svgGroupPatchFields = new Set<string>([
  "fill",
  "fillEnabled",
  "fillToken",
  "fillBlendMode",
  "fillStack",
  "border",
  "outline",
  "shadows",
  "shadowType",
  "radius",
  "numberBindings",
  "tokenBindings",
]);

/** Whether a patch writes SVG group styles that apps before {@link svgPanelsVersion} would drop. */
export function namesSvgGroupStyles(
  patch: Pick<SyncPatch, "ops">,
  roomWithPatch: () => Replica | null,
): boolean {
  let cached: Replica | null | undefined;
  let cachedGroups: ReadonlySet<LayerId> | undefined;
  const room = () => (cached === undefined ? (cached = roomWithPatch()) : cached);

  const svgGroups = () => {
    if (cachedGroups !== undefined) return cachedGroups;
    const current = room();

    return (cachedGroups = current === null ? emptyLayerIds : replicaSvgGroupIds(current));
  };

  for (const op of patch.ops) {
    if (op.op === "layer.create") {
      const current = room();

      if (current === null) {
        if (hasGroupSurfaceStyles(op.fields)) return true;
        continue;
      }

      if (svgGroups().has(op.id) && hasGroupSurfaceStyles(op.fields, undefined, current))
        return true;

      if (op.fields.overrides !== undefined) {
        for (const slot of Struct.keys(op.fields.overrides)) {
          const value = op.fields.overrides[slot];

          if (value === undefined || !hasGroupSlotOverrideStyles(value, current)) continue;
          const target = slotRecord(current, op.id, slot);

          if (target !== undefined && svgGroups().has(target.id)) return true;
        }
      }

      continue;
    }

    if (
      op.op === "layer.fill.add" ||
      op.op === "layer.fill.set" ||
      op.op === "layer.fill.order" ||
      op.op === "layer.fill.remove" ||
      op.op === "layer.fill.restore" ||
      op.op === "layer.fill.replace" ||
      op.op === "layer.link"
    ) {
      const current = room();
      const rec = current?.layers[op.id];

      if (
        current !== null &&
        rec?.alive === true &&
        svgGroups().has(rec.id) &&
        hasGroupSurfaceStyles(rec.fields, rec.fills, current)
      )
        return true;
      continue;
    }

    if (op.op === "layer.set") {
      if (op.set.field === "overrides") {
        const current = room();

        if (current !== null) {
          for (const slot of Struct.keys(op.set.value)) {
            const value = op.set.value[slot];

            if (value === undefined || !hasGroupSlotOverrideStyles(value, current)) continue;
            const target = slotRecord(current, op.id, slot);

            if (target !== undefined && svgGroups().has(target.id)) return true;
          }
        }

        continue;
      }

      if (!svgGroupPatchFields.has(op.set.field)) continue;
      const current = room();
      const rec = current?.layers[op.id];

      if (
        current !== null &&
        rec?.alive === true &&
        svgGroups().has(rec.id) &&
        hasGroupSurfaceStyles(rec.fields, rec.fills, current)
      )
        return true;
      continue;
    }

    if (op.op === "layer.override.set") {
      const current = room();

      if (current === null) continue;
      const target = slotRecord(current, op.id, op.slot);

      if (target === undefined || !svgGroups().has(target.id)) continue;
      const override = current.layers[op.id]?.fields.overrides?.[op.slot];

      if (override !== undefined && hasGroupSlotOverrideStyles(override, current)) return true;
    }
  }

  return false;
}

/**
 * Whether a side with this version can read every shader, style, content slot, color token
 * link and SVG group style in the patch.
 *
 * @param roomWithPatch - The room once it has the patch.
 */
export function canReadPatch(
  version: RoomVersion,
  patch: SyncPatch,
  roomWithPatch: () => Replica | null,
): boolean {
  return (
    (version >= svgPanelsVersion || !namesSvgGroupStyles(patch, roomWithPatch)) &&
    (version >= colorLinkVersion || !namesNewColorLinks(patch, roomWithPatch)) &&
    (version >= CONTENT_SLOTS_ROOM_VERSION || !namesContentSlots(patch)) &&
    (version >= itemStylesVersion || !namesItemStyles(patch)) &&
    (version >= shaderLinkVersion ||
      patch.ops.every((op) => mapShaders(op, (fill) => plainShader(fill)) === op))
  );
}

/** The operations that give each fill of a layer the value it has in `next`. */
function recolors(before: LayerRecord, next: LayerRecord): readonly PatchOp[] {
  const { id } = next;

  const own = everyFill(next).flatMap(({ id: fill, paint }): readonly PatchOp[] => {
    const value = paint.fill;

    if (Equal.equals(paintOf(before, fill)?.fill, value)) return [];

    return fill === firstFill
      ? [{ op: "layer.set", id, set: { field: "fill", value } }]
      : [{ op: "layer.fill.set", id, fill, write: { field: "fill", value } }];
  });

  const { overrides = {} } = next.fields;

  const inSlots = Struct.keys(overrides).flatMap((slot): readonly PatchOp[] => {
    const value = overrides[slot]?.fill;

    return value === undefined || Equal.equals(before.fields.overrides?.[slot]?.fill, value)
      ? []
      : [{ op: "layer.override.set", id, slot, set: { field: "fill", value } }];
  });

  return [...own, ...inSlots];
}

/** The room right before and right after a patch. */
export type RoomChange = { readonly before: Replica; readonly after: Replica };

/**
 * The patch as an older app can read it. That app does not know that a shader follows a token, so
 * the patch also carries the colors that a token or theme change gave to linked shaders.
 */
export function patchForOlderApp(patch: SyncPatch, { before, after }: RoomChange): SyncPatch {
  const readable = mapOps(patch, (op) => mapShaders(op, (fill) => plainShader(fill)));
  const target = replicaForOlderApp(after);

  if (target === after) return readable;
  const reached = applyPatch(replicaForOlderApp(before), readable);

  const ops = Object.values(target.layers).flatMap((record) => {
    const prev = reached.layers[record.id];

    return prev === undefined || record === after.layers[record.id] ? [] : recolors(prev, record);
  });

  return ops.length === 0 ? readable : { ...readable, ops: [...readable.ops, ...ops] };
}

/** Give a shader from an older app back what that app could not see and therefore did not change. */
function restoredShader(sent: ShaderFill, original: Fill | undefined): ShaderFill {
  if (original === undefined || !isShaderFill(original) || original.kind !== sent.kind) return sent;
  const seen = plainShader(original);

  const params = Object.fromEntries(
    Object.entries(sent.params).map(([key, value]) => [
      key,
      value === seen.params[key] ? (original.params[key] ?? value) : value,
    ]),
  );

  const speed = sent.speed === seen.speed ? original.speed : sent.speed;

  return carryShaderLinks(original, { ...sent, params, speed });
}

/** The layer that an override of this instance belongs to. */
function slotRecord(room: Replica, instance: LayerId, slot: LayerId): LayerRecord | undefined {
  const inside = Object.values(room.layers).find((record) => {
    if (!record.alive || record.fields.sourceNodeId !== slot) return false;
    let above = record.parent;

    for (const seen = new Set<LayerId>(); above !== null && !seen.has(above);) {
      if (above === instance) return true;
      seen.add(above);
      above = room.layers[above]?.parent ?? null;
    }

    return false;
  });

  // The instance's own override is stored under the ID of its main component.
  return inside ?? room.layers[instance];
}

function originalFill(
  room: Replica,
  sent: ShaderFill,
  target: FillTarget,
  place: FillPlace,
): Fill | undefined {
  if (target.kind === "new") return undefined;
  const record = room.layers[target.id];

  if (record === undefined) return undefined;

  if (target.kind === "paint") {
    const known =
      target.paint === firstFill
        ? firstFillFields(record).fill
        : paintOf(record, target.paint)?.fill;

    // A replaced list and a copied paint use new names for paints that the app was shown.
    return (
      known ??
      everyFill(record).find(
        ({ paint }) => isShaderFill(paint.fill) && Equal.equals(plainShader(paint.fill), sent),
      )?.paint.fill
    );
  }

  if (target.kind === "layer") return fillAt(record.fields, place);

  const stored =
    record.fields.overrides?.[target.slot]?.fill ??
    slotRecord(room, target.id, target.slot)?.fields;

  return stored === undefined ? undefined : fillAt(stored, place);
}

/**
 * A patch from an older app with the token links and values that the app was not shown, wherever it
 * left the shown ones alone.
 */
export function patchFromOlderApp(patch: SyncPatch, room: Replica): SyncPatch {
  const shown = shownReplica(room);

  return mapOps(patch, (op) =>
    mapShaders(op, (fill, target, place) =>
      restoredShader(fill, originalFill(shown, fill, target, place)),
    ),
  );
}
