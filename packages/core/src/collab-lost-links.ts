import { Struct } from "effect";
import { everyFill, firstFill, primaryFill } from "./collab-fills.ts";
import type {
  FillRow,
  LayerFieldsRecord,
  LayerRecord,
  PatchOp,
  RemovedFill,
  Replica,
} from "./collab-schema.ts";
import {
  releaseColorLinks,
  releaseOverrideColorLinks,
  releasePaintColorLinks,
  type LinkRelease,
} from "./color-links.ts";
import {
  layerModes,
  type ColorTokenId,
  type LayerId,
  type SlotOverrides,
  type ThemeModeId,
} from "./model.ts";
import type { DesignFile } from "./pages.ts";

/**
 * Links to color tokens that a room deleted.
 *
 * The color that a room stores beside a link is never read while the link exists, because a token
 * or theme change does not write it. So whoever ends a link writes the color that it showed. When
 * a token is deleted, the room does that itself for every link that is left, right at the place in
 * the history where the token goes. A room therefore never keeps a link to a deleted token.
 */

type Paint = { readonly paint: RemovedFill["paint"] };

function releaseEntry<Entry extends Paint>(entry: Entry, release: LinkRelease): Entry {
  const { paint } = entry;
  const next = releasePaintColorLinks(paint, release);

  return next === paint
    ? entry
    : { ...entry, paint: { ...Struct.omit(paint, ["fillToken"]), ...next } };
}

function mapSame<Item>(items: readonly Item[], revise: (item: Item) => Item): readonly Item[] {
  const next = items.map(revise);

  return next.some((item, index) => item !== items[index]) ? next : items;
}

function releaseOverrides(
  overrides: NonNullable<LayerFieldsRecord["overrides"]>,
  inSlot: (slot: LayerId) => LinkRelease,
): NonNullable<LayerFieldsRecord["overrides"]> {
  const next: Record<LayerId, SlotOverrides> = { ...overrides };
  let changed = false;

  for (const slot of Struct.keys(overrides)) {
    const override = overrides[slot];

    if (override === undefined) continue;
    const released = releaseOverrideColorLinks(override, inSlot(slot));

    if (released === override) continue;
    next[slot] = released;
    changed = true;
  }

  return changed ? next : overrides;
}

/**
 * End links on a stored layer, in its overrides and on the fills that it lost.
 *
 * @returns The same record when no link of it ends.
 */
export function releaseRecord(
  record: LayerRecord,
  release: LinkRelease,
  inSlot: (slot: LayerId) => LinkRelease,
  allowGroup = false,
): LayerRecord {
  const own = releaseColorLinks(record.fields, release, allowGroup);

  const linked: LayerFieldsRecord =
    own === record.fields
      ? record.fields
      : { ...Struct.omit(record.fields, ["fillToken"]), ...own };

  const overrides =
    linked.overrides === undefined ? undefined : releaseOverrides(linked.overrides, inSlot);

  const fields =
    overrides === undefined || overrides === linked.overrides ? linked : { ...linked, overrides };

  const { fills } = record;
  const removed = fills && mapSame(fills.removed, (entry) => releaseEntry(entry, release));

  if (fills !== undefined && removed !== undefined && removed !== fills.removed)
    return { ...record, fields, fills: { ...fills, removed } };

  return fields === record.fields ? record : { ...record, fields };
}

/** The fields that hold a color and its link in one value. Fills have registers of their own. */
export const linkedValueFields = [
  "border",
  "outline",
  "textStroke",
  "shadows",
  "typography",
  "runs",
] as const satisfies readonly (keyof LayerFieldsRecord)[];

/** Every fill of a layer. Most layers have only their own, which needs no list of names. */
function paintsOf(record: LayerRecord): readonly Pick<FillRow, "id" | "paint">[] {
  return record.fills === undefined && record.fields.fillStack === undefined
    ? [{ id: firstFill, paint: record.fields }]
    : everyFill(record);
}

/** The operations that end the same fill links as {@link releaseRecord} did. */
export function releasedFillOps(before: LayerRecord, after: LayerRecord): readonly PatchOp[] {
  const { id } = after;
  const ownIsFirst = after.fills === undefined || primaryFill(after) === firstFill;
  const prevPaints = paintsOf(before);
  const ops: PatchOp[] = [];

  for (const { id: fill, paint } of paintsOf(after)) {
    const prev = prevPaints.find((entry) => entry.id === fill)?.paint;

    if (prev === undefined) continue;
    const ended = prev.fillToken !== undefined && paint.fillToken === undefined;

    if (!ended && prev.fill === paint.fill) continue;

    // An undo needs the color together with the link, also when the stored one was right already.
    if (fill === firstFill && ownIsFirst) {
      ops.push({ op: "layer.set", id, set: { field: "fill", value: paint.fill } });

      if (ended) ops.push({ op: "layer.unset", id, field: "fillToken" });
      continue;
    }

    ops.push({ op: "layer.fill.set", id, fill, write: { field: "fill", value: paint.fill } });

    if (ended)
      ops.push({ op: "layer.fill.set", id, fill, write: { field: "fillToken", value: null } });
  }

  return ops;
}

/** Tells the theme mode that each layer and each part of an instance is shown in. */
export type ShownModes = {
  readonly onLayer: (record: LayerRecord) => ThemeModeId | null;
  readonly inSlot: (instance: LayerRecord, slot: LayerId) => ThemeModeId | null;
};

/** Without theme modes there is nothing to look up. */
export const noModes: ShownModes = { onLayer: () => null, inSlot: () => null };

const slotKey = (instance: LayerId, slot: LayerId) => instance + "\n" + slot;

/** The mode a stored layer inherits, for one that the document does not show. */
function storedMode(
  replica: Replica,
  record: LayerRecord,
  available: ReadonlySet<ThemeModeId>,
): ThemeModeId | null {
  const seen = new Set<LayerId>();
  let cursor: LayerRecord | undefined = record;

  while (cursor !== undefined && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    const { themeMode } = cursor.fields;

    if (themeMode === null || (themeMode !== undefined && available.has(themeMode)))
      return themeMode;
    cursor = cursor.parent === null ? undefined : replica.layers[cursor.parent];
  }

  const { themeMode } = replica;

  return themeMode !== undefined && available.has(themeMode) ? themeMode : null;
}

/** Read the modes from the document that a room shows. */
export function shownModes(replica: Replica, design: DesignFile): ShownModes {
  const available = new Set((design.themeModes ?? []).map(({ id }) => id));
  const modes = new Map<LayerId, ThemeModeId | null>();
  const slots = new Map<string, ThemeModeId | null>();

  for (const { layers } of design.pages) {
    const instances = new Map<LayerId, LayerId>();

    for (const [id, mode] of layerModes(layers, design.themeMode, available)) modes.set(id, mode);

    for (const layer of layers) {
      const outer = layer.parent === null ? undefined : instances.get(layer.parent);
      const instance = outer ?? (layer.instanceOf === undefined ? undefined : layer.id);

      if (instance === undefined) continue;
      instances.set(layer.id, instance);

      if (layer.sourceNodeId !== undefined)
        slots.set(slotKey(instance, layer.sourceNodeId), modes.get(layer.id) ?? null);
    }
  }

  const onLayer = (record: LayerRecord) => {
    const shown = modes.get(record.id);

    return shown === undefined ? storedMode(replica, record, available) : shown;
  };

  return {
    onLayer,
    // The instance itself is stored under the ID of its main component.
    inSlot: (instance, slot) => {
      const shown = slots.get(slotKey(instance.id, slot));

      return shown === undefined ? onLayer(instance) : shown;
    },
  };
}

type Memo = { readonly colors: string; readonly released: LayerRecord };

const released = new WeakMap<LayerRecord, Memo>();

/**
 * {@link releaseRecord}, with the same result for the same colors. A room applies a deletion again
 * for every copy it keeps, and unchanged layers are recognized by their record.
 */
export function releaseRecordOnce(
  record: LayerRecord,
  modes: ShownModes,
  releaseIn: (mode: ThemeModeId | null) => LinkRelease & { readonly colors: string },
  allowGroup = false,
): LayerRecord {
  const own = releaseIn(modes.onLayer(record));

  const slots = Struct.keys(record.fields.overrides ?? {}).map(
    (slot) => [slot, releaseIn(modes.inSlot(record, slot))] as const,
  );

  const colors =
    (allowGroup ? "1\n" : "0\n") +
    [own, ...slots.map(([, release]) => release)].map((release) => release.colors).join("\n");

  const known = released.get(record);

  if (known?.colors === colors) return known.released;
  const inSlots = new Map(slots);
  const next = releaseRecord(record, own, (slot) => inSlots.get(slot) ?? own, allowGroup);
  released.set(record, { colors, released: next });

  return next;
}

type Links = { readonly tokens: ReadonlySet<ColorTokenId>; readonly unreadable: boolean };

const linksOf = new WeakMap<LayerRecord, Links>();

const svgLinksOf = new WeakMap<LayerRecord, Links>();

/** Whether a stored layer has a link that ends. A deletion asks this about every layer. */
export function hasEndedLink(
  record: LayerRecord,
  ends: (token: ColorTokenId) => boolean,
  allowGroup = false,
): boolean {
  const cache = allowGroup ? svgLinksOf : linksOf;
  let links = cache.get(record);

  if (links === undefined) {
    const tokens = new Set<ColorTokenId>();

    const release: LinkRelease = {
      ends: (token) => {
        tokens.add(token);

        return false;
      },
      lastColor: () => undefined,
    };

    const unreadable = releaseRecord(record, release, () => release, allowGroup) !== record;
    links = { tokens, unreadable };
    cache.set(record, links);
  }

  if (links.unreadable) return true;

  for (const token of links.tokens) if (ends(token)) return true;

  return false;
}
