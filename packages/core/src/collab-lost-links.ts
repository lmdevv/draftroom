import { Struct } from "effect";
import { applyFillOp, everyFill, firstFill, paintOf, primaryFill } from "./collab-fills.ts";
import {
  linkedValues,
  type EndedLink,
  type FillId,
  type FillRow,
  type FillWrite,
  type LayerFieldsRecord,
  type LayerRecord,
  type LinkedValue,
  type PageRecord,
  type PatchOp,
  type RemovedFill,
  type Replica,
} from "./collab-schema.ts";
import {
  releaseColorLinks,
  releaseOverrideColorLinks,
  releasePageColorLink,
  releasePaintColorLinks,
  sameTokenColor,
  type LinkRelease,
} from "./color-links.ts";
import {
  colorPlaces,
  lostPlaces,
  returnLinks,
  withoutRelinked,
  type LinkedPlace,
  type LinkedValues,
} from "./color-places.ts";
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
 *
 * It remembers next to the layer which links those were. An undo of the deletion only says so, and
 * the room gives every link back whose color is still there. Everything else stays as people left
 * it since.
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
): LayerRecord {
  const linked: LayerFieldsRecord = releaseColorLinks(record.fields, release);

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

/** The operations that give the fills of a layer the colors and links that they have in `after`. */
export function relinkedFillOps(before: LayerRecord, after: LayerRecord): readonly PatchOp[] {
  const { id } = after;
  const ownIsFirst = after.fills === undefined || primaryFill(after) === firstFill;
  const prevPaints = paintsOf(before);
  const ops: PatchOp[] = [];

  for (const { id: fill, paint } of paintsOf(after)) {
    const prev = prevPaints.find((entry) => entry.id === fill)?.paint;

    if (prev === undefined) continue;
    const relinked = prev.fillToken !== paint.fillToken;

    if (!relinked && prev.fill === paint.fill) continue;
    const { fillToken = null } = paint;

    // An undo needs the color together with the link, also when the stored one was right already.
    if (fill === firstFill && ownIsFirst) {
      ops.push({ op: "layer.set", id, set: { field: "fill", value: paint.fill } });

      if (relinked)
        ops.push(
          fillToken === null
            ? { op: "layer.unset", id, field: "fillToken" }
            : { op: "layer.set", id, set: { field: "fillToken", value: fillToken } },
        );
      continue;
    }

    ops.push({ op: "layer.fill.set", id, fill, write: { field: "fill", value: paint.fill } });

    if (relinked)
      ops.push({ op: "layer.fill.set", id, fill, write: { field: "fillToken", value: fillToken } });
  }

  return ops;
}

/** Finds the stored layer that an override of an instance belongs to. */
export function slotRecords(
  layers: Replica["layers"],
): (instance: LayerId, slot: LayerId) => LayerRecord | undefined {
  let bySource: Map<LayerId, LayerRecord[]> | undefined;

  return (instance, slot) => {
    if (bySource === undefined) {
      bySource = new Map();

      for (const record of Object.values(layers)) {
        const { sourceNodeId } = record.fields;

        if (!record.alive || sourceNodeId === undefined) continue;
        const known = bySource.get(sourceNodeId);

        if (known === undefined) bySource.set(sourceNodeId, [record]);
        else known.push(record);
      }
    }

    const inside = bySource.get(slot)?.find((record) => {
      let above = record.parent;

      for (const seen = new Set<LayerId>(); above !== null && !seen.has(above);) {
        if (above === instance) return true;
        seen.add(above);
        above = layers[above]?.parent ?? null;
      }

      return false;
    });

    // The instance's own override is stored under the ID of its main component.
    return inside ?? layers[instance];
  };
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

/**
 * A layer and the frames around it, up to one that is known.
 *
 * @returns Undefined when one of them is not shown where it is stored.
 */
function placedPath(
  { layers, pages }: Replica,
  record: LayerRecord,
  isKnown: (id: LayerId) => boolean,
): readonly LayerRecord[] | undefined {
  const path = new Set<LayerRecord>();
  let next: LayerRecord | undefined = record;

  while (!isKnown(next.id)) {
    if (!next.alive || pages[next.pageId]?.alive !== true || path.has(next)) return undefined;
    path.add(next);

    if (next.parent === null) break;
    next = layers[next.parent];

    if (next?.fields.kind !== "Frame") return undefined;
  }

  return [...path];
}

/**
 * Read the modes of these layers from the room itself, which is much faster than from the document
 * that it shows.
 *
 * @returns Undefined when only the document can tell, because the file has instances, or because a
 *   layer is not shown where it is stored.
 */
export function storedModes(
  replica: Replica,
  records: readonly LayerRecord[],
  available: ReadonlySet<ThemeModeId>,
): ShownModes | undefined {
  for (const { alive, fields } of Object.values(replica.layers))
    if (alive && fields.instanceOf !== undefined) return undefined;

  const whole = replica.themeMode;
  const outside = whole !== undefined && available.has(whole) ? whole : null;
  const modes = new Map<LayerId, ThemeModeId | null>();

  for (const record of records) {
    const path = placedPath(replica, record, (id) => modes.has(id));

    if (path === undefined) return undefined;

    for (const { id, parent, fields } of path.toReversed()) {
      const { themeMode } = fields;
      const inherits = themeMode === undefined || (themeMode !== null && !available.has(themeMode));
      const around = parent === null ? outside : (modes.get(parent) ?? null);
      modes.set(id, inherits ? around : themeMode);
    }
  }

  const onLayer = (record: LayerRecord) => modes.get(record.id) ?? null;

  return { onLayer, inSlot: onLayer };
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
): LayerRecord {
  const own = releaseIn(modes.onLayer(record));
  const { overrides } = record.fields;
  const known = released.get(record);

  if (overrides === undefined) {
    if (known?.colors === own.colors) return known.released;

    return releaseAndRemember(record, own.colors, own, () => own);
  }

  const slots = Struct.keys(overrides).map(
    (slot) => [slot, releaseIn(modes.inSlot(record, slot))] as const,
  );

  const colors = [own, ...slots.map(([, release]) => release)]
    .map((release) => release.colors)
    .join("\n");

  if (known?.colors === colors) return known.released;
  const inSlots = new Map(slots);

  return releaseAndRemember(record, colors, own, (slot) => inSlots.get(slot) ?? own);
}

/**
 * A link can arrive after its token went, in an edit from someone who had not seen that. Where the
 * deletion left a color, the link leaves the same one, also when another theme mode is shown by now.
 */
function leavingTheSame(
  { ended }: LayerRecord,
  slot: LayerId | undefined,
  release: LinkRelease,
): LinkRelease {
  if (ended === undefined) return release;

  return {
    ...release,
    lastColor: (token, isShader) =>
      ended.find((link) => link.slot === slot && link.token === token)?.color ??
      release.lastColor(token, isShader),
  };
}

function releaseAndRemember(
  record: LayerRecord,
  colors: string,
  own: LinkRelease,
  inSlot: (slot: LayerId) => LinkRelease,
): LayerRecord {
  const next = releaseRecord(record, leavingTheSame(record, undefined, own), (slot) =>
    leavingTheSame(record, slot, inSlot(slot)),
  );

  const result = rememberLinks(next, endedLinks(record, next, own.ends));
  released.set(record, { colors, released: result });

  return result;
}

/** An override in the shape that a layer stores the same values in. */
export function overrideValues(override: SlotOverrides): LinkedValues {
  const { fill, border, outline, textStroke, shadows, typography, runs } = override;

  return {
    ...fill,
    ...(border != null && { border }),
    ...(outline != null && { outline }),
    ...(textStroke != null && { textStroke }),
    ...(shadows !== undefined && { shadows: shadows.shadows }),
    ...(typography?.typography !== undefined && { typography: typography.typography }),
    ...(runs !== undefined && { runs }),
  };
}

function withOverrideValue(
  override: SlotOverrides,
  at: LinkedValue,
  values: LinkedValues,
): SlotOverrides {
  switch (at) {
    case "fill": {
      const { fill, fillToken, fillStack } = values;

      return override.fill === undefined || fill === undefined
        ? override
        : {
            ...override,
            fill: {
              ...override.fill,
              fill,
              ...(fillToken !== undefined && { fillToken }),
              ...(fillStack !== undefined && { fillStack }),
            },
          };
    }

    case "shadows":
      return override.shadows === undefined || values.shadows === undefined
        ? override
        : { ...override, shadows: { ...override.shadows, shadows: values.shadows } };
    case "typography":
      return override.typography === undefined || values.typography === undefined
        ? override
        : { ...override, typography: { ...override.typography, typography: values.typography } };
    case "border":
      return values.border === undefined ? override : { ...override, border: values.border };
    case "outline":
      return values.outline === undefined ? override : { ...override, outline: values.outline };
    case "textStroke":
      return values.textStroke === undefined
        ? override
        : { ...override, textStroke: values.textStroke };
    case "runs":
      return values.runs === undefined ? override : { ...override, runs: values.runs };
  }

  return at satisfies never;
}

type Ends = LinkRelease["ends"];

/** What one value of a layer lost between two versions. */
export function endedIn(
  before: LinkedValues,
  after: LinkedValues,
  place: LinkedPlace,
  ends: Ends,
): readonly EndedLink[] {
  return lostPlaces(place, colorPlaces(before, place.at), colorPlaces(after, place.at), ends);
}

const fillFields = ["fill", "fillToken", "fillStack"] as const;

/**
 * An override that the room dropped, with what its part of the instance shows by now. Undefined
 * when a color of that part changed since, so that its link did not come back either.
 */
export function returnedOverride(
  former: SlotOverrides,
  part: LayerRecord,
): SlotOverrides | undefined {
  const now = part.fields;

  if (former.text !== undefined && former.text !== now.text) return undefined;
  const values = overrideValues(former);

  return linkedValues.reduce<SlotOverrides | undefined>((result, at) => {
    const places = colorPlaces(values, at);

    if (result === undefined || !places.some(({ token }) => token !== undefined)) return result;
    const shown = new Set(colorPlaces(now, at).map(({ token }) => token));
    const linked = places.flatMap(({ token }) => token ?? []);

    return linked.every((token) => shown.has(token))
      ? withOverrideValue(result, at, now)
      : undefined;
  }, former);
}

/** Every link that a layer lost when its tokens went, in its own values and its overrides. */
function endedLinks(before: LayerRecord, after: LayerRecord, ends: Ends): readonly EndedLink[] {
  const links: EndedLink[] = [];

  if (
    fillFields.some((field) => before.fields[field] !== after.fields[field]) ||
    before.fills !== after.fills
  ) {
    const paints = new Map(paintsOf(after).map(({ id, paint }) => [id, paint]));

    for (const { id: fill, paint } of paintsOf(before)) {
      const left = paints.get(fill);

      if (left !== undefined) links.push(...endedIn(paint, left, { at: "fill", fill }, ends));
    }
  }

  for (const at of linkedValueFields)
    if (before.fields[at] !== after.fields[at])
      links.push(...endedIn(before.fields, after.fields, { at }, ends));

  if (before.fields.overrides === after.fields.overrides) return links;

  for (const slot of Struct.keys(before.fields.overrides ?? {})) {
    const former = before.fields.overrides?.[slot];
    const left = after.fields.overrides?.[slot];

    if (former === undefined || left === undefined || former === left) continue;
    const [was, is] = [overrideValues(former), overrideValues(left)];

    for (const at of linkedValues) links.push(...endedIn(was, is, { at, slot }, ends));
  }

  return links;
}

const sameValue = (a: LinkedPlace, b: LinkedPlace) =>
  a.at === b.at && a.fill === b.fill && a.slot === b.slot;

const samePlace = (a: EndedLink, b: EndedLink) => a.token === b.token && sameValue(a, b);

/** Note which links a layer lost. A value that lost the same link before was replaced since. */
export function rememberLinks(record: LayerRecord, links: readonly EndedLink[]): LayerRecord {
  if (links.length === 0) return record;
  const { ended = [] } = record;
  const kept = ended.filter((known) => !links.some((link) => samePlace(known, link)));

  return { ...record, ended: [...kept, ...links] };
}

function returnFillLinks(
  record: LayerRecord,
  fill: FillId,
  links: readonly EndedLink[],
): LayerRecord {
  // Without names there is only the layer's own fill, and it needs none now either.
  const unnamed = fill === firstFill && record.fills === undefined;
  const { fill: own, fillToken } = record.fields;
  const ownPaint = fillToken === undefined ? { fill: own } : { fill: own, fillToken };
  const paint = unnamed ? ownPaint : paintOf(record, fill);

  if (paint === undefined) return record;
  const next = returnLinks(paint, "fill", links);

  if (next === paint || next.fill === undefined) return record;

  if (unnamed) return { ...record, fields: { ...record.fields, ...next, fill: next.fill } };

  const write: FillWrite =
    next.fillToken === paint.fillToken
      ? { field: "fill", value: next.fill }
      : { field: "fillToken", value: next.fillToken ?? null };

  return applyFillOp(record, { op: "layer.fill.set", id: record.id, fill, write });
}

/** Give one value of a layer its links back, wherever the color is still the one they left. */
function returnValueLinks(
  record: LayerRecord,
  { at, fill, slot }: LinkedPlace,
  links: readonly EndedLink[],
): LayerRecord {
  const { fields } = record;

  if (slot !== undefined) {
    const override = fields.overrides?.[slot];

    if (override === undefined) return record;
    const values = overrideValues(override);
    const next = returnLinks(values, at, links);

    if (next === values) return record;
    const overrides = { ...fields.overrides, [slot]: withOverrideValue(override, at, next) };

    return { ...record, fields: { ...fields, overrides } };
  }

  if (fill !== undefined) return returnFillLinks(record, fill, links);
  const next = returnLinks(fields, at, links);

  return next === fields ? record : { ...record, fields: { ...fields, ...next } };
}

/** The record without what it remembers about these tokens. */
export function forgetLinks(record: LayerRecord, tokens: ReadonlySet<ColorTokenId>): LayerRecord {
  const { ended = [], kept = [], ...rest } = record;
  const links = ended.filter(({ token }) => !tokens.has(token));
  const overrides = kept.filter((entry) => !entry.tokens.some((token) => tokens.has(token)));

  if (links.length === ended.length && overrides.length === kept.length) return record;

  return {
    ...rest,
    ...(links.length > 0 && { ended: links }),
    ...(overrides.length > 0 && { kept: overrides }),
  };
}

/** Give a layer the links to these tokens back that ended when the tokens went. */
export function returnRecordLinks(
  record: LayerRecord,
  tokens: ReadonlySet<ColorTokenId>,
): LayerRecord {
  const { ended = [] } = record;

  const links = ended.flatMap((link, index) =>
    tokens.has(link.token)
      ? [
          withoutRelinked(
            link,
            ended.slice(index + 1).filter((other) => sameValue(other, link)),
          ),
        ]
      : [],
  );

  const [first, ...others] = links;

  if (first === undefined) return record;

  if (others.length === 0) return returnValueLinks(record, first, links);

  return links
    .filter((link, index) => links.findIndex((other) => sameValue(other, link)) === index)
    .reduce(
      (result, place) =>
        returnValueLinks(
          result,
          place,
          links.filter((link) => sameValue(link, place)),
        ),
      record,
    );
}

/** End the link of a page background and note it. */
export function releasePage(page: PageRecord, release: LinkRelease): PageRecord {
  const token = page.fill?.colorToken;
  const next = releasePageColorLink(page, release);

  if (next === page || token === undefined || next.fill === undefined) return next;
  const others = (page.ended ?? []).filter((link) => link.token !== token);

  return { ...next, ended: [...others, { token, color: next.fill.color }] };
}

/** The page without what it remembers about these tokens. */
export function forgetPageLinks(page: PageRecord, tokens: ReadonlySet<ColorTokenId>): PageRecord {
  const { ended = [], ...rest } = page;
  const links = ended.filter(({ token }) => !tokens.has(token));

  if (links.length === ended.length) return page;

  return links.length === 0 ? rest : { ...rest, ended: links };
}

/** Give a page background its link back if it still has the color of the token. */
export function returnPageLinks(page: PageRecord, tokens: ReadonlySet<ColorTokenId>): PageRecord {
  const { fill } = page;

  if (fill === undefined || fill.colorToken !== undefined) return page;

  // An earlier one was replaced by the last one.
  const link = page.ended?.at(-1);

  return link !== undefined && tokens.has(link.token) && sameTokenColor(link.color, fill.color)
    ? { ...page, fill: { ...fill, colorToken: link.token } }
    : page;
}

type Links = { readonly tokens: ReadonlySet<ColorTokenId>; readonly unreadable: boolean };

const linksOf = new WeakMap<LayerRecord, Links>();

/** Whether a stored layer has a link that ends. A deletion asks this about every layer. */
export function hasEndedLink(record: LayerRecord, ends: (token: ColorTokenId) => boolean): boolean {
  let links = linksOf.get(record);

  if (links === undefined) {
    const tokens = new Set<ColorTokenId>();

    const release: LinkRelease = {
      ends: (token) => {
        tokens.add(token);

        return false;
      },
      lastColor: () => undefined,
    };

    const unreadable = releaseRecord(record, release, () => release) !== record;
    links = { tokens, unreadable };
    linksOf.set(record, links);
  }

  if (links.unreadable) return true;

  for (const token of links.tokens) if (ends(token)) return true;

  return false;
}
