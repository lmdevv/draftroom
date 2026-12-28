import { Array as Arr, Equal, Option, Predicate, Schema, Struct } from "effect";
import { aliasRoots, type Token } from "./aliases.ts";
import {
  applyFillOp,
  captureFillDelta,
  diffFills,
  diffOpacityLink,
  firstFill,
  firstFillFields,
  opacityState,
  paintOf,
  ownFillUnset,
  ownFillWrite,
  primaryFill,
  replaceFillStack,
  replaceTokenLinks,
  undoFillDelta,
  type FillDelta,
} from "./collab-fills.ts";
import { diffLinks, linkedValue, readLink, writeLink } from "./collab-links.ts";
import {
  endedIn,
  forgetLinks,
  forgetPageLinks,
  hasEndedLink,
  linkedValueFields,
  noModes,
  overrideValues,
  releasePage,
  releaseRecord,
  releaseRecordOnce,
  relinkedFillOps,
  rememberLinks,
  returnedOverride,
  returnPageLinks,
  returnRecordLinks,
  shownModes,
  slotRecords,
  storedModes,
} from "./collab-lost-links.ts";
import { colorPlaces } from "./color-places.ts";
import { svgGroupsAmong, svgGroupTokenProperties } from "./svg-group.ts";
import { planRelinks, type Relink, type RelinkPlan } from "./collab-relink.ts";
import {
  applyStyleOp,
  captureStyleDelta,
  planStyleOps,
  replaceStyles,
  undoStyleDelta,
  type StyleDelta,
} from "./collab-styles.ts";
import {
  dropImpossibleOverrides,
  dropLostOverrideShaderLinks,
  isOwnContentSlot,
  propagateComponents,
  reachableComponents,
  rescueStrandedLayers,
  validComponents,
} from "./components.ts";
import {
  canSize,
  clearThemeTokenOverrides,
  layerModes,
  mapThemeTokenMeta,
  numberProperties,
  numberValue,
  ordinaryLayer,
  textTokenBindingProperties,
  ThemeToken,
  themeTokenValue,
  tokenBindingProperties,
  tokenValue,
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
  type LayoutOverrides,
  type NumberProperty,
  type NumberVariable,
  type NumberVariableId,
  type SlotNumberProperty,
  type SlotTokenProperty,
  type SlotOverrides,
  type ThemeMode,
  type ThemeModeId,
  type ThemeTokenId,
  type TokenBindingProperty,
  type TypographyToken,
  type TypographyTokenId,
  type VariantId,
} from "./model.ts";
import { updateLayers } from "./resize.ts";
import { applyType, assignNumber, assignTokenValues, followThemeTokens } from "./token-links.ts";
import { deleteTokens } from "./token-batch.ts";
import {
  followColorLinkFields,
  followColorTokens,
  followOverrideColorTokens,
  followPageColorToken,
  hasBorderColorLinks,
  hasColorLinks,
  hasNewColorLinks,
  hasNewFillColorLinks,
  hasNewFillPaintColorLinks,
  hasNewOverrideColorLinks,
  hasOverrideColorLinks,
  hasPageColorLink,
  releasePageColorLink,
  withoutNewColorLinks,
  withoutNewFillColorLinks,
  withoutNewOverrideColorLinks,
  withoutPageColorLink,
  type ColorLinkFields,
  type LinkRelease,
} from "./color-links.ts";
import {
  compareByOrderThenId,
  compareOrderKeys,
  initialOrderKeys,
  planOrderKeys,
  stableCompare,
  type OrderKey,
} from "./order-key.ts";
import { samePageFill } from "./page-fill.ts";
import { freezeFill, settleFitted, unmeasured } from "./resize.ts";
import { PageId, pageList, type DesignFile, type DividerId } from "./pages.ts";
import { normalizeOtherStylesDisabled } from "./other-styles.ts";
import { validTextRuns } from "./rich-text.ts";
import {
  allLayerFields,
  allLayerOverrideFields,
  LayerFieldSet,
  LayerOverrideFieldSet,
  NumberVariableRecord,
  optionalLayerFields,
  ServerSeq,
  TypographyTokenRecord,
  type ColorTokenRecord,
  type DividerRecord,
  type LayerFieldsRecord,
  type LayerLink,
  type LayerOverrideFieldKey,
  linkedValues,
  type EndedLink,
  type FillId,
  type KeptOverride,
  type FillWrite,
  type LayerRecord,
  type OpId,
  type OptionalLayerField,
  type OverrideLinkKey,
  type OverrideTokenKey,
  type StoredFill,
  type PageRecord,
  type PatchOp,
  type Replica,
  type SyncPatch,
  type ThemeModeRecord,
  type ThemeTokenOverridesPayload,
  type ThemeTokenRecord,
  type ThemeTokenValuePayload,
} from "./collab-schema.ts";

function isJsonArray(value: Schema.Json): value is Schema.JsonArray {
  return Array.isArray(value);
}

/** Deterministic JSON text with sorted object keys, for comparing or hashing encoded values. */
export function canonicalJson(value: Schema.Json): string {
  if (value === null || Predicate.isBoolean(value) || Predicate.isString(value))
    return JSON.stringify(value);

  if (Predicate.isNumber(value)) return Object.is(value, -0) ? "0" : JSON.stringify(value);

  if (isJsonArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";

  const keys = Object.keys(value).toSorted();
  const entries: string[] = [];

  for (const key of keys) {
    const item = value[key];

    if (item !== undefined) entries.push(JSON.stringify(key) + ":" + canonicalJson(item));
  }

  return "{" + entries.join(",") + "}";
}

const encodeDesignJson = Schema.encodeSync(Schema.fromJsonString(Schema.Any));

/** Deterministic canonical JSON string of a `DesignFile` for byte-equivalent convergence checks. */
export function canonicalDesignJson(design: DesignFile): string {
  const parsed: Schema.Json = Schema.decodeSync(Schema.fromJsonString(Schema.Json))(
    encodeDesignJson(design),
  );

  return canonicalJson(parsed);
}

const equalLayerFieldSet = Schema.toEquivalence(LayerFieldSet);

const equalLayerOverrideFieldSet = Schema.toEquivalence(LayerOverrideFieldSet);

const equalColorValue = (a: ColorToken["value"], b: ColorToken["value"]): boolean => a === b;

const equalColorOverrides = Schema.toEquivalence(
  Schema.Array(Schema.Struct({ modeId: Schema.String, value: Schema.String })),
);

const equalTypographyValue = Schema.toEquivalence(TypographyTokenRecord.fields.value);

const equalTypographyOverrides = Schema.toEquivalence(
  TypographyTokenRecord.fields.overrides.schema,
);

const equalNumberValue = (a: NumberVariable["value"], b: NumberVariable["value"]): boolean =>
  a === b;

const equalNumberOverrides = Schema.toEquivalence(NumberVariableRecord.fields.overrides.schema);

type TokenOverride<Value> = { readonly modeId: ThemeModeId; readonly value: Value };

type GenericTokenRecord<Id extends string, Value> = Token<Id, Value> & {
  readonly alive: boolean;
  readonly order: OrderKey;
};

type TokenFamilyOps<Id extends string, Value> = {
  readonly equalValue: (a: Value, b: Value) => boolean;
  readonly equalOverrides: (
    a: readonly TokenOverride<Value>[] | undefined,
    b: readonly TokenOverride<Value>[] | undefined,
  ) => boolean;
  readonly create: (item: Token<Id, Value>, order: OrderKey) => PatchOp;
  readonly alive: (id: Id, value: boolean) => PatchOp;
  /** Undoes a deletion, for a family where that does more than bring the token back. */
  readonly revive?: (id: Id) => PatchOp;
  /** The room ends the aliases of a deleted token, so nothing reads the value beside an alias. */
  readonly endsAliases?: true;
  readonly name: (id: Id, value: string) => PatchOp;
  readonly alias: (id: Id, value: Id | null) => PatchOp;
  readonly value: (id: Id, value: Value) => PatchOp;
  readonly overrides: (id: Id, value: readonly TokenOverride<Value>[] | null) => PatchOp;
  readonly order: (id: Id, value: OrderKey) => PatchOp;
};

function equalOptionalArray<T>(
  eq: (a: readonly T[], b: readonly T[]) => boolean,
): (a: readonly T[] | undefined, b: readonly T[] | undefined) => boolean {
  return (a, b) => {
    if (a === undefined && b === undefined) return true;

    if (a === undefined || b === undefined) return false;

    return eq(a, b);
  };
}

const colorTokenOps: TokenFamilyOps<ColorTokenId, ColorToken["value"]> = {
  equalValue: equalColorValue,
  equalOverrides: equalOptionalArray(equalColorOverrides),
  create: (item, order) => ({
    op: "colorToken.create",
    id: item.id,
    name: item.name,
    ...(item.alias !== undefined && { alias: item.alias }),
    value: item.value,
    ...(item.overrides !== undefined && { overrides: item.overrides }),
    order,
  }),
  alive: (id, value) => ({ op: "colorToken.alive", id, value }),
  revive: (id) => ({ op: "colorToken.alive", id, value: true, links: true }),
  endsAliases: true,
  name: (id, value) => ({ op: "colorToken.name", id, value }),
  alias: (id, value) => ({ op: "colorToken.alias", id, value }),
  value: (id, value) => ({ op: "colorToken.value", id, value }),
  overrides: (id, value) => ({ op: "colorToken.overrides", id, value }),
  order: (id, value) => ({ op: "colorToken.order", id, value }),
};

const typographyTokenOps: TokenFamilyOps<TypographyTokenId, TypographyToken["value"]> = {
  equalValue: equalTypographyValue,
  equalOverrides: equalOptionalArray(equalTypographyOverrides),
  create: (item, order) => ({
    op: "typographyToken.create",
    id: item.id,
    name: item.name,
    ...(item.alias !== undefined && { alias: item.alias }),
    value: item.value,
    ...(item.overrides !== undefined && { overrides: item.overrides }),
    order,
  }),
  alive: (id, value) => ({ op: "typographyToken.alive", id, value }),
  name: (id, value) => ({ op: "typographyToken.name", id, value }),
  alias: (id, value) => ({ op: "typographyToken.alias", id, value }),
  value: (id, value) => ({ op: "typographyToken.value", id, value }),
  overrides: (id, value) => ({ op: "typographyToken.overrides", id, value }),
  order: (id, value) => ({ op: "typographyToken.order", id, value }),
};

const numberVariableOps: TokenFamilyOps<NumberVariableId, NumberVariable["value"]> = {
  equalValue: equalNumberValue,
  equalOverrides: equalOptionalArray(equalNumberOverrides),
  create: (item, order) => ({
    op: "numberVariable.create",
    id: item.id,
    name: item.name,
    ...(item.alias !== undefined && { alias: item.alias }),
    value: item.value,
    ...(item.overrides !== undefined && { overrides: item.overrides }),
    order,
  }),
  alive: (id, value) => ({ op: "numberVariable.alive", id, value }),
  name: (id, value) => ({ op: "numberVariable.name", id, value }),
  alias: (id, value) => ({ op: "numberVariable.alias", id, value }),
  value: (id, value) => ({ op: "numberVariable.value", id, value }),
  overrides: (id, value) => ({ op: "numberVariable.overrides", id, value }),
  order: (id, value) => ({ op: "numberVariable.order", id, value }),
};

function themeTokenValuePayloadOf(token: ThemeToken): ThemeTokenValuePayload {
  switch (token.kind) {
    case "opacity":
      return { kind: "opacity", value: token.value };
    case "radius":
      return { kind: "radius", value: token.value };
    case "spacing":
      return { kind: "spacing", value: token.value };
    case "container":
      return { kind: "container", value: token.value };
    case "breakpoint":
      return { kind: "breakpoint", value: token.value };
    case "fontFamily":
      return { kind: "fontFamily", value: token.value };
    case "fontWeight":
      return { kind: "fontWeight", value: token.value };
    case "fontSize":
      return { kind: "fontSize", value: token.value };
    case "lineHeight":
      return { kind: "lineHeight", value: token.value };
    case "letterSpacing":
      return { kind: "letterSpacing", value: token.value };
  }

  return token satisfies never;
}

function themeTokenOverridesPayloadOf(token: ThemeToken): ThemeTokenOverridesPayload | null {
  if (token.overrides === undefined) return null;

  switch (token.kind) {
    case "opacity":
      return { kind: "opacity", overrides: token.overrides };
    case "radius":
      return { kind: "radius", overrides: token.overrides };
    case "spacing":
      return { kind: "spacing", overrides: token.overrides };
    case "container":
      return { kind: "container", overrides: token.overrides };
    case "breakpoint":
      return { kind: "breakpoint", overrides: token.overrides };
    case "fontFamily":
      return { kind: "fontFamily", overrides: token.overrides };
    case "fontWeight":
      return { kind: "fontWeight", overrides: token.overrides };
    case "fontSize":
      return { kind: "fontSize", overrides: token.overrides };
    case "lineHeight":
      return { kind: "lineHeight", overrides: token.overrides };
    case "letterSpacing":
      return { kind: "letterSpacing", overrides: token.overrides };
  }

  return token satisfies never;
}

function diffThemeTokens(
  before: Readonly<Record<ThemeTokenId, ThemeTokenRecord>> | undefined,
  after: readonly ThemeToken[] | undefined,
  ops: PatchOp[],
): void {
  const prevMap = before ?? {};
  const nextList = after ?? [];
  const existingOrders = new Map<ThemeTokenId, OrderKey>();

  for (const record of Object.values(prevMap)) {
    if (record.alive) existingOrders.set(record.id, record.order);
  }

  const planned = planOrderKeys(
    nextList.map((item) => item.id),
    existingOrders,
  );

  const seen = new Set<ThemeTokenId>();

  for (const item of nextList) {
    seen.add(item.id);
    const order = planned.get(item.id);

    if (order === undefined) continue;
    const prev = prevMap[item.id];

    if (prev === undefined || prev.token.kind !== item.kind) {
      ops.push({ op: "themeToken.create", token: item, order });
      continue;
    }

    if (!prev.alive) ops.push({ op: "themeToken.alive", id: item.id, value: true });

    if (prev.token.name !== item.name)
      ops.push({ op: "themeToken.name", id: item.id, value: item.name });

    if ((prev.token.alias ?? null) !== (item.alias ?? null))
      ops.push({ op: "themeToken.alias", id: item.id, value: item.alias ?? null });

    if (prev.token.value !== item.value)
      ops.push({ op: "themeToken.value", id: item.id, value: themeTokenValuePayloadOf(item) });

    if (!Equal.equals(prev.token.overrides, item.overrides))
      ops.push({
        op: "themeToken.overrides",
        id: item.id,
        value: themeTokenOverridesPayloadOf(item),
      });

    if (prev.order !== order) ops.push({ op: "themeToken.order", id: item.id, value: order });
  }

  for (const prev of Object.values(prevMap)) {
    if (prev.alive && !seen.has(prev.id))
      ops.push({ op: "themeToken.alive", id: prev.id, value: false });
  }
}

function populateTokenRecords<Id extends string, Value>(
  items: readonly Token<Id, Value>[] | undefined,
  target: Record<Id, GenericTokenRecord<Id, Value>>,
): void {
  const list = items ?? [];
  const keys = initialOrderKeys(list.length);

  for (const [idx, item] of list.entries()) {
    const order = keys[idx];

    if (order !== undefined) target[item.id] = { ...item, alive: true, order };
  }
}

function diffTokenFamily<Id extends string, Value>(
  before: Readonly<Record<Id, GenericTokenRecord<Id, Value>>>,
  after: readonly Token<Id, Value>[] | undefined,
  spec: TokenFamilyOps<Id, Value>,
  ops: PatchOp[],
): void {
  const nextList = after ?? [];
  const existingOrders = new Map<Id, OrderKey>();

  for (const record of Object.values<GenericTokenRecord<Id, Value>>(before)) {
    if (record.alive) existingOrders.set(record.id, record.order);
  }

  const planned = planOrderKeys(
    nextList.map((item) => item.id),
    existingOrders,
  );

  const seen = new Set<Id>();

  for (const item of nextList) {
    seen.add(item.id);
    const order = planned.get(item.id);

    if (order === undefined) continue;
    const prev = before[item.id];

    if (prev === undefined) {
      ops.push(spec.create(item, order));
      continue;
    }

    if (!prev.alive) ops.push(spec.alive(item.id, true));

    if (prev.name !== item.name) ops.push(spec.name(item.id, item.name));

    if ((prev.alias ?? null) !== (item.alias ?? null))
      ops.push(spec.alias(item.id, item.alias ?? null));

    const showsOwn = spec.endsAliases !== true || item.alias === undefined;

    if (showsOwn && !spec.equalValue(prev.value, item.value))
      ops.push(spec.value(item.id, item.value));

    if (showsOwn && !spec.equalOverrides(prev.overrides, item.overrides))
      ops.push(spec.overrides(item.id, item.overrides ?? null));

    if (prev.order !== order) ops.push(spec.order(item.id, order));
  }

  for (const prev of Object.values<GenericTokenRecord<Id, Value>>(before)) {
    if (prev.alive && !seen.has(prev.id)) ops.push(spec.alive(prev.id, false));
  }
}

type TokenFieldPatch<Id extends string, Value> =
  | {
      readonly kind: "create";
      readonly id: Id;
      readonly name: string;
      readonly alias?: Id;
      readonly value: Value;
      readonly overrides?: readonly TokenOverride<Value>[];
      readonly order: OrderKey;
    }
  | { readonly kind: "alive"; readonly id: Id; readonly value: boolean }
  | { readonly kind: "name"; readonly id: Id; readonly value: string }
  | { readonly kind: "alias"; readonly id: Id; readonly value: Id | null }
  | { readonly kind: "value"; readonly id: Id; readonly value: Value }
  | {
      readonly kind: "overrides";
      readonly id: Id;
      readonly value: readonly TokenOverride<Value>[] | null;
    }
  | { readonly kind: "order"; readonly id: Id; readonly value: OrderKey };

function applyTokenMutation<Id extends string, Value>(
  records: Record<Id, GenericTokenRecord<Id, Value>>,
  mutation: TokenFieldPatch<Id, Value>,
): void {
  if (mutation.kind === "create") {
    records[mutation.id] = {
      id: mutation.id,
      alive: true,
      name: mutation.name,
      ...(mutation.alias !== undefined && { alias: mutation.alias }),
      value: mutation.value,
      ...(mutation.overrides !== undefined && { overrides: mutation.overrides }),
      order: mutation.order,
    };

    return;
  }

  const cur = records[mutation.id];

  if (cur === undefined) return;

  switch (mutation.kind) {
    case "alive":
      records[mutation.id] = { ...cur, alive: mutation.value };
      break;
    case "name":
      records[mutation.id] = { ...cur, name: mutation.value };
      break;
    case "alias":
      records[mutation.id] =
        mutation.value === null
          ? {
              id: cur.id,
              alive: cur.alive,
              name: cur.name,
              value: cur.value,
              order: cur.order,
              ...(cur.overrides !== undefined && { overrides: cur.overrides }),
            }
          : { ...cur, alias: mutation.value };
      break;
    case "value":
      records[mutation.id] = { ...cur, value: mutation.value };
      break;
    case "overrides":
      records[mutation.id] =
        mutation.value === null
          ? {
              id: cur.id,
              alive: cur.alive,
              name: cur.name,
              value: cur.value,
              order: cur.order,
              ...(cur.alias !== undefined && { alias: cur.alias }),
            }
          : { ...cur, overrides: mutation.value };
      break;
    case "order":
      records[mutation.id] = { ...cur, order: mutation.value };
      break;
  }
}

type TokenOpDispatch =
  | {
      readonly family: "colorToken";
      readonly mutation: TokenFieldPatch<ColorTokenId, ColorToken["value"]>;
    }
  | {
      readonly family: "typographyToken";
      readonly mutation: TokenFieldPatch<TypographyTokenId, TypographyToken["value"]>;
    }
  | {
      readonly family: "numberVariable";
      readonly mutation: TokenFieldPatch<NumberVariableId, NumberVariable["value"]>;
    };

type TokenPatchOp = Extract<
  PatchOp,
  {
    readonly op: `colorToken.${string}` | `typographyToken.${string}` | `numberVariable.${string}`;
  }
>;

function extractTokenOp(op: TokenPatchOp): TokenOpDispatch {
  switch (op.op) {
    case "colorToken.create":
      return { family: "colorToken", mutation: { ...op, kind: "create" } };
    case "colorToken.alive":
      return { family: "colorToken", mutation: { kind: "alive", id: op.id, value: op.value } };
    case "colorToken.name":
      return { family: "colorToken", mutation: { kind: "name", id: op.id, value: op.value } };
    case "colorToken.alias":
      return { family: "colorToken", mutation: { kind: "alias", id: op.id, value: op.value } };
    case "colorToken.value":
      return { family: "colorToken", mutation: { kind: "value", id: op.id, value: op.value } };
    case "colorToken.overrides":
      return { family: "colorToken", mutation: { kind: "overrides", id: op.id, value: op.value } };
    case "colorToken.order":
      return { family: "colorToken", mutation: { kind: "order", id: op.id, value: op.value } };
    case "typographyToken.create":
      return { family: "typographyToken", mutation: { ...op, kind: "create" } };
    case "typographyToken.alive":
      return { family: "typographyToken", mutation: { kind: "alive", id: op.id, value: op.value } };
    case "typographyToken.name":
      return { family: "typographyToken", mutation: { kind: "name", id: op.id, value: op.value } };
    case "typographyToken.alias":
      return { family: "typographyToken", mutation: { kind: "alias", id: op.id, value: op.value } };
    case "typographyToken.value":
      return { family: "typographyToken", mutation: { kind: "value", id: op.id, value: op.value } };
    case "typographyToken.overrides":
      return {
        family: "typographyToken",
        mutation: { kind: "overrides", id: op.id, value: op.value },
      };
    case "typographyToken.order":
      return { family: "typographyToken", mutation: { kind: "order", id: op.id, value: op.value } };
    case "numberVariable.create":
      return { family: "numberVariable", mutation: { ...op, kind: "create" } };
    case "numberVariable.alive":
      return { family: "numberVariable", mutation: { kind: "alive", id: op.id, value: op.value } };
    case "numberVariable.name":
      return { family: "numberVariable", mutation: { kind: "name", id: op.id, value: op.value } };
    case "numberVariable.alias":
      return { family: "numberVariable", mutation: { kind: "alias", id: op.id, value: op.value } };
    case "numberVariable.value":
      return { family: "numberVariable", mutation: { kind: "value", id: op.id, value: op.value } };
    case "numberVariable.overrides":
      return {
        family: "numberVariable",
        mutation: { kind: "overrides", id: op.id, value: op.value },
      };
    case "numberVariable.order":
      return { family: "numberVariable", mutation: { kind: "order", id: op.id, value: op.value } };
  }

  return op satisfies never;
}

type PageExtras = Pick<PageRecord, "icon" | "fill">;

/** Copy only the optional page fields that are set. */
function pageExtras({ icon, fill }: PageExtras): PageExtras {
  return { ...(icon !== undefined && { icon }), ...(fill !== undefined && { fill }) };
}

function equalPageFill(a: PageRecord["fill"] | null, b: PageRecord["fill"] | null): boolean {
  if (a == null || b == null) return a == b;

  return samePageFill(a, b);
}

/** The slots of a page that hold layers of their own instead of the content of the main component. */
function filledContentSlots(layers: readonly Layer[]): ReadonlySet<LayerId> {
  const slots = new Set<LayerId>();
  const filled = new Set<LayerId>();

  for (const { id, parent, contentSlot, sourceNodeId } of layers) {
    if (contentSlot !== undefined && sourceNodeId !== undefined) slots.add(id);
    else if (parent !== null && sourceNodeId === undefined && slots.has(parent)) filled.add(parent);
  }

  return filled;
}

/**
 * Read the fields that a room stores for a layer.
 *
 * A room marks a slot as emptied from its first own layer on, although a file marks it only once it
 * is empty. Two people can delete its last two layers at once, and neither of them sees it empty.
 */
function layerToFields(layer: Layer, filledSlots: ReadonlySet<LayerId>): LayerFieldsRecord {
  const fields = Struct.omit(layer, ["id", "parent"]);

  return filledSlots.has(layer.id) ? { ...fields, contentSlotCleared: true } : fields;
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

    pages[entry.id] = {
      id: entry.id,
      alive: true,
      name: entry.name,
      ...pageExtras(entry),
      order,
    };

    const byParent = new Map<LayerId | null, Layer[]>();
    const filledSlots = filledContentSlots(entry.layers);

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
          fields: layerToFields(layer, filledSlots),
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
  populateTokenRecords(design.colorTokens, colorTokens);

  const typographyTokens: Record<TypographyTokenId, TypographyTokenRecord> = {};
  populateTokenRecords(design.typographyTokens, typographyTokens);

  const numberVariables: Record<NumberVariableId, NumberVariableRecord> = {};
  populateTokenRecords(design.numberVariables, numberVariables);

  const themeTokens: Record<ThemeTokenId, ThemeTokenRecord> = {};
  const typedList = design.themeTokens ?? [];
  const typedKeys = initialOrderKeys(typedList.length);

  for (const [idx, item] of typedList.entries()) {
    const order = typedKeys[idx];

    if (order !== undefined)
      themeTokens[item.id] = { id: item.id, alive: true, token: item, order };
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
    ...(typedList.length > 0 && { themeTokens }),
    layers,
  };

  return design.themeMode === undefined ? base : { ...base, themeMode: design.themeMode };
}

type LayerFieldReaders = {
  readonly [K in keyof LayerFieldsRecord]-?: (
    fields: LayerFieldsRecord,
  ) => Extract<LayerFieldSet, { readonly field: K }> | undefined;
};

/**
 * Compile-time exhaustive reader table for every top-level `Layer` field (excluding `id`/`parent`).
 * Adding a field to `Layer` without adding an entry here fails `tsc`.
 */
const layerFieldReaders: LayerFieldReaders = {
  kind: (f) => ({ field: "kind", value: f.kind }),
  name: (f) => ({ field: "name", value: f.name }),
  x: (f) => ({ field: "x", value: f.x }),
  y: (f) => ({ field: "y", value: f.y }),
  width: (f) => ({ field: "width", value: f.width }),
  height: (f) => ({ field: "height", value: f.height }),
  rotation: (f) => ({ field: "rotation", value: f.rotation }),
  fill: (f) => ({ field: "fill", value: f.fill }),
  opacity: (f) => ({ field: "opacity", value: f.opacity }),
  rectangleCorners: (f) =>
    f.rectangleCorners === undefined
      ? undefined
      : { field: "rectangleCorners", value: f.rectangleCorners },
  radius: (f) => ({ field: "radius", value: f.radius }),
  text: (f) => ({ field: "text", value: f.text }),
  fontSize: (f) => ({ field: "fontSize", value: f.fontSize }),
  bold: (f) => ({ field: "bold", value: f.bold }),
  hidden: (f) => ({ field: "hidden", value: f.hidden }),
  locked: (f) => ({ field: "locked", value: f.locked }),
  componentId: (f) =>
    f.componentId === undefined ? undefined : { field: "componentId", value: f.componentId },
  componentProps: (f) =>
    f.componentProps === undefined
      ? undefined
      : { field: "componentProps", value: f.componentProps },
  componentLink: (f) =>
    f.componentLink === undefined ? undefined : { field: "componentLink", value: f.componentLink },
  variantOf: (f) =>
    f.variantOf === undefined ? undefined : { field: "variantOf", value: f.variantOf },
  variantId: (f) =>
    f.variantId === undefined ? undefined : { field: "variantId", value: f.variantId },
  variantProps: (f) =>
    f.variantProps === undefined ? undefined : { field: "variantProps", value: f.variantProps },
  slotId: (f) => (f.slotId === undefined ? undefined : { field: "slotId", value: f.slotId }),
  contentSlot: (f) =>
    f.contentSlot === undefined ? undefined : { field: "contentSlot", value: f.contentSlot },
  contentSlotCleared: (f) =>
    f.contentSlotCleared === undefined
      ? undefined
      : { field: "contentSlotCleared", value: f.contentSlotCleared },
  instanceOf: (f) =>
    f.instanceOf === undefined ? undefined : { field: "instanceOf", value: f.instanceOf },
  sourceNodeId: (f) =>
    f.sourceNodeId === undefined ? undefined : { field: "sourceNodeId", value: f.sourceNodeId },
  overrides: (f) =>
    f.overrides === undefined ? undefined : { field: "overrides", value: f.overrides },
  widthSizing: (f) =>
    f.widthSizing === undefined ? undefined : { field: "widthSizing", value: f.widthSizing },
  heightSizing: (f) =>
    f.heightSizing === undefined ? undefined : { field: "heightSizing", value: f.heightSizing },
  fillStack: (f) =>
    f.fillStack === undefined ? undefined : { field: "fillStack", value: f.fillStack },
  fillEnabled: (f) =>
    f.fillEnabled === undefined ? undefined : { field: "fillEnabled", value: f.fillEnabled },
  fillOpacity: (f) =>
    f.fillOpacity === undefined ? undefined : { field: "fillOpacity", value: f.fillOpacity },
  fillBlendMode: (f) =>
    f.fillBlendMode === undefined ? undefined : { field: "fillBlendMode", value: f.fillBlendMode },
  fillToken: (f) =>
    f.fillToken === undefined ? undefined : { field: "fillToken", value: f.fillToken },
  themeMode: (f) =>
    f.themeMode === undefined ? undefined : { field: "themeMode", value: f.themeMode },
  numberBindings: (f) =>
    f.numberBindings === undefined
      ? undefined
      : { field: "numberBindings", value: f.numberBindings },
  tokenBindings: (f) =>
    f.tokenBindings === undefined ? undefined : { field: "tokenBindings", value: f.tokenBindings },
  border: (f) => (f.border === undefined ? undefined : { field: "border", value: f.border }),
  textStroke: (f) =>
    f.textStroke === undefined ? undefined : { field: "textStroke", value: f.textStroke },
  shadows: (f) => (f.shadows === undefined ? undefined : { field: "shadows", value: f.shadows }),
  shadowType: (f) =>
    f.shadowType === undefined ? undefined : { field: "shadowType", value: f.shadowType },
  textWrap: (f) =>
    f.textWrap === undefined ? undefined : { field: "textWrap", value: f.textWrap },
  keepWords: (f) =>
    f.keepWords === undefined ? undefined : { field: "keepWords", value: f.keepWords },
  verticalAlign: (f) =>
    f.verticalAlign === undefined ? undefined : { field: "verticalAlign", value: f.verticalAlign },
  filters: (f) => (f.filters === undefined ? undefined : { field: "filters", value: f.filters }),
  exports: (f) => (f.exports === undefined ? undefined : { field: "exports", value: f.exports }),
  otherStyles: (f) =>
    f.otherStyles === undefined ? undefined : { field: "otherStyles", value: f.otherStyles },
  otherStylesDisabled: (f) =>
    f.otherStylesDisabled === undefined
      ? undefined
      : { field: "otherStylesDisabled", value: f.otherStylesDisabled },
  outline: (f) => (f.outline === undefined ? undefined : { field: "outline", value: f.outline }),
  flipX: (f) => (f.flipX === undefined ? undefined : { field: "flipX", value: f.flipX }),
  flipY: (f) => (f.flipY === undefined ? undefined : { field: "flipY", value: f.flipY }),
  blendMode: (f) =>
    f.blendMode === undefined ? undefined : { field: "blendMode", value: f.blendMode },
  group: (f) => (f.group === undefined ? undefined : { field: "group", value: f.group }),
  drawing: (f) => (f.drawing === undefined ? undefined : { field: "drawing", value: f.drawing }),
  pins: (f) => (f.pins === undefined ? undefined : { field: "pins", value: f.pins }),
  layout: (f) => (f.layout === undefined ? undefined : { field: "layout", value: f.layout }),
  gridCell: (f) =>
    f.gridCell === undefined ? undefined : { field: "gridCell", value: f.gridCell },
  layoutGuides: (f) =>
    f.layoutGuides === undefined ? undefined : { field: "layoutGuides", value: f.layoutGuides },
  breakpoints: (f) =>
    f.breakpoints === undefined ? undefined : { field: "breakpoints", value: f.breakpoints },
  activeBreakpoint: (f) =>
    f.activeBreakpoint === undefined
      ? undefined
      : { field: "activeBreakpoint", value: f.activeBreakpoint },
  overflow: (f) =>
    f.overflow === undefined ? undefined : { field: "overflow", value: f.overflow },
  path: (f) => (f.path === undefined ? undefined : { field: "path", value: f.path }),
  runs: (f) => (f.runs === undefined ? undefined : { field: "runs", value: f.runs }),
  typography: (f) =>
    f.typography === undefined ? undefined : { field: "typography", value: f.typography },
  typographyToken: (f) =>
    f.typographyToken === undefined
      ? undefined
      : { field: "typographyToken", value: f.typographyToken },
};

function readLayerField(
  fields: LayerFieldsRecord,
  field: LayerFieldSet["field"],
): LayerFieldSet | undefined {
  return layerFieldReaders[field](fields);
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
    case "rectangleCorners":
      return { ...fields, rectangleCorners: set.value };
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
    case "contentSlot":
      return { ...fields, contentSlot: set.value };
    case "contentSlotCleared":
      return { ...fields, contentSlotCleared: set.value };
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
    case "fillBlendMode":
      return { ...fields, fillBlendMode: set.value };
    case "fillToken":
      return { ...fields, fillToken: set.value };
    case "themeMode":
      return { ...fields, themeMode: set.value };
    case "numberBindings":
      return { ...fields, numberBindings: set.value };
    case "tokenBindings":
      return { ...fields, tokenBindings: set.value };
    case "border":
      return { ...fields, border: set.value };
    case "textStroke":
      return { ...fields, textStroke: set.value };
    case "shadows":
      return { ...fields, shadows: set.value };
    case "shadowType":
      return { ...fields, shadowType: set.value };
    case "textWrap":
      return { ...fields, textWrap: set.value };
    case "keepWords":
      return { ...fields, keepWords: set.value };
    case "verticalAlign":
      return { ...fields, verticalAlign: set.value };
    case "filters":
      return { ...fields, filters: set.value };
    case "exports":
      return { ...fields, exports: set.value };
    case "otherStyles":
      return { ...fields, otherStyles: set.value };
    case "otherStylesDisabled":
      return { ...fields, otherStylesDisabled: set.value };
    case "outline":
      return { ...fields, outline: set.value };
    case "flipX":
      return { ...fields, flipX: set.value };
    case "flipY":
      return { ...fields, flipY: set.value };
    case "blendMode":
      return { ...fields, blendMode: set.value };
    case "group":
      return { ...fields, group: set.value };
    case "drawing":
      return { ...fields, drawing: set.value };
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

/**
 * Older versions write the whole fill stack at once. Turning that into changes to single paints
 * keeps the identity of the paints that stay.
 */
function setLayerField(record: LayerRecord, set: LayerFieldSet, opId: OpId): LayerRecord {
  if (set.field === "fillStack") return replaceFillStack(record, set.value, opId);

  if (set.field === "tokenBindings") return replaceTokenLinks(record, set.value);

  if (set.field === "otherStyles") return replaceStyles(record, set);
  const write = primaryFill(record) === firstFill ? undefined : ownFillWrite(set);

  return write === undefined
    ? { ...record, fields: writeLayerField(record.fields, set) }
    : applyFillOp(record, { op: "layer.fill.set", id: record.id, fill: firstFill, write });
}

function unsetLayerRecordField(
  record: LayerRecord,
  field: OptionalLayerField,
  opId: OpId,
): LayerRecord {
  if (field === "fillStack") return replaceFillStack(record, undefined, opId);

  if (field === "tokenBindings") return replaceTokenLinks(record, undefined);

  if (field === "otherStyles") return replaceStyles(record, undefined);
  const write = primaryFill(record) === firstFill ? undefined : ownFillUnset(field);

  return write === undefined
    ? { ...record, fields: unsetLayerField(record.fields, field) }
    : applyFillOp(record, { op: "layer.fill.set", id: record.id, fill: firstFill, write });
}

const overrideLinks: Readonly<Record<OverrideLinkKey, SlotNumberProperty>> = {
  "numberBindings.gap": "gap",
  "numberBindings.lineGap": "lineGap",
  "numberBindings.padding": "padding",
  "numberBindings.width": "width",
  "numberBindings.height": "height",
  "numberBindings.radius": "radius",
  "numberBindings.topLeft": "topLeft",
  "numberBindings.topRight": "topRight",
  "numberBindings.bottomRight": "bottomRight",
  "numberBindings.bottomLeft": "bottomLeft",
};

const overrideTokens: Readonly<Record<OverrideTokenKey, SlotTokenProperty>> = {
  "tokenBindings.opacity": "opacity",
  "tokenBindings.fillOpacity": "fillOpacity",
  "tokenBindings.radius": "radius",
  "tokenBindings.topLeft": "topLeft",
  "tokenBindings.topRight": "topRight",
  "tokenBindings.bottomRight": "bottomRight",
  "tokenBindings.bottomLeft": "bottomLeft",
  "tokenBindings.padding": "padding",
  "tokenBindings.gap": "gap",
  "tokenBindings.lineGap": "lineGap",
  "tokenBindings.width": "width",
  "tokenBindings.minWidth": "minWidth",
  "tokenBindings.maxWidth": "maxWidth",
  "tokenBindings.fontFamily": "fontFamily",
  "tokenBindings.fontWeight": "fontWeight",
  "tokenBindings.fontSize": "fontSize",
  "tokenBindings.lineHeight": "lineHeight",
  "tokenBindings.letterSpacing": "letterSpacing",
};

function readSlotOverrideField(
  override: SlotOverrides | undefined,
  field: LayerOverrideFieldKey,
): LayerOverrideFieldSet | undefined {
  if (override === undefined) return undefined;

  switch (field) {
    case "text":
      return override.text === undefined
        ? undefined
        : {
            field: "text",
            value:
              override.runs === undefined
                ? { text: override.text }
                : { text: override.text, runs: override.runs },
          };
    case "hidden":
      return override.hidden === undefined
        ? undefined
        : { field: "hidden", value: override.hidden };
    case "opacity":
      return override.opacity === undefined
        ? undefined
        : { field: "opacity", value: override.opacity };
    case "width":
      return override.width === undefined ? undefined : { field: "width", value: override.width };
    case "height":
      return override.height === undefined
        ? undefined
        : { field: "height", value: override.height };
    case "widthSizing":
      return override.widthSizing === undefined
        ? undefined
        : { field: "widthSizing", value: override.widthSizing };
    case "heightSizing":
      return override.heightSizing === undefined
        ? undefined
        : { field: "heightSizing", value: override.heightSizing };
    case "offsetX":
      return override.offsetX === undefined
        ? undefined
        : { field: "offsetX", value: override.offsetX };
    case "offsetY":
      return override.offsetY === undefined
        ? undefined
        : { field: "offsetY", value: override.offsetY };
    case "fill":
      return override.fill === undefined ? undefined : { field: "fill", value: override.fill };
    case "typography":
      return override.typography === undefined
        ? undefined
        : { field: "typography", value: override.typography };
    case "exports":
      return override.exports === undefined
        ? undefined
        : { field: "exports", value: override.exports };
    case "border":
      return override.border === undefined
        ? undefined
        : { field: "border", value: override.border };
    case "textStroke":
      return override.textStroke === undefined
        ? undefined
        : { field: "textStroke", value: override.textStroke };
    case "radius":
      return override.radius === undefined
        ? undefined
        : { field: "radius", value: override.radius };
    case "outline":
      return override.outline === undefined
        ? undefined
        : { field: "outline", value: override.outline };
    case "shadows":
      return override.shadows === undefined
        ? undefined
        : { field: "shadows", value: override.shadows };
    case "filters":
      return override.filters === undefined
        ? undefined
        : { field: "filters", value: override.filters };
    case "otherStyles":
      return override.otherStyles === undefined
        ? undefined
        : { field: "otherStyles", value: override.otherStyles };
    case "layout.direction":
      return override.layout?.direction === undefined
        ? undefined
        : { field: "layout.direction", value: override.layout.direction };
    case "layout.padding":
      return override.layout?.padding === undefined
        ? undefined
        : { field: "layout.padding", value: override.layout.padding };
    case "layout.gap":
      return override.layout?.gap === undefined
        ? undefined
        : { field: "layout.gap", value: override.layout.gap };
    case "layout.align":
      return override.layout?.align === undefined
        ? undefined
        : { field: "layout.align", value: override.layout.align };
    case "layout.justify":
      return override.layout?.justify === undefined
        ? undefined
        : { field: "layout.justify", value: override.layout.justify };
    case "layout.wrap":
      return override.layout?.wrap === undefined
        ? undefined
        : { field: "layout.wrap", value: override.layout.wrap };
    case "layout.grid":
      return override.layout?.grid === undefined
        ? undefined
        : { field: "layout.grid", value: override.layout.grid };
    case "numberBindings.gap":
    case "numberBindings.lineGap":
    case "numberBindings.padding":
    case "numberBindings.width":
    case "numberBindings.height":
    case "numberBindings.radius":
    case "numberBindings.topLeft":
    case "numberBindings.topRight":
    case "numberBindings.bottomRight":
    case "numberBindings.bottomLeft": {
      const id = override.numberBindings?.[overrideLinks[field]];

      return id === undefined ? undefined : { field, value: id };
    }

    case "tokenBindings.opacity":
    case "tokenBindings.fillOpacity":
    case "tokenBindings.radius":
    case "tokenBindings.topLeft":
    case "tokenBindings.topRight":
    case "tokenBindings.bottomRight":
    case "tokenBindings.bottomLeft":
    case "tokenBindings.padding":
    case "tokenBindings.gap":
    case "tokenBindings.lineGap":
    case "tokenBindings.width":
    case "tokenBindings.minWidth":
    case "tokenBindings.maxWidth":
    case "tokenBindings.fontFamily":
    case "tokenBindings.fontWeight":
    case "tokenBindings.fontSize":
    case "tokenBindings.lineHeight":
    case "tokenBindings.letterSpacing": {
      const id = override.tokenBindings?.[overrideTokens[field]];

      return id === undefined ? undefined : { field, value: id };
    }
  }

  return field satisfies never;
}

function writeSlotOverrideField(
  override: SlotOverrides | undefined,
  set: LayerOverrideFieldSet,
): SlotOverrides {
  const base = override ?? {};

  switch (set.field) {
    case "text":
      return set.value.runs === undefined
        ? { ...Struct.omit(base, ["runs"]), text: set.value.text }
        : { ...base, text: set.value.text, runs: set.value.runs };
    case "hidden":
      return { ...base, hidden: set.value };
    case "opacity":
      return { ...base, opacity: set.value };
    case "width":
      return { ...base, width: set.value };
    case "height":
      return { ...base, height: set.value };
    case "widthSizing":
      return { ...base, widthSizing: set.value };
    case "heightSizing":
      return { ...base, heightSizing: set.value };
    case "offsetX":
      return { ...base, offsetX: set.value };
    case "offsetY":
      return { ...base, offsetY: set.value };
    case "fill":
      return { ...base, fill: set.value };
    case "typography":
      return { ...base, typography: set.value };
    case "exports":
      return { ...base, exports: set.value };
    case "border":
      return { ...base, border: set.value };
    case "textStroke":
      return { ...base, textStroke: set.value };
    case "radius":
      return { ...base, radius: set.value };
    case "outline":
      return { ...base, outline: set.value };
    case "shadows":
      return { ...base, shadows: set.value };
    case "filters":
      return { ...base, filters: set.value };
    case "otherStyles":
      return { ...base, otherStyles: set.value };
    case "layout.direction":
      return { ...base, layout: { ...base.layout, direction: set.value } };
    case "layout.padding":
      return { ...base, layout: { ...base.layout, padding: set.value } };
    case "layout.gap":
      return { ...base, layout: { ...base.layout, gap: set.value } };
    case "layout.align":
      return { ...base, layout: { ...base.layout, align: set.value } };
    case "layout.justify":
      return { ...base, layout: { ...base.layout, justify: set.value } };
    case "layout.wrap":
      return { ...base, layout: { ...base.layout, wrap: set.value } };
    case "layout.grid":
      return { ...base, layout: { ...base.layout, grid: set.value } };
    case "numberBindings.gap":
    case "numberBindings.lineGap":
    case "numberBindings.padding":
    case "numberBindings.width":
    case "numberBindings.height":
    case "numberBindings.radius":
    case "numberBindings.topLeft":
    case "numberBindings.topRight":
    case "numberBindings.bottomRight":
    case "numberBindings.bottomLeft":
      return {
        ...base,
        numberBindings: { ...base.numberBindings, [overrideLinks[set.field]]: set.value },
      };
    case "tokenBindings.opacity":
    case "tokenBindings.fillOpacity":
    case "tokenBindings.radius":
    case "tokenBindings.topLeft":
    case "tokenBindings.topRight":
    case "tokenBindings.bottomRight":
    case "tokenBindings.bottomLeft":
    case "tokenBindings.padding":
    case "tokenBindings.gap":
    case "tokenBindings.lineGap":
    case "tokenBindings.width":
    case "tokenBindings.minWidth":
    case "tokenBindings.maxWidth":
    case "tokenBindings.fontFamily":
    case "tokenBindings.fontWeight":
    case "tokenBindings.fontSize":
    case "tokenBindings.lineHeight":
    case "tokenBindings.letterSpacing":
      return {
        ...base,
        tokenBindings: { ...base.tokenBindings, [overrideTokens[set.field]]: set.value },
      };
  }

  return set satisfies never;
}

function omitLayoutOverrideKey(override: SlotOverrides, key: keyof LayoutOverrides): SlotOverrides {
  if (override.layout === undefined) return override;
  const remaining = Struct.omit(override.layout, [key]);

  return Object.keys(remaining).length === 0
    ? Struct.omit(override, ["layout"])
    : { ...override, layout: remaining };
}

function unsetSlotOverrideField(
  override: SlotOverrides | undefined,
  field: LayerOverrideFieldKey,
): SlotOverrides | undefined {
  if (override === undefined) return undefined;

  let next: SlotOverrides;

  switch (field) {
    case "text":
      next = Struct.omit(override, ["text", "runs"]);
      break;
    case "hidden":
    case "opacity":
    case "width":
    case "height":
    case "widthSizing":
    case "heightSizing":
    case "offsetX":
    case "offsetY":
    case "fill":
    case "typography":
    case "exports":
    case "border":
    case "textStroke":
    case "radius":
    case "outline":
    case "shadows":
    case "filters":
    case "otherStyles":
      next = Struct.omit(override, [field]);
      break;
    case "layout.direction":
      next = omitLayoutOverrideKey(override, "direction");
      break;
    case "layout.padding":
      next = omitLayoutOverrideKey(override, "padding");
      break;
    case "layout.gap":
      next = omitLayoutOverrideKey(override, "gap");
      break;
    case "layout.align":
      next = omitLayoutOverrideKey(override, "align");
      break;
    case "layout.justify":
      next = omitLayoutOverrideKey(override, "justify");
      break;
    case "layout.wrap":
      next = omitLayoutOverrideKey(override, "wrap");
      break;
    case "layout.grid":
      next = omitLayoutOverrideKey(override, "grid");
      break;
    case "numberBindings.gap":
    case "numberBindings.lineGap":
    case "numberBindings.padding":
    case "numberBindings.width":
    case "numberBindings.height":
    case "numberBindings.radius":
    case "numberBindings.topLeft":
    case "numberBindings.topRight":
    case "numberBindings.bottomRight":
    case "numberBindings.bottomLeft": {
      const { numberBindings, ...rest } = override;

      const remaining =
        numberBindings === undefined ? {} : Struct.omit(numberBindings, [overrideLinks[field]]);

      next = Object.keys(remaining).length === 0 ? rest : { ...rest, numberBindings: remaining };
      break;
    }

    case "tokenBindings.opacity":
    case "tokenBindings.fillOpacity":
    case "tokenBindings.radius":
    case "tokenBindings.topLeft":
    case "tokenBindings.topRight":
    case "tokenBindings.bottomRight":
    case "tokenBindings.bottomLeft":
    case "tokenBindings.padding":
    case "tokenBindings.gap":
    case "tokenBindings.lineGap":
    case "tokenBindings.width":
    case "tokenBindings.minWidth":
    case "tokenBindings.maxWidth":
    case "tokenBindings.fontFamily":
    case "tokenBindings.fontWeight":
    case "tokenBindings.fontSize":
    case "tokenBindings.lineHeight":
    case "tokenBindings.letterSpacing": {
      const { tokenBindings, ...rest } = override;

      const remaining =
        tokenBindings === undefined ? {} : Struct.omit(tokenBindings, [overrideTokens[field]]);

      next = Object.keys(remaining).length === 0 ? rest : { ...rest, tokenBindings: remaining };
      break;
    }

    default:
      return field satisfies never;
  }

  return Object.keys(next).length === 0 ? undefined : next;
}

function readLayerOverrideField(
  fields: LayerFieldsRecord,
  slot: LayerId,
  field: LayerOverrideFieldKey,
): LayerOverrideFieldSet | undefined {
  return readSlotOverrideField(fields.overrides?.[slot], field);
}

function writeLayerOverrideField(
  fields: LayerFieldsRecord,
  slot: LayerId,
  set: LayerOverrideFieldSet,
): LayerFieldsRecord {
  const nextSlot = writeSlotOverrideField(fields.overrides?.[slot], set);

  return { ...fields, overrides: { ...fields.overrides, [slot]: nextSlot } };
}

function unsetLayerOverrideField(
  fields: LayerFieldsRecord,
  slot: LayerId,
  field: LayerOverrideFieldKey,
): LayerFieldsRecord {
  if (fields.overrides?.[slot] === undefined) return fields;
  const nextSlot = unsetSlotOverrideField(fields.overrides[slot], field);

  if (nextSlot === undefined) {
    const remaining = Struct.omit(fields.overrides, [slot]);

    return Object.keys(remaining).length === 0
      ? Struct.omit(fields, ["overrides"])
      : { ...fields, overrides: remaining };
  }

  return { ...fields, overrides: { ...fields.overrides, [slot]: nextSlot } };
}

/** Color tokens that a room deleted, with the value they would have now. */
function lostColorTokens(
  replica: Replica,
  validModeIds: ReadonlySet<ThemeModeId>,
): ReadonlyMap<ColorTokenId, ColorToken> {
  const records = Object.values(replica.colorTokens);

  if (records.every((record) => record.alive)) return new Map();
  const gone = new Set(records.filter((record) => !record.alive).map((record) => record.id));

  const restored = (record: (typeof records)[number]) => ({ ...record, alive: true });
  const every = normalizeTokenFamily(records.map(restored), validModeIds);

  return new Map(every.filter(({ id }) => gone.has(id)).map((token) => [token.id, token]));
}

const shownThemeModes = ({ themeModes }: Replica): ReadonlySet<ThemeModeId> =>
  new Set(Object.values(themeModes).flatMap(({ id, alive }) => (alive ? [id] : [])));

/** End the aliases of deleted color tokens. What followed one keeps the colors that it showed. */
function endLostAliases(replica: Replica): Replica {
  const followers = Object.values(replica.colorTokens).filter(
    ({ alive, alias }) =>
      alive && alias !== undefined && replica.colorTokens[alias]?.alive !== true,
  );

  if (followers.length === 0) return replica;
  const lost = lostColorTokens(replica, shownThemeModes(replica));
  const colorTokens: Record<ColorTokenId, ColorTokenRecord> = { ...replica.colorTokens };

  for (const { alias, ...token } of followers) {
    const target = alias === undefined ? undefined : lost.get(alias);

    if (alias === undefined || target === undefined) {
      colorTokens[token.id] = token;
      continue;
    }

    const { value, overrides } = target;
    const colors = { value, ...(overrides !== undefined && { overrides }) };

    colorTokens[token.id] = {
      ...Struct.omit(token, ["overrides"]),
      ...colors,
      ended: { alias, ...colors },
    };
  }

  return { ...replica, colorTokens };
}

/** Let color tokens follow a returned one again, unless someone changed them since. */
function returnLostAliases(replica: Replica, tokens: ReadonlySet<ColorTokenId>): Replica {
  const colorTokens: Record<ColorTokenId, ColorTokenRecord> = { ...replica.colorTokens };
  let changed = false;

  for (const { ended, ...token } of Object.values(replica.colorTokens)) {
    if (ended === undefined || !tokens.has(ended.alias)) continue;

    const isLeft =
      token.alias === undefined &&
      colorTokenOps.equalValue(token.value, ended.value) &&
      colorTokenOps.equalOverrides(token.overrides, ended.overrides);

    colorTokens[token.id] = isLeft ? { ...token, alias: ended.alias } : token;
    changed = true;
  }

  return changed ? { ...replica, colorTokens } : replica;
}

/**
 * The color tokens to compare a document with. When the document deletes a token, the room ends its
 * aliases, so what they leave is not a change that someone has to send.
 */
function comparedColorTokens(before: Replica, after: DesignFile): Replica["colorTokens"] {
  const items = new Map((after.colorTokens ?? []).map((token) => [token.id, token]));
  const records = Object.values(before.colorTokens);

  if (records.every(({ id, alive }) => !alive || items.has(id))) return before.colorTokens;
  const colorTokens: Record<ColorTokenId, ColorTokenRecord> = {};

  for (const token of records)
    colorTokens[token.id] = items.has(token.id) ? token : { ...token, alive: false };

  const settled = endLostAliases({ ...before, colorTokens }).colorTokens;
  const modes = new Set((after.themeModes ?? []).map(({ id }) => id));
  const compared: Record<ColorTokenId, ColorTokenRecord> = { ...before.colorTokens };

  for (const [id, item] of items) {
    const left = settled[id];

    if (left === undefined || left === before.colorTokens[id] || item.alias !== undefined) continue;
    const kept = left.overrides?.filter(({ modeId }) => modes.has(modeId));

    if (
      colorTokenOps.equalValue(left.value, item.value) &&
      colorTokenOps.equalOverrides(kept?.length === 0 ? undefined : kept, item.overrides)
    )
      compared[id] = {
        ...Struct.omit(left, ["overrides"]),
        ...(item.overrides !== undefined && { overrides: item.overrides }),
      };
  }

  return compared;
}

/** Reads stored fills the way a room shows them. */
export type ShownFills = {
  readonly onLayer: (record: LayerRecord) => LayerRecord;
  readonly inOverride: (
    instance: LayerId,
    slot: LayerId,
    set: LayerOverrideFieldSet,
  ) => LayerOverrideFieldSet;
};

/** For values that both come from what the room stores. */
const asStored: ShownFills = {
  onLayer: (record) => record,
  inOverride: (_instance, _slot, set) => set,
};

function overrideFromSet(set: LayerOverrideFieldSet): SlotOverrides | undefined {
  if (set.field === "fill") return { fill: set.value };

  if (set.field === "border") return set.value === null ? undefined : { border: set.value };

  if (set.field === "outline") return set.value === null ? undefined : { outline: set.value };

  if (set.field === "textStroke") return set.value === null ? undefined : { textStroke: set.value };

  if (set.field === "shadows") return { shadows: set.value };

  if (set.field === "typography") return { typography: set.value };

  return undefined;
}

/**
 * Shader colors follow their tokens when documents merge. A token or theme change therefore must
 * not write the fills that use the token, because that would undo what others change in them.
 */
export function shownFills(after: DesignFile, layers: readonly Layer[]): ShownFills {
  let context:
    | {
        readonly follow: (item: ColorLinkFields, mode: ThemeModeId | null) => ColorLinkFields;
        readonly followOverride: (
          override: SlotOverrides,
          mode: ThemeModeId | null,
        ) => SlotOverrides;
        readonly modes: ReadonlyMap<LayerId, ThemeModeId | null>;
        /** The mode of each layer inside an instance, by the ID an override uses for it. */
        readonly slots: ReadonlyMap<string, ThemeModeId | null>;
      }
    | undefined;

  function read() {
    if (context !== undefined) return context;
    const validModeIds = new Set((after.themeModes ?? []).map((mode) => mode.id));
    const tokens = new Map((after.colorTokens ?? []).map((token) => [token.id, token]));
    const modes = layerModes(layers, after.themeMode, validModeIds);
    const slots = new Map<string, ThemeModeId | null>();
    const instances = new Map<LayerId, LayerId>();

    for (const layer of layers) {
      const outer = layer.parent === null ? undefined : instances.get(layer.parent);
      const instance = outer ?? (layer.instanceOf === undefined ? undefined : layer.id);

      if (instance === undefined) continue;
      instances.set(layer.id, instance);

      if (layer.sourceNodeId !== undefined)
        slots.set(slotKey(instance, layer.sourceNodeId), modes.get(layer.id) ?? null);
    }

    context = {
      follow: (item, mode) => followColorLinkFields(item, tokens, mode),
      followOverride: (override, mode) => followOverrideColorTokens(override, tokens, mode),
      modes,
      slots,
    };

    return context;
  }

  return {
    onLayer: (record) => {
      if (!hasColorLinks(record.fields)) return record;
      const { follow, modes } = read();
      const next = follow(record.fields, modes.get(record.id) ?? null);

      if (next === record.fields) return record;

      const fields: LayerFieldsRecord =
        next.fillToken === undefined && record.fields.fillToken !== undefined
          ? { ...Struct.omit(record.fields, ["fillToken"]), ...next }
          : { ...record.fields, ...next };

      return { ...record, fields };
    },
    inOverride: (instance, slot, set) => {
      const override = overrideFromSet(set);

      if (override === undefined || !hasOverrideColorLinks(override)) return set;
      const { followOverride, modes, slots } = read();
      // The instance itself is stored under the ID of its main component.
      const mode = slots.get(slotKey(instance, slot)) ?? modes.get(instance) ?? null;

      return readSlotOverrideField(followOverride(override, mode), set.field) ?? set;
    },
  };
}

const slotKey = (instance: LayerId, slot: LayerId) => instance + "\n" + slot;

const fillOpacityLink = "tokenBindings.fillOpacity";

function equalOptionalOverride(
  a: LayerOverrideFieldSet | undefined,
  b: LayerOverrideFieldSet | undefined,
): boolean {
  return a === undefined || b === undefined ? a === b : equalLayerOverrideFieldSet(a, b);
}

function diffLayerOverrides(
  id: LayerId,
  prev: LayerFieldsRecord["overrides"],
  next: LayerFieldsRecord["overrides"],
  shown: ShownFills,
  ops: PatchOp[],
): void {
  if (prev === undefined && next === undefined) return;

  const slots = new Set<LayerId>([
    ...(prev === undefined ? [] : Struct.keys(prev)),
    ...(next === undefined ? [] : Struct.keys(next)),
  ]);

  for (const slot of slots) {
    const prevSlot = prev?.[slot];
    const nextSlot = next?.[slot];

    const shownField = (override: SlotOverrides | undefined, field: LayerOverrideFieldKey) => {
      const set = readSlotOverrideField(override, field);

      return set === undefined ? undefined : shown.inOverride(id, slot, set);
    };

    const changed = new Set(
      allLayerOverrideFields.filter(
        (field) => !equalOptionalOverride(shownField(prevSlot, field), shownField(nextSlot, field)),
      ),
    );

    // The fills of a slot are one register, so the opacity link always travels with the fill it is
    // for. Otherwise it could end up on a fill that someone else chose at the same time.
    if (changed.has("fill")) changed.add(fillOpacityLink);
    else if (
      changed.has(fillOpacityLink) &&
      readSlotOverrideField(nextSlot, fillOpacityLink) !== undefined
    )
      changed.add("fill");

    for (const field of allLayerOverrideFields) {
      if (!changed.has(field)) continue;
      const set = readSlotOverrideField(nextSlot, field);

      ops.push(
        set === undefined
          ? { op: "layer.override.unset", id, slot, field }
          : { op: "layer.override.set", id, slot, set },
      );
    }
  }
}

const optionalLayerFieldSet: ReadonlySet<string> = new Set(optionalLayerFields);

function isOptionalLayerField(field: LayerFieldSet["field"]): field is OptionalLayerField {
  return optionalLayerFieldSet.has(field);
}

/** Write the operations that give a stored layer these fields. Where the layer sits is separate. */
function diffLayerContent(
  prev: LayerRecord,
  nextFields: LayerFieldsRecord,
  shown: ShownFills,
  opId: OpId,
  ops: PatchOp[],
): void {
  const { id } = prev;
  const fillOps = diffFills(id, prev, nextFields, opId);
  ops.push(...fillOps, ...planStyleOps(id, prev.fields, nextFields));
  // The own fill fields may hold another paint now, so compare them after the stack changes.
  const filled = fillOps.reduce(applyFillOp, prev);
  const ownFill = primaryFill(filled);

  for (const field of allLayerFields) {
    // Paints, token links and extra styles have their own registers.
    if (
      field === "fillStack" ||
      field === "tokenBindings" ||
      field === "numberBindings" ||
      field === "otherStyles" ||
      field === "otherStylesDisabled"
    )
      continue;

    if (field === "overrides") {
      diffLayerOverrides(id, prev.fields.overrides, nextFields.overrides, shown, ops);
      continue;
    }

    const prevVal = readLayerField(filled.fields, field);
    const nextVal = readLayerField(nextFields, field);

    if (prevVal === undefined && nextVal === undefined) continue;

    if (nextVal === undefined) {
      const write = ownFill === firstFill ? undefined : ownFillUnset(field);

      if (write !== undefined) ops.push({ op: "layer.fill.set", id, fill: ownFill, write });
      else if (isOptionalLayerField(field)) ops.push({ op: "layer.unset", id, field });
      continue;
    }

    // The room may still store the color from before a token change. It counts once the link ends.
    const detached =
      field === "fill" &&
      filled.fields.fillToken !== undefined &&
      nextFields.fillToken === undefined;

    if (detached || prevVal === undefined || !equalLayerFieldSet(prevVal, nextVal)) {
      const write = ownFill === firstFill ? undefined : ownFillWrite(nextVal);

      ops.push(
        write === undefined
          ? { op: "layer.set", id, set: nextVal }
          : { op: "layer.fill.set", id, fill: ownFill, write },
      );
    }
  }

  for (const link of diffLinks(filled.fields, nextFields)) ops.push({ op: "layer.link", id, link });
  const opacityLink = diffOpacityLink(filled.fields, nextFields);

  if (opacityLink !== undefined)
    ops.push({ op: "layer.fill.set", id, fill: ownFill, write: opacityLink });
}

/** The layer that needed no write to a stored record. Comparing the two again would find nothing. */
const settledLayers = new WeakMap<LayerRecord, Layer>();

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
      ops.push({
        op: "page.create",
        id: entry.id,
        name: entry.name,
        ...pageExtras(entry),
        order,
      });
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

  // Tokens (shared generic path across color tokens, typography tokens, number variables, and theme tokens)
  diffTokenFamily(comparedColorTokens(before, after), after.colorTokens, colorTokenOps, ops);
  diffTokenFamily(before.typographyTokens, after.typographyTokens, typographyTokenOps, ops);
  diffTokenFamily(before.numberVariables, after.numberVariables, numberVariableOps, ops);
  diffThemeTokens(before.themeTokens, after.themeTokens, ops);

  // A deleted token leaves its colors behind in the room, so nobody has to send those.
  const deletion = deletingColorsLast({ opId, ops: [...ops] });

  const { layers: storedLayers, pages: storedPages } = deletion.ops.some(deletesColorToken)
    ? applyPatch(before, deletion)
    : before;

  ops.splice(0, ops.length, ...deletion.ops);

  // Page fills may follow color tokens, so compare them after token and theme changes settle.
  const afterColorTokens = new Map((after.colorTokens ?? []).map((token) => [token.id, token]));
  const docMode = after.themeMode ?? null;

  for (const page of after.pages) {
    const prev = before.pages[page.id] && storedPages[page.id];

    if (prev === undefined) continue;
    const shownPrev = followPageColorToken(prev, afterColorTokens, docMode);

    if (!equalPageFill(shownPrev.fill, page.fill))
      ops.push({ op: "page.fill", id: page.id, value: page.fill ?? null });
  }

  // Layers (grouped by pageId and parent for minimal sibling order-key updates)
  const seenLayers = new Set<LayerId>();

  for (const page of after.pages) {
    const shown = shownFills(after, page.layers);
    const byParent = new Map<LayerId | null, Layer[]>();
    const filledSlots = filledContentSlots(page.layers);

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
        const prev = storedLayers[layer.id];

        if (prev === undefined) {
          ops.push({
            op: "layer.create",
            id: layer.id,
            pageId: page.id,
            parent,
            order,
            fields: layerToFields(layer, filledSlots),
          });
          continue;
        }

        if (!prev.alive) ops.push({ op: "layer.alive", id: layer.id, value: true });

        if (prev.pageId !== page.id) ops.push({ op: "layer.pageId", id: layer.id, value: page.id });

        if (prev.parent !== parent) ops.push({ op: "layer.parent", id: layer.id, value: parent });

        if (prev.order !== order) ops.push({ op: "layer.order", id: layer.id, value: order });

        // Only then do the two decide alone, without other layers. Linked colors of the same layer
        // show the same tokens, whatever color the room stores beside them.
        const alone =
          prev.fields.overrides === undefined &&
          layer.overrides === undefined &&
          !filledSlots.has(layer.id);

        if (alone && settledLayers.get(prev) === layer) continue;
        const written = ops.length;
        diffLayerContent(shown.onLayer(prev), layerToFields(layer, filledSlots), shown, opId, ops);

        if (alone && ops.length === written) settledLayers.set(prev, layer);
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

function deletesColorToken(op: PatchOp): boolean {
  return op.op === "colorToken.alive" && !op.value;
}

type Revival = Extract<PatchOp, { op: "colorToken.alive" }>;

function returnsLinks(op: PatchOp): op is Revival {
  return op.op === "colorToken.alive" && op.value && op.links === true;
}

/** Another mode shows other token colors. */
function switchesMode(op: PatchOp): boolean {
  return op.op === "doc.themeMode" || op.op.startsWith("themeMode.");
}

/**
 * The patch with its own writes to linked colors before the deletions that end all other links.
 * Changes of the theme modes come after both, because a link leaves the color that was shown.
 */
export function deletingColorsLast(patch: SyncPatch): SyncPatch {
  if (!patch.ops.some(deletesColorToken)) return patch;
  const deletions = patch.ops.filter(deletesColorToken);
  const modes = patch.ops.filter(switchesMode);
  const writes = patch.ops.filter((op) => !deletesColorToken(op) && !switchesMode(op));
  const ops = [...writes, ...deletions, ...modes];

  return ops.every((op, index) => op === patch.ops[index]) ? patch : { ...patch, ops };
}

type LayerOp = Extract<PatchOp, { op: `layer.${string}` }>;

function isLayerOp(op: PatchOp): op is LayerOp {
  return op.op.startsWith("layer.");
}

/** The room as it looked before its deleted color tokens went. */
function withLostTokens(replica: Replica): DesignFile {
  const colorTokens: Record<ColorTokenId, ColorTokenRecord> = {};

  for (const token of Object.values(replica.colorTokens))
    colorTokens[token.id] = { ...token, alive: true };

  return normalizeReplica({ ...replica, colorTokens });
}

const recordFields = (record: LayerRecord) => record.fields;

/** The SVGs among the live layers of a room. */
export function replicaSvgGroupIds(replica: Replica): ReadonlySet<LayerId> {
  const live = Object.values(replica.layers).filter(
    (record) => record.alive && replica.pages[record.pageId]?.alive === true,
  );

  return svgGroupsAmong(live, recordFields);
}

/**
 * End the links to deleted color tokens. Each one leaves the color that it showed.
 *
 * @param touched - The layers that can have such links. Without it, every layer counts.
 */
function endLostLinks(replica: Replica, touched?: ReadonlySet<LayerId>): Replica {
  const ends = (id: ColorTokenId) => replica.colorTokens[id]?.alive !== true;

  const candidates =
    touched === undefined
      ? Object.values(replica.layers)
      : [...touched].flatMap((id) => replica.layers[id] ?? []);

  const linked = candidates.filter((record) => hasEndedLink(record, ends));

  const linkedPages = Object.values(replica.pages).filter(
    ({ fill }) => fill?.colorToken !== undefined && ends(fill.colorToken),
  );

  if (linked.length === 0 && linkedPages.length === 0) return replica;

  const modeIds = shownThemeModes(replica);
  const lost = lostColorTokens(replica, modeIds);
  const byMode = new Map<ThemeModeId | null, LinkRelease & { readonly colors: string }>();

  const releaseIn = (mode: ThemeModeId | null) => {
    const known = byMode.get(mode);

    if (known !== undefined) return known;
    const last = new Map([...lost].map(([id, token]) => [id, tokenValue(token, mode)]));

    const release = {
      ends,
      lastColor: (id: ColorTokenId) => last.get(id),
      colors: JSON.stringify([...last]),
    };

    byMode.set(mode, release);

    return release;
  };

  const stored = modeIds.size === 0 ? noModes : storedModes(replica, linked, modeIds);
  const design = stored === undefined ? withLostTokens(replica) : undefined;
  const modes = stored ?? (design === undefined ? noModes : shownModes(replica, design));
  const layers: Record<LayerId, LayerRecord> = { ...replica.layers };

  for (const record of linked) layers[record.id] = releaseRecordOnce(record, modes, releaseIn);

  if (design !== undefined) {
    for (const [id, kept] of keptColors(design, lost)) {
      const record = layers[id];

      if (record !== undefined) layers[id] = keepOverrides(record, kept);
    }
  }

  const pages: Record<PageId, PageRecord> = { ...replica.pages };
  const docMode = replica.themeMode !== undefined && modeIds.has(replica.themeMode);
  const release = releaseIn(docMode ? (replica.themeMode ?? null) : null);

  for (const page of linkedPages) pages[page.id] = releasePage(page, release);

  return { ...replica, pages, layers };
}

/**
 * Give every place its link back that lost it when one of these tokens was deleted, if it still
 * has the color that the link left. Whatever else people changed since stays.
 */
function returnLostLinks(replica: Replica, tokens: ReadonlySet<ColorTokenId>): Replica {
  const layers: Record<LayerId, LayerRecord> = { ...replica.layers };
  const pages: Record<PageId, PageRecord> = { ...replica.pages };
  let changed = false;

  const keeping: LayerRecord[] = [];

  for (const record of Object.values(replica.layers)) {
    if (record.ended === undefined && record.kept === undefined) continue;
    const next = returnRecordLinks(record, tokens);
    layers[record.id] = record.kept === undefined ? forgetLinks(next, tokens) : next;
    changed = true;

    if (record.kept !== undefined) keeping.push(next);
  }

  // What an instance gets back depends on the links that its parts have by now.
  const partOf = slotRecords(layers);

  for (const record of keeping) {
    const settled = settleKeptOverrides(record, tokens, (slot) => partOf(record.id, slot));
    layers[record.id] = forgetLinks(settled, tokens);
  }

  for (const page of Object.values(replica.pages)) {
    const next = forgetPageLinks(returnPageLinks(page, tokens), tokens);

    if (next === page) continue;
    pages[page.id] = next;
    changed = true;
  }

  return changed ? { ...replica, pages, layers } : replica;
}

/**
 * Take back the overrides that kept a color for an instance, unless someone changed them, and give
 * back the ones that it did not need without the token.
 */
function settleKeptOverrides(
  record: LayerRecord,
  tokens: ReadonlySet<ColorTokenId>,
  partOf: (slot: LayerId) => LayerRecord | undefined,
): LayerRecord {
  if (record.kept === undefined) return record;
  let { fields } = record;
  const kept: KeptOverride[] = [];

  for (const override of record.kept) {
    const { slot, sets } = override;
    const gone = override.tokens.filter((token) => !tokens.has(token));

    // It takes the links to all of them to get back to what there was before.
    if (gone.length > 0) kept.push({ ...override, tokens: gone });
    else if (override.dropped === true) {
      const part = partOf(slot);
      const free = sets.every((set) => !readLayerOverrideField(fields, slot, set.field));
      const former = sets.reduce(writeSlotOverrideField, {});
      const next = free && part !== undefined ? returnedOverride(former, part) : undefined;

      for (const { field } of next === undefined ? [] : sets) {
        const set = readSlotOverrideField(next, field);

        if (set !== undefined) fields = writeLayerOverrideField(fields, slot, set);
      }
    } else if (
      sets.every((set) =>
        equalOptionalOverride(readLayerOverrideField(fields, slot, set.field), set),
      )
    )
      for (const { field } of sets) fields = unsetLayerOverrideField(fields, slot, field);
  }

  return { ...Struct.omit(record, ["kept"]), fields, ...(kept.length > 0 && { kept }) };
}

type OverrideOp = Extract<PatchOp, { op: "layer.override.set" | "layer.override.unset" }>;

function applyOverrideOp(record: LayerRecord, op: OverrideOp): LayerRecord {
  const fields =
    op.op === "layer.override.set"
      ? writeLayerOverrideField(record.fields, op.slot, op.set)
      : unsetLayerOverrideField(record.fields, op.slot, op.field);

  return { ...record, fields };
}

/** Overrides that an instance needs, or no longer needs, without its links to deleted tokens. */
type ChangedOverride = Pick<KeptOverride, "slot" | "dropped"> & {
  readonly fields: readonly LayerOverrideFieldKey[];
  readonly tokens: readonly ColorTokenId[];
  /** The links that an added override would have had. */
  readonly links: readonly EndedLink[];
};

type KeptColors = {
  readonly ops: readonly OverrideOp[];
  readonly changed: readonly ChangedOverride[];
  /** What the instance stored before. */
  readonly former: Layer["overrides"];
};

/**
 * An instance in another theme mode than its main component keeps its own color as an override.
 * Without a link it would take the color of the main component.
 */
function keptColors(
  shown: DesignFile,
  lost: ReadonlyMap<ColorTokenId, ColorToken>,
): ReadonlyMap<LayerId, KeptColors> {
  const kept = new Map<LayerId, KeptColors>();

  const instances = shown.pages.flatMap(({ layers }) =>
    layers.filter(({ instanceOf }) => instanceOf),
  );

  if (instances.length === 0) return kept;

  const settled = deleteTokens(
    shown,
    [...lost.keys()].map((id) => ({ family: "color", id })),
  );

  const after = new Map(
    settled.pages.flatMap((page) => page.layers.map((layer) => [layer.id, layer])),
  );

  const partOf = instanceParts(shown);

  for (const instance of instances) {
    const { id, overrides } = instance;
    const next = after.get(id)?.overrides;

    if (next === overrides) continue;
    const ops: OverrideOp[] = [];
    diffLayerOverrides(id, overrides, next, asStored, ops);

    const slots = new Set([...Struct.keys(overrides ?? {}), ...Struct.keys(next ?? {})]);

    const changed = [...slots].flatMap((slot) =>
      changedOverrides(slot, partOf(id, slot) ?? instance, overrides?.[slot], next?.[slot], lost),
    );

    // An override that stays has lost its links already.
    const comesOrGoes = ({ op, slot, ...write }: OverrideOp) => {
      const field = "set" in write ? write.set.field : write.field;

      return op === "layer.override.unset" || !hasOverride(overrides?.[slot], field);
    };

    kept.set(id, { ops: ops.filter(comesOrGoes), changed, former: overrides });
  }

  return kept;
}

/** Finds the layer of an instance that an override is for. The root has no such name there. */
function instanceParts(file: DesignFile): (instance: LayerId, slot: LayerId) => Layer | undefined {
  let parts: Map<string, Layer> | undefined;

  return (instance, slot) => {
    if (parts === undefined) {
      parts = new Map();

      for (const { layers } of file.pages) {
        const around = new Map<LayerId, readonly LayerId[]>();

        for (const layer of layers) {
          const outer = layer.parent === null ? [] : (around.get(layer.parent) ?? []);
          const inside = layer.instanceOf === undefined ? outer : [...outer, layer.id];

          if (inside.length > 0) around.set(layer.id, inside);

          if (layer.sourceNodeId !== undefined)
            for (const id of outer) parts.set(slotKey(id, layer.sourceNodeId), layer);
        }
      }
    }

    return parts.get(slotKey(instance, slot));
  };
}

const hasOverride = (override: SlotOverrides | undefined, field: LayerOverrideFieldKey) =>
  readSlotOverrideField(override, field) !== undefined;

/** The overrides of one part that came or went, each with the token links that it was about. */
function changedOverrides(
  slot: LayerId,
  part: Layer,
  before: SlotOverrides | undefined,
  after: SlotOverrides | undefined,
  lost: ReadonlyMap<ColorTokenId, ColorToken>,
): readonly ChangedOverride[] {
  if (before === after) return [];

  const added = allLayerOverrideFields.filter(
    (field) => !hasOverride(before, field) && hasOverride(after, field),
  );

  const gone = allLayerOverrideFields.filter(
    (field) => hasOverride(before, field) && !hasOverride(after, field),
  );

  const ends = (id: ColorTokenId) => lost.has(id);

  return linkedValues.flatMap((at): readonly ChangedOverride[] => {
    const field = at === "runs" ? "text" : at;

    const along = (fields: readonly LayerOverrideFieldKey[]): readonly LayerOverrideFieldKey[] => [
      field,
      ...fields.filter(
        (other) =>
          (field === "fill" && other === fillOpacityLink) ||
          (field === "typography" &&
            other.startsWith("tokenBindings.") &&
            other !== fillOpacityLink &&
            !instanceSizeOverrideFields.has(other)),
      ),
    ];

    if (after !== undefined && added.includes(field)) {
      const links = endedIn(part, overrideValues(after), { at, slot }, ends);

      const tokens = [...new Set(links.map(({ token }) => token))];

      return links.length === 0 ? [] : [{ slot, links, tokens, fields: along(added) }];
    }

    if (before === undefined || !gone.includes(field)) return [];
    const linked = colorPlaces(overrideValues(before), at).flatMap(({ token }) => token ?? []);
    const tokens = [...new Set(linked.filter(ends))];

    return tokens.length === 0
      ? []
      : [{ slot, links: [], tokens, fields: along(gone), dropped: true }];
  });
}

/** Give an instance the overrides that keep its colors, and note how an undo gets back from them. */
function keepOverrides(
  record: LayerRecord,
  { ops, changed, former = {} }: KeptColors,
): LayerRecord {
  const links = changed.flatMap((override) => override.links);
  const next = rememberLinks(ops.reduce(applyOverrideOp, record), links);

  if (changed.length === 0) return next;
  const { fields } = returnRecordLinks(next, new Set(links.map(({ token }) => token)));

  const kept = changed.map(({ slot, fields: names, tokens, dropped }): KeptOverride => {
    const linked = dropped === true ? former[slot] : fields.overrides?.[slot];

    return {
      slot,
      tokens,
      sets: names.flatMap((field) => readSlotOverrideField(linked, field) ?? []),
      ...(dropped === true && { dropped }),
    };
  });

  return { ...next, kept: [...(next.kept ?? []), ...kept] };
}

/** Links that ended or came back on their own, right before the operation at `at`. */
type SettledLinks = { readonly at: number; readonly before: Replica; readonly after: Replica };

/**
 * Apply a `SyncPatch` to a `Replica` without mutating the input.
 *
 * Conflict rules enforced here:
 * - Delete beats concurrent edits: field writes never flip `alive` from `false` to `true`.
 * - Cycle prevention: any `layer.parent` write that introduces a cycle is ignored, preserving
 *   the prior parent so the later of two concurrent cycle-forming moves is discarded.
 * - A link never outlives its color token. What followed a deleted token keeps the color it had,
 *   and the changes to layers that come after the deletion in the same patch apply on top.
 */
export function applyPatch(
  replica: Replica,
  patch: SyncPatch,
  serverSeq: ServerSeq = ServerSeq.make(0),
): Replica {
  return applySteps(replica, patch, serverSeq, () => {});
}

/** Where the part of a patch ends that the room can apply before it settles links. */
function stepEnd({ ops }: SyncPatch, start: number): number {
  const deletion = ops.findIndex((op, index) => index >= start && deletesColorToken(op));

  const content =
    deletion === -1
      ? -1
      : ops.findIndex(
          (op, index) =>
            index > deletion && (isLayerOp(op) || op.op === "page.fill" || switchesMode(op)),
        );

  const end = content === -1 ? ops.length : content;
  const revival = ops.findIndex((op, index) => index >= start && index < end && returnsLinks(op));

  if (revival === -1) return end;
  const rest = ops.findIndex((op, index) => index > revival && !returnsLinks(op));

  return rest === -1 ? end : Math.min(rest, end);
}

function applySteps(
  replica: Replica,
  patch: SyncPatch,
  serverSeq: ServerSeq,
  onSettle: (settled: SettledLinks) => void,
): Replica {
  let room = replica;
  let start = 0;

  while (start < patch.ops.length) {
    const end = stepEnd(patch, start);
    const ops = start === 0 && end === patch.ops.length ? patch.ops : patch.ops.slice(start, end);
    const applied = applyOps(room, { opId: patch.opId, ops }, serverSeq);

    const freed = applied.colorTokens === room.colorTokens ? applied : endLostAliases(applied);

    const ended = ops.some(deletesColorToken)
      ? endLostLinks(freed)
      : endLostLinks(freed, new Set(ops.flatMap((op) => (isLayerOp(op) ? [op.id] : []))));

    if (ended !== applied) onSettle({ at: end, before: applied, after: ended });
    const revived = new Set(ops.flatMap((op) => (returnsLinks(op) ? [op.id] : [])));

    room = revived.size === 0 ? ended : returnLostLinks(returnLostAliases(ended, revived), revived);

    if (room !== ended) onSettle({ at: end, before: ended, after: room });
    start = end;
  }

  return room;
}

/** The operations that say what the room did to its links on its own. */
function settledLinkOps({ before, after }: SettledLinks): readonly PatchOp[] {
  const ops: PatchOp[] = [];

  for (const token of Object.values(after.colorTokens)) {
    const prev = before.colorTokens[token.id];

    if (prev === undefined || prev === token) continue;
    const { id, alias, value, overrides } = token;

    if (alias !== prev.alias) ops.push(colorTokenOps.alias(id, alias ?? null));

    if (!colorTokenOps.equalValue(prev.value, value)) ops.push(colorTokenOps.value(id, value));

    if (!colorTokenOps.equalOverrides(prev.overrides, overrides))
      ops.push(colorTokenOps.overrides(id, overrides ?? null));
  }

  for (const page of Object.values(after.pages)) {
    if (page !== before.pages[page.id])
      ops.push({ op: "page.fill", id: page.id, value: page.fill ?? null });
  }

  for (const record of Object.values(after.layers)) {
    const prev = before.layers[record.id];

    if (prev === undefined || prev === record) continue;
    const { id } = record;
    ops.push(...relinkedFillOps(prev, record));

    for (const field of linkedValueFields) {
      if (record.fields[field] === prev.fields[field]) continue;
      const set = readLayerField(record.fields, field);

      if (set !== undefined) ops.push({ op: "layer.set", id, set });
    }

    if (record.fields.overrides !== prev.fields.overrides)
      diffLayerOverrides(id, prev.fields.overrides, record.fields.overrides, asStored, ops);
  }

  return ops;
}

/**
 * The patch with every change that a room makes on its own when a color token goes or comes back.
 * Apps and servers from before version 7 need it.
 *
 * @returns The same patch when the room adds nothing.
 */
export function explicitPatch(before: Replica, patch: SyncPatch): SyncPatch {
  const ops: PatchOp[] = [];
  let start = 0;

  applySteps(before, patch, ServerSeq.make(0), (settled) => {
    ops.push(...patch.ops.slice(start, settled.at).map(inFormerWords), ...settledLinkOps(settled));
    start = settled.at;
  });

  return ops.length === 0
    ? patch
    : { ...patch, ops: [...ops, ...patch.ops.slice(start).map(inFormerWords)] };
}

/** The room would give links back again on its own, but this patch says every one of them. */
function inFormerWords(op: PatchOp): PatchOp {
  return returnsLinks(op) ? { op: op.op, id: op.id, value: true } : op;
}

/**
 * End the links to deleted tokens in a saved room from before rooms did that themselves. Such a
 * room wrote every color, so the stored color is the one that it showed.
 */
export function settleSavedLinks(saved: Replica): Replica {
  const replica = withoutLostAliases(saved);
  const ends = (id: ColorTokenId) => replica.colorTokens[id]?.alive !== true;
  const linked = Object.values(replica.layers).filter((record) => hasEndedLink(record, ends));

  const linkedPages = Object.values(replica.pages).filter(
    ({ fill }) => fill?.colorToken !== undefined && ends(fill.colorToken),
  );

  if (linked.length === 0 && linkedPages.length === 0) return replica;
  const design = normalizeReplica(replica);
  const modes = shownModes(replica, design);
  const lost = lostColorTokens(replica, new Set((design.themeModes ?? []).map(({ id }) => id)));

  const releaseIn = (mode: ThemeModeId | null): LinkRelease => ({
    ends,
    // Those rooms never wrote the colors of shaders when a token changed.
    lastColor: (id, isShader) => {
      const token = isShader ? lost.get(id) : undefined;

      return token && tokenValue(token, mode);
    },
  });

  const layers: Record<LayerId, LayerRecord> = { ...replica.layers };
  const pages: Record<PageId, PageRecord> = { ...replica.pages };

  for (const record of linked)
    layers[record.id] = releaseRecord(record, releaseIn(modes.onLayer(record)), (slot) =>
      releaseIn(modes.inSlot(record, slot)),
    );

  for (const page of linkedPages) pages[page.id] = releasePageColorLink(page, releaseIn(null));

  return { ...replica, pages, layers };
}

/** Those rooms also kept the current colors of a token beside its alias. */
function withoutLostAliases(replica: Replica): Replica {
  const { colorTokens } = replica;

  const isLost = ({ alive, alias }: ColorTokenRecord) =>
    alive && alias !== undefined && colorTokens[alias]?.alive !== true;

  if (!Object.values(colorTokens).some(isLost)) return replica;

  return {
    ...replica,
    colorTokens: Object.fromEntries(
      Object.values(colorTokens).map((token) => [
        token.id,
        isLost(token) ? Struct.omit(token, ["alias"]) : token,
      ]),
    ),
  };
}

function forgetToken(
  id: ColorTokenId,
  layers: Record<LayerId, LayerRecord>,
  pages: Record<PageId, PageRecord>,
  tokens: Record<ColorTokenId, ColorTokenRecord>,
): void {
  const token = new Set([id]);

  for (const record of Object.values(tokens))
    if (record.ended?.alias === id) tokens[record.id] = Struct.omit(record, ["ended"]);

  for (const record of Object.values(layers)) layers[record.id] = forgetLinks(record, token);

  for (const page of Object.values(pages)) pages[page.id] = forgetPageLinks(page, token);
}

function applyOps(replica: Replica, patch: SyncPatch, serverSeq: ServerSeq): Replica {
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

  const themeTokens: Record<ThemeTokenId, ThemeTokenRecord> = {
    ...replica.themeTokens,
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
        pages[op.id] = {
          id: op.id,
          alive: true,
          name: op.name,
          ...pageExtras(op),
          order: op.order,
        };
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

      case "page.fill": {
        const cur = pages[op.id];

        if (cur !== undefined) {
          pages[op.id] =
            op.value === null ? Struct.omit(cur, ["fill"]) : { ...cur, fill: op.value };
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
      case "colorToken.alive":
      case "colorToken.name":
      case "colorToken.alias":
      case "colorToken.value":
      case "colorToken.overrides":
      case "colorToken.order":
      case "typographyToken.create":
      case "typographyToken.alive":
      case "typographyToken.name":
      case "typographyToken.alias":
      case "typographyToken.value":
      case "typographyToken.overrides":
      case "typographyToken.order":
      case "numberVariable.create":
      case "numberVariable.alive":
      case "numberVariable.name":
      case "numberVariable.alias":
      case "numberVariable.value":
      case "numberVariable.overrides":
      case "numberVariable.order": {
        const tokenOp = extractTokenOp(op);

        if (tokenOp.family === "colorToken") {
          const was = colorTokens[tokenOp.mutation.id];
          applyTokenMutation(colorTokens, tokenOp.mutation);

          // Someone defined the token anew, so what followed the former one is not part of it.
          if (was?.alive === false && !returnsLinks(op) && colorTokens[was.id]?.alive === true)
            forgetToken(was.id, layers, pages, colorTokens);
        } else if (tokenOp.family === "typographyToken")
          applyTokenMutation(typographyTokens, tokenOp.mutation);
        else applyTokenMutation(numberVariables, tokenOp.mutation);
        break;
      }

      case "themeToken.create":
        themeTokens[op.token.id] = {
          id: op.token.id,
          alive: true,
          token: op.token,
          order: op.order,
        };
        break;
      case "themeToken.alive": {
        const cur = themeTokens[op.id];

        if (cur !== undefined) themeTokens[op.id] = { ...cur, alive: op.value };
        break;
      }

      case "themeToken.name": {
        const cur = themeTokens[op.id];

        if (cur !== undefined)
          themeTokens[op.id] = { ...cur, token: { ...cur.token, name: op.value } };
        break;
      }

      case "themeToken.alias": {
        const cur = themeTokens[op.id];

        if (cur !== undefined) {
          themeTokens[op.id] = {
            ...cur,
            token: mapThemeTokenMeta(cur.token, (base) =>
              op.value === null ? Struct.omit(base, ["alias"]) : { ...base, alias: op.value },
            ),
          };
        }

        break;
      }

      case "themeToken.value": {
        const cur = themeTokens[op.id];

        if (cur !== undefined && cur.token.kind === op.value.kind) {
          const decoded = Option.getOrUndefined(
            Schema.decodeUnknownOption(ThemeToken)({
              ...cur.token,
              value: op.value.value,
            }),
          );

          if (decoded !== undefined) themeTokens[op.id] = { ...cur, token: decoded };
        }

        break;
      }

      case "themeToken.overrides": {
        const cur = themeTokens[op.id];

        if (cur !== undefined) {
          if (op.value === null) {
            themeTokens[op.id] = { ...cur, token: clearThemeTokenOverrides(cur.token) };
          } else if (cur.token.kind === op.value.kind) {
            const decoded = Option.getOrUndefined(
              Schema.decodeUnknownOption(ThemeToken)({
                ...cur.token,
                overrides: op.value.overrides,
              }),
            );

            if (decoded !== undefined) themeTokens[op.id] = { ...cur, token: decoded };
          }
        }

        break;
      }

      case "themeToken.order": {
        const cur = themeTokens[op.id];

        if (cur !== undefined) themeTokens[op.id] = { ...cur, order: op.value };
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
          layers[op.id] = setLayerField(cur, op.set, patch.opId);
        }

        break;
      }

      case "layer.unset": {
        const cur = layers[op.id];

        if (cur !== undefined) {
          layers[op.id] = unsetLayerRecordField(cur, op.field, patch.opId);
        }

        break;
      }

      case "layer.link": {
        const cur = layers[op.id];

        if (cur !== undefined) layers[op.id] = { ...cur, fields: writeLink(cur.fields, op.link) };
        break;
      }

      case "layer.override.set": {
        const cur = layers[op.id];

        if (cur !== undefined) {
          layers[op.id] = {
            ...cur,
            fields: writeLayerOverrideField(cur.fields, op.slot, op.set),
          };
        }

        break;
      }

      case "layer.override.unset": {
        const cur = layers[op.id];

        if (cur !== undefined) {
          layers[op.id] = {
            ...cur,
            fields: unsetLayerOverrideField(cur.fields, op.slot, op.field),
          };
        }

        break;
      }

      case "layer.fill.add":
      case "layer.fill.remove":
      case "layer.fill.restore":
      case "layer.fill.order":
      case "layer.fill.set":
      case "layer.fill.replace": {
        const cur = layers[op.id];

        if (cur !== undefined) layers[op.id] = applyFillOp(cur, op);
        break;
      }

      case "layer.style.set":
      case "layer.style.off": {
        const cur = layers[op.id];

        if (cur !== undefined) layers[op.id] = applyStyleOp(cur, op);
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

  const hasThemeTokens = Object.keys(themeTokens).length > 0;

  const next: Replica = {
    version: 1,
    name,
    pages,
    dividers,
    themeModes,
    colorTokens,
    typographyTokens,
    numberVariables,
    ...(hasThemeTokens && { themeTokens }),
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

function normalizeThemeTokens(
  records: readonly ThemeTokenRecord[],
  validModeIds: ReadonlySet<ThemeModeId>,
): ThemeToken[] {
  const alive = records.filter((item) => item.alive).toSorted(compareByOrderThenId);
  const takenNamesByKind = new Map<string, Set<string>>();
  const cleaned: ThemeToken[] = [];

  for (const rec of alive) {
    const item = rec.token;
    let takenNames = takenNamesByKind.get(item.kind);

    if (takenNames === undefined) {
      takenNames = new Set<string>();
      takenNamesByKind.set(item.kind, takenNames);
    }

    const name = uniqueName(item.name, takenNames);
    const seenModes = new Set<ThemeModeId>();

    const nextOverrides: { readonly modeId: ThemeModeId; readonly value: ThemeToken["value"] }[] =
      [];

    if (item.overrides !== undefined) {
      for (const entry of item.overrides) {
        if (!validModeIds.has(entry.modeId) || seenModes.has(entry.modeId)) continue;
        seenModes.add(entry.modeId);
        nextOverrides.push(entry);
      }
    }

    const decoded = Option.getOrUndefined(
      Schema.decodeUnknownOption(ThemeToken)({
        id: item.id,
        kind: item.kind,
        name,
        ...(item.alias !== undefined && { alias: item.alias }),
        value: item.value,
        ...(nextOverrides.length > 0 && { overrides: nextOverrides }),
      }),
    );

    if (decoded !== undefined) cleaned.push(decoded);
  }

  const byId = new Map(cleaned.map((item) => [item.id, item]));

  const linked: ThemeToken[] = cleaned.map((item) => {
    if (item.alias === undefined) return item;
    const target = byId.get(item.alias);

    return target === undefined || target.kind !== item.kind
      ? mapThemeTokenMeta(item, (base) => Struct.omit(base, ["alias"]))
      : item;
  });

  const mutable = new Map<ThemeTokenId, ThemeToken>(linked.map((item) => [item.id, item]));
  const sortedIds = [...mutable.keys()].toSorted(stableCompare);

  for (const startId of sortedIds) {
    const path: ThemeTokenId[] = [];
    const seen = new Map<ThemeTokenId, number>();
    let cursor: ThemeTokenId | undefined = startId;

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

          if (item !== undefined)
            mutable.set(
              victim,
              mapThemeTokenMeta(item, (base) => Struct.omit(base, ["alias"])),
            );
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

  if (roots === undefined)
    return acyclic.map((item) => mapThemeTokenMeta(item, (base) => Struct.omit(base, ["alias"])));

  const resolved: ThemeToken[] = [];

  for (const item of acyclic) {
    const root = roots.get(item.id);

    if (root === undefined || root === item) {
      resolved.push(item);
      continue;
    }

    const decoded = Option.getOrUndefined(
      Schema.decodeUnknownOption(ThemeToken)({
        ...Struct.omit(item, ["overrides"]),
        value: root.value,
        ...(root.overrides !== undefined && { overrides: root.overrides }),
      }),
    );

    resolved.push(decoded ?? mapThemeTokenMeta(item, (base) => Struct.omit(base, ["alias"])));
  }

  return resolved;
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

function omitLayerKeys(layer: Layer, keys: readonly OptionalLayerField[]): Layer {
  for (const key of keys) {
    if (layer[key] !== undefined) return Struct.omit(layer, keys);
  }

  return layer;
}

const nonFrameKeys = [
  "layout",
  "layoutGuides",
  "overflow",
  "group",
  "drawing",
  "themeMode",
  "breakpoints",
  "activeBreakpoint",
  "componentId",
  "componentProps",
  "componentLink",
  "variantOf",
  "variantId",
  "variantProps",
  "contentSlot",
  "contentSlotCleared",
  "instanceOf",
  "overrides",
] as const;

const nonTextKeys = [
  "typographyToken",
  "typography",
  "textStroke",
  "runs",
  "textWrap",
  "keepWords",
  "verticalAlign",
] as const;

const groupKeys = [
  "themeMode",
  "breakpoints",
  "activeBreakpoint",
  "componentId",
  "componentProps",
  "componentLink",
  "variantOf",
  "variantId",
  "variantProps",
  "contentSlot",
  "contentSlotCleared",
  "instanceOf",
  "overrides",
] as const;

const nonComponentKeys = [
  "componentId",
  "componentProps",
  "componentLink",
  "variantOf",
  "variantId",
  "variantProps",
  "instanceOf",
  "overrides",
] as const;

function sanitizeLayerFields(
  id: LayerId,
  parent: LayerId | null,
  rawFields: LayerFieldsRecord,
  validModeIds: ReadonlySet<ThemeModeId>,
): Layer {
  let layer: Layer = fieldsToLayer(id, parent, rawFields);

  if (layer.kind !== "Frame") {
    layer = omitLayerKeys(layer, nonFrameKeys);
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
    layer = omitLayerKeys(layer, nonTextKeys);

    if (layer.tokenBindings !== undefined) {
      const cleaned = { ...layer.tokenBindings };

      for (const prop of textTokenBindingProperties) delete cleaned[prop];

      layer =
        Object.keys(cleaned).length === 0
          ? Struct.omit(layer, ["tokenBindings"])
          : { ...layer, tokenBindings: cleaned };
    }
  } else if (layer.runs !== undefined && !validTextRuns(layer.text, layer.runs)) {
    layer = Struct.omit(layer, ["runs"]);
  }

  if (layer.group === true) {
    layer = omitLayerKeys(layer, groupKeys);

    if (layer.tokenBindings !== undefined) {
      const cleaned = { ...layer.tokenBindings };

      for (const prop of tokenBindingProperties)
        if (!svgGroupTokenProperties.has(prop)) delete cleaned[prop];

      layer =
        Object.keys(cleaned).length === 0
          ? Struct.omit(layer, ["tokenBindings"])
          : { ...layer, tokenBindings: cleaned };
    }
  } else if (layer.drawing !== undefined) {
    layer = Struct.omit(layer, ["drawing"]);
  }

  if (!Predicate.isNumber(layer.radius) && layer.kind !== "Frame" && layer.kind !== "Rectangle") {
    layer = { ...layer, radius: 0 };
  }

  if (layer.parent === null) {
    if (layer.pins != null) layer = Struct.omit(layer, ["pins"]);

    if (layer.contentSlot !== undefined || layer.contentSlotCleared !== undefined)
      layer = Struct.omit(layer, ["contentSlot", "contentSlotCleared"]);

    if (layer.widthSizing?.mode === "relative" || layer.heightSizing?.mode === "relative") {
      layer = { ...layer, ...freezeFill(layer) };
    }
  }

  if (layer.otherStylesDisabled !== undefined) {
    const cleaned = normalizeOtherStylesDisabled(layer.otherStyles, layer.otherStylesDisabled);

    layer =
      cleaned === undefined
        ? Struct.omit(layer, ["otherStylesDisabled"])
        : { ...layer, otherStylesDisabled: cleaned };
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
    layer = omitLayerKeys(layer, [
      "variantOf",
      "variantId",
      "variantProps",
      "instanceOf",
      "overrides",
      "sourceNodeId",
      "contentSlot",
      "contentSlotCleared",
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
    layer = omitLayerKeys(layer, [
      "componentProps",
      "componentLink",
      "instanceOf",
      "overrides",
      "sourceNodeId",
      "contentSlot",
      "contentSlotCleared",
    ]);
  } else if (layer.instanceOf !== undefined) {
    layer = omitLayerKeys(layer, [
      "componentProps",
      "componentLink",
      "variantOf",
      "variantId",
      "sourceNodeId",
      "contentSlot",
      "contentSlotCleared",
    ]);
  } else {
    layer = omitLayerKeys(layer, nonComponentKeys);

    if (
      layer.contentSlotCleared !== undefined &&
      (layer.contentSlot === undefined || layer.sourceNodeId === undefined)
    ) {
      layer = Struct.omit(layer, ["contentSlotCleared"]);
    }
  }

  return layer;
}

type Sanitized = { readonly layer: Layer; readonly knowsMode: boolean };

const sanitizedLayers = new WeakMap<LayerFieldsRecord, Sanitized>();

/**
 * Read a stored layer. The same fields in the same place give the same object, so that a change to
 * one layer of a room does not look like a change to all of them.
 */
function layerFromFields(
  id: LayerId,
  parent: LayerId | null,
  fields: LayerFieldsRecord,
  validModeIds: ReadonlySet<ThemeModeId>,
): Layer {
  const { themeMode } = fields;
  const knowsMode = themeMode != null && validModeIds.has(themeMode);
  const known = sanitizedLayers.get(fields);

  if (known?.knowsMode === knowsMode && known.layer.id === id && known.layer.parent === parent)
    return known.layer;

  const layer = sanitizeLayerFields(id, parent, fields, validModeIds);
  sanitizedLayers.set(fields, { layer, knowsMode });

  return layer;
}

/**
 * One person can pick a Relative size while another fits the stack around it. Nothing measures a
 * room, so the stack takes its saved size, which is the same for everybody.
 */
function fitPages(pages: DesignFile["pages"]): DesignFile["pages"] {
  return Arr.map(pages, (page) => {
    const layers = settleFitted(page.layers, undefined, unmeasured);

    return layers === page.layers ? page : { ...page, layers };
  });
}

function sanitizeComponents(file: DesignFile): DesignFile {
  const hasAnyComponent = file.pages.some((page) =>
    page.layers.some(
      (node) =>
        node.componentId !== undefined ||
        node.variantOf !== undefined ||
        node.instanceOf !== undefined ||
        node.sourceNodeId !== undefined ||
        node.contentSlot !== undefined ||
        node.contentSlotCleared !== undefined,
    ),
  );

  if (!hasAnyComponent) return file;

  // 1. Deduplicate main componentIds and variantIds deterministically, and fix stray sourceNodeIds.
  const seenMains = new Map<ComponentId, Layer>();
  const seenVariants = new Set<VariantId>();

  let pages = Arr.map(file.pages, (page) => {
    const inInstanceStructure = new Set<LayerId>();
    const layers: Layer[] = [];

    for (let node of page.layers) {
      const parentInInstance = node.parent !== null && inInstanceStructure.has(node.parent);

      if (!parentInInstance && node.sourceNodeId !== undefined) {
        node = Struct.omit(node, ["sourceNodeId", "contentSlotCleared"]);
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

      const entersInstanceStructure =
        node.instanceOf !== undefined || (parentInInstance && node.sourceNodeId !== undefined);

      if (entersInstanceStructure) inInstanceStructure.add(node.id);

      layers.push(node);
    }

    return { ...page, layers };
  });

  // 1b. Sanitize own contentSlot definitions: must live inside a main or variant, cannot nest
  //     inside another own contentSlot, and must have unique names that do not collide with props.
  const slotNamesByOwner = new Map<LayerId, Set<string>>();

  pages = Arr.map(pages, (page) => {
    const ownComponentFrame = new Map<LayerId, LayerId>();
    const ownerComponentId = new Map<LayerId, ComponentId>();
    const insideOwnSlot = new Set<LayerId>();
    const layers: Layer[] = [];

    for (let node of page.layers) {
      if (node.componentId !== undefined || node.variantOf !== undefined) {
        ownComponentFrame.set(node.id, node.id);
        const compId = node.componentId ?? node.variantOf;

        if (compId !== undefined) ownerComponentId.set(node.id, compId);
      } else if (node.instanceOf === undefined && node.parent !== null) {
        const inheritedOwner = ownComponentFrame.get(node.parent);

        if (inheritedOwner !== undefined) ownComponentFrame.set(node.id, inheritedOwner);
      }

      const parentInOwnSlot = node.parent !== null && insideOwnSlot.has(node.parent);

      if (isOwnContentSlot(node) && node.contentSlot !== undefined) {
        const ownerFrameId = ownComponentFrame.get(node.id);

        if (ownerFrameId === undefined || parentInOwnSlot) {
          node = Struct.omit(node, ["contentSlot"]);
        } else {
          let taken = slotNamesByOwner.get(ownerFrameId);

          if (taken === undefined) {
            taken = new Set<string>();
            const compId = ownerComponentId.get(ownerFrameId);
            const main = compId === undefined ? undefined : seenMains.get(compId);

            for (const prop of main?.componentProps ?? []) taken.add(prop.name.toLowerCase());
            slotNamesByOwner.set(ownerFrameId, taken);
          }

          const unique = uniqueName(node.contentSlot, taken);

          if (unique !== node.contentSlot) node = { ...node, contentSlot: unique };
          insideOwnSlot.add(node.id);
        }
      } else if (
        parentInOwnSlot &&
        node.componentId === undefined &&
        node.variantOf === undefined
      ) {
        insideOwnSlot.add(node.id);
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
        if (node.parent !== null && detached.has(node.parent) && node.sourceNodeId !== undefined) {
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

  // 2b. Break any runtime instance containment cycles (e.g. instA -> slot -> instA or instB -> instA).
  const reachable = reachableComponents(pages);

  pages = Arr.map(pages, (page) => {
    const ancestorComponents = new Map<LayerId, ReadonlySet<ComponentId>>();
    const detached = new Set<LayerId>();

    const layers = page.layers.map((node) => {
      if (node.parent !== null && detached.has(node.parent) && node.sourceNodeId !== undefined) {
        detached.add(node.id);

        return ordinaryLayer(node);
      }

      const parentAncestors =
        node.parent === null ? undefined : ancestorComponents.get(node.parent);

      const target = node.componentId ?? node.variantOf ?? node.instanceOf;

      if (target !== undefined) {
        const reached = reachable.get(target);

        const createsCycle =
          parentAncestors !== undefined &&
          (parentAncestors.has(target) ||
            (reached !== undefined && [...reached].some((dep) => parentAncestors.has(dep))));

        if (createsCycle && node.instanceOf !== undefined) {
          detached.add(node.id);
          ancestorComponents.set(node.id, parentAncestors);

          return ordinaryLayer(node);
        }

        const nextAncestors = new Set(parentAncestors ?? []);
        nextAncestors.add(target);
        ancestorComponents.set(node.id, nextAncestors);
      } else if (parentAncestors !== undefined) {
        ancestorComponents.set(node.id, parentAncestors);
      }

      return node;
    });

    return detached.size > 0 ? { ...page, layers } : page;
  });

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

        // The slots of instances inside the variant keep their content.
        return Struct.omit(node, isOwnContentSlot(node) ? ["slotId", "contentSlot"] : ["slotId"]);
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

  const candidate = dropImpossibleOverrides({ ...file, pages });
  const propagated = propagateComponents(candidate, candidate);

  if (validComponents(propagated.pages)) return propagated;

  // Deterministic fallback: detach all instances and variants if an edge case still fails validation.
  const fallbackPages = Arr.map(candidate.pages, (page) => ({
    ...page,
    layers: page.layers.map((node) =>
      node.instanceOf !== undefined ||
      node.variantOf !== undefined ||
      node.sourceNodeId !== undefined ||
      node.contentSlot !== undefined ||
      node.contentSlotCleared !== undefined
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

type Followed = { readonly colors: string; readonly layer: Layer };

const followedLayers = new WeakMap<Layer, Followed>();

/**
 * Show the colors that a layer follows. A room can store other ones beside the links for a long
 * time. The same layer with the same tokens gives the same object, so that it does not look changed.
 *
 * @param colors - What the tokens look like in this theme mode.
 */
function followOnce(
  layer: Layer,
  tokens: ReadonlyMap<ColorTokenId, ColorToken>,
  mode: ThemeModeId | null,
  colors: string,
): Layer {
  const known = followedLayers.get(layer);

  if (known?.colors === colors) return known.layer;
  const next = followColorTokens(layer, tokens, mode);

  if (next !== layer) followedLayers.set(layer, { colors, layer: next });

  return next;
}

function reconcileAllTokens(
  file: DesignFile,
  lostNumbers?: () => ReadonlyMap<NumberVariableId, NumberVariable>,
  lostTyped?: () => ReadonlyMap<ThemeTokenId, ThemeToken>,
): DesignFile {
  const hasLinkedColor = file.pages.some(
    (page) => hasPageColorLink(page) || page.layers.some(hasColorLinks),
  );

  const hasAnyBinding =
    hasLinkedColor ||
    file.pages.some((page) =>
      page.layers.some(
        (layer) =>
          layer.typographyToken !== undefined ||
          layer.numberBindings !== undefined ||
          layer.tokenBindings !== undefined,
      ),
    );

  if (!hasAnyBinding) return file;

  const colors = new Map((file.colorTokens ?? []).map((t) => [t.id, t]));
  const types = new Map((file.typographyTokens ?? []).map((t) => [t.id, t]));
  const numbers = new Map((file.numberVariables ?? []).map((t) => [t.id, t]));
  const typed = new Map((file.themeTokens ?? []).map((t) => [t.id, t]));
  let goneNumbers: ReadonlyMap<NumberVariableId, NumberVariable> | undefined;
  let goneTyped: ReadonlyMap<ThemeTokenId, ThemeToken> | undefined;
  const validModes = new Set((file.themeModes ?? []).map((m) => m.id));
  const docMode = file.themeMode ?? null;
  const colorsByMode = new Map<ThemeModeId | null, string>();

  const colorsIn = (mode: ThemeModeId | null) => {
    const known = colorsByMode.get(mode);

    if (known !== undefined) return known;
    const shown = JSON.stringify([...colors].map(([id, token]) => [id, tokenValue(token, mode)]));
    colorsByMode.set(mode, shown);

    return shown;
  };

  const pages = Arr.map(file.pages, (page) => {
    const modes = layerModes(page.layers, file.themeMode, validModes);

    const follow = (layer: Layer): Layer => {
      const mode = modes.get(layer.id) ?? null;
      let next = followOnce(layer, colors, mode, colorsIn(mode));

      if (next.typographyToken !== undefined) {
        const token = types.get(next.typographyToken);

        if (token === undefined || next.kind !== "Text") {
          next = Struct.omit(next, ["typographyToken"]);
        } else {
          const resolved = tokenValue(token, mode);

          if (!validTypographyToken(next, types, mode)) {
            next = applyType(next, token.id, resolved);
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

          if (variable === undefined) {
            if (lostNumbers !== undefined && numberValue(next, prop) !== undefined) {
              goneNumbers ??= lostNumbers();
              const gone = goneNumbers.get(id);

              if (
                gone !== undefined &&
                (!(prop === "width" || prop === "height") || canSize(gone))
              ) {
                const resolved = tokenValue(gone, mode);

                if (numberValue(next, prop) !== resolved) next = assignNumber(next, prop, resolved);
              }
            }

            continue;
          }

          if (
            ((prop === "width" || prop === "height") && !canSize(variable)) ||
            numberValue(next, prop) === undefined
          ) {
            continue;
          }

          const resolved = tokenValue(variable, mode);

          if (numberValue(next, prop) !== resolved) {
            next = assignNumber(next, prop, resolved);
          }

          const testLayer: Layer = { ...next, numberBindings: { ...kept, [prop]: id } };

          if (validNumberBinding(testLayer, prop, numbers, mode)) {
            kept[prop] = id;
            hasAny = true;
          }
        }

        // A layer that keeps all its links stays the same object, so that it does not look changed.
        const keepsAll =
          next.numberBindings === bindings &&
          Object.keys(kept).length === Object.keys(bindings).length;

        if (!hasAny) next = Struct.omit(next, ["numberBindings"]);
        else if (!keepsAll) next = { ...next, numberBindings: kept };
      }

      if (next.tokenBindings !== undefined) {
        if (lostTyped !== undefined) {
          const goneValues = new Map<TokenBindingProperty, ThemeToken["value"]>();

          for (const prop of tokenBindingProperties) {
            const id = next.tokenBindings[prop];

            if (id === undefined || typed.has(id)) continue;
            goneTyped ??= lostTyped();
            const gone = goneTyped.get(id);

            if (gone !== undefined) goneValues.set(prop, themeTokenValue(gone, mode));
          }

          if (goneValues.size > 0) next = assignTokenValues(next, goneValues) ?? next;
        }

        next = followThemeTokens(next, typed, mode);
      }

      return next;
    };

    // Without a change nothing resizes. A room can keep stale colors beside links for a long time.
    const keepsLayers = !hasLinkedColor && page.layers.every((layer) => follow(layer) === layer);

    const layers = keepsLayers ? page.layers : updateLayers(page.layers, follow);
    const pageWithFill = followPageColorToken(page, colors, docMode);

    return { ...pageWithFill, layers };
  });

  return { ...file, pages };
}

/** Optional cached previous projection allowing `normalizeReplica` to reuse untouched `Layer` objects. */
export type NormalizationCache = {
  readonly replica: Replica;
  readonly validModeIds: ReadonlySet<ThemeModeId>;
  readonly layers: ReadonlyMap<LayerId, Layer>;
};

function sameModeSet(a: ReadonlySet<ThemeModeId>, b: ReadonlySet<ThemeModeId>): boolean {
  if (a.size !== b.size) return false;

  for (const id of a) {
    if (!b.has(id)) return false;
  }

  return true;
}

/**
 * Deterministically project any `Replica` into a valid `DesignFile` guaranteed to pass
 * `designSchema`.
 */
export function normalizeReplica(
  replica: Replica,
  preferredActivePageId?: PageId,
  previous?: NormalizationCache,
): DesignFile {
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

  const pageEntries: (PageExtras & { readonly id: PageId; readonly name: string })[] = [];

  const pageIdSet = new Set<string>();

  for (const entry of combined) {
    if (entry.kind === "page") {
      pageEntries.push({
        id: entry.id,
        name: entry.record.name.trim() || "Page",
        ...pageExtras(entry.record),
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

  const themeTokens: ThemeToken[] = normalizeThemeTokens(
    Object.values(replica.themeTokens ?? {}),
    validModeIds,
  );

  // 4. Layers: resolve pageId, nearest surviving ancestor, and break any residual cycles.
  const aliveLayers = new Map<LayerId, LayerRecord>();

  for (const rec of Object.values(replica.layers)) {
    if (rec.alive) aliveLayers.set(rec.id, rec);
  }

  const resolvedPage = new Map<LayerId, PageId>();
  const resolvedParent = new Map<LayerId, LayerId | null>();

  // Deleted frames that still have content. They tell where that content was.
  const emptiedFrames = new Set<LayerId>();
  let followsParentPage = false;

  for (const rec of aliveLayers.values()) {
    const onValidPage = pageIdSet.has(rec.pageId);
    const targetPage = onValidPage ? rec.pageId : firstPage.id;
    resolvedPage.set(rec.id, targetPage);

    if (rec.parent === null) {
      resolvedParent.set(rec.id, null);
      continue;
    }

    const visited = new Set<LayerId>([rec.id]);
    const deleted: LayerRecord[] = [];
    let cursor: LayerId | null = rec.parent;
    let found: LayerRecord | undefined;

    while (cursor !== null) {
      if (visited.has(cursor)) break;
      visited.add(cursor);
      const ancestor: LayerRecord | undefined = replica.layers[cursor];

      if (ancestor === undefined) break;

      if (ancestor.fields.kind === "Frame") {
        if (!ancestor.alive) deleted.push(ancestor);
        else if (pageIdSet.has(ancestor.pageId)) {
          found = ancestor;
          break;
        }
      }

      // Walk through tombstoned ancestors to find the nearest surviving ancestor frame.
      cursor = ancestor.parent;
    }

    // Someone moved the frame to another page. A layer that another person put in it goes along.
    followsParentPage ||= found !== undefined && found.pageId !== targetPage;

    // Parts of a living instance follow the main component, so nothing has to keep their place.
    const isPart =
      rec.fields.sourceNodeId !== undefined &&
      (found?.fields.instanceOf !== undefined || found?.fields.sourceNodeId !== undefined);

    if (isPart || deleted.length === 0) {
      resolvedParent.set(rec.id, found?.id ?? null);
      continue;
    }

    // Keep the deleted frames until their content is safe.
    let inner = rec.id;

    for (const frame of deleted) {
      resolvedParent.set(inner, frame.id);
      emptiedFrames.add(frame.id);
      resolvedPage.set(frame.id, found?.pageId ?? targetPage);
      inner = frame.id;
    }

    resolvedParent.set(inner, found?.id ?? null);
  }

  const placedLayers = new Map(aliveLayers);

  for (const id of emptiedFrames) {
    const record = replica.layers[id];

    if (record !== undefined) placedLayers.set(id, record);
  }

  // Break any residual parent cycles deterministically by breaking the highest (parentSeq, id).
  const sortedLayerIds = [...placedLayers.keys()].toSorted(stableCompare);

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

          const a = placedLayers.get(candidate);
          const b = placedLayers.get(victim);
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

  if (followsParentPage) {
    for (const id of placedLayers.keys()) {
      let page = resolvedPage.get(id);
      let parent = resolvedParent.get(id) ?? null;

      while (parent !== null) {
        page = resolvedPage.get(parent) ?? page;
        parent = resolvedParent.get(parent) ?? null;
      }

      resolvedPage.set(id, page ?? firstPage.id);
    }
  }

  // 5. Build pre-order DFS layer arrays per page.
  const pageChildren = new Map<PageId, Map<LayerId | null, LayerRecord[]>>();

  for (const entry of pageEntries) pageChildren.set(entry.id, new Map());

  for (const rec of placedLayers.values()) {
    const pageId = resolvedPage.get(rec.id) ?? firstPage.id;
    const parent = resolvedParent.get(rec.id) ?? null;
    const map = pageChildren.get(pageId);

    if (map === undefined) continue;
    const list = map.get(parent) ?? [];
    list.push(rec);
    map.set(parent, list);
  }

  const reuseUnchanged = previous !== undefined && sameModeSet(previous.validModeIds, validModeIds);

  const builtPages = pageEntries.map((entry) => {
    const map = pageChildren.get(entry.id) ?? new Map<LayerId | null, LayerRecord[]>();

    for (const siblings of map.values()) siblings.sort(compareByOrderThenId);

    const ordered: Layer[] = [];

    function visit(parent: LayerId | null): void {
      const siblings = map.get(parent);

      if (siblings === undefined) return;

      for (const rec of siblings) {
        // A design does not show that a filled slot counts as emptied once its layers are gone.
        const cachedLayer =
          reuseUnchanged &&
          rec.fields.contentSlotCleared === undefined &&
          previous.replica.layers[rec.id] === rec
            ? previous.layers.get(rec.id)
            : undefined;

        ordered.push(
          cachedLayer !== undefined && cachedLayer.parent === parent
            ? cachedLayer
            : layerFromFields(rec.id, parent, rec.fields, validModeIds),
        );
        visit(rec.id);
      }
    }

    visit(null);

    return Object.assign({ id: entry.id, name: entry.name }, pageExtras(entry), {
      layers: rescueStrandedLayers(ordered, emptiedFrames),
    });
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
    ...(themeTokens.length > 0 && { themeTokens }),
  };

  const settled = reconcileAllTokens(
    sanitizeComponents({ ...baseFile, pages: fitPages(baseFile.pages) }),
    () => lostNumberVariables(replica, validModeIds),
    () => lostThemeTokens(replica, validModeIds),
  );

  return dropLostOverrideShaderLinks(settled);
}

/** Alias for `normalizeReplica` when projecting a replica to a `DesignFile`. */
export function replicaToDesign(replica: Replica, preferredActivePageId?: PageId): DesignFile {
  return normalizeReplica(replica, preferredActivePageId);
}

/** Generic per-register undo delta shared across all three token families. */
type TokenRegisterDelta<Id extends string, Value> =
  | {
      readonly field: "alive";
      readonly id: Id;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot?: GenericTokenRecord<Id, Value>;
    }
  | { readonly field: "name"; readonly id: Id; readonly expected: string; readonly restore: string }
  | {
      readonly field: "alias";
      readonly id: Id;
      readonly expected: Id | null;
      readonly restore: Id | null;
    }
  | { readonly field: "value"; readonly id: Id; readonly expected: Value; readonly restore: Value }
  | {
      readonly field: "overrides";
      readonly id: Id;
      readonly expected: readonly TokenOverride<Value>[] | null;
      readonly restore: readonly TokenOverride<Value>[] | null;
    }
  | {
      readonly field: "order";
      readonly id: Id;
      readonly expected: OrderKey;
      readonly restore: OrderKey;
    };

/** The links that ended with a color token, by layer and page. */
type RememberedLinks = {
  readonly tokens: readonly Pick<ColorTokenRecord, "id" | "ended">[];
  readonly layers: readonly Pick<LayerRecord, "id" | "ended" | "kept">[];
  readonly pages: readonly Pick<PageRecord, "id" | "ended">[];
};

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
      readonly kind: "page.fill";
      readonly id: PageId;
      readonly expected: NonNullable<PageRecord["fill"]> | null;
      readonly restore: NonNullable<PageRecord["fill"]> | null;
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
      readonly kind: "colorToken";
      readonly delta: TokenRegisterDelta<ColorTokenId, ColorToken["value"]>;
      /** What the room remembered of a deleted token, for one that forgets it. */
      readonly links?: RememberedLinks;
    }
  | {
      readonly kind: "typographyToken";
      readonly delta: TokenRegisterDelta<TypographyTokenId, TypographyToken["value"]>;
    }
  | {
      readonly kind: "numberVariable";
      readonly delta: TokenRegisterDelta<NumberVariableId, NumberVariable["value"]>;
    }
  | {
      readonly kind: "themeToken.alive";
      readonly id: ThemeTokenId;
      readonly expected: boolean;
      readonly restore: boolean;
      readonly snapshot?: ThemeTokenRecord;
    }
  | {
      readonly kind: "themeToken.name";
      readonly id: ThemeTokenId;
      readonly expected: string;
      readonly restore: string;
    }
  | {
      readonly kind: "themeToken.alias";
      readonly id: ThemeTokenId;
      readonly expected: ThemeTokenId | null;
      readonly restore: ThemeTokenId | null;
    }
  | {
      readonly kind: "themeToken.value";
      readonly id: ThemeTokenId;
      readonly expected: ThemeTokenValuePayload;
      readonly restore: ThemeTokenValuePayload;
    }
  | {
      readonly kind: "themeToken.overrides";
      readonly id: ThemeTokenId;
      readonly expected: ThemeTokenOverridesPayload | null;
      readonly restore: ThemeTokenOverridesPayload | null;
    }
  | {
      readonly kind: "themeToken.order";
      readonly id: ThemeTokenId;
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
      /** The layer right after it lost its component link, for an undo that links it again. */
      readonly shown?: LayerRecord;
    }
  | {
      readonly kind: "layer.link";
      readonly id: LayerId;
      readonly expected: LayerLink;
      readonly restore: LayerLink;
      readonly drives?: string;
    }
  | {
      readonly kind: "layer.override";
      readonly id: LayerId;
      readonly slot: LayerId;
      readonly field: LayerOverrideFieldKey;
      readonly expected: LayerOverrideFieldSet | null;
      readonly restore: LayerOverrideFieldSet | null;
      readonly drives?: string;
    }
  | FillDelta
  | StyleDelta;

function captureTokenUndoDelta<Id extends string, Value>(
  records: Readonly<Partial<Record<Id, GenericTokenRecord<Id, Value>>>>,
  mutation: NoInfer<TokenFieldPatch<Id, Value>>,
): TokenRegisterDelta<Id, Value> | undefined {
  if (mutation.kind === "create") {
    return {
      field: "alive",
      id: mutation.id,
      expected: true,
      restore: false,
      snapshot: {
        id: mutation.id,
        alive: true,
        name: mutation.name,
        ...(mutation.alias !== undefined && { alias: mutation.alias }),
        value: mutation.value,
        ...(mutation.overrides !== undefined && { overrides: mutation.overrides }),
        order: mutation.order,
      },
    };
  }

  const cur = records[mutation.id];

  if (cur === undefined) return undefined;

  switch (mutation.kind) {
    case "alive":
      return {
        field: "alive",
        id: mutation.id,
        expected: mutation.value,
        restore: cur.alive,
        snapshot: cur,
      };
    case "name":
      return { field: "name", id: mutation.id, expected: mutation.value, restore: cur.name };
    case "alias":
      return {
        field: "alias",
        id: mutation.id,
        expected: mutation.value,
        restore: cur.alias ?? null,
      };
    case "value":
      return { field: "value", id: mutation.id, expected: mutation.value, restore: cur.value };
    case "overrides":
      return {
        field: "overrides",
        id: mutation.id,
        expected: mutation.value,
        restore: cur.overrides ?? null,
      };
    case "order":
      return { field: "order", id: mutation.id, expected: mutation.value, restore: cur.order };
  }

  return mutation satisfies never;
}

type MergeableDelta = Extract<
  RegisterDelta,
  { kind: "layer.field" | "layer.override" | "layer.link" | "layer.fill.write" }
>;

function isMergeable(delta: RegisterDelta): delta is MergeableDelta {
  return (
    delta.kind === "layer.field" ||
    delta.kind === "layer.override" ||
    delta.kind === "layer.link" ||
    delta.kind === "layer.fill.write"
  );
}

function mergeKey(delta: MergeableDelta): string {
  switch (delta.kind) {
    case "layer.field":
      return "f:" + delta.id + "/" + delta.field;
    case "layer.override":
      return "o:" + delta.id + "/" + delta.slot + "/" + delta.field;
    case "layer.link":
      return "l:" + delta.id + "/" + delta.expected.field + "/" + delta.expected.property;
    case "layer.fill.write":
      return "p:" + delta.id + "/" + delta.fill + "/" + delta.expected.field;
  }

  return delta satisfies never;
}

function joinDeltas(earlier: MergeableDelta, delta: MergeableDelta): MergeableDelta | undefined {
  if (delta.kind === "layer.field" && earlier.kind === "layer.field")
    return { ...delta, restore: earlier.restore };

  if (delta.kind === "layer.override" && earlier.kind === "layer.override")
    return { ...delta, restore: earlier.restore };

  if (delta.kind === "layer.link" && earlier.kind === "layer.link")
    return { ...delta, restore: earlier.restore };

  if (delta.kind === "layer.fill.write" && earlier.kind === "layer.fill.write")
    return { ...delta, restore: earlier.restore };

  return undefined;
}

/** Smaller differences between two positions are rounding. */
const positionTolerance = 1e-6;

/**
 * Two moves of one layer with a move by someone else in between. The undo takes back both and keeps
 * the other one. Undefined when nobody moved the layer in between.
 */
function joinMoves(earlier: MergeableDelta, delta: MergeableDelta): FieldDelta | undefined {
  if (
    earlier.kind !== "layer.field" ||
    delta.kind !== "layer.field" ||
    (delta.field !== "x" && delta.field !== "y")
  )
    return undefined;
  const from = earlier.restore?.value;
  const own = earlier.expected?.value;
  const other = delta.restore?.value;
  const last = delta.expected?.value;

  if (
    !Predicate.isNumber(from) ||
    !Predicate.isNumber(own) ||
    !Predicate.isNumber(other) ||
    !Predicate.isNumber(last)
  )
    return undefined;
  const value = from + other - own;

  return {
    ...delta,
    restore: {
      field: delta.field,
      value: Math.abs(value - last) < positionTolerance ? last : value,
    },
  };
}

/** The layers that an entry created. */
function createdLayers(deltas: readonly RegisterDelta[]): ReadonlySet<LayerId> {
  return new Set(
    deltas.flatMap((delta) =>
      delta.kind === "layer.alive" && delta.expected && !delta.restore ? [delta.id] : [],
    ),
  );
}

/**
 * Joins two consecutive undo entries that only set layer fields. The first restore value and the
 * last expected value survive for each field. Returns undefined when either entry does more, or when
 * someone else changed a field in between, because the joined entry would undo their edit too.
 *
 * With `session` both entries belong to one long edit, such as the typing in a text. Then a move by
 * someone else in between stays out of the undo, a layer that the edit created takes its later
 * changes with it, and fields that are back at their first value drop out.
 */
export function mergeUndoEntries(
  first: readonly RegisterDelta[],
  second: readonly RegisterDelta[],
  /** The room after the second edit. */
  after: Replica,
  { session = false }: { readonly session?: boolean } = {},
): readonly RegisterDelta[] | undefined {
  const merged = new Map<string, MergeableDelta>();
  const created = session ? createdLayers(first) : new Set<LayerId>();
  const creations = new Map<LayerId, RegisterDelta>();

  for (const delta of [...first, ...second]) {
    if (delta.kind === "layer.alive" && created.has(delta.id)) {
      if (delta.restore) creations.delete(delta.id);
      else creations.set(delta.id, delta);

      continue;
    }

    if (!isMergeable(delta)) return undefined;

    if (created.has(delta.id)) continue;
    const key = mergeKey(delta);
    const earlier = merged.get(key);

    if (earlier === undefined) {
      merged.set(key, delta);
      continue;
    }

    const untouched =
      canonicalJson(earlier.expected ?? null) === canonicalJson(delta.restore ?? null);

    const joined = untouched
      ? joinDeltas(earlier, delta)
      : session
        ? joinMoves(earlier, delta)
        : undefined;

    if (joined === undefined) return undefined;
    merged.set(key, joined);
  }

  const kept = [...merged.values()].filter(
    (delta) =>
      !session ||
      delta.kind !== "layer.field" ||
      canonicalJson(delta.expected ?? null) !== canonicalJson(delta.restore ?? null),
  );

  return noteDrivenValues([...creations.values(), ...kept], () => after);
}

type LinkDelta = Extract<
  RegisterDelta,
  { kind: "layer.link" | "layer.fill.write" | "layer.override" }
>;

/** Whether an undo of `delta` brings a link back. */
function restoresLink(delta: RegisterDelta): delta is LinkDelta {
  if (delta.kind === "layer.link") return delta.restore.value !== null;

  if (delta.kind === "layer.fill.write")
    return delta.restore.field === "fillOpacityToken" && delta.restore.value !== null;

  return delta.kind === "layer.override" && delta.restore?.field === fillOpacityLink;
}

/**
 * The value that a restored link drives. The link would overwrite that value, so an undo leaves the
 * link away once someone else changed it.
 */
function drivenValue(replica: Replica, delta: LinkDelta): string {
  const cur = replica.layers[delta.id];

  if (cur === undefined) return "";

  switch (delta.kind) {
    case "layer.link":
      return linkedValue(fieldsToLayer(cur.id, cur.parent, cur.fields), delta.restore);
    case "layer.fill.write":
      return opacityState(cur, delta.fill);
    case "layer.override": {
      const own = cur.fields.overrides?.[delta.slot]?.fill;

      return JSON.stringify([own?.fill ?? null, own?.fillOpacity ?? 1]);
    }
  }

  return delta satisfies never;
}

/** Note the values that restored links drive, as the edit left them. */
function noteDrivenValues(
  deltas: readonly RegisterDelta[],
  roomAfter: () => Replica,
): readonly RegisterDelta[] {
  if (!deltas.some(restoresLink)) return deltas;
  const after = roomAfter();

  return deltas.map((delta) =>
    restoresLink(delta) ? { ...delta, drives: drivenValue(after, delta) } : delta,
  );
}

type FieldDelta = Extract<RegisterDelta, { kind: "layer.field" }>;

/** This undo delta makes an ordinary layer part of an instance. */
function linksAgain(delta: RegisterDelta): delta is FieldDelta {
  return (
    delta.kind === "layer.field" &&
    (delta.field === "instanceOf" || delta.field === "sourceNodeId") &&
    delta.expected === null &&
    delta.restore !== null
  );
}

/** Remember how layers looked when they lost their link, to recognize later changes to them. */
function withShownLayers(
  before: Replica,
  patch: SyncPatch,
  deltas: readonly RegisterDelta[],
): readonly RegisterDelta[] {
  if (!deltas.some(linksAgain)) return deltas;
  const { layers } = applyPatch(before, patch);

  return deltas.map((delta) => {
    const shown = linksAgain(delta) ? layers[delta.id] : undefined;

    return shown === undefined ? delta : { ...delta, shown };
  });
}

/**
 * Capture the per-register undo deltas for a local `SyncPatch` applied to `before`.
 *
 * The links that end with a color token need none. The room remembers them, and gives them back
 * when the token returns.
 */
export function captureUndoEntry(before: Replica, patch: SyncPatch): readonly RegisterDelta[] {
  const deltas = noteEndedLinks(captureDeltas(before, patch), () => applyPatch(before, patch));

  return withShownLayers(before, patch, deltas);
}

type ColorTokenDelta = Extract<RegisterDelta, { kind: "colorToken" }>;

/** Whether an undo of `delta` brings a color token back. */
const revivesToken = (delta: RegisterDelta): delta is ColorTokenDelta =>
  delta.kind === "colorToken" && delta.delta.field === "alive" && delta.delta.restore;

function rememberedLinks(room: Replica, token: ColorTokenId): RememberedLinks {
  const layers = Object.values(room.layers).flatMap((record): RememberedLinks["layers"] => {
    const ended = record.ended?.filter((link) => link.token === token) ?? [];
    const kept = record.kept?.filter(({ tokens }) => tokens.includes(token)) ?? [];

    return ended.length + kept.length === 0 ? [] : [{ id: record.id, ended, kept }];
  });

  const pages = Object.values(room.pages).flatMap((page): RememberedLinks["pages"] => {
    const ended = page.ended?.filter((link) => link.token === token) ?? [];

    return ended.length === 0 ? [] : [{ id: page.id, ended }];
  });

  const tokens = Object.values(room.colorTokens).flatMap(({ id, ended }) =>
    ended?.alias === token ? [{ id, ended }] : [],
  );

  return { tokens, layers, pages };
}

const isForgotten = ({ tokens, layers, pages }: RememberedLinks) =>
  tokens.length + layers.length + pages.length === 0;

/**
 * Keep a copy of what the room remembers of a deleted token. A server from before version 7 does
 * not remember it, and a new copy of its room takes the place of this one after a reconnect.
 */
function noteEndedLinks(
  deltas: readonly RegisterDelta[],
  roomAfter: () => Replica,
): readonly RegisterDelta[] {
  if (!deltas.some(revivesToken)) return deltas;
  const after = roomAfter();

  return deltas.map((delta) =>
    revivesToken(delta) ? { ...delta, links: rememberedLinks(after, delta.delta.id) } : delta,
  );
}

/** The room with the links that it forgot and an undo entry still knows. */
function withRememberedLinks(room: Replica, deltas: readonly RegisterDelta[]): Replica {
  const lost = deltas.flatMap((delta) => {
    if (!revivesToken(delta) || delta.links === undefined) return [];

    return isForgotten(rememberedLinks(room, delta.delta.id)) ? [delta.links] : [];
  });

  if (lost.every(isForgotten)) return room;
  const colorTokens: Record<ColorTokenId, ColorTokenRecord> = { ...room.colorTokens };
  const layers: Record<LayerId, LayerRecord> = { ...room.layers };
  const pages: Record<PageId, PageRecord> = { ...room.pages };

  for (const links of lost) {
    for (const { id, ended } of links.tokens) {
      const token = colorTokens[id];

      if (token !== undefined && ended !== undefined) colorTokens[id] = { ...token, ended };
    }

    for (const { id, ended = [], kept = [] } of links.layers) {
      const record = layers[id];

      if (record !== undefined)
        layers[id] = {
          ...rememberLinks(record, ended),
          ...(kept.length > 0 && { kept: [...(record.kept ?? []), ...kept] }),
        };
    }

    for (const { id, ended = [] } of links.pages) {
      const page = pages[id];

      if (page !== undefined) pages[id] = { ...page, ended: [...(page.ended ?? []), ...ended] };
    }
  }

  return { ...room, colorTokens, layers, pages };
}

function captureDeltas(before: Replica, patch: SyncPatch): readonly RegisterDelta[] {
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
          snapshot: {
            id: op.id,
            alive: true,
            name: op.name,
            ...pageExtras(op),
            order: op.order,
          },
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

      case "page.fill": {
        const cur = before.pages[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "page.fill",
            id: op.id,
            expected: op.value,
            restore: cur.fill ?? null,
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
      case "colorToken.alive":
      case "colorToken.name":
      case "colorToken.alias":
      case "colorToken.value":
      case "colorToken.overrides":
      case "colorToken.order":
      case "typographyToken.create":
      case "typographyToken.alive":
      case "typographyToken.name":
      case "typographyToken.alias":
      case "typographyToken.value":
      case "typographyToken.overrides":
      case "typographyToken.order":
      case "numberVariable.create":
      case "numberVariable.alive":
      case "numberVariable.name":
      case "numberVariable.alias":
      case "numberVariable.value":
      case "numberVariable.overrides":
      case "numberVariable.order": {
        const tokenOp = extractTokenOp(op);

        if (tokenOp.family === "colorToken") {
          const delta = captureTokenUndoDelta(before.colorTokens, tokenOp.mutation);

          if (delta !== undefined) deltas.push({ kind: "colorToken", delta });
        } else if (tokenOp.family === "typographyToken") {
          const delta = captureTokenUndoDelta(before.typographyTokens, tokenOp.mutation);

          if (delta !== undefined) deltas.push({ kind: "typographyToken", delta });
        } else {
          const delta = captureTokenUndoDelta(before.numberVariables, tokenOp.mutation);

          if (delta !== undefined) deltas.push({ kind: "numberVariable", delta });
        }

        break;
      }

      case "themeToken.create": {
        const cur = before.themeTokens?.[op.token.id];
        deltas.push({
          kind: "themeToken.alive",
          id: op.token.id,
          expected: true,
          restore: cur?.alive ?? false,
          snapshot: cur ?? { id: op.token.id, alive: true, token: op.token, order: op.order },
        });
        break;
      }

      case "themeToken.alive": {
        const cur = before.themeTokens?.[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "themeToken.alive",
            id: op.id,
            expected: op.value,
            restore: cur.alive,
            snapshot: cur,
          });
        }

        break;
      }

      case "themeToken.name": {
        const cur = before.themeTokens?.[op.id];

        if (cur !== undefined)
          deltas.push({
            kind: "themeToken.name",
            id: op.id,
            expected: op.value,
            restore: cur.token.name,
          });
        break;
      }

      case "themeToken.alias": {
        const cur = before.themeTokens?.[op.id];

        if (cur !== undefined)
          deltas.push({
            kind: "themeToken.alias",
            id: op.id,
            expected: op.value,
            restore: cur.token.alias ?? null,
          });
        break;
      }

      case "themeToken.value": {
        const cur = before.themeTokens?.[op.id];

        if (cur !== undefined)
          deltas.push({
            kind: "themeToken.value",
            id: op.id,
            expected: op.value,
            restore: themeTokenValuePayloadOf(cur.token),
          });
        break;
      }

      case "themeToken.overrides": {
        const cur = before.themeTokens?.[op.id];

        if (cur !== undefined)
          deltas.push({
            kind: "themeToken.overrides",
            id: op.id,
            expected: op.value,
            restore: themeTokenOverridesPayloadOf(cur.token),
          });
        break;
      }

      case "themeToken.order": {
        const cur = before.themeTokens?.[op.id];

        if (cur !== undefined)
          deltas.push({
            kind: "themeToken.order",
            id: op.id,
            expected: op.value,
            restore: cur.order,
          });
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

      case "layer.link": {
        const cur = before.layers[op.id];

        if (cur !== undefined)
          deltas.push({
            kind: "layer.link",
            id: op.id,
            expected: op.link,
            restore: readLink(cur.fields, op.link),
          });
        break;
      }

      case "layer.override.set": {
        const cur = before.layers[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "layer.override",
            id: op.id,
            slot: op.slot,
            field: op.set.field,
            expected: op.set,
            restore: readLayerOverrideField(cur.fields, op.slot, op.set.field) ?? null,
          });
        }

        break;
      }

      case "layer.override.unset": {
        const cur = before.layers[op.id];

        if (cur !== undefined) {
          deltas.push({
            kind: "layer.override",
            id: op.id,
            slot: op.slot,
            field: op.field,
            expected: null,
            restore: readLayerOverrideField(cur.fields, op.slot, op.field) ?? null,
          });
        }

        break;
      }

      case "layer.fill.add":
      case "layer.fill.remove":
      case "layer.fill.restore":
      case "layer.fill.order":
      case "layer.fill.set":
      case "layer.fill.replace": {
        const cur = before.layers[op.id];
        const delta = cur === undefined ? undefined : captureFillDelta(cur, op);

        if (delta !== undefined) deltas.push(delta);
        break;
      }

      case "layer.style.set":
      case "layer.style.off": {
        const cur = before.layers[op.id];

        if (cur !== undefined) deltas.push(captureStyleDelta(cur, op));
        break;
      }
    }
  }

  return noteDrivenValues(deltas, () => applyPatch(before, patch));
}

/** Result of computing an operation-based undo or redo patch against the live replica. */
export type UndoPatchResult = {
  readonly patch: SyncPatch;
  readonly inverse: readonly RegisterDelta[];
};

function buildTokenUndoDelta<Id extends string, Value>(
  records: Readonly<Partial<Record<Id, GenericTokenRecord<Id, Value>>>>,
  delta: TokenRegisterDelta<Id, Value>,
  spec: TokenFamilyOps<Id, Value>,
  ops: PatchOp[],
): TokenRegisterDelta<Id, Value> | undefined {
  const cur = records[delta.id];

  switch (delta.field) {
    case "alive": {
      const curAlive = cur?.alive ?? false;

      if (curAlive !== delta.expected) return undefined;

      if (delta.restore && cur === undefined && delta.snapshot !== undefined) {
        ops.push(spec.create(delta.snapshot, delta.snapshot.order));
      } else {
        ops.push(
          delta.restore && spec.revive !== undefined
            ? spec.revive(delta.id)
            : spec.alive(delta.id, delta.restore),
        );
      }

      return {
        field: "alive",
        id: delta.id,
        expected: delta.restore,
        restore: delta.expected,
        ...(cur !== undefined
          ? { snapshot: cur }
          : delta.snapshot !== undefined
            ? { snapshot: delta.snapshot }
            : {}),
      };
    }

    case "name":
      if (cur === undefined || cur.name !== delta.expected) return undefined;
      ops.push(spec.name(delta.id, delta.restore));

      return { field: "name", id: delta.id, expected: delta.restore, restore: delta.expected };

    case "alias":
      if (cur === undefined || (cur.alias ?? null) !== delta.expected) return undefined;
      ops.push(spec.alias(delta.id, delta.restore));

      return { field: "alias", id: delta.id, expected: delta.restore, restore: delta.expected };

    case "value":
      if (cur === undefined || !spec.equalValue(cur.value, delta.expected)) return undefined;
      ops.push(spec.value(delta.id, delta.restore));

      return { field: "value", id: delta.id, expected: delta.restore, restore: delta.expected };

    case "overrides":
      if (cur === undefined || !spec.equalOverrides(cur.overrides, delta.expected ?? undefined))
        return undefined;
      ops.push(spec.overrides(delta.id, delta.restore));

      return {
        field: "overrides",
        id: delta.id,
        expected: delta.restore,
        restore: delta.expected,
      };

    case "order":
      if (cur === undefined || cur.order !== delta.expected) return undefined;
      ops.push(spec.order(delta.id, delta.restore));

      return { field: "order", id: delta.id, expected: delta.restore, restore: delta.expected };
  }

  return delta satisfies never;
}

type OverrideDelta = Extract<RegisterDelta, { kind: "layer.override" }>;

function overrideUnchanged(fields: LayerFieldsRecord, delta: OverrideDelta): boolean {
  const current = readLayerOverrideField(fields, delta.slot, delta.field) ?? null;

  return current === null || delta.expected === null
    ? current === delta.expected
    : equalLayerOverrideFieldSet(current, delta.expected);
}

function planInstanceLinks(current: Replica, deltas: readonly RegisterDelta[]): RelinkPlan {
  const relinks: Relink[] = [];
  const contentSlots = new Set<LayerId>();

  for (const delta of deltas) {
    if (delta.kind === "layer.field" && delta.restore?.field === "contentSlot")
      contentSlots.add(delta.id);
  }

  for (const delta of deltas) {
    if (!linksAgain(delta) || delta.shown === undefined) continue;
    const { id, restore, shown } = delta;

    if (restore?.field === "instanceOf")
      relinks.push({ id, link: { kind: "instance", component: restore.value }, shown });

    if (restore?.field === "sourceNodeId")
      relinks.push({
        id,
        link: { kind: "slot", slot: restore.value, holdsContent: contentSlots.has(id) },
        shown,
      });
  }

  if (relinks.length === 0) return { independent: new Set(), overrides: new Map() };
  const alive = new Map<LayerId, boolean>();
  const mains = new Map<ComponentId, LayerId>();
  const overrides = new Map<LayerId, OverrideDelta[]>();

  for (const delta of deltas) {
    if (delta.kind === "layer.alive") alive.set(delta.id, delta.restore);

    if (delta.kind === "layer.override")
      overrides.set(delta.id, [...(overrides.get(delta.id) ?? []), delta]);
  }

  const remains = (id: LayerId) => alive.get(id) ?? current.layers[id]?.alive === true;

  for (const { id, fields } of Object.values(current.layers)) {
    if (fields.componentId !== undefined && remains(id)) mains.set(fields.componentId, id);
  }

  for (const delta of deltas) {
    if (delta.kind === "layer.field" && delta.restore?.field === "componentId" && remains(delta.id))
      mains.set(delta.restore.value, delta.id);
  }

  return planRelinks(
    current,
    relinks,
    (component) => mains.get(component),
    (instance) => {
      let fields = current.layers[instance]?.fields;

      if (fields === undefined) return {};

      for (const delta of overrides.get(instance) ?? []) {
        if (!overrideUnchanged(fields, delta)) continue;

        fields =
          delta.restore === null
            ? unsetLayerOverrideField(fields, delta.slot, delta.field)
            : writeLayerOverrideField(fields, delta.slot, delta.restore);
      }

      return fields.overrides ?? {};
    },
  );
}

function changesContent(
  delta: RegisterDelta,
): delta is FieldDelta | OverrideDelta | FillDelta | LinkDelta {
  return (
    delta.kind === "layer.field" ||
    delta.kind === "layer.link" ||
    delta.kind === "layer.fill.list" ||
    delta.kind === "layer.override" ||
    delta.kind === "layer.fill.alive" ||
    delta.kind === "layer.fill.order" ||
    delta.kind === "layer.fill.write"
  );
}

/** The fill that a delta writes back a color or a color link of, with the value it expects. */
function fillWriteOf(
  delta: RegisterDelta,
): { readonly fill: FillId; readonly expected: FillWrite } | undefined {
  if (delta.kind === "layer.fill.write") return { fill: delta.fill, expected: delta.expected };

  if (delta.kind !== "layer.field") return undefined;

  const expected =
    delta.expected === null ? ownFillUnset(delta.field) : ownFillWrite(delta.expected);

  return expected && { fill: firstFill, expected };
}

const fillKey = (id: LayerId, fill: FillId) => id + "\n" + fill;

/**
 * Decide for each fill whether an undo of its color link still applies. The color and the link are
 * one value here: nothing reads the color beside a link, so it can be out of date, and it must not
 * come back without its link.
 */
function planFillLinks(
  current: Replica,
  deltas: readonly RegisterDelta[],
): (delta: RegisterDelta) => boolean | undefined {
  const pairs = new Map<string, Map<FillWrite["field"], FillWrite>>();
  const holds = new Map<string, boolean>();

  for (const delta of deltas) {
    const write = fillWriteOf(delta);

    if (write === undefined || (delta.kind !== "layer.field" && delta.kind !== "layer.fill.write"))
      continue;
    const key = fillKey(delta.id, write.fill);
    const pair = pairs.get(key) ?? new Map<FillWrite["field"], FillWrite>();
    pair.set(write.expected.field, write.expected);
    pairs.set(key, pair);
    const token = pair.get("fillToken");

    if (token === undefined) continue;
    const record = current.layers[delta.id];
    const paint = record && paintOf(record, write.fill);
    const color = pair.get("fill");

    holds.set(
      key,
      paint !== undefined &&
        (paint.fillToken ?? null) === token.value &&
        (token.value !== null ||
          color === undefined ||
          (color.field === "fill" && Equal.equals(paint.fill, color.value))),
    );
  }

  return (delta) => {
    const write = fillWriteOf(delta);

    if (write === undefined || (delta.kind !== "layer.field" && delta.kind !== "layer.fill.write"))
      return undefined;
    const { field } = write.expected;

    return field === "fill" || field === "fillToken"
      ? holds.get(fillKey(delta.id, write.fill))
      : undefined;
  };
}

/**
 * Build an undo/redo `SyncPatch` that writes back ONLY registers whose current value in
 * `current` still equals the value the local edit wrote (`expected`). Never reverts another
 * collaborator's edit. An instance that is linked to its component again stores such edits as
 * overrides, or stays independent when it cannot.
 */
export function buildUndoPatch(
  current: Replica,
  deltas: readonly RegisterDelta[],
  opId: OpId,
): UndoPatchResult {
  const ops: PatchOp[] = [];
  const inverse: RegisterDelta[] = [];
  const links = planInstanceLinks(current, deltas);
  const fillLinkHolds = planFillLinks(current, deltas);

  for (const delta of deltas) {
    const withLink = fillLinkHolds(delta);

    if (withLink === false) continue;

    if (changesContent(delta)) {
      if (links.independent.has(delta.id)) continue;

      if (delta.kind === "layer.override" && links.overrides.has(delta.id)) continue;
    }

    if (restoresLink(delta) && drivenValue(current, delta) !== delta.drives) continue;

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
            ops.push({
              op: "page.create",
              id: snap.id,
              name: snap.name,
              ...pageExtras(snap),
              order: snap.order,
            });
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

      case "page.fill": {
        const cur = current.pages[delta.id];

        if (cur !== undefined && equalPageFill(cur.fill, delta.expected)) {
          ops.push({ op: "page.fill", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "page.fill",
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

      case "colorToken": {
        const inv = buildTokenUndoDelta(current.colorTokens, delta.delta, colorTokenOps, ops);

        if (inv !== undefined) inverse.push({ kind: "colorToken", delta: inv });
        break;
      }

      case "typographyToken": {
        const inv = buildTokenUndoDelta(
          current.typographyTokens,
          delta.delta,
          typographyTokenOps,
          ops,
        );

        if (inv !== undefined) inverse.push({ kind: "typographyToken", delta: inv });
        break;
      }

      case "numberVariable": {
        const inv = buildTokenUndoDelta(
          current.numberVariables,
          delta.delta,
          numberVariableOps,
          ops,
        );

        if (inv !== undefined) inverse.push({ kind: "numberVariable", delta: inv });
        break;
      }

      case "themeToken.alive": {
        const cur = current.themeTokens?.[delta.id];
        const curAlive = cur?.alive ?? false;

        if (curAlive === delta.expected) {
          if (delta.restore && cur === undefined && delta.snapshot !== undefined) {
            ops.push({
              op: "themeToken.create",
              token: delta.snapshot.token,
              order: delta.snapshot.order,
            });
          } else {
            ops.push({ op: "themeToken.alive", id: delta.id, value: delta.restore });
          }

          inverse.push({
            kind: "themeToken.alive",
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

      case "themeToken.name": {
        const cur = current.themeTokens?.[delta.id];

        if (cur !== undefined && cur.token.name === delta.expected) {
          ops.push({ op: "themeToken.name", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "themeToken.name",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "themeToken.alias": {
        const cur = current.themeTokens?.[delta.id];

        if (cur !== undefined && (cur.token.alias ?? null) === delta.expected) {
          ops.push({ op: "themeToken.alias", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "themeToken.alias",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "themeToken.value": {
        const cur = current.themeTokens?.[delta.id];

        if (
          cur !== undefined &&
          Equal.equals(themeTokenValuePayloadOf(cur.token), delta.expected)
        ) {
          ops.push({ op: "themeToken.value", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "themeToken.value",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "themeToken.overrides": {
        const cur = current.themeTokens?.[delta.id];

        if (
          cur !== undefined &&
          Equal.equals(themeTokenOverridesPayloadOf(cur.token), delta.expected)
        ) {
          ops.push({ op: "themeToken.overrides", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "themeToken.overrides",
            id: delta.id,
            expected: delta.restore,
            restore: delta.expected,
          });
        }

        break;
      }

      case "themeToken.order": {
        const cur = current.themeTokens?.[delta.id];

        if (cur !== undefined && cur.order === delta.expected) {
          ops.push({ op: "themeToken.order", id: delta.id, value: delta.restore });
          inverse.push({
            kind: "themeToken.order",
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
        const currentField = readLayerField(firstFillFields(cur), delta.field) ?? null;

        const matches =
          withLink === true || (currentField === null && delta.expected === null)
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

      case "layer.link": {
        const cur = current.layers[delta.id];

        if (
          cur === undefined ||
          readLink(cur.fields, delta.expected).value !== delta.expected.value
        )
          break;
        ops.push({ op: "layer.link", id: delta.id, link: delta.restore });
        inverse.push({ ...delta, expected: delta.restore, restore: delta.expected });
        break;
      }

      case "layer.override": {
        const cur = current.layers[delta.id];

        if (cur === undefined || !overrideUnchanged(cur.fields, delta)) break;

        if (delta.restore !== null) {
          const fill = readLayerOverrideField(cur.fields, delta.slot, "fill");

          // The link travels with its fill here too.
          if (
            delta.field === fillOpacityLink &&
            fill !== undefined &&
            !ops.some(
              (op) =>
                op.op === "layer.override.set" &&
                op.id === delta.id &&
                op.slot === delta.slot &&
                op.set.field === "fill",
            )
          )
            ops.push({ op: "layer.override.set", id: delta.id, slot: delta.slot, set: fill });

          ops.push({
            op: "layer.override.set",
            id: delta.id,
            slot: delta.slot,
            set: delta.restore,
          });
        } else {
          ops.push({
            op: "layer.override.unset",
            id: delta.id,
            slot: delta.slot,
            field: delta.field,
          });
        }

        inverse.push({
          kind: "layer.override",
          id: delta.id,
          slot: delta.slot,
          field: delta.field,
          expected: delta.restore,
          restore: delta.expected,
        });

        break;
      }

      case "layer.fill.alive":
      case "layer.fill.order":
      case "layer.fill.write":
      case "layer.fill.list": {
        const cur = current.layers[delta.id];
        const undone = cur === undefined ? undefined : undoFillDelta(cur, delta, withLink === true);

        if (undone === undefined) break;
        ops.push(undone.op);
        inverse.push(undone.inverse);
        break;
      }

      case "layer.style.set":
      case "layer.style.off": {
        const cur = current.layers[delta.id];
        const undone = cur === undefined ? undefined : undoStyleDelta(cur, delta);

        if (undone === undefined) break;
        ops.push(...undone.ops);
        inverse.push(undone.inverse);
        break;
      }
    }
  }

  for (const [id, overrides] of links.overrides) {
    const writes: PatchOp[] = [];
    diffLayerOverrides(id, current.layers[id]?.fields.overrides, overrides, asStored, writes);
    ops.push(...writes);
    inverse.push(...captureDeltas(current, { opId, ops: writes }));
  }

  // A deleted color token takes the links that are left. By then the undo has restored its own. One
  // that returns finds its links by the colors they left, so these have to be back before it.
  const returning = ops.filter(returnsLinks);

  const settled =
    returning.length === 0 ? ops : [...ops.filter((op) => !returnsLinks(op)), ...returning];

  const patch = deletingColorsLast({ opId, ops: settled });

  const undone = () => applyPatch(current, patch);
  const noted = noteEndedLinks(noteDrivenValues(inverse, undone), undone);
  const remembering = withRememberedLinks(current, deltas);

  return {
    patch: remembering === current ? patch : explicitPatch(remembering, patch),
    inverse: withShownLayers(current, patch, noted),
  };
}

function hasSlotFields(fields: LayerFieldsRecord): boolean {
  return fields.contentSlot !== undefined || fields.contentSlotCleared !== undefined;
}

function patchOpUsesContentSlots(op: PatchOp): boolean {
  if (op.op === "layer.create") return hasSlotFields(op.fields);

  if (op.op === "layer.set") {
    return op.set.field === "contentSlot" || op.set.field === "contentSlotCleared";
  }

  if (op.op === "layer.unset") {
    return op.field === "contentSlot" || op.field === "contentSlotCleared";
  }

  return false;
}

/** Whether a patch names a content slot, which apps before {@link CONTENT_SLOTS_ROOM_VERSION} cannot read. */
export function namesContentSlots(patch: SyncPatch): boolean {
  return patch.ops.some(patchOpUsesContentSlots);
}

/** Leave out what an older app cannot read. Only for a room without {@link hasContentSlots}. */
export function withoutDeletedSlots(replica: Replica): Replica {
  const slots = Object.values(replica.layers).filter(({ fields }) => hasSlotFields(fields));

  if (slots.length === 0) return replica;
  const layers = { ...replica.layers };

  for (const record of slots) {
    const fields = Struct.omit(record.fields, ["contentSlot", "contentSlotCleared"]);
    layers[record.id] = { ...record, fields };
  }

  return { ...replica, layers };
}

/** Whether a room shows a content slot now. A deleted one does not count. */
export function hasContentSlots(replica: Replica): boolean {
  return Object.values(replica.layers).some(({ alive, fields }) => alive && hasSlotFields(fields));
}

function patchOpUsesNewColorLinks(
  op: PatchOp,
  isMainFill: (id: LayerId, fill: FillId) => boolean,
): boolean {
  if (op.op === "page.create") return op.fill?.colorToken !== undefined;

  if (op.op === "page.fill") return op.value?.colorToken !== undefined;

  if (op.op === "layer.create")
    return (
      hasNewColorLinks(op.fields) ||
      Object.values(op.fields.overrides ?? {}).some(hasNewOverrideColorLinks)
    );

  if (op.op === "layer.set") {
    const { set } = op;

    if (set.field === "fill") return hasNewFillColorLinks(set.value);

    if (set.field === "fillStack")
      return (
        set.value.above.some(hasNewFillPaintColorLinks) ||
        set.value.below.some(hasNewFillPaintColorLinks)
      );

    if (set.field === "border") return hasBorderColorLinks(set.value);

    if (set.field === "outline" || set.field === "textStroke")
      return set.value.colorToken !== undefined;

    if (set.field === "shadows") return set.value.some((shadow) => shadow.colorToken !== undefined);

    if (set.field === "typography") return set.value.underline?.colorToken !== undefined;

    if (set.field === "runs") return set.value.some((run) => run.colorToken !== undefined);

    if (set.field === "overrides") return Object.values(set.value).some(hasNewOverrideColorLinks);

    return false;
  }

  if (op.op === "layer.fill.add")
    return op.paint.fillToken !== undefined || hasNewFillColorLinks(op.paint.fill);

  if (op.op === "layer.fill.set")
    return (
      (op.write.field === "fill" && hasNewFillColorLinks(op.write.value)) ||
      (op.write.field === "fillToken" && op.write.value !== null && !isMainFill(op.id, op.fill))
    );

  if (op.op === "layer.fill.restore")
    return (
      op.copy !== undefined &&
      (hasNewFillColorLinks(op.copy.paint.fill) ||
        (op.copy.primary !== true && op.copy.paint.fillToken !== undefined))
    );

  if (op.op === "layer.fill.replace")
    return op.rows.some(
      (row) =>
        hasNewFillColorLinks(row.paint.fill) ||
        (row.id !== op.primary && row.paint.fillToken !== undefined),
    );

  if (op.op === "layer.override.set") {
    const { set } = op;

    if (set.field === "fill") return hasNewOverrideColorLinks({ fill: set.value });

    if (set.field === "border") return set.value !== null && hasBorderColorLinks(set.value);

    if (set.field === "outline" || set.field === "textStroke")
      return set.value?.colorToken !== undefined;

    if (set.field === "shadows")
      return set.value.shadows.some((shadow) => shadow.colorToken !== undefined);

    if (set.field === "typography")
      return set.value.typography?.underline?.colorToken !== undefined;

    return false;
  }

  return false;
}

/**
 * Whether a patch carries color token links that apps before version 7 cannot read.
 *
 * @param roomWithPatch - The room once it has the patch. Older apps know a link on the main fill,
 *   and only the room can tell which fill that is.
 */
export function namesNewColorLinks(
  patch: Pick<SyncPatch, "ops">,
  roomWithPatch: () => Replica | null,
): boolean {
  let room: Replica | null | undefined;

  const isMainFill = (id: LayerId, fill: FillId): boolean => {
    room ??= roomWithPatch();
    const record = room?.layers[id];

    return fill === (record === undefined ? firstFill : primaryFill(record));
  };

  return patch.ops.some((op) => patchOpUsesNewColorLinks(op, isMainFill));
}

function withoutLinksInFields(record: LayerRecord): LayerRecord {
  let fields = withoutNewColorLinks(record.fields);
  const { overrides } = fields;

  if (overrides !== undefined && Object.values(overrides).some(hasNewOverrideColorLinks)) {
    const plain = { ...overrides };

    for (const slot of Struct.keys(overrides)) {
      const value = overrides[slot];

      if (value !== undefined) plain[slot] = withoutNewOverrideColorLinks(value);
    }

    fields = { ...fields, overrides: plain };
  }

  return fields === record.fields ? record : { ...record, fields };
}

function withoutNewStoredFillLinks({ fill, ...rest }: StoredFill): StoredFill {
  return { ...Struct.omit(rest, ["fillToken"]), fill: withoutNewFillColorLinks(fill) };
}

function withoutLinksInRemovedFills(record: LayerRecord): LayerRecord {
  const { fills } = record;

  if (fills === undefined) return record;

  const removed = fills.removed.map((entry) => {
    const { paint, primary } = entry;

    // Older apps know the link of a removed main fill.
    const plain: StoredFill =
      primary === true
        ? { ...paint, fill: withoutNewFillColorLinks(paint.fill) }
        : withoutNewStoredFillLinks(paint);

    return Equal.equals(plain, paint) ? entry : { ...entry, paint: plain };
  });

  return removed.every((entry, index) => entry === fills.removed[index])
    ? record
    : { ...record, fills: { ...fills, removed } };
}

/**
 * Leave the color links of deleted layers, pages and fills out for an app before version 7. Only
 * for a room without {@link hasNewColorLinksInReplica}. The colors stay, and without such a link
 * the same object comes back.
 */
export function withoutDeletedColorLinks(replica: Replica): Replica {
  const pages = { ...replica.pages };
  const layers = { ...replica.layers };
  let changed = false;

  for (const page of Object.values(replica.pages)) {
    const plain = withoutPageColorLink(page);

    if (plain === page) continue;
    pages[page.id] = plain;
    changed = true;
  }

  for (const record of Object.values(replica.layers)) {
    const plain = withoutLinksInRemovedFills(record.alive ? record : withoutLinksInFields(record));

    if (plain === record) continue;
    layers[record.id] = plain;
    changed = true;
  }

  return changed ? { ...replica, pages, layers } : replica;
}

/** Whether a room holds any live color token link that apps before version 7 cannot read. */
export function hasNewColorLinksInReplica(replica: Replica): boolean {
  for (const page of Object.values(replica.pages)) {
    if (page.alive && page.fill?.colorToken !== undefined) return true;
  }

  for (const record of Object.values(replica.layers)) {
    if (!record.alive) continue;

    if (
      hasNewColorLinks(record.fields) ||
      Object.values(record.fields.overrides ?? {}).some(hasNewOverrideColorLinks)
    )
      return true;
  }

  return false;
}

const instanceSizeOverrideFields: ReadonlySet<LayerOverrideFieldKey> = new Set([
  "width",
  "height",
  "widthSizing",
  "heightSizing",
  "offsetX",
  "offsetY",
  "numberBindings.width",
  "numberBindings.height",
  "tokenBindings.width",
  "tokenBindings.minWidth",
  "tokenBindings.maxWidth",
]);

function hasSizeOverride(override: SlotOverrides): boolean {
  return (
    override.width !== undefined ||
    override.height !== undefined ||
    override.widthSizing !== undefined ||
    override.heightSizing !== undefined ||
    override.offsetX !== undefined ||
    override.offsetY !== undefined ||
    override.numberBindings?.width !== undefined ||
    override.numberBindings?.height !== undefined ||
    override.tokenBindings?.width !== undefined ||
    override.tokenBindings?.minWidth !== undefined ||
    override.tokenBindings?.maxWidth !== undefined
  );
}

function withoutSizeOverride(override: SlotOverrides): SlotOverrides {
  if (!hasSizeOverride(override)) return override;

  let next = Struct.omit(override, [
    "width",
    "height",
    "widthSizing",
    "heightSizing",
    "offsetX",
    "offsetY",
  ]);

  if (next.numberBindings !== undefined) {
    const remaining = Struct.omit(next.numberBindings, ["width", "height"]);

    next =
      Object.keys(remaining).length === 0
        ? Struct.omit(next, ["numberBindings"])
        : { ...next, numberBindings: remaining };
  }

  if (next.tokenBindings !== undefined) {
    const remaining = Struct.omit(next.tokenBindings, ["width", "minWidth", "maxWidth"]);

    next =
      Object.keys(remaining).length === 0
        ? Struct.omit(next, ["tokenBindings"])
        : { ...next, tokenBindings: remaining };
  }

  return next;
}

function patchOpUsesInstanceSizeOverrides(op: PatchOp): boolean {
  if (op.op === "layer.create")
    return Object.values(op.fields.overrides ?? {}).some(hasSizeOverride);

  if (op.op === "layer.set")
    return op.set.field === "overrides" && Object.values(op.set.value).some(hasSizeOverride);

  if (op.op === "layer.override.set") return instanceSizeOverrideFields.has(op.set.field);

  if (op.op === "layer.override.unset") return instanceSizeOverrideFields.has(op.field);

  return false;
}

/** Whether a patch carries instance size overrides that apps before version 8 cannot read. */
export function namesInstanceSizeOverrides(patch: Pick<SyncPatch, "ops">): boolean {
  return patch.ops.some(patchOpUsesInstanceSizeOverrides);
}

/** Whether a room holds any live instance size override that apps before version 8 cannot read. */
export function hasInstanceSizeOverrides(replica: Replica): boolean {
  return Object.values(replica.layers).some(
    (record) => record.alive && Object.values(record.fields.overrides ?? {}).some(hasSizeOverride),
  );
}

/**
 * Strip instance size overrides from deleted layers for an app before version 8. Only for a room
 * without {@link hasInstanceSizeOverrides}.
 */
export function withoutDeletedInstanceSizeOverrides(replica: Replica): Replica {
  const layers = { ...replica.layers };
  let changed = false;

  for (const record of Object.values(replica.layers)) {
    if (record.alive) continue;
    const { overrides } = record.fields;

    if (overrides === undefined || !Object.values(overrides).some(hasSizeOverride)) continue;
    const nextOverrides: Record<LayerId, SlotOverrides> = {};

    for (const slot of Struct.keys(overrides)) {
      const value = overrides[slot];

      if (value === undefined) continue;
      const cleaned = withoutSizeOverride(value);

      if (Object.keys(cleaned).length > 0) nextOverrides[slot] = cleaned;
    }

    const fields =
      Object.keys(nextOverrides).length === 0
        ? Struct.omit(record.fields, ["overrides"])
        : { ...record.fields, overrides: nextOverrides };

    layers[record.id] = { ...record, fields };
    changed = true;
  }

  return changed ? { ...replica, layers } : replica;
}

function lostNumberVariables(
  replica: Replica,
  validModeIds: ReadonlySet<ThemeModeId>,
): ReadonlyMap<NumberVariableId, NumberVariable> {
  const records = Object.values(replica.numberVariables);

  if (records.every((record) => record.alive)) return new Map();
  const gone = new Set(records.filter((record) => !record.alive).map((record) => record.id));
  const restored = (record: (typeof records)[number]) => ({ ...record, alive: true });
  const every = normalizeTokenFamily(records.map(restored), validModeIds);

  return new Map(every.filter(({ id }) => gone.has(id)).map((item) => [item.id, item]));
}

function lostThemeTokens(
  replica: Replica,
  validModeIds: ReadonlySet<ThemeModeId>,
): ReadonlyMap<ThemeTokenId, ThemeToken> {
  const records = Object.values(replica.themeTokens ?? {});

  if (records.every((record) => record.alive)) return new Map();
  const gone = new Set(records.filter((record) => !record.alive).map((record) => record.id));
  const restored = (record: (typeof records)[number]) => ({ ...record, alive: true });
  const every = normalizeThemeTokens(records.map(restored), validModeIds);

  return new Map(every.filter(({ id }) => gone.has(id)).map((item) => [item.id, item]));
}
