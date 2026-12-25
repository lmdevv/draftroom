import { Array as Arr, Predicate, Schema, Struct } from "effect";
import { aliasRoots, type Token } from "./aliases.ts";
import { propagateComponents, validComponents } from "./components.ts";
import {
  canSize,
  layerModes,
  numberProperties,
  numberValue,
  ordinaryLayer,
  tokenValue,
  validFillToken,
  validNumberBinding,
  validTypographyToken,
  type Breakpoint,
  type BreakpointId,
  type ColorToken,
  type ColorTokenId,
  type ComponentId,
  type ComponentProp,
  type ComponentPropId,
  type Layer,
  type LayerId,
  type NumberProperty,
  type NumberVariable,
  type NumberVariableId,
  type ThemeMode,
  type ThemeModeId,
  type TypographyToken,
  type TypographyTokenId,
  type VariantId,
} from "./model.ts";
import {
  compareOrderKeys,
  initialOrderKeys,
  orderKeysBetween,
  type OrderKey,
} from "./order-key.ts";
import { PageId, pageList, type DesignFile, type DividerId } from "./pages.ts";
import { validTextRuns } from "./rich-text.ts";
import {
  LayerFieldSet,
  NumberVariableRecord,
  optionalLayerFields,
  ServerSeq,
  TypographyTokenRecord,
  type ColorTokenRecord,
  type DividerRecord,
  type LayerFieldsRecord,
  type LayerRecord,
  type OpId,
  type OptionalLayerField,
  type PageRecord,
  type PatchOp,
  type Replica,
  type SyncPatch,
  type ThemeModeRecord,
} from "./collab-schema.ts";

function isJsonArray(value: Schema.Json): value is Schema.JsonArray {
  return Array.isArray(value);
}

function canonicalValue(value: Schema.Json): string {
  if (value === null || Predicate.isBoolean(value) || Predicate.isString(value))
    return JSON.stringify(value);

  if (Predicate.isNumber(value)) return Object.is(value, -0) ? "0" : JSON.stringify(value);

  if (isJsonArray(value)) return "[" + value.map(canonicalValue).join(",") + "]";

  const keys = Object.keys(value).toSorted();
  const entries: string[] = [];

  for (const key of keys) {
    const item = value[key];

    if (item !== undefined) entries.push(JSON.stringify(key) + ":" + canonicalValue(item));
  }

  return "{" + entries.join(",") + "}";
}

const encodeDesignJson = Schema.encodeSync(Schema.fromJsonString(Schema.Any));

/** Deterministic canonical JSON string of a `DesignFile` for byte-equivalent convergence checks. */
export function canonicalDesignJson(design: DesignFile): string {
  const parsed: Schema.Json = Schema.decodeSync(Schema.fromJsonString(Schema.Json))(
    encodeDesignJson(design),
  );

  return canonicalValue(parsed);
}

const equalLayerFieldSet = Schema.toEquivalence(LayerFieldSet);

const equalColorValue = Schema.toEquivalence(
  Schema.Struct({
    value: Schema.String,
    overrides: Schema.optionalKey(
      Schema.Array(Schema.Struct({ modeId: Schema.String, value: Schema.String })),
    ),
  }),
);

function stableCompare(a: string, b: string): number {
  if (a < b) return -1;

  if (a > b) return 1;

  return 0;
}

function compareByOrderThenId<T extends { readonly order: OrderKey; readonly id: string }>(
  a: T,
  b: T,
): number {
  const ord = compareOrderKeys(a.order, b.order);

  return ord !== 0 ? ord : stableCompare(a.id, b.id);
}

/** Longest strictly increasing subsequence indices by `OrderKey` comparison. */
function lisIndices(keys: readonly OrderKey[]): ReadonlySet<number> {
  const n = keys.length;

  if (n === 0) return new Set();

  const tails: number[] = [];
  const prev = Array.from({ length: n }, () => -1);

  for (let i = 0; i < n; i++) {
    const key = keys[i];

    if (key === undefined) continue;
    let lo = 0;
    let hi = tails.length;

    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const tailIndex = tails[mid];
      const tailKey = tailIndex === undefined ? undefined : keys[tailIndex];

      if (tailKey !== undefined && compareOrderKeys(tailKey, key) < 0) lo = mid + 1;
      else hi = mid;
    }

    if (lo > 0) {
      const predecessor = tails[lo - 1];

      if (predecessor !== undefined) prev[i] = predecessor;
    }

    tails[lo] = i;
  }

  const kept = new Set<number>();
  let cursor = tails.at(-1) ?? -1;

  while (cursor !== -1) {
    kept.add(cursor);
    cursor = prev[cursor] ?? -1;
  }

  return kept;
}

/**
 * Assign fractional order keys to `desiredIds` while preserving as many existing order keys
 * from `existing` as possible (minimal order-key writes on reorder).
 */
function planOrderKeys<Id extends string>(
  desiredIds: readonly Id[],
  existing: ReadonlyMap<Id, OrderKey>,
): ReadonlyMap<Id, OrderKey> {
  const presentPositions: number[] = [];
  const presentKeys: OrderKey[] = [];

  for (let i = 0; i < desiredIds.length; i++) {
    const id = desiredIds[i];
    const key = id === undefined ? undefined : existing.get(id);

    if (key !== undefined) {
      presentPositions.push(i);
      presentKeys.push(key);
    }
  }

  const keptPresent = lisIndices(presentKeys);
  const assigned = Array.from<OrderKey | undefined>({ length: desiredIds.length });

  for (const posIndex of keptPresent) {
    const desiredIndex = presentPositions[posIndex];
    const key = presentKeys[posIndex];

    if (desiredIndex !== undefined && key !== undefined) assigned[desiredIndex] = key;
  }

  let i = 0;

  while (i < desiredIds.length) {
    if (assigned[i] !== undefined) {
      i += 1;
      continue;
    }

    const start = i;

    while (i < desiredIds.length && assigned[i] === undefined) i += 1;
    const end = i;
    const before = start > 0 ? (assigned[start - 1] ?? null) : null;
    const after = end < desiredIds.length ? (assigned[end] ?? null) : null;
    const generated = orderKeysBetween(end - start, before, after);

    for (let j = 0; j < generated.length; j++) assigned[start + j] = generated[j];
  }

  const result = new Map<Id, OrderKey>();

  for (let idx = 0; idx < desiredIds.length; idx++) {
    const id = desiredIds[idx];
    const key = assigned[idx];

    if (id !== undefined && key !== undefined) result.set(id, key);
  }

  return result;
}

function layerToFields(layer: Layer): LayerFieldsRecord {
  return Struct.omit(layer, ["id", "parent"]);
}

function fieldsToLayer(id: LayerId, parent: LayerId | null, fields: LayerFieldsRecord): Layer {
  return { ...fields, id, parent };
}

/** Convert a validated `DesignFile` into an initial register-based `Replica`. */
export function designToReplica(design: DesignFile): Replica {
  const entries = pageList(design);
  const entryKeys = initialOrderKeys(entries.length);
  const pages: Record<PageId, PageRecord> = {};
  const dividers: Record<DividerId, DividerRecord> = {};
  const layers: Record<LayerId, LayerRecord> = {};

  for (const [index, entry] of entries.entries()) {
    const order = entryKeys[index];

    if (order === undefined) continue;

    if (entry.type === "divider") {
      dividers[entry.id] = { id: entry.id, alive: true, order };
      continue;
    }

    pages[entry.id] =
      entry.icon === undefined
        ? { id: entry.id, alive: true, name: entry.name, order }
        : { id: entry.id, alive: true, name: entry.name, icon: entry.icon, order };

    const byParent = new Map<LayerId | null, Layer[]>();

    for (const layer of entry.layers) {
      const list = byParent.get(layer.parent) ?? [];
      list.push(layer);
      byParent.set(layer.parent, list);
    }

    for (const siblings of byParent.values()) {
      const siblingKeys = initialOrderKeys(siblings.length);

      for (const [sIdx, layer] of siblings.entries()) {
        const sOrder = siblingKeys[sIdx];

        if (sOrder === undefined) continue;
        layers[layer.id] = {
          id: layer.id,
          alive: true,
          pageId: entry.id,
          parent: layer.parent,
          order: sOrder,
          parentSeq: ServerSeq.make(0),
          fields: layerToFields(layer),
        };
      }
    }
  }

  const themeModes: Record<ThemeModeId, ThemeModeRecord> = {};
  const modeList = design.themeModes ?? [];
  const modeKeys = initialOrderKeys(modeList.length);

  for (const [idx, mode] of modeList.entries()) {
    const order = modeKeys[idx];

    if (order !== undefined)
      themeModes[mode.id] = { id: mode.id, alive: true, name: mode.name, order };
  }

  const colorTokens: Record<ColorTokenId, ColorTokenRecord> = {};
  const colorList = design.colorTokens ?? [];
  const colorKeys = initialOrderKeys(colorList.length);

  for (const [idx, token] of colorList.entries()) {
    const order = colorKeys[idx];

    if (order !== undefined) colorTokens[token.id] = { ...token, alive: true, order };
  }

  const typographyTokens: Record<TypographyTokenId, TypographyTokenRecord> = {};
  const typeList = design.typographyTokens ?? [];
  const typeKeys = initialOrderKeys(typeList.length);

  for (const [idx, token] of typeList.entries()) {
    const order = typeKeys[idx];

    if (order !== undefined) typographyTokens[token.id] = { ...token, alive: true, order };
  }

  const numberVariables: Record<NumberVariableId, NumberVariableRecord> = {};
  const numList = design.numberVariables ?? [];
  const numKeys = initialOrderKeys(numList.length);

  for (const [idx, variable] of numList.entries()) {
    const order = numKeys[idx];

    if (order !== undefined) numberVariables[variable.id] = { ...variable, alive: true, order };
  }

  const base: Replica = {
    version: 1,
    name: design.name,
    pages,
    dividers,
    themeModes,
    colorTokens,
    typographyTokens,
    numberVariables,
    layers,
  };

  return design.themeMode === undefined ? base : { ...base, themeMode: design.themeMode };
}

function readLayerField(
  fields: LayerFieldsRecord,
  field: LayerFieldSet["field"],
): LayerFieldSet | undefined {
  switch (field) {
    case "kind":
      return { field, value: fields.kind };
    case "name":
      return { field, value: fields.name };
    case "x":
      return { field, value: fields.x };
    case "y":
      return { field, value: fields.y };
    case "width":
      return { field, value: fields.width };
    case "height":
      return { field, value: fields.height };
    case "rotation":
      return { field, value: fields.rotation };
    case "fill":
      return { field, value: fields.fill };
    case "opacity":
      return { field, value: fields.opacity };
    case "radius":
      return { field, value: fields.radius };
    case "text":
      return { field, value: fields.text };
    case "fontSize":
      return { field, value: fields.fontSize };
    case "bold":
      return { field, value: fields.bold };
    case "hidden":
      return { field, value: fields.hidden };
    case "locked":
      return { field, value: fields.locked };
    case "componentId":
      return fields.componentId === undefined ? undefined : { field, value: fields.componentId };
    case "componentProps":
      return fields.componentProps === undefined
        ? undefined
        : { field, value: fields.componentProps };
    case "componentLink":
      return fields.componentLink === undefined
        ? undefined
        : { field, value: fields.componentLink };
    case "variantOf":
      return fields.variantOf === undefined ? undefined : { field, value: fields.variantOf };
    case "variantId":
      return fields.variantId === undefined ? undefined : { field, value: fields.variantId };
    case "variantProps":
      return fields.variantProps === undefined ? undefined : { field, value: fields.variantProps };
    case "slotId":
      return fields.slotId === undefined ? undefined : { field, value: fields.slotId };
    case "instanceOf":
      return fields.instanceOf === undefined ? undefined : { field, value: fields.instanceOf };
    case "sourceNodeId":
      return fields.sourceNodeId === undefined ? undefined : { field, value: fields.sourceNodeId };
    case "overrides":
      return fields.overrides === undefined ? undefined : { field, value: fields.overrides };
    case "widthSizing":
      return fields.widthSizing === undefined ? undefined : { field, value: fields.widthSizing };
    case "heightSizing":
      return fields.heightSizing === undefined ? undefined : { field, value: fields.heightSizing };
    case "fillStack":
      return fields.fillStack === undefined ? undefined : { field, value: fields.fillStack };
    case "fillEnabled":
      return fields.fillEnabled === undefined ? undefined : { field, value: fields.fillEnabled };
    case "fillOpacity":
      return fields.fillOpacity === undefined ? undefined : { field, value: fields.fillOpacity };
    case "fillToken":
      return fields.fillToken === undefined ? undefined : { field, value: fields.fillToken };
    case "themeMode":
      return fields.themeMode === undefined ? undefined : { field, value: fields.themeMode };
    case "numberBindings":
      return fields.numberBindings === undefined
        ? undefined
        : { field, value: fields.numberBindings };
    case "border":
      return fields.border === undefined ? undefined : { field, value: fields.border };
    case "textStroke":
      return fields.textStroke === undefined ? undefined : { field, value: fields.textStroke };
    case "shadows":
      return fields.shadows === undefined ? undefined : { field, value: fields.shadows };
    case "blur":
      return fields.blur === undefined ? undefined : { field, value: fields.blur };
    case "backdropBlur":
      return fields.backdropBlur === undefined ? undefined : { field, value: fields.backdropBlur };
    case "blendMode":
      return fields.blendMode === undefined ? undefined : { field, value: fields.blendMode };
    case "group":
      return fields.group === undefined ? undefined : { field, value: fields.group };
    case "pins":
      return fields.pins === undefined ? undefined : { field, value: fields.pins };
    case "layout":
      return fields.layout === undefined ? undefined : { field, value: fields.layout };
    case "gridCell":
      return fields.gridCell === undefined ? undefined : { field, value: fields.gridCell };
    case "layoutGuides":
      return fields.layoutGuides === undefined ? undefined : { field, value: fields.layoutGuides };
    case "breakpoints":
      return fields.breakpoints === undefined ? undefined : { field, value: fields.breakpoints };
    case "activeBreakpoint":
      return fields.activeBreakpoint === undefined
        ? undefined
        : { field, value: fields.activeBreakpoint };
    case "overflow":
      return fields.overflow === undefined ? undefined : { field, value: fields.overflow };
    case "path":
      return fields.path === undefined ? undefined : { field, value: fields.path };
    case "runs":
      return fields.runs === undefined ? undefined : { field, value: fields.runs };
    case "typography":
      return fields.typography === undefined ? undefined : { field, value: fields.typography };
    case "typographyToken":
      return fields.typographyToken === undefined
        ? undefined
        : { field, value: fields.typographyToken };
  }

  return field satisfies never;
}

function writeLayerField(fields: LayerFieldsRecord, set: LayerFieldSet): LayerFieldsRecord {
  switch (set.field) {
    case "kind":
      return { ...fields, kind: set.value };
    case "name":
      return { ...fields, name: set.value };
    case "x":
      return { ...fields, x: set.value };
    case "y":
      return { ...fields, y: set.value };
    case "width":
      return { ...fields, width: set.value };
    case "height":
      return { ...fields, height: set.value };
    case "rotation":
      return { ...fields, rotation: set.value };
    case "fill":
      return { ...fields, fill: set.value };
    case "opacity":
      return { ...fields, opacity: set.value };
    case "radius":
      return { ...fields, radius: set.value };
    case "text":
      return { ...fields, text: set.value };
    case "fontSize":
      return { ...fields, fontSize: set.value };
    case "bold":
      return { ...fields, bold: set.value };
    case "hidden":
      return { ...fields, hidden: set.value };
    case "locked":
      return { ...fields, locked: set.value };
    case "componentId":
      return { ...fields, componentId: set.value };
    case "componentProps":
      return { ...fields, componentProps: set.value };
    case "componentLink":
      return { ...fields, componentLink: set.value };
    case "variantOf":
      return { ...fields, variantOf: set.value };
    case "variantId":
      return { ...fields, variantId: set.value };
    case "variantProps":
      return { ...fields, variantProps: set.value };
    case "slotId":
      return { ...fields, slotId: set.value };
    case "instanceOf":
      return { ...fields, instanceOf: set.value };
    case "sourceNodeId":
      return { ...fields, sourceNodeId: set.value };
    case "overrides":
      return { ...fields, overrides: set.value };
    case "widthSizing":
      return { ...fields, widthSizing: set.value };
    case "heightSizing":
      return { ...fields, heightSizing: set.value };
    case "fillStack":
      return { ...fields, fillStack: set.value };
    case "fillEnabled":
      return { ...fields, fillEnabled: set.value };
    case "fillOpacity":
      return { ...fields, fillOpacity: set.value };
    case "fillToken":
      return { ...fields, fillToken: set.value };
    case "themeMode":
      return { ...fields, themeMode: set.value };
    case "numberBindings":
      return { ...fields, numberBindings: set.value };
    case "border":
      return { ...fields, border: set.value };
    case "textStroke":
      return { ...fields, textStroke: set.value };
    case "shadows":
      return { ...fields, shadows: set.value };
    case "blur":
      return { ...fields, blur: set.value };
    case "backdropBlur":
      return { ...fields, backdropBlur: set.value };
    case "blendMode":
      return { ...fields, blendMode: set.value };
    case "group":
      return { ...fields, group: set.value };
    case "pins":
      return { ...fields, pins: set.value };
    case "layout":
      return { ...fields, layout: set.value };
    case "gridCell":
      return { ...fields, gridCell: set.value };
    case "layoutGuides":
      return { ...fields, layoutGuides: set.value };
    case "breakpoints":
      return { ...fields, breakpoints: set.value };
    case "activeBreakpoint":
      return { ...fields, activeBreakpoint: set.value };
    case "overflow":
      return { ...fields, overflow: set.value };
    case "path":
      return { ...fields, path: set.value };
    case "runs":
      return { ...fields, runs: set.value };
    case "typography":
      return { ...fields, typography: set.value };
    case "typographyToken":
      return { ...fields, typographyToken: set.value };
  }

  return set satisfies never;
}

function unsetLayerField(fields: LayerFieldsRecord, field: OptionalLayerField): LayerFieldsRecord {
  return Struct.omit(fields, [field]);
}

const allLayerFieldNames: readonly LayerFieldSet["field"][] = [
  "kind",
  "name",
  "x",
  "y",
  "width",
  "height",
  "rotation",
  "fill",
  "opacity",
  "radius",
  "text",
  "fontSize",
  "bold",
  "hidden",
  "locked",
  ...optionalLayerFields,
];

const optionalLayerFieldSet: ReadonlySet<string> = new Set(optionalLayerFields);

function isOptionalLayerField(field: LayerFieldSet["field"]): field is OptionalLayerField {
  return optionalLayerFieldSet.has(field);
}

const equalTypographyValue = Schema.toEquivalence(
  Schema.Struct({
    value: TypographyTokenRecord.fields.value,
    overrides: TypographyTokenRecord.fields.overrides,
  }),
);

const equalNumberValue = Schema.toEquivalence(
  Schema.Struct({
    value: NumberVariableRecord.fields.value,
    overrides: NumberVariableRecord.fields.overrides,
  }),
);

/**
 * Compute a minimal `SyncPatch` transforming `before` into `after`, preserving existing
 * fractional order keys wherever siblings remain in relative order.
 */
export function diffReplica(before: Replica, after: DesignFile, opId: OpId): SyncPatch {
  const ops: PatchOp[] = [];

  if (before.name !== after.name) ops.push({ op: "doc.name", value: after.name });

  if ((before.themeMode ?? null) !== (after.themeMode ?? null))
    ops.push({ op: "doc.themeMode", value: after.themeMode ?? null });

  // Pages and dividers share one fractional order sequence.
  const entries = pageList(after);
  const existingPageListOrders = new Map<string, OrderKey>();

  for (const page of Object.values(before.pages)) {
    if (page.alive) existingPageListOrders.set("p:" + page.id, page.order);
  }

  for (const div of Object.values(before.dividers)) {
    if (div.alive) existingPageListOrders.set("d:" + div.id, div.order);
  }

  const desiredKeys = entries.map((entry) =>
    entry.type === "page" ? "p:" + entry.id : "d:" + entry.id,
  );

  const plannedPageList = planOrderKeys(desiredKeys, existingPageListOrders);
  const seenPages = new Set<PageId>();
  const seenDividers = new Set<DividerId>();

  for (const entry of entries) {
    if (entry.type === "divider") {
      seenDividers.add(entry.id);
      const order = plannedPageList.get("d:" + entry.id);

      if (order === undefined) continue;
      const prev = before.dividers[entry.id];

      if (prev === undefined) {
        ops.push({ op: "divider.create", id: entry.id, order });
      } else {
        if (!prev.alive) ops.push({ op: "divider.alive", id: entry.id, value: true });

        if (prev.order !== order) ops.push({ op: "divider.order", id: entry.id, value: order });
      }

      continue;
    }

    seenPages.add(entry.id);
    const order = plannedPageList.get("p:" + entry.id);

    if (order === undefined) continue;
    const prev = before.pages[entry.id];

    if (prev === undefined) {
      ops.push(
        entry.icon === undefined
          ? { op: "page.create", id: entry.id, name: entry.name, order }
          : { op: "page.create", id: entry.id, name: entry.name, icon: entry.icon, order },
      );
    } else {
      if (!prev.alive) ops.push({ op: "page.alive", id: entry.id, value: true });

      if (prev.name !== entry.name) ops.push({ op: "page.name", id: entry.id, value: entry.name });

      if ((prev.icon ?? null) !== (entry.icon ?? null))
        ops.push({ op: "page.icon", id: entry.id, value: entry.icon ?? null });

      if (prev.order !== order) ops.push({ op: "page.order", id: entry.id, value: order });
    }
  }

  for (const prev of Object.values(before.pages)) {
    if (prev.alive && !seenPages.has(prev.id))
      ops.push({ op: "page.alive", id: prev.id, value: false });
  }

  for (const prev of Object.values(before.dividers)) {
    if (prev.alive && !seenDividers.has(prev.id))
      ops.push({ op: "divider.alive", id: prev.id, value: false });
  }

  // Theme modes
  const nextModes = after.themeModes ?? [];
  const existingModeOrders = new Map<ThemeModeId, OrderKey>();

  for (const mode of Object.values(before.themeModes)) {
    if (mode.alive) existingModeOrders.set(mode.id, mode.order);
  }

  const plannedModes = planOrderKeys(
    nextModes.map((m) => m.id),
    existingModeOrders,
  );

  const seenModes = new Set<ThemeModeId>();

  for (const mode of nextModes) {
    seenModes.add(mode.id);
    const order = plannedModes.get(mode.id);

    if (order === undefined) continue;
    const prev = before.themeModes[mode.id];

    if (prev === undefined) {
      ops.push({ op: "themeMode.create", id: mode.id, name: mode.name, order });
    } else {
      if (!prev.alive) ops.push({ op: "themeMode.alive", id: mode.id, value: true });

      if (prev.name !== mode.name)
        ops.push({ op: "themeMode.name", id: mode.id, value: mode.name });

      if (prev.order !== order) ops.push({ op: "themeMode.order", id: mode.id, value: order });
    }
  }

  for (const prev of Object.values(before.themeModes)) {
    if (prev.alive && !seenModes.has(prev.id))
      ops.push({ op: "themeMode.alive", id: prev.id, value: false });
  }

  // Color tokens
  const nextColors = after.colorTokens ?? [];
  const existingColorOrders = new Map<ColorTokenId, OrderKey>();

  for (const token of Object.values(before.colorTokens)) {
    if (token.alive) existingColorOrders.set(token.id, token.order);
  }

  const plannedColors = planOrderKeys(
    nextColors.map((t) => t.id),
    existingColorOrders,
  );

  const seenColors = new Set<ColorTokenId>();

  for (const token of nextColors) {
    seenColors.add(token.id);
    const order = plannedColors.get(token.id);

    if (order === undefined) continue;
    const prev = before.colorTokens[token.id];

    if (prev === undefined) {
      ops.push({
        op: "colorToken.create",
        id: token.id,
        name: token.name,
        ...(token.alias !== undefined && { alias: token.alias }),
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
        order,
      });
    } else {
      if (!prev.alive) ops.push({ op: "colorToken.alive", id: token.id, value: true });

      if (prev.name !== token.name)
        ops.push({ op: "colorToken.name", id: token.id, value: token.name });

      if ((prev.alias ?? null) !== (token.alias ?? null))
        ops.push({ op: "colorToken.alias", id: token.id, value: token.alias ?? null });

      if (prev.value !== token.value)
        ops.push({ op: "colorToken.value", id: token.id, value: token.value });

      if (
        !equalColorValue(
          { value: "", ...(prev.overrides !== undefined && { overrides: prev.overrides }) },
          { value: "", ...(token.overrides !== undefined && { overrides: token.overrides }) },
        )
      )
        ops.push({ op: "colorToken.overrides", id: token.id, value: token.overrides ?? null });

      if (prev.order !== order) ops.push({ op: "colorToken.order", id: token.id, value: order });
    }
  }

  for (const prev of Object.values(before.colorTokens)) {
    if (prev.alive && !seenColors.has(prev.id))
      ops.push({ op: "colorToken.alive", id: prev.id, value: false });
  }

  // Typography tokens
  const nextTypes = after.typographyTokens ?? [];
  const existingTypeOrders = new Map<TypographyTokenId, OrderKey>();

  for (const token of Object.values(before.typographyTokens)) {
    if (token.alive) existingTypeOrders.set(token.id, token.order);
  }

  const plannedTypes = planOrderKeys(
    nextTypes.map((t) => t.id),
    existingTypeOrders,
  );

  const seenTypes = new Set<TypographyTokenId>();

  for (const token of nextTypes) {
    seenTypes.add(token.id);
    const order = plannedTypes.get(token.id);

    if (order === undefined) continue;
    const prev = before.typographyTokens[token.id];

    if (prev === undefined) {
      ops.push({
        op: "typographyToken.create",
        id: token.id,
        name: token.name,
        ...(token.alias !== undefined && { alias: token.alias }),
        value: token.value,
        ...(token.overrides !== undefined && { overrides: token.overrides }),
        order,
      });
    } else {
      if (!prev.alive) ops.push({ op: "typographyToken.alive", id: token.id, value: true });

      if (prev.name !== token.name)
        ops.push({ op: "typographyToken.name", id: token.id, value: token.name });

      if ((prev.alias ?? null) !== (token.alias ?? null))
        ops.push({ op: "typographyToken.alias", id: token.id, value: token.alias ?? null });

      if (!equalTypographyValue({ value: prev.value }, { value: token.value }))
        ops.push({ op: "typographyToken.value", id: token.id, value: token.value });

      if (
        !equalTypographyValue(
          {
            value: token.value,
            ...(prev.overrides !== undefined && { overrides: prev.overrides }),
          },
          {
            value: token.value,
            ...(token.overrides !== undefined && { overrides: token.overrides }),
          },
        )
      )
        ops.push({ op: "typographyToken.overrides", id: token.id, value: token.overrides ?? null });

      if (prev.order !== order)
        ops.push({ op: "typographyToken.order", id: token.id, value: order });
    }
  }

  for (const prev of Object.values(before.typographyTokens)) {
    if (prev.alive && !seenTypes.has(prev.id))
      ops.push({ op: "typographyToken.alive", id: prev.id, value: false });
  }

  // Number variables
  const nextNums = after.numberVariables ?? [];
  const existingNumOrders = new Map<NumberVariableId, OrderKey>();

  for (const variable of Object.values(before.numberVariables)) {
    if (variable.alive) existingNumOrders.set(variable.id, variable.order);
  }

  const plannedNums = planOrderKeys(
    nextNums.map((v) => v.id),
    existingNumOrders,
  );

  const seenNums = new Set<NumberVariableId>();

  for (const variable of nextNums) {
    seenNums.add(variable.id);
    const order = plannedNums.get(variable.id);

    if (order === undefined) continue;
    const prev = before.numberVariables[variable.id];

    if (prev === undefined) {
      ops.push({
        op: "numberVariable.create",
        id: variable.id,
        name: variable.name,
        ...(variable.alias !== undefined && { alias: variable.alias }),
        value: variable.value,
        ...(variable.overrides !== undefined && { overrides: variable.overrides }),
        order,
      });
    } else {
      if (!prev.alive) ops.push({ op: "numberVariable.alive", id: variable.id, value: true });

      if (prev.name !== variable.name)
        ops.push({ op: "numberVariable.name", id: variable.id, value: variable.name });

      if ((prev.alias ?? null) !== (variable.alias ?? null))
        ops.push({ op: "numberVariable.alias", id: variable.id, value: variable.alias ?? null });

      if (prev.value !== variable.value)
        ops.push({ op: "numberVariable.value", id: variable.id, value: variable.value });

      if (
        !equalNumberValue(
          { value: 0, ...(prev.overrides !== undefined && { overrides: prev.overrides }) },
          { value: 0, ...(variable.overrides !== undefined && { overrides: variable.overrides }) },
        )
      )
        ops.push({
          op: "numberVariable.overrides",
          id: variable.id,
          value: variable.overrides ?? null,
        });

      if (prev.order !== order)
        ops.push({ op: "numberVariable.order", id: variable.id, value: order });
    }
  }

  for (const prev of Object.values(before.numberVariables)) {
    if (prev.alive && !seenNums.has(prev.id))
      ops.push({ op: "numberVariable.alive", id: prev.id, value: false });
  }

  // Layers (grouped by pageId and parent for minimal sibling order-key updates)
  const seenLayers = new Set<LayerId>();

  for (const page of after.pages) {
    const byParent = new Map<LayerId | null, Layer[]>();

    for (const layer of page.layers) {
      const group = byParent.get(layer.parent) ?? [];
      group.push(layer);
      byParent.set(layer.parent, group);
    }

    for (const [parent, siblings] of byParent.entries()) {
      const existingSiblingOrders = new Map<LayerId, OrderKey>();

      for (const layer of siblings) {
        const prev = before.layers[layer.id];

        if (prev !== undefined && prev.alive && prev.pageId === page.id && prev.parent === parent) {
          existingSiblingOrders.set(layer.id, prev.order);
        }
      }

      const planned = planOrderKeys(
        siblings.map((layer) => layer.id),
        existingSiblingOrders,
      );

      for (const layer of siblings) {
        seenLayers.add(layer.id);
        const order = planned.get(layer.id);

        if (order === undefined) continue;
        const nextFields = layerToFields(layer);
        const prev = before.layers[layer.id];

        if (prev === undefined) {
          ops.push({
            op: "layer.create",
            id: layer.id,
            pageId: page.id,
            parent,
            order,
            fields: nextFields,
          });
          continue;
        }

        if (!prev.alive) ops.push({ op: "layer.alive", id: layer.id, value: true });

        if (prev.pageId !== page.id) ops.push({ op: "layer.pageId", id: layer.id, value: page.id });

        if (prev.parent !== parent) ops.push({ op: "layer.parent", id: layer.id, value: parent });

        if (prev.order !== order) ops.push({ op: "layer.order", id: layer.id, value: order });

        for (const field of allLayerFieldNames) {
          const prevVal = readLayerField(prev.fields, field);
          const nextVal = readLayerField(nextFields, field);

          if (prevVal === undefined && nextVal === undefined) continue;

          if (nextVal === undefined) {
            if (isOptionalLayerField(field)) ops.push({ op: "layer.unset", id: layer.id, field });
            continue;
          }

          if (prevVal === undefined || !equalLayerFieldSet(prevVal, nextVal)) {
            ops.push({ op: "layer.set", id: layer.id, set: nextVal });
          }
        }
      }
    }
  }

  for (const prev of Object.values(before.layers)) {
    if (prev.alive && !seenLayers.has(prev.id))
      ops.push({ op: "layer.alive", id: prev.id, value: false });
  }

  return { opId, ops };
}

/** Convenience wrapper diffing two `DesignFile` snapshots directly. */
export function diffDesigns(before: DesignFile, after: DesignFile, opId: OpId): SyncPatch {
  return diffReplica(designToReplica(before), after, opId);
}

function hasParentCycle(layers: Readonly<Record<LayerId, LayerRecord>>, start: LayerId): boolean {
  const visited = new Set<LayerId>([start]);
  let cursor = layers[start]?.parent ?? null;

  while (cursor !== null) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    cursor = layers[cursor]?.parent ?? null;
  }

  return false;
}

/**
 * Apply a `SyncPatch` to a `Replica` without mutating the input.
 *
 * Conflict rules enforced here:
 * - Delete beats concurrent edits: field writes never flip `alive` from `false` to `true`.
 * - Cycle prevention: any `layer.parent` write that introduces a cycle is ignored, preserving
 *   the prior parent so the later of two concurrent cycle-forming moves is discarded.
 */
export function applyPatch(
  replica: Replica,
  patch: SyncPatch,
  serverSeq: ServerSeq = ServerSeq.make(0),
): Replica {
  if (patch.ops.length === 0) return replica;

  let name = replica.name;
  let themeMode = replica.themeMode;
  const pages: Record<PageId, PageRecord> = { ...replica.pages };
  const dividers: Record<DividerId, DividerRecord> = { ...replica.dividers };
  const themeModes: Record<ThemeModeId, ThemeModeRecord> = { ...replica.themeModes };
  const colorTokens: Record<ColorTokenId, ColorTokenRecord> = { ...replica.colorTokens };

  const typographyTokens: Record<TypographyTokenId, TypographyTokenRecord> = {
    ...replica.typographyTokens,
  };

  const numberVariables: Record<NumberVariableId, NumberVariableRecord> = {
    ...replica.numberVariables,
  };

  const layers: Record<LayerId, LayerRecord> = { ...replica.layers };

  const priorParents = new Map<
    LayerId,
    { readonly parent: LayerId | null; readonly seq: ServerSeq }
  >();

  const movedLayers: LayerId[] = [];

  for (const op of patch.ops) {
    switch (op.op) {
      case "doc.name":
        name = op.value;
        break;
      case "doc.themeMode":
        themeMode = op.value ?? undefined;
        break;
      case "page.create":
        pages[op.id] =
          op.icon === undefined
            ? { id: op.id, alive: true, name: op.name, order: op.order }
            : { id: op.id, alive: true, name: op.name, icon: op.icon, order: op.order };
        break;
      case "page.alive": {
        const cur = pages[op.id];

        if (cur !== undefined) pages[op.id] = { ...cur, alive: op.value };
        break;
      }

      case "page.name": {
        const cur = pages[op.id];

        if (cur !== undefined) pages[op.id] = { ...cur, name: op.value };
        break;
      }

      case "page.icon": {
        const cur = pages[op.id];

        if (cur !== undefined) {
          pages[op.id] =
            op.value === null ? Struct.omit(cur, ["icon"]) : { ...cur, icon: op.value };
        }

        break;
      }

      case "page.order": {
        const cur = pages[op.id];

        if (cur !== undefined) pages[op.id] = { ...cur, order: op.value };
        break;
      }

      case "divider.create":
        dividers[op.id] = { id: op.id, alive: true, order: op.order };
        break;
      case "divider.alive": {
        const cur = dividers[op.id];

        if (cur !== undefined) dividers[op.id] = { ...cur, alive: op.value };
        break;
      }

      case "divider.order": {
        const cur = dividers[op.id];

        if (cur !== undefined) dividers[op.id] = { ...cur, order: op.value };
        break;
      }

      case "themeMode.create":
        themeModes[op.id] = { id: op.id, alive: true, name: op.name, order: op.order };
        break;
      case "themeMode.alive": {
        const cur = themeModes[op.id];

        if (cur !== undefined) themeModes[op.id] = { ...cur, alive: op.value };
        break;
      }

      case "themeMode.name": {
        const cur = themeModes[op.id];

        if (cur !== undefined) themeModes[op.id] = { ...cur, name: op.value };
        break;
      }

      case "themeMode.order": {
        const cur = themeModes[op.id];

        if (cur !== undefined) themeModes[op.id] = { ...cur, order: op.value };
        break;
      }

      case "colorToken.create":
        colorTokens[op.id] = {
          id: op.id,
          alive: true,
          name: op.name,
          ...(op.alias !== undefined && { alias: op.alias }),
          value: op.value,
          ...(op.overrides !== undefined && { overrides: op.overrides }),
          order: op.order,
        };
        break;
      case "colorToken.alive": {
        const cur = colorTokens[op.id];

        if (cur !== undefined) colorTokens[op.id] = { ...cur, alive: op.value };
        break;
      }

      case "colorToken.name": {
        const cur = colorTokens[op.id];

        if (cur !== undefined) colorTokens[op.id] = { ...cur, name: op.value };
        break;
      }

      case "colorToken.alias": {
        const cur = colorTokens[op.id];

        if (cur !== undefined) {
          colorTokens[op.id] =
            op.value === null ? Struct.omit(cur, ["alias"]) : { ...cur, alias: op.value };
        }

        break;
      }

      case "colorToken.value": {
        const cur = colorTokens[op.id];

        if (cur !== undefined) colorTokens[op.id] = { ...cur, value: op.value };
        break;
      }

      case "colorToken.overrides": {
        const cur = colorTokens[op.id];

        if (cur !== undefined) {
          colorTokens[op.id] =
            op.value === null ? Struct.omit(cur, ["overrides"]) : { ...cur, overrides: op.value };
        }

        break;
      }

      case "colorToken.order": {
        const cur = colorTokens[op.id];

        if (cur !== undefined) colorTokens[op.id] = { ...cur, order: op.value };
        break;
      }

      case "typographyToken.create":
        typographyTokens[op.id] = {
          id: op.id,
          alive: true,
          name: op.name,
          ...(op.alias !== undefined && { alias: op.alias }),
          value: op.value,
          ...(op.overrides !== undefined && { overrides: op.overrides }),
          order: op.order,
        };
        break;
      case "typographyToken.alive": {
        const cur = typographyTokens[op.id];

        if (cur !== undefined) typographyTokens[op.id] = { ...cur, alive: op.value };
        break;
      }

      case "typographyToken.name": {
        const cur = typographyTokens[op.id];

        if (cur !== undefined) typographyTokens[op.id] = { ...cur, name: op.value };
        break;
      }

      case "typographyToken.alias": {
        const cur = typographyTokens[op.id];

        if (cur !== undefined) {
          typographyTokens[op.id] =
            op.value === null ? Struct.omit(cur, ["alias"]) : { ...cur, alias: op.value };
        }

        break;
      }

      case "typographyToken.value": {
        const cur = typographyTokens[op.id];

        if (cur !== undefined) typographyTokens[op.id] = { ...cur, value: op.value };
        break;
      }

      case "typographyToken.overrides": {
        const cur = typographyTokens[op.id];

        if (cur !== undefined) {
          typographyTokens[op.id] =
            op.value === null ? Struct.omit(cur, ["overrides"]) : { ...cur, overrides: op.value };
        }

        break;
      }

      case "typographyToken.order": {
        const cur = typographyTokens[op.id];

        if (cur !== undefined) typographyTokens[op.id] = { ...cur, order: op.value };
        break;
      }

      case "numberVariable.create":
        numberVariables[op.id] = {
          id: op.id,
          alive: true,
          name: op.name,
          ...(op.alias !== undefined && { alias: op.alias }),
          value: op.value,
          ...(op.overrides !== undefined && { overrides: op.overrides }),
          order: op.order,
        };
        break;
      case "numberVariable.alive": {
        const cur = numberVariables[op.id];

        if (cur !== undefined) numberVariables[op.id] = { ...cur, alive: op.value };
        break;
      }

      case "numberVariable.name": {
        const cur = numberVariables[op.id];

        if (cur !== undefined) numberVariables[op.id] = { ...cur, name: op.value };
        break;
      }

      case "numberVariable.alias": {
        const cur = numberVariables[op.id];

        if (cur !== undefined) {
          numberVariables[op.id] =
            op.value === null ? Struct.omit(cur, ["alias"]) : { ...cur, alias: op.value };
        }

        break;
      }

      case "numberVariable.value": {
        const cur = numberVariables[op.id];

        if (cur !== undefined) numberVariables[op.id] = { ...cur, value: op.value };
        break;
      }

      case "numberVariable.overrides": {
        const cur = numberVariables[op.id];

        if (cur !== undefined) {
          numberVariables[op.id] =
            op.value === null ? Struct.omit(cur, ["overrides"]) : { ...cur, overrides: op.value };
        }

        break;
      }

      case "numberVariable.order": {
        const cur = numberVariables[op.id];

        if (cur !== undefined) numberVariables[op.id] = { ...cur, order: op.value };
        break;
      }

      case "layer.create": {
        const prev = layers[op.id];

        if (!priorParents.has(op.id)) {
          priorParents.set(op.id, {
            parent: prev?.parent ?? null,
            seq: prev?.parentSeq ?? ServerSeq.make(0),
          });
        }

        layers[op.id] = {
          id: op.id,
          alive: true,
          pageId: op.pageId,
          parent: op.parent,
          order: op.order,
          parentSeq: serverSeq,
          fields: op.fields,
        };
        movedLayers.push(op.id);
        break;
      }

      case "layer.alive": {
        const cur = layers[op.id];

        if (cur !== undefined) layers[op.id] = { ...cur, alive: op.value };
        break;
      }

      case "layer.pageId": {
        const cur = layers[op.id];

        if (cur !== undefined) layers[op.id] = { ...cur, pageId: op.value };
        break;
      }

      case "layer.parent": {
        const cur = layers[op.id];

        if (cur !== undefined) {
          if (!priorParents.has(op.id))
            priorParents.set(op.id, { parent: cur.parent, seq: cur.parentSeq });
          layers[op.id] = { ...cur, parent: op.value, parentSeq: serverSeq };
          movedLayers.push(op.id);
        }

        break;
      }

      case "layer.order": {
        const cur = layers[op.id];

        if (cur !== undefined) layers[op.id] = { ...cur, order: op.value };
        break;
      }

      case "layer.set": {
        const cur = layers[op.id];

        if (cur !== undefined) {
          layers[op.id] = { ...cur, fields: writeLayerField(cur.fields, op.set) };
        }

        break;
      }

      case "layer.unset": {
        const cur = layers[op.id];

        if (cur !== undefined) {
          layers[op.id] = { ...cur, fields: unsetLayerField(cur.fields, op.field) };
        }

        break;
      }
    }
  }

  // Reject any parent moves in this patch that created a cycle, preserving prior parents.
  for (const id of movedLayers) {
    if (!hasParentCycle(layers, id)) continue;
    const cur = layers[id];
    const prior = priorParents.get(id);

    if (cur !== undefined && prior !== undefined) {
      layers[id] = { ...cur, parent: prior.parent, parentSeq: prior.seq };
    }
  }

  const next: Replica = {
    version: 1,
    name,
    pages,
    dividers,
    themeModes,
    colorTokens,
    typographyTokens,
    numberVariables,
    layers,
  };

  return themeMode === undefined ? next : { ...next, themeMode };
}

/** Rebase unconfirmed local patches on top of the latest confirmed replica state. */
export function rebasePending(confirmed: Replica, pending: readonly SyncPatch[]): Replica {
  let state = confirmed;

  for (const patch of pending) state = applyPatch(state, patch);

  return state;
}

function uniqueName(
  desired: string,
  takenLower: Set<string>,
  forbidden?: (candidate: string) => boolean,
): string {
  const base = desired.trim() || "Item";

  if (!takenLower.has(base.toLowerCase()) && forbidden?.(base) !== true) {
    takenLower.add(base.toLowerCase());

    return base;
  }

  let suffix = 2;

  for (;;) {
    const candidate = base + " " + String(suffix);

    if (!takenLower.has(candidate.toLowerCase()) && forbidden?.(candidate) !== true) {
      takenLower.add(candidate.toLowerCase());

      return candidate;
    }

    suffix += 1;
  }
}

function normalizeTokenFamily<Id extends string, Value>(
  records: readonly (Token<Id, Value> & { readonly alive: boolean; readonly order: OrderKey })[],
  validModeIds: ReadonlySet<ThemeModeId>,
): Token<Id, Value>[] {
  const alive = records.filter((item) => item.alive).toSorted(compareByOrderThenId);

  if (alive.length === 0) return [];

  const takenNames = new Set<string>();
  const cleaned: Token<Id, Value>[] = [];

  for (const item of alive) {
    const name = uniqueName(item.name, takenNames);
    let overrides: { readonly modeId: ThemeModeId; readonly value: Value }[] | undefined;

    if (item.overrides !== undefined) {
      const seen = new Set<ThemeModeId>();
      const nextOverrides: { readonly modeId: ThemeModeId; readonly value: Value }[] = [];

      for (const entry of item.overrides) {
        if (!validModeIds.has(entry.modeId) || seen.has(entry.modeId)) continue;
        seen.add(entry.modeId);
        nextOverrides.push(entry);
      }

      if (nextOverrides.length > 0) overrides = nextOverrides;
    }

    cleaned.push({
      id: item.id,
      name,
      ...(item.alias !== undefined && { alias: item.alias }),
      value: item.value,
      ...(overrides !== undefined && { overrides }),
    });
  }

  const byId = new Map(cleaned.map((item) => [item.id, item]));

  // Unlink dangling alias targets first.
  const linked: Token<Id, Value>[] = cleaned.map((item) =>
    item.alias !== undefined && !byId.has(item.alias) ? Struct.omit(item, ["alias"]) : item,
  );

  // Break any remaining alias cycles deterministically by clearing the largest ID in each cycle.
  const mutable = new Map<Id, Token<Id, Value>>(linked.map((item) => [item.id, item]));
  const sortedIds = [...mutable.keys()].toSorted(stableCompare);

  for (const startId of sortedIds) {
    const path: Id[] = [];
    const seen = new Map<Id, number>();
    let cursor: Id | undefined = startId;

    while (cursor !== undefined) {
      const cycleAt = seen.get(cursor);

      if (cycleAt !== undefined) {
        const cycle = path.slice(cycleAt);
        let victim = cycle[0];

        for (const candidate of cycle) {
          if (victim === undefined || stableCompare(candidate, victim) > 0) victim = candidate;
        }

        if (victim !== undefined) {
          const item = mutable.get(victim);

          if (item !== undefined) mutable.set(victim, Struct.omit(item, ["alias"]));
        }

        break;
      }

      seen.set(cursor, path.length);
      path.push(cursor);
      cursor = mutable.get(cursor)?.alias;
    }
  }

  const acyclic = linked.map((item) => mutable.get(item.id) ?? item);
  const roots = aliasRoots(acyclic);

  if (roots === undefined) return acyclic.map((item) => Struct.omit(item, ["alias"]));

  const resolved: Token<Id, Value>[] = [];

  for (const item of acyclic) {
    const root = roots.get(item.id);

    if (root === undefined || root === item) {
      resolved.push(item);
      continue;
    }

    resolved.push({
      ...Struct.omit(item, ["overrides"]),
      value: root.value,
      ...(root.overrides !== undefined && { overrides: root.overrides }),
    });
  }

  return resolved;
}

function assignNumberProp(layer: Layer, property: NumberProperty, value: number): Layer {
  const layout = layer.layout;

  switch (property) {
    case "width":
    case "height":
    case "radius":
      return { ...layer, [property]: value };
    case "topLeft":
    case "topRight":
    case "bottomLeft":
    case "bottomRight":
      return Predicate.isNumber(layer.radius)
        ? layer
        : { ...layer, radius: { ...layer.radius, [property]: value } };
    case "padding": {
      if (layout === undefined) return layer;
      const { paddingSides: _sides, ...rest } = layout;

      return { ...layer, layout: { ...rest, padding: value } };
    }

    case "gap":
      return layout !== undefined ? { ...layer, layout: { ...layout, gap: value } } : layer;
    case "lineGap":
      if (layout?.direction === "grid")
        return { ...layer, layout: { ...layout, grid: { ...layout.grid, rowGap: value } } };

      return layout?.wrap !== undefined
        ? { ...layer, layout: { ...layout, wrap: { ...layout.wrap, gap: value } } }
        : layer;
  }

  return property satisfies never;
}

function sanitizeBreakpoints(layer: Layer): Layer {
  if (layer.breakpoints === undefined && layer.activeBreakpoint === undefined) return layer;

  if (layer.parent !== null || layer.kind !== "Frame" || layer.group === true)
    return Struct.omit(layer, ["breakpoints", "activeBreakpoint"]);

  if (layer.breakpoints === undefined) return Struct.omit(layer, ["activeBreakpoint"]);

  const seenIds = new Set<BreakpointId>();
  const seenLabels = new Set<string>();
  const nextBreakpoints: Breakpoint[] = [];

  for (const bp of layer.breakpoints) {
    if (seenIds.has(bp.id)) continue;
    seenIds.add(bp.id);
    const label = uniqueName(bp.label, seenLabels);
    nextBreakpoints.push(label === bp.label ? bp : { ...bp, label });
  }

  const activeBreakpoint =
    layer.activeBreakpoint !== undefined && seenIds.has(layer.activeBreakpoint)
      ? layer.activeBreakpoint
      : undefined;

  const base = Struct.omit(layer, ["breakpoints", "activeBreakpoint"]);

  return activeBreakpoint === undefined
    ? { ...base, breakpoints: nextBreakpoints }
    : { ...base, breakpoints: nextBreakpoints, activeBreakpoint };
}

function sanitizeLayerFields(
  id: LayerId,
  parent: LayerId | null,
  rawFields: LayerFieldsRecord,
  validModeIds: ReadonlySet<ThemeModeId>,
): Layer {
  let layer: Layer = fieldsToLayer(id, parent, rawFields);

  if (layer.kind !== "Frame") {
    layer = Struct.omit(layer, [
      "layout",
      "layoutGuides",
      "overflow",
      "group",
      "themeMode",
      "breakpoints",
      "activeBreakpoint",
      "componentId",
      "componentProps",
      "componentLink",
      "variantOf",
      "variantId",
      "variantProps",
      "slotId",
      "instanceOf",
      "overrides",
    ]);
  }

  if (layer.kind !== "Path" && layer.path !== undefined) {
    layer = Struct.omit(layer, ["path"]);
  } else if (layer.kind === "Path" && layer.path === undefined) {
    layer = {
      ...layer,
      path: {
        width: layer.width,
        height: layer.height,
        closed: false,
        nodes: [
          { x: 0, y: 0 },
          { x: layer.width, y: layer.height },
        ],
      },
    };
  }

  if (layer.kind !== "Text") {
    layer = Struct.omit(layer, ["typographyToken", "typography", "textStroke", "runs"]);
  } else if (layer.runs !== undefined && !validTextRuns(layer.text, layer.runs)) {
    layer = Struct.omit(layer, ["runs"]);
  }

  if (layer.group === true) {
    layer = Struct.omit(layer, [
      "fillToken",
      "fillStack",
      "shadows",
      "themeMode",
      "breakpoints",
      "activeBreakpoint",
      "componentId",
      "componentProps",
      "componentLink",
      "variantOf",
      "variantId",
      "variantProps",
      "slotId",
      "instanceOf",
      "overrides",
    ]);

    if (!Predicate.isString(layer.fill)) layer = { ...layer, fill: "#000000" };

    if (!Predicate.isNumber(layer.radius)) layer = { ...layer, radius: 0 };
  }

  if (!Predicate.isNumber(layer.radius) && layer.kind !== "Frame" && layer.kind !== "Rectangle") {
    layer = { ...layer, radius: 0 };
  }

  if (layer.parent === null && layer.pins != null) {
    layer = Struct.omit(layer, ["pins"]);
  }

  layer = sanitizeBreakpoints(layer);

  if (
    layer.themeMode !== undefined &&
    (layer.kind !== "Frame" ||
      layer.group === true ||
      (layer.themeMode !== null && !validModeIds.has(layer.themeMode)))
  ) {
    layer = Struct.omit(layer, ["themeMode"]);
  }

  // Enforce exclusive component role and paired metadata.
  if (layer.componentId !== undefined) {
    layer = Struct.omit(layer, [
      "variantOf",
      "variantId",
      "variantProps",
      "instanceOf",
      "overrides",
      "sourceNodeId",
    ]);

    if (layer.componentProps !== undefined) {
      const seenPropIds = new Set<ComponentPropId>();
      const seenPropNames = new Set<string>();
      const nextProps: ComponentProp[] = [];

      for (const prop of layer.componentProps) {
        if (seenPropIds.has(prop.id)) continue;
        seenPropIds.add(prop.id);
        const name = uniqueName(prop.name, seenPropNames);
        nextProps.push(name === prop.name ? prop : { ...prop, name });
      }

      layer = { ...layer, componentProps: nextProps };
    }
  } else if (layer.variantOf !== undefined && layer.variantId !== undefined) {
    layer = Struct.omit(layer, [
      "componentProps",
      "componentLink",
      "instanceOf",
      "overrides",
      "sourceNodeId",
    ]);
  } else if (layer.instanceOf !== undefined) {
    layer = Struct.omit(layer, [
      "componentProps",
      "componentLink",
      "variantOf",
      "variantId",
      "sourceNodeId",
    ]);
  } else {
    layer = Struct.omit(layer, [
      "componentId",
      "componentProps",
      "componentLink",
      "variantOf",
      "variantId",
      "variantProps",
      "instanceOf",
      "overrides",
    ]);
  }

  return layer;
}

function sanitizeComponents(file: DesignFile): DesignFile {
  const hasAnyComponent = file.pages.some((page) =>
    page.layers.some(
      (node) =>
        node.componentId !== undefined ||
        node.variantOf !== undefined ||
        node.instanceOf !== undefined ||
        node.sourceNodeId !== undefined,
    ),
  );

  if (!hasAnyComponent) return file;

  // 1. Deduplicate main componentIds and variantIds deterministically, and fix stray sourceNodeIds.
  const seenMains = new Map<ComponentId, Layer>();
  const seenVariants = new Set<VariantId>();

  let pages = Arr.map(file.pages, (page) => {
    const inInstance = new Set<LayerId>();
    const layers: Layer[] = [];

    for (let node of page.layers) {
      const parentInInstance = node.parent !== null && inInstance.has(node.parent);

      if (parentInInstance && node.sourceNodeId === undefined) {
        // A layer concurrently moved into an instance cannot be an untracked child; reattach to root.
        node = Struct.omit({ ...node, parent: null }, ["pins"]);
      } else if (!parentInInstance && node.sourceNodeId !== undefined) {
        node = Struct.omit(node, ["sourceNodeId"]);
      }

      if (node.componentId !== undefined) {
        if (seenMains.has(node.componentId)) {
          node = Struct.omit(node, ["componentId", "componentProps", "componentLink"]);
        } else {
          seenMains.set(node.componentId, node);
        }
      }

      if (node.variantOf !== undefined && node.variantId !== undefined) {
        if (seenVariants.has(node.variantId)) {
          node = ordinaryLayer(node);
        } else {
          seenVariants.add(node.variantId);
        }
      }

      if (node.instanceOf !== undefined || (node.parent !== null && inInstance.has(node.parent))) {
        inInstance.add(node.id);
      }

      layers.push(node);
    }

    return { ...page, layers };
  });

  // 2. Break any component dependency cycles (main A containing instance of B, B containing A).
  const deps = new Map<ComponentId, Set<ComponentId>>();
  const ownerOf = new Map<LayerId, ComponentId>();

  for (const page of pages) {
    for (const node of page.layers) {
      const parentOwner = node.parent === null ? undefined : ownerOf.get(node.parent);
      const own = node.componentId ?? node.variantOf;
      const target = own ?? node.instanceOf;

      if (parentOwner !== undefined && target !== undefined) {
        const edges = deps.get(parentOwner) ?? new Set<ComponentId>();
        edges.add(target);
        deps.set(parentOwner, edges);
      }

      const owner = own ?? parentOwner;

      if (owner !== undefined) ownerOf.set(node.id, owner);
    }
  }

  const cyclicTargets = new Set<string>();
  const visiting = new Set<ComponentId>();
  const visited = new Set<ComponentId>();

  function dfsCycle(id: ComponentId): void {
    visiting.add(id);
    const children = [...(deps.get(id) ?? [])].toSorted(stableCompare);

    for (const child of children) {
      if (visiting.has(child)) {
        cyclicTargets.add(id + "->" + child);
      } else if (!visited.has(child)) {
        dfsCycle(child);
      }
    }

    visiting.delete(id);
    visited.add(id);
  }

  for (const id of [...seenMains.keys()].toSorted(stableCompare)) {
    if (!visited.has(id)) dfsCycle(id);
  }

  if (cyclicTargets.size > 0) {
    pages = Arr.map(pages, (page) => {
      const detached = new Set<LayerId>();

      const layers = page.layers.map((node) => {
        if (node.parent !== null && detached.has(node.parent)) {
          detached.add(node.id);

          return ordinaryLayer(node);
        }

        const parentOwner = node.parent === null ? undefined : ownerOf.get(node.parent);

        if (
          parentOwner !== undefined &&
          node.instanceOf !== undefined &&
          cyclicTargets.has(parentOwner + "->" + node.instanceOf)
        ) {
          detached.add(node.id);

          return ordinaryLayer(node);
        }

        return node;
      });

      return { ...page, layers };
    });
  }

  // 3. Clean invalid variantProps keys and colliding variants.
  const variantSignatures = new Map<ComponentId, Set<string>>();

  for (const [id, main] of seenMains.entries()) {
    const sig = variantSignature(main, main);
    variantSignatures.set(id, new Set([sig]));
  }

  pages = Arr.map(pages, (page) => {
    const detachedVariants = new Set<LayerId>();

    const layers = page.layers.map((node) => {
      if (node.parent !== null && detachedVariants.has(node.parent)) {
        detachedVariants.add(node.id);

        return Struct.omit(node, ["slotId"]);
      }

      const target = node.variantOf ?? node.instanceOf;

      if (target === undefined) return node;
      const main = seenMains.get(target);

      if (main === undefined) return node;

      if (node.variantProps !== undefined) {
        const validAxes = new Map<string, ComponentPropId>();

        for (const prop of main.componentProps ?? []) {
          if (prop.kind === "variant") validAxes.set(prop.id, prop.id);
        }

        const filteredEntries: [ComponentPropId, string][] = [];

        for (const [k, v] of Object.entries(node.variantProps)) {
          const propId = validAxes.get(k);

          if (propId !== undefined) filteredEntries.push([propId, v]);
        }

        const nextProps =
          filteredEntries.length === 0 ? undefined : Object.fromEntries(filteredEntries);

        node =
          nextProps === undefined
            ? Struct.omit(node, ["variantProps"])
            : { ...node, variantProps: nextProps };
      }

      if (node.variantOf !== undefined) {
        const sigs = variantSignatures.get(target) ?? new Set<string>();
        const sig = variantSignature(main, node);

        if (sigs.has(sig)) {
          detachedVariants.add(node.id);

          return ordinaryLayer(node);
        }

        sigs.add(sig);
        variantSignatures.set(target, sigs);
      }

      return node;
    });

    return { ...page, layers };
  });

  const candidate: DesignFile = { ...file, pages };
  const propagated = propagateComponents(candidate, candidate);

  if (validComponents(propagated.pages)) return propagated;

  // Deterministic fallback: detach all instances and variants if an edge case still fails validation.
  const fallbackPages = Arr.map(candidate.pages, (page) => ({
    ...page,
    layers: page.layers.map((node) =>
      node.instanceOf !== undefined ||
      node.variantOf !== undefined ||
      node.sourceNodeId !== undefined
        ? ordinaryLayer(node)
        : node,
    ),
  }));

  return { ...candidate, pages: fallbackPages };
}

function variantSignature(main: Layer, frame: Layer): string {
  const axes = (main.componentProps ?? [])
    .filter((prop) => prop.kind === "variant")
    .toSorted((a, b) => stableCompare(a.id, b.id));

  return axes
    .map((axis) => axis.id + "=" + (frame.variantProps?.[axis.id] ?? axis.defaultValue))
    .join("|");
}

function reconcileAllTokens(file: DesignFile): DesignFile {
  const colors = new Map((file.colorTokens ?? []).map((t) => [t.id, t]));
  const types = new Map((file.typographyTokens ?? []).map((t) => [t.id, t]));
  const numbers = new Map((file.numberVariables ?? []).map((t) => [t.id, t]));
  const validModes = new Set((file.themeModes ?? []).map((m) => m.id));

  const pages = Arr.map(file.pages, (page) => {
    const modes = layerModes(page.layers, file.themeMode, validModes);

    const layers = page.layers.map((layer) => {
      const mode = modes.get(layer.id) ?? null;
      let next = layer;

      if (next.fillToken !== undefined) {
        const token = colors.get(next.fillToken);

        if (token === undefined || next.group === true || !Predicate.isString(next.fill)) {
          next = Struct.omit(next, ["fillToken"]);
        } else {
          const resolved = tokenValue(token, mode);

          if (resolved.toLowerCase() !== next.fill.toLowerCase()) {
            next = { ...next, fill: resolved };
          }

          if (!validFillToken(next, colors, mode)) next = Struct.omit(next, ["fillToken"]);
        }
      }

      if (next.typographyToken !== undefined) {
        const token = types.get(next.typographyToken);

        if (token === undefined || next.kind !== "Text") {
          next = Struct.omit(next, ["typographyToken"]);
        } else {
          const resolved = tokenValue(token, mode);

          if (!validTypographyToken(next, types, mode)) {
            next = {
              ...next,
              fontSize: resolved.fontSize,
              typography: resolved.typography,
              bold: resolved.typography.weight >= 700,
            };
          }

          if (!validTypographyToken(next, types, mode))
            next = Struct.omit(next, ["typographyToken"]);
        }
      }

      const bindings = next.numberBindings;

      if (bindings !== undefined) {
        const kept: Partial<Record<NumberProperty, NumberVariableId>> = {};
        let hasAny = false;

        for (const prop of numberProperties) {
          const id = bindings[prop];

          if (id === undefined) continue;
          const variable = numbers.get(id);

          if (
            variable === undefined ||
            ((prop === "width" || prop === "height") && !canSize(variable)) ||
            numberValue(next, prop) === undefined
          ) {
            continue;
          }

          const resolved = tokenValue(variable, mode);

          if (numberValue(next, prop) !== resolved) {
            next = assignNumberProp(next, prop, resolved);
          }

          const testLayer: Layer = { ...next, numberBindings: { ...kept, [prop]: id } };

          if (validNumberBinding(testLayer, prop, numbers, mode)) {
            kept[prop] = id;
            hasAny = true;
          }
        }

        next = hasAny ? { ...next, numberBindings: kept } : Struct.omit(next, ["numberBindings"]);
      }

      return next;
    });

    return { ...page, layers };
  });

  return { ...file, pages };
}

/**
 * Deterministically project any `Replica` into a valid `DesignFile` guaranteed to pass
 * `designSchema`.
 */
export function normalizeReplica(replica: Replica, preferredActivePageId?: PageId): DesignFile {
  // 1. Pages & dividers
  const combined: (
    | {
        readonly kind: "page";
        readonly id: PageId;
        readonly order: OrderKey;
        readonly record: PageRecord;
      }
    | {
        readonly kind: "divider";
        readonly id: DividerId;
        readonly order: OrderKey;
        readonly record: DividerRecord;
      }
  )[] = [];

  for (const page of Object.values(replica.pages)) {
    if (page.alive) combined.push({ kind: "page", id: page.id, order: page.order, record: page });
  }

  for (const div of Object.values(replica.dividers)) {
    if (div.alive) combined.push({ kind: "divider", id: div.id, order: div.order, record: div });
  }

  combined.sort((a, b) => {
    const ord = compareOrderKeys(a.order, b.order);

    if (ord !== 0) return ord;

    if (a.kind !== b.kind) return a.kind === "page" ? -1 : 1;

    return stableCompare(a.id, b.id);
  });

  const pageEntries: {
    readonly id: PageId;
    readonly name: string;
    readonly icon?: PageRecord["icon"];
  }[] = [];

  const pageIdSet = new Set<string>();

  for (const entry of combined) {
    if (entry.kind === "page") {
      pageEntries.push({
        id: entry.id,
        name: entry.record.name.trim() || "Page",
        ...(entry.record.icon !== undefined && { icon: entry.record.icon }),
      });
      pageIdSet.add(entry.id);
    }
  }

  if (pageEntries.length === 0) {
    const fallbackId = PageId.make("canvas");
    pageEntries.push({ id: fallbackId, name: "Canvas" });
    pageIdSet.add(fallbackId);
  }

  const dividers: { readonly id: DividerId; readonly index: number }[] = [];
  const seenDividerIds = new Set<string>();
  let listIndex = 0;

  if (combined.some((e) => e.kind === "page")) {
    for (const entry of combined) {
      if (entry.kind === "page") {
        listIndex += 1;
      } else if (!pageIdSet.has(entry.id) && !seenDividerIds.has(entry.id)) {
        dividers.push({ id: entry.id, index: listIndex });
        seenDividerIds.add(entry.id);
        listIndex += 1;
      }
    }
  }

  const firstPage = pageEntries[0];

  if (firstPage === undefined) {
    // Guaranteed non-empty by the fallback above.
    throw new Error("Expected at least one page after normalization");
  }

  const activePageId =
    preferredActivePageId !== undefined && pageIdSet.has(preferredActivePageId)
      ? preferredActivePageId
      : firstPage.id;

  // 2. Theme modes
  const aliveModes = Object.values(replica.themeModes)
    .filter((mode) => mode.alive)
    .toSorted(compareByOrderThenId);

  const takenModeNames = new Set<string>();
  const themeModes: ThemeMode[] = [];
  const validModeIds = new Set<ThemeModeId>();

  for (const mode of aliveModes) {
    const name = uniqueName(mode.name, takenModeNames, (candidate) =>
      /^(base|inherit)$/i.test(candidate),
    );

    themeModes.push({ id: mode.id, name });
    validModeIds.add(mode.id);
  }

  const docThemeMode =
    replica.themeMode !== undefined && validModeIds.has(replica.themeMode)
      ? replica.themeMode
      : undefined;

  // 3. Tokens
  const colorTokens: ColorToken[] = normalizeTokenFamily(
    Object.values(replica.colorTokens),
    validModeIds,
  );

  const typographyTokens: TypographyToken[] = normalizeTokenFamily(
    Object.values(replica.typographyTokens),
    validModeIds,
  );

  const numberVariables: NumberVariable[] = normalizeTokenFamily(
    Object.values(replica.numberVariables),
    validModeIds,
  );

  // 4. Layers: resolve pageId, nearest surviving ancestor, and break any residual cycles.
  const aliveLayers = new Map<LayerId, LayerRecord>();

  for (const rec of Object.values(replica.layers)) {
    if (rec.alive) aliveLayers.set(rec.id, rec);
  }

  const resolvedPage = new Map<LayerId, PageId>();
  const resolvedParent = new Map<LayerId, LayerId | null>();

  for (const rec of aliveLayers.values()) {
    const onValidPage = pageIdSet.has(rec.pageId);
    const targetPage = onValidPage ? rec.pageId : firstPage.id;
    resolvedPage.set(rec.id, targetPage);

    if (!onValidPage || rec.parent === null) {
      resolvedParent.set(rec.id, null);
      continue;
    }

    const visited = new Set<LayerId>([rec.id]);
    let cursor: LayerId | null = rec.parent;
    let found: LayerId | null = null;

    while (cursor !== null) {
      if (visited.has(cursor)) break;
      visited.add(cursor);
      const ancestor: LayerRecord | undefined = replica.layers[cursor];

      if (ancestor === undefined) break;

      if (ancestor.alive && ancestor.fields.kind === "Frame" && ancestor.pageId === targetPage) {
        found = ancestor.id;
        break;
      }

      // Walk through tombstoned ancestors to find the nearest surviving ancestor frame.
      cursor = ancestor.parent;
    }

    resolvedParent.set(rec.id, found);
  }

  // Break any residual parent cycles deterministically by breaking the highest (parentSeq, id).
  const sortedLayerIds = [...aliveLayers.keys()].toSorted(stableCompare);

  for (const startId of sortedLayerIds) {
    const path: LayerId[] = [];
    const seen = new Map<LayerId, number>();
    let cursor: LayerId | null = startId;

    while (cursor !== null) {
      const cycleAt = seen.get(cursor);

      if (cycleAt !== undefined) {
        const cycle = path.slice(cycleAt);
        let victim = cycle[0];

        for (const candidate of cycle) {
          if (victim === undefined) {
            victim = candidate;
            continue;
          }

          const a = aliveLayers.get(candidate);
          const b = aliveLayers.get(victim);
          const seqA = a?.parentSeq ?? 0;
          const seqB = b?.parentSeq ?? 0;

          if (seqA > seqB || (seqA === seqB && stableCompare(candidate, victim) > 0)) {
            victim = candidate;
          }
        }

        if (victim !== undefined) resolvedParent.set(victim, null);
        break;
      }

      seen.set(cursor, path.length);
      path.push(cursor);
      cursor = resolvedParent.get(cursor) ?? null;
    }
  }

  // 5. Build pre-order DFS layer arrays per page.
  const pageChildren = new Map<PageId, Map<LayerId | null, LayerRecord[]>>();

  for (const entry of pageEntries) pageChildren.set(entry.id, new Map());

  for (const rec of aliveLayers.values()) {
    const pageId = resolvedPage.get(rec.id) ?? firstPage.id;
    const parent = resolvedParent.get(rec.id) ?? null;
    const map = pageChildren.get(pageId);

    if (map === undefined) continue;
    const list = map.get(parent) ?? [];
    list.push(rec);
    map.set(parent, list);
  }

  const builtPages = pageEntries.map((entry) => {
    const map = pageChildren.get(entry.id) ?? new Map<LayerId | null, LayerRecord[]>();

    for (const siblings of map.values()) siblings.sort(compareByOrderThenId);

    const ordered: Layer[] = [];

    function visit(parent: LayerId | null): void {
      const siblings = map.get(parent);

      if (siblings === undefined) return;

      for (const rec of siblings) {
        ordered.push(sanitizeLayerFields(rec.id, parent, rec.fields, validModeIds));
        visit(rec.id);
      }
    }

    visit(null);

    return entry.icon === undefined
      ? { id: entry.id, name: entry.name, layers: ordered }
      : { id: entry.id, name: entry.name, icon: entry.icon, layers: ordered };
  });

  if (!Arr.isArrayNonEmpty(builtPages)) {
    throw new Error("Expected non-empty normalized pages");
  }

  const baseFile: DesignFile = {
    version: 2,
    name: replica.name,
    activePageId,
    pages: builtPages,
    ...(dividers.length > 0 && { dividers }),
    ...(themeModes.length > 0 && { themeModes }),
    ...(docThemeMode !== undefined && { themeMode: docThemeMode }),
    ...(numberVariables.length > 0 && { numberVariables }),
    ...(colorTokens.length > 0 && { colorTokens }),
    ...(typographyTokens.length > 0 && { typographyTokens }),
  };

  return reconcileAllTokens(sanitizeComponents(baseFile));
}

/** Alias for `normalizeReplica` when projecting a replica to a `DesignFile`. */
export function replicaToDesign(replica: Replica, preferredActivePageId?: PageId): DesignFile {
  return normalizeReplica(replica, preferredActivePageId);
}

/** Single-register before/after entry used for operation-based undo and redo. */
export type RegisterDelta =
  | { readonly kind: "doc.name"; readonly expected: string; readonly restore: string }
  | {
      readonly kind: "doc.themeMode";
      readonly expected: ThemeModeId | null;
      readonly restore: ThemeModeId | null;
    }
  | {
      readonly kind: "page.alive";
      readonly id: PageId;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot?: PageRecord;
    }
  | {
      readonly kind: "page.name";
      readonly id: PageId;
      readonly expected: string;
      readonly restore: string;
    }
  | {
      readonly kind: "page.icon";
      readonly id: PageId;
      readonly expected: NonNullable<PageRecord["icon"]> | null;
      readonly restore: NonNullable<PageRecord["icon"]> | null;
    }
  | {
      readonly kind: "page.order";
      readonly id: PageId;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    }
  | {
      readonly kind: "divider.alive";
      readonly id: DividerId;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot?: DividerRecord;
    }
  | {
      readonly kind: "divider.order";
      readonly id: DividerId;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    }
  | {
      readonly kind: "themeMode.alive";
      readonly id: ThemeModeId;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot?: ThemeModeRecord;
    }
  | {
      readonly kind: "themeMode.name";
      readonly id: ThemeModeId;
      readonly expected: string;
      readonly restore: string;
    }
  | {
      readonly kind: "themeMode.order";
      readonly id: ThemeModeId;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    }
  | {
      readonly kind: "colorToken.alive";
      readonly id: ColorTokenId;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot?: ColorTokenRecord;
    }
  | {
      readonly kind: "colorToken.name";
      readonly id: ColorTokenId;
      readonly expected: string;
      readonly restore: string;
    }
  | {
      readonly kind: "colorToken.alias";
      readonly id: ColorTokenId;
      readonly expected: ColorTokenId | null;
      readonly restore: ColorTokenId | null;
    }
  | {
      readonly kind: "colorToken.value";
      readonly id: ColorTokenId;
      readonly expected: ColorToken["value"];
      readonly restore: ColorToken["value"];
    }
  | {
      readonly kind: "colorToken.overrides";
      readonly id: ColorTokenId;
      readonly expected: NonNullable<ColorToken["overrides"]> | null;
      readonly restore: NonNullable<ColorToken["overrides"]> | null;
    }
  | {
      readonly kind: "colorToken.order";
      readonly id: ColorTokenId;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    }
  | {
      readonly kind: "typographyToken.alive";
      readonly id: TypographyTokenId;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot?: TypographyTokenRecord;
    }
  | {
      readonly kind: "typographyToken.name";
      readonly id: TypographyTokenId;
      readonly expected: string;
      readonly restore: string;
    }
  | {
      readonly kind: "typographyToken.alias";
      readonly id: TypographyTokenId;
      readonly expected: TypographyTokenId | null;
      readonly restore: TypographyTokenId | null;
    }
  | {
      readonly kind: "typographyToken.value";
      readonly id: TypographyTokenId;
      readonly expected: TypographyToken["value"];
      readonly restore: TypographyToken["value"];
    }
  | {
      readonly kind: "typographyToken.overrides";
      readonly id: TypographyTokenId;
      readonly expected: NonNullable<TypographyToken["overrides"]> | null;
      readonly restore: NonNullable<TypographyToken["overrides"]> | null;
    }
  | {
      readonly kind: "typographyToken.order";
      readonly id: TypographyTokenId;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    }
  | {
      readonly kind: "numberVariable.alive";
      readonly id: NumberVariableId;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot?: NumberVariableRecord;
    }
  | {
      readonly kind: "numberVariable.name";
      readonly id: NumberVariableId;
      readonly expected: string;
      readonly restore: string;
    }
  | {
      readonly kind: "numberVariable.alias";
      readonly id: NumberVariableId;
      readonly expected: NumberVariableId | null;
      readonly restore: NumberVariableId | null;
    }
  | {
      readonly kind: "numberVariable.value";
      readonly id: NumberVariableId;
      readonly expected: NumberVariable["value"];
      readonly restore: NumberVariable["value"];
    }
  | {
      readonly kind: "numberVariable.overrides";
      readonly id: NumberVariableId;
      readonly expected: NonNullable<NumberVariable["overrides"]> | null;
      readonly restore: NonNullable<NumberVariable["overrides"]> | null;
    }
  | {
      readonly kind: "numberVariable.order";
      readonly id: NumberVariableId;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    }
  | {
      readonly kind: "layer.alive";
      readonly id: LayerId;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot?: LayerRecord;
    }
  | {
      readonly kind: "layer.pageId";
      readonly id: LayerId;
      readonly expected: PageId;
      readonly restore: PageId;
    }
  | {
      readonly kind: "layer.parent";
      readonly id: LayerId;
      readonly expected: LayerId | null;
      readonly restore: LayerId | null;
    }
  | {
      readonly kind: "layer.order";
      readonly id: LayerId;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    }
  | {
      readonly kind: "layer.field";
      readonly id: LayerId;
      readonly field: LayerFieldSet["field"];
      readonly expected: LayerFieldSet | null;
      readonly restore: LayerFieldSet | null;
    };

/**
 * Capture the per-register undo deltas for a local `SyncPatch` applied to `before`.
 */
export function captureUndoEntry(before: Replica, patch: SyncPatch): readonly RegisterDelta[] {
  const deltas: RegisterDelta[] = [];

  for (const op of patch.ops) {
    switch (op.op) {
      case "doc.name":
        deltas.push({ kind: "doc.name", expected: op.value, restore: before.name });
        break;
      case "doc.themeMode":
        deltas.push({
          kind: "doc.themeMode",
          expected: op.value,
          restore: before.themeMode ?? null,
        });
        break;
      case "page.create":
        deltas.push({
          kind: "page.alive",
          id: op.id,
          expected: true,
          restore: false,
          snapshot:
            op.icon === undefined
              ? { id: op.id, alive: true, name: op.name, order: op.order }
              : { id: op.id, alive: true, name: op.name, icon: op.icon, order: op.order },
        });
        break;
      case "page.alive": {
        const cur = before.pages[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "page.alive",
            id: op.id,
            expected: op.value,
            restore: cur.alive,
            snapshot: cur,
          });
        }

        break;
      }

      case "page.name": {
        const cur = before.pages[op.id];

        if (cur !== undefined)
          deltas.push({ kind: "page.name", id: op.id, expected: op.value, restore: cur.name });
        break;
      }

      case "page.icon": {
        const cur = before.pages[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "page.icon",
            id: op.id,
            expected: op.value,
            restore: cur.icon ?? null,
          });
        }

        break;
      }

      case "page.order": {
        const cur = before.pages[op.id];

        if (cur !== undefined)
          deltas.push({ kind: "page.order", id: op.id, expected: op.value, restore: cur.order });
        break;
      }

      case "divider.create":
        deltas.push({
          kind: "divider.alive",
          id: op.id,
          expected: true,
          restore: false,
          snapshot: { id: op.id, alive: true, order: op.order },
        });
        break;
      case "divider.alive": {
        const cur = before.dividers[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "divider.alive",
            id: op.id,
            expected: op.value,
            restore: cur.alive,
            snapshot: cur,
          });
        }

        break;
      }

      case "divider.order": {
        const cur = before.dividers[op.id];

        if (cur !== undefined)
          deltas.push({ kind: "divider.order", id: op.id, expected: op.value, restore: cur.order });
        break;
      }

      case "themeMode.create":
        deltas.push({
          kind: "themeMode.alive",
          id: op.id,
          expected: true,
          restore: false,
          snapshot: { id: op.id, alive: true, name: op.name, order: op.order },
        });
        break;
      case "themeMode.alive": {
        const cur = before.themeModes[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "themeMode.alive",
            id: op.id,
            expected: op.value,
            restore: cur.alive,
            snapshot: cur,
          });
        }

        break;
      }

      case "themeMode.name": {
        const cur = before.themeModes[op.id];

        if (cur !== undefined)
          deltas.push({ kind: "themeMode.name", id: op.id, expected: op.value, restore: cur.name });
        break;
      }

      case "themeMode.order": {
        const cur = before.themeModes[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "themeMode.order",
            id: op.id,
            expected: op.value,
            restore: cur.order,
          });
        }

        break;
      }

      case "colorToken.create":
        deltas.push({
          kind: "colorToken.alive",
          id: op.id,
          expected: true,
          restore: false,
          snapshot: {
            id: op.id,
            alive: true,
            name: op.name,
            ...(op.alias !== undefined && { alias: op.alias }),
            value: op.value,
            ...(op.overrides !== undefined && { overrides: op.overrides }),
            order: op.order,
          },
        });
        break;
      case "colorToken.alive": {
        const cur = before.colorTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "colorToken.alive",
            id: op.id,
            expected: op.value,
            restore: cur.alive,
            snapshot: cur,
          });
        }

        break;
      }

      case "colorToken.name": {
        const cur = before.colorTokens[op.id];

        if (cur !== undefined)
          deltas.push({
            kind: "colorToken.name",
            id: op.id,
            expected: op.value,
            restore: cur.name,
          });
        break;
      }

      case "colorToken.alias": {
        const cur = before.colorTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "colorToken.alias",
            id: op.id,
            expected: op.value,
            restore: cur.alias ?? null,
          });
        }

        break;
      }

      case "colorToken.value": {
        const cur = before.colorTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "colorToken.value",
            id: op.id,
            expected: op.value,
            restore: cur.value,
          });
        }

        break;
      }

      case "colorToken.overrides": {
        const cur = before.colorTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "colorToken.overrides",
            id: op.id,
            expected: op.value,
            restore: cur.overrides ?? null,
          });
        }

        break;
      }

      case "colorToken.order": {
        const cur = before.colorTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "colorToken.order",
            id: op.id,
            expected: op.value,
            restore: cur.order,
          });
        }

        break;
      }

      case "typographyToken.create":
        deltas.push({
          kind: "typographyToken.alive",
          id: op.id,
          expected: true,
          restore: false,
          snapshot: {
            id: op.id,
            alive: true,
            name: op.name,
            ...(op.alias !== undefined && { alias: op.alias }),
            value: op.value,
            ...(op.overrides !== undefined && { overrides: op.overrides }),
            order: op.order,
          },
        });
        break;
      case "typographyToken.alive": {
        const cur = before.typographyTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "typographyToken.alive",
            id: op.id,
            expected: op.value,
            restore: cur.alive,
            snapshot: cur,
          });
        }

        break;
      }

      case "typographyToken.name": {
        const cur = before.typographyTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "typographyToken.name",
            id: op.id,
            expected: op.value,
            restore: cur.name,
          });
        }

        break;
      }

      case "typographyToken.alias": {
        const cur = before.typographyTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "typographyToken.alias",
            id: op.id,
            expected: op.value,
            restore: cur.alias ?? null,
          });
        }

        break;
      }

      case "typographyToken.value": {
        const cur = before.typographyTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "typographyToken.value",
            id: op.id,
            expected: op.value,
            restore: cur.value,
          });
        }

        break;
      }

      case "typographyToken.overrides": {
        const cur = before.typographyTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "typographyToken.overrides",
            id: op.id,
            expected: op.value,
            restore: cur.overrides ?? null,
          });
        }

        break;
      }

      case "typographyToken.order": {
        const cur = before.typographyTokens[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "typographyToken.order",
            id: op.id,
            expected: op.value,
            restore: cur.order,
          });
        }

        break;
      }

      case "numberVariable.create":
        deltas.push({
          kind: "numberVariable.alive",
          id: op.id,
          expected: true,
          restore: false,
          snapshot: {
            id: op.id,
            alive: true,
            name: op.name,
            ...(op.alias !== undefined && { alias: op.alias }),
            value: op.value,
            ...(op.overrides !== undefined && { overrides: op.overrides }),
            order: op.order,
          },
        });
        break;
      case "numberVariable.alive": {
        const cur = before.numberVariables[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "numberVariable.alive",
            id: op.id,
            expected: op.value,
            restore: cur.alive,
            snapshot: cur,
          });
        }

        break;
      }

      case "numberVariable.name": {
        const cur = before.numberVariables[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "numberVariable.name",
            id: op.id,
            expected: op.value,
            restore: cur.name,
          });
        }

        break;
      }

      case "numberVariable.alias": {
        const cur = before.numberVariables[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "numberVariable.alias",
            id: op.id,
            expected: op.value,
            restore: cur.alias ?? null,
          });
        }

        break;
      }

      case "numberVariable.value": {
        const cur = before.numberVariables[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "numberVariable.value",
            id: op.id,
            expected: op.value,
            restore: cur.value,
          });
        }

        break;
      }

      case "numberVariable.overrides": {
        const cur = before.numberVariables[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "numberVariable.overrides",
            id: op.id,
            expected: op.value,
            restore: cur.overrides ?? null,
          });
        }

        break;
      }

      case "numberVariable.order": {
        const cur = before.numberVariables[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "numberVariable.order",
            id: op.id,
            expected: op.value,
            restore: cur.order,
          });
        }

        break;
      }

      case "layer.create":
        deltas.push({
          kind: "layer.alive",
          id: op.id,
          expected: true,
          restore: false,
          snapshot: {
            id: op.id,
            alive: true,
            pageId: op.pageId,
            parent: op.parent,
            order: op.order,
            parentSeq: ServerSeq.make(0),
            fields: op.fields,
          },
        });
        break;
      case "layer.alive": {
        const cur = before.layers[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "layer.alive",
            id: op.id,
            expected: op.value,
            restore: cur.alive,
            snapshot: cur,
          });
        }

        break;
      }

      case "layer.pageId": {
        const cur = before.layers[op.id];

        if (cur !== undefined)
          deltas.push({ kind: "layer.pageId", id: op.id, expected: op.value, restore: cur.pageId });
        break;
      }

      case "layer.parent": {
        const cur = before.layers[op.id];

        if (cur !== undefined)
          deltas.push({ kind: "layer.parent", id: op.id, expected: op.value, restore: cur.parent });
        break;
      }

      case "layer.order": {
        const cur = before.layers[op.id];

        if (cur !== undefined)
          deltas.push({ kind: "layer.order", id: op.id, expected: op.value, restore: cur.order });
        break;
      }

      case "layer.set": {
        const cur = before.layers[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "layer.field",
            id: op.id,
            field: op.set.field,
            expected: op.set,
            restore: readLayerField(cur.fields, op.set.field) ?? null,
          });
        }

        break;
      }

      case "layer.unset": {
        const cur = before.layers[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "layer.field",
            id: op.id,
            field: op.field,
            expected: null,
            restore: readLayerField(cur.fields, op.field) ?? null,
          });
        }

        break;
      }
    }
  }

  return deltas;
}

/** Result of computing an operation-based undo or redo patch against the live replica. */
export type UndoPatchResult = {
  readonly patch: SyncPatch;
  readonly inverse: readonly RegisterDelta[];
};

/**
 * Build an undo/redo `SyncPatch` that writes back ONLY registers whose current value in
 * `current` still equals the value the local edit wrote (`expected`). Never reverts another
 * collaborator's edit.
 */
export function buildUndoPatch(
  current: Replica,
  deltas: readonly RegisterDelta[],
  opId: OpId,
): UndoPatchResult {
  const ops: PatchOp[] = [];
  const inverse: RegisterDelta[] = [];

  for (const delta of deltas) {
    switch (delta.kind) {
      case "doc.name":
        if (current.name === delta.expected) {
          ops.push({ op: "doc.name", value: delta.restore });
          inverse.push({ kind: "doc.name", expected: delta.restore, restore: delta.expected });
        }

        break;
      case "doc.themeMode":
        if ((current.themeMode ?? null) === delta.expected) {
          ops.push({ op: "doc.themeMode", value: delta.restore });
          inverse.push({
            kind: "doc.themeMode",
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      case "page.alive": {
        const cur = current.pages[delta.id];
        const curAlive = cur?.alive ?? false;

        if (curAlive === delta.expected) {
          if (delta.restore && cur === undefined && delta.snapshot !== undefined) {
            const snap = delta.snapshot;
            ops.push(
              snap.icon === undefined
                ? { op: "page.create", id: snap.id, name: snap.name, order: snap.order }
                : {
                    op: "page.create",
                    id: snap.id,
                    name: snap.name,
                    icon: snap.icon,
                    order: snap.order,
                  },
            );
          } else {
            ops.push({ op: "page.alive", id: delta.id, value: delta.restore });
          }

          inverse.push({
            kind: "page.alive",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
            ...(cur !== undefined
              ? { snapshot: cur }
              : delta.snapshot !== undefined
                ? { snapshot: delta.snapshot }
                : {}),
          });
        }

        break;
      }

      case "page.name": {
        const cur = current.pages[delta.id];

        if (cur !== undefined && cur.name === delta.expected) {
          ops.push({ op: "page.name", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "page.name",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "page.icon": {
        const cur = current.pages[delta.id];

        if (cur !== undefined && (cur.icon ?? null) === delta.expected) {
          ops.push({ op: "page.icon", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "page.icon",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "page.order": {
        const cur = current.pages[delta.id];

        if (cur !== undefined && cur.order === delta.expected) {
          ops.push({ op: "page.order", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "page.order",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "divider.alive": {
        const cur = current.dividers[delta.id];
        const curAlive = cur?.alive ?? false;

        if (curAlive === delta.expected) {
          if (delta.restore && cur === undefined && delta.snapshot !== undefined) {
            ops.push({
              op: "divider.create",
              id: delta.snapshot.id,
              order: delta.snapshot.order,
            });
          } else {
            ops.push({ op: "divider.alive", id: delta.id, value: delta.restore });
          }

          inverse.push({
            kind: "divider.alive",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
            ...(cur !== undefined
              ? { snapshot: cur }
              : delta.snapshot !== undefined
                ? { snapshot: delta.snapshot }
                : {}),
          });
        }

        break;
      }

      case "divider.order": {
        const cur = current.dividers[delta.id];

        if (cur !== undefined && cur.order === delta.expected) {
          ops.push({ op: "divider.order", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "divider.order",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "themeMode.alive": {
        const cur = current.themeModes[delta.id];
        const curAlive = cur?.alive ?? false;

        if (curAlive === delta.expected) {
          if (delta.restore && cur === undefined && delta.snapshot !== undefined) {
            ops.push({
              op: "themeMode.create",
              id: delta.snapshot.id,
              name: delta.snapshot.name,
              order: delta.snapshot.order,
            });
          } else {
            ops.push({ op: "themeMode.alive", id: delta.id, value: delta.restore });
          }

          inverse.push({
            kind: "themeMode.alive",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
            ...(cur !== undefined
              ? { snapshot: cur }
              : delta.snapshot !== undefined
                ? { snapshot: delta.snapshot }
                : {}),
          });
        }

        break;
      }

      case "themeMode.name": {
        const cur = current.themeModes[delta.id];

        if (cur !== undefined && cur.name === delta.expected) {
          ops.push({ op: "themeMode.name", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "themeMode.name",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "themeMode.order": {
        const cur = current.themeModes[delta.id];

        if (cur !== undefined && cur.order === delta.expected) {
          ops.push({ op: "themeMode.order", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "themeMode.order",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "colorToken.alive": {
        const cur = current.colorTokens[delta.id];
        const curAlive = cur?.alive ?? false;

        if (curAlive === delta.expected) {
          if (delta.restore && cur === undefined && delta.snapshot !== undefined) {
            const snap = delta.snapshot;
            ops.push({
              op: "colorToken.create",
              id: snap.id,
              name: snap.name,
              ...(snap.alias !== undefined && { alias: snap.alias }),
              value: snap.value,
              ...(snap.overrides !== undefined && { overrides: snap.overrides }),
              order: snap.order,
            });
          } else {
            ops.push({ op: "colorToken.alive", id: delta.id, value: delta.restore });
          }

          inverse.push({
            kind: "colorToken.alive",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
            ...(cur !== undefined
              ? { snapshot: cur }
              : delta.snapshot !== undefined
                ? { snapshot: delta.snapshot }
                : {}),
          });
        }

        break;
      }

      case "colorToken.name": {
        const cur = current.colorTokens[delta.id];

        if (cur !== undefined && cur.name === delta.expected) {
          ops.push({ op: "colorToken.name", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "colorToken.name",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "colorToken.alias": {
        const cur = current.colorTokens[delta.id];

        if (cur !== undefined && (cur.alias ?? null) === delta.expected) {
          ops.push({ op: "colorToken.alias", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "colorToken.alias",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "colorToken.value": {
        const cur = current.colorTokens[delta.id];

        if (cur !== undefined && cur.value === delta.expected) {
          ops.push({ op: "colorToken.value", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "colorToken.value",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "colorToken.overrides": {
        const cur = current.colorTokens[delta.id];

        if (
          cur !== undefined &&
          equalColorValue(
            { value: "", ...(cur.overrides !== undefined && { overrides: cur.overrides }) },
            { value: "", ...(delta.expected !== null && { overrides: delta.expected }) },
          )
        ) {
          ops.push({ op: "colorToken.overrides", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "colorToken.overrides",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "colorToken.order": {
        const cur = current.colorTokens[delta.id];

        if (cur !== undefined && cur.order === delta.expected) {
          ops.push({ op: "colorToken.order", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "colorToken.order",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "typographyToken.alive": {
        const cur = current.typographyTokens[delta.id];
        const curAlive = cur?.alive ?? false;

        if (curAlive === delta.expected) {
          if (delta.restore && cur === undefined && delta.snapshot !== undefined) {
            const snap = delta.snapshot;
            ops.push({
              op: "typographyToken.create",
              id: snap.id,
              name: snap.name,
              ...(snap.alias !== undefined && { alias: snap.alias }),
              value: snap.value,
              ...(snap.overrides !== undefined && { overrides: snap.overrides }),
              order: snap.order,
            });
          } else {
            ops.push({ op: "typographyToken.alive", id: delta.id, value: delta.restore });
          }

          inverse.push({
            kind: "typographyToken.alive",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
            ...(cur !== undefined
              ? { snapshot: cur }
              : delta.snapshot !== undefined
                ? { snapshot: delta.snapshot }
                : {}),
          });
        }

        break;
      }

      case "typographyToken.name": {
        const cur = current.typographyTokens[delta.id];

        if (cur !== undefined && cur.name === delta.expected) {
          ops.push({ op: "typographyToken.name", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "typographyToken.name",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "typographyToken.alias": {
        const cur = current.typographyTokens[delta.id];

        if (cur !== undefined && (cur.alias ?? null) === delta.expected) {
          ops.push({ op: "typographyToken.alias", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "typographyToken.alias",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "typographyToken.value": {
        const cur = current.typographyTokens[delta.id];

        if (
          cur !== undefined &&
          equalTypographyValue({ value: cur.value }, { value: delta.expected })
        ) {
          ops.push({ op: "typographyToken.value", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "typographyToken.value",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "typographyToken.overrides": {
        const cur = current.typographyTokens[delta.id];

        if (
          cur !== undefined &&
          equalTypographyValue(
            { value: cur.value, ...(cur.overrides !== undefined && { overrides: cur.overrides }) },
            { value: cur.value, ...(delta.expected !== null && { overrides: delta.expected }) },
          )
        ) {
          ops.push({ op: "typographyToken.overrides", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "typographyToken.overrides",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "typographyToken.order": {
        const cur = current.typographyTokens[delta.id];

        if (cur !== undefined && cur.order === delta.expected) {
          ops.push({ op: "typographyToken.order", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "typographyToken.order",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "numberVariable.alive": {
        const cur = current.numberVariables[delta.id];
        const curAlive = cur?.alive ?? false;

        if (curAlive === delta.expected) {
          if (delta.restore && cur === undefined && delta.snapshot !== undefined) {
            const snap = delta.snapshot;
            ops.push({
              op: "numberVariable.create",
              id: snap.id,
              name: snap.name,
              ...(snap.alias !== undefined && { alias: snap.alias }),
              value: snap.value,
              ...(snap.overrides !== undefined && { overrides: snap.overrides }),
              order: snap.order,
            });
          } else {
            ops.push({ op: "numberVariable.alive", id: delta.id, value: delta.restore });
          }

          inverse.push({
            kind: "numberVariable.alive",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
            ...(cur !== undefined
              ? { snapshot: cur }
              : delta.snapshot !== undefined
                ? { snapshot: delta.snapshot }
                : {}),
          });
        }

        break;
      }

      case "numberVariable.name": {
        const cur = current.numberVariables[delta.id];

        if (cur !== undefined && cur.name === delta.expected) {
          ops.push({ op: "numberVariable.name", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "numberVariable.name",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "numberVariable.alias": {
        const cur = current.numberVariables[delta.id];

        if (cur !== undefined && (cur.alias ?? null) === delta.expected) {
          ops.push({ op: "numberVariable.alias", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "numberVariable.alias",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "numberVariable.value": {
        const cur = current.numberVariables[delta.id];

        if (cur !== undefined && cur.value === delta.expected) {
          ops.push({ op: "numberVariable.value", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "numberVariable.value",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "numberVariable.overrides": {
        const cur = current.numberVariables[delta.id];

        if (
          cur !== undefined &&
          equalNumberValue(
            { value: 0, ...(cur.overrides !== undefined && { overrides: cur.overrides }) },
            { value: 0, ...(delta.expected !== null && { overrides: delta.expected }) },
          )
        ) {
          ops.push({ op: "numberVariable.overrides", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "numberVariable.overrides",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "numberVariable.order": {
        const cur = current.numberVariables[delta.id];

        if (cur !== undefined && cur.order === delta.expected) {
          ops.push({ op: "numberVariable.order", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "numberVariable.order",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "layer.alive": {
        const cur = current.layers[delta.id];
        const curAlive = cur?.alive ?? false;

        if (curAlive === delta.expected) {
          if (delta.restore && cur === undefined && delta.snapshot !== undefined) {
            const snap = delta.snapshot;
            ops.push({
              op: "layer.create",
              id: snap.id,
              pageId: snap.pageId,
              parent: snap.parent,
              order: snap.order,
              fields: snap.fields,
            });
          } else {
            ops.push({ op: "layer.alive", id: delta.id, value: delta.restore });
          }

          inverse.push({
            kind: "layer.alive",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
            ...(cur !== undefined
              ? { snapshot: cur }
              : delta.snapshot !== undefined
                ? { snapshot: delta.snapshot }
                : {}),
          });
        }

        break;
      }

      case "layer.pageId": {
        const cur = current.layers[delta.id];

        if (cur !== undefined && cur.pageId === delta.expected) {
          ops.push({ op: "layer.pageId", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "layer.pageId",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "layer.parent": {
        const cur = current.layers[delta.id];

        if (cur !== undefined && cur.parent === delta.expected) {
          ops.push({ op: "layer.parent", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "layer.parent",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "layer.order": {
        const cur = current.layers[delta.id];

        if (cur !== undefined && cur.order === delta.expected) {
          ops.push({ op: "layer.order", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "layer.order",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "layer.field": {
        const cur = current.layers[delta.id];

        if (cur === undefined) break;
        const currentField = readLayerField(cur.fields, delta.field) ?? null;

        const matches =
          currentField === null && delta.expected === null
            ? true
            : currentField !== null &&
              delta.expected !== null &&
              equalLayerFieldSet(currentField, delta.expected);

        if (!matches) break;

        if (delta.restore !== null) {
          ops.push({ op: "layer.set", id: delta.id, set: delta.restore });
        } else if (isOptionalLayerField(delta.field)) {
          ops.push({ op: "layer.unset", id: delta.id, field: delta.field });
        }

        inverse.push({
          kind: "layer.field",
          id: delta.id,
          field: delta.field,
          expected: delta.restore,
          restore: delta.expected,
        });
        break;
      }
    }
  }

  return { patch: { opId, ops }, inverse };
}
