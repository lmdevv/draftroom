import { Schema } from "effect";
import { Color } from "./color.ts";
import {
  ColorToken,
  ColorTokenId,
  Layer,
  LayerId,
  LayoutOverrides,
  NumberVariable,
  NumberVariableId,
  numberProperties,
  SlotOverridesSchema,
  type SlotNumberProperty,
  type SlotTokenProperty,
  ThemeMode,
  ThemeModeId,
  ThemeToken,
  ThemeTokenId,
  themeTokenKinds,
  themeTokenValueSchemas,
  tokenBindingProperties,
  TypographyToken,
  TypographyTokenId,
} from "./model.ts";
import { allowedOtherStyleProperties, isValidOtherStyle } from "./other-styles.ts";
import { PageFill } from "./page-fill.ts";
import { DividerId, PageIcon, PageId, PageName, type DesignFile } from "./pages.ts";
import { OrderKey } from "./order-key.ts";
import { TextRun, validTextRuns } from "./rich-text.ts";
import {
  CommentAction,
  CommentAuthorId,
  CommentAuthorSnapshot,
  CommentIdentity,
  CommentRejectReason,
  CommentSeq,
  CommentThread,
} from "./comments.ts";
import { RoomVersion } from "./room-version.ts";

/** Stable identifier for a collaborating browser tab or MCP client. */
export const ClientId = Schema.NonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("ClientId"),
);

export type ClientId = typeof ClientId.Type;

/** Stable identifier for a collaborative document room. */
export const RoomId = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/),
).pipe(Schema.brand("RoomId"));

export type RoomId = typeof RoomId.Type;

/** Client-local monotonically increasing operation sequence number. */
export const OperationSeq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
  Schema.brand("OperationSeq"),
);

export type OperationSeq = typeof OperationSeq.Type;

/** Server-assigned global sequence number defining total order in a room. */
export const ServerSeq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.brand("ServerSeq"),
);

export type ServerSeq = typeof ServerSeq.Type;

/** Unique, idempotent identifier for a client patch. */
export const OpId = Schema.Struct({
  clientId: ClientId,
  seq: OperationSeq,
});

export type OpId = typeof OpId.Type;

/** Stable identifier for an authenticated member, token, or anonymous guest. */
export const PrincipalId = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9_.:-]+$/),
).pipe(Schema.brand("PrincipalId"));

export type PrincipalId = typeof PrincipalId.Type;

/** Stable identifier for a self-hosted collaboration team. */
export const TeamId = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/),
).pipe(Schema.brand("TeamId"));

export type TeamId = typeof TeamId.Type;

/** Stable identifier for a team member record. */
export const MemberId = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/),
).pipe(Schema.brand("MemberId"));

export type MemberId = typeof MemberId.Type;

/** Stable identifier for a one-time team invitation. */
export const InvitationId = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/),
).pipe(Schema.brand("InvitationId"));

export type InvitationId = typeof InvitationId.Type;

/** Stable identifier for a revocable room share link. */
export const ShareLinkId = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/),
).pipe(Schema.brand("ShareLinkId"));

export type ShareLinkId = typeof ShareLinkId.Type;

/** Stable identifier for a revocable room-scoped MCP agent credential. */
export const AgentCredentialId = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/),
).pipe(Schema.brand("AgentCredentialId"));

export type AgentCredentialId = typeof AgentCredentialId.Type;

/** Normalized lowercase email address for team membership and invitations. */
export const EmailAddress = Schema.NonEmptyString.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/),
).pipe(Schema.brand("EmailAddress"));

export type EmailAddress = typeof EmailAddress.Type;

/** Authorization role for a room session or team member. */
export const AccessRole = Schema.Literals(["viewer", "editor", "admin"]);

export type AccessRole = typeof AccessRole.Type;

/** Link access policy controlling whether anonymous link holders can view a room. */
export const LinkAccess = Schema.Literals(["team", "anyone"]);

export type LinkAccess = typeof LinkAccess.Type;

/** True when `role` is permitted to mutate document state. */
export function canEditRole(role: AccessRole): boolean {
  return role === "editor" || role === "admin";
}

/** True when `role` is permitted to manage sharing, members, and invitations. */
export function canManageAccessRole(role: AccessRole): boolean {
  return role === "admin";
}

const colorOverrides = Schema.Array(
  Schema.Struct({ modeId: ThemeModeId, value: ColorToken.fields.value }),
);

const typographyOverrides = Schema.Array(
  Schema.Struct({ modeId: ThemeModeId, value: TypographyToken.fields.value }),
);

const numberOverrides = Schema.Array(
  Schema.Struct({ modeId: ThemeModeId, value: NumberVariable.fields.value }),
);

const themeTokenValue = Schema.Union(
  themeTokenKinds.map((kind) =>
    Schema.Struct({
      kind: Schema.Literal(kind),
      value: themeTokenValueSchemas[kind],
    }),
  ),
);

const themeTokenOverrides = Schema.Union(
  themeTokenKinds.map((kind) =>
    Schema.Struct({
      kind: Schema.Literal(kind),
      overrides: Schema.Array(
        Schema.Struct({ modeId: ThemeModeId, value: themeTokenValueSchemas[kind] }),
      ),
    }),
  ),
);

export type ThemeTokenValuePayload = typeof themeTokenValue.Type;

export type ThemeTokenOverridesPayload = typeof themeTokenOverrides.Type;

/** Optional top-level Layer fields that can be explicitly unset (omitted). */
export const optionalLayerFields = [
  "componentId",
  "componentProps",
  "componentLink",
  "variantOf",
  "variantId",
  "variantProps",
  "slotId",
  "contentSlot",
  "contentSlotCleared",
  "instanceOf",
  "sourceNodeId",
  "overrides",
  "widthSizing",
  "heightSizing",
  "fillStack",
  "fillEnabled",
  "fillOpacity",
  "fillBlendMode",
  "fillToken",
  "themeMode",
  "numberBindings",
  "tokenBindings",
  "border",
  "rectangleCorners",
  "textStroke",
  "shadows",
  "shadowType",
  "filters",
  "exports",
  "otherStyles",
  "otherStylesDisabled",
  "outline",
  "flipX",
  "flipY",
  "blendMode",
  "group",
  "drawing",
  "pins",
  "layout",
  "gridCell",
  "layoutGuides",
  "breakpoints",
  "activeBreakpoint",
  "overflow",
  "path",
  "runs",
  "typography",
  "typographyToken",
  "textWrap",
  "keepWords",
  "verticalAlign",
] as const;

export type OptionalLayerField = (typeof optionalLayerFields)[number];

export const OptionalLayerFieldSchema = Schema.Literals(optionalLayerFields);

/** Required top-level Layer fields (excluding `id` and `parent`, which have dedicated ops). */
export const requiredLayerFields = [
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
] as const;

export type RequiredLayerField = (typeof requiredLayerFields)[number];

const { id: _layerId, parent: _layerParent, ...layerBodyFields } = Layer.fields;

/**
 * Discriminated union of single-field writes for every top-level `Layer` field
 * (excluding `id` and `parent`, which have dedicated structural ops).
 */
export const LayerFieldSet = Schema.Union([
  Schema.Struct({ field: Schema.Literal("kind"), value: layerBodyFields.kind }),
  Schema.Struct({ field: Schema.Literal("name"), value: layerBodyFields.name }),
  Schema.Struct({ field: Schema.Literal("x"), value: layerBodyFields.x }),
  Schema.Struct({ field: Schema.Literal("y"), value: layerBodyFields.y }),
  Schema.Struct({ field: Schema.Literal("width"), value: layerBodyFields.width }),
  Schema.Struct({ field: Schema.Literal("height"), value: layerBodyFields.height }),
  Schema.Struct({ field: Schema.Literal("rotation"), value: layerBodyFields.rotation }),
  Schema.Struct({ field: Schema.Literal("fill"), value: layerBodyFields.fill }),
  Schema.Struct({ field: Schema.Literal("opacity"), value: layerBodyFields.opacity }),
  Schema.Struct({
    field: Schema.Literal("rectangleCorners"),
    value: layerBodyFields.rectangleCorners.schema,
  }),
  Schema.Struct({ field: Schema.Literal("radius"), value: layerBodyFields.radius }),
  Schema.Struct({ field: Schema.Literal("text"), value: layerBodyFields.text }),
  Schema.Struct({ field: Schema.Literal("fontSize"), value: layerBodyFields.fontSize }),
  Schema.Struct({ field: Schema.Literal("bold"), value: layerBodyFields.bold }),
  Schema.Struct({ field: Schema.Literal("hidden"), value: layerBodyFields.hidden }),
  Schema.Struct({ field: Schema.Literal("locked"), value: layerBodyFields.locked }),
  Schema.Struct({
    field: Schema.Literal("componentId"),
    value: layerBodyFields.componentId.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("componentProps"),
    value: layerBodyFields.componentProps.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("componentLink"),
    value: layerBodyFields.componentLink.schema,
  }),
  Schema.Struct({ field: Schema.Literal("variantOf"), value: layerBodyFields.variantOf.schema }),
  Schema.Struct({ field: Schema.Literal("variantId"), value: layerBodyFields.variantId.schema }),
  Schema.Struct({
    field: Schema.Literal("variantProps"),
    value: layerBodyFields.variantProps.schema,
  }),
  Schema.Struct({ field: Schema.Literal("slotId"), value: layerBodyFields.slotId.schema }),
  Schema.Struct({
    field: Schema.Literal("contentSlot"),
    value: layerBodyFields.contentSlot.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("contentSlotCleared"),
    value: layerBodyFields.contentSlotCleared.schema,
  }),
  Schema.Struct({ field: Schema.Literal("instanceOf"), value: layerBodyFields.instanceOf.schema }),
  Schema.Struct({
    field: Schema.Literal("sourceNodeId"),
    value: layerBodyFields.sourceNodeId.schema,
  }),
  Schema.Struct({ field: Schema.Literal("overrides"), value: layerBodyFields.overrides.schema }),
  Schema.Struct({
    field: Schema.Literal("widthSizing"),
    value: layerBodyFields.widthSizing.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("heightSizing"),
    value: layerBodyFields.heightSizing.schema,
  }),
  Schema.Struct({ field: Schema.Literal("fillStack"), value: layerBodyFields.fillStack.schema }),
  Schema.Struct({
    field: Schema.Literal("fillEnabled"),
    value: layerBodyFields.fillEnabled.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("fillOpacity"),
    value: layerBodyFields.fillOpacity.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("fillBlendMode"),
    value: layerBodyFields.fillBlendMode.schema,
  }),
  Schema.Struct({ field: Schema.Literal("fillToken"), value: layerBodyFields.fillToken.schema }),
  Schema.Struct({ field: Schema.Literal("themeMode"), value: layerBodyFields.themeMode.schema }),
  Schema.Struct({
    field: Schema.Literal("numberBindings"),
    value: layerBodyFields.numberBindings.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("tokenBindings"),
    value: layerBodyFields.tokenBindings.schema,
  }),
  Schema.Struct({ field: Schema.Literal("border"), value: layerBodyFields.border.schema }),
  Schema.Struct({ field: Schema.Literal("textStroke"), value: layerBodyFields.textStroke.schema }),
  Schema.Struct({ field: Schema.Literal("shadows"), value: layerBodyFields.shadows.schema }),
  Schema.Struct({
    field: Schema.Literal("shadowType"),
    value: layerBodyFields.shadowType.schema,
  }),
  Schema.Struct({ field: Schema.Literal("textWrap"), value: layerBodyFields.textWrap.schema }),
  Schema.Struct({ field: Schema.Literal("keepWords"), value: layerBodyFields.keepWords.schema }),
  Schema.Struct({
    field: Schema.Literal("verticalAlign"),
    value: layerBodyFields.verticalAlign.schema,
  }),
  Schema.Struct({ field: Schema.Literal("filters"), value: layerBodyFields.filters.schema }),
  Schema.Struct({ field: Schema.Literal("exports"), value: layerBodyFields.exports.schema }),
  Schema.Struct({
    field: Schema.Literal("otherStyles"),
    value: layerBodyFields.otherStyles.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("otherStylesDisabled"),
    value: layerBodyFields.otherStylesDisabled.schema,
  }),
  Schema.Struct({ field: Schema.Literal("outline"), value: layerBodyFields.outline.schema }),
  Schema.Struct({ field: Schema.Literal("flipX"), value: layerBodyFields.flipX.schema }),
  Schema.Struct({ field: Schema.Literal("flipY"), value: layerBodyFields.flipY.schema }),
  Schema.Struct({ field: Schema.Literal("blendMode"), value: layerBodyFields.blendMode.schema }),
  Schema.Struct({ field: Schema.Literal("group"), value: layerBodyFields.group.schema }),
  Schema.Struct({ field: Schema.Literal("drawing"), value: layerBodyFields.drawing.schema }),
  Schema.Struct({ field: Schema.Literal("pins"), value: layerBodyFields.pins.schema }),
  Schema.Struct({ field: Schema.Literal("layout"), value: layerBodyFields.layout.schema }),
  Schema.Struct({ field: Schema.Literal("gridCell"), value: layerBodyFields.gridCell.schema }),
  Schema.Struct({
    field: Schema.Literal("layoutGuides"),
    value: layerBodyFields.layoutGuides.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("breakpoints"),
    value: layerBodyFields.breakpoints.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("activeBreakpoint"),
    value: layerBodyFields.activeBreakpoint.schema,
  }),
  Schema.Struct({ field: Schema.Literal("overflow"), value: layerBodyFields.overflow.schema }),
  Schema.Struct({ field: Schema.Literal("path"), value: layerBodyFields.path.schema }),
  Schema.Struct({ field: Schema.Literal("runs"), value: layerBodyFields.runs.schema }),
  Schema.Struct({ field: Schema.Literal("typography"), value: layerBodyFields.typography.schema }),
  Schema.Struct({
    field: Schema.Literal("typographyToken"),
    value: layerBodyFields.typographyToken.schema,
  }),
]);

export type LayerFieldSet = typeof LayerFieldSet.Type;

/** All Layer fields except `id` and `parent`, stored on a replica layer record. */
export const LayerFieldsRecord = Schema.Struct(layerBodyFields);

export type LayerFieldsRecord = typeof LayerFieldsRecord.Type;

type OptionalKeysOf<T> = {
  [K in keyof T]-?: Omit<T, K> extends T ? K : never;
}[keyof T];

type RequiredKeysOf<T> = Exclude<keyof T, OptionalKeysOf<T>>;

type ExactEqual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type ExpectedLayerFieldSet = {
  [K in keyof LayerFieldsRecord]-?: {
    readonly field: K;
    readonly value: Exclude<LayerFieldsRecord[K], undefined>;
  };
}[keyof LayerFieldsRecord];

type RequireAllTrue<T extends Record<string, true>> = T;

type LayerFieldSchemaProof = RequireAllTrue<{
  readonly optionalFieldsMatchModel: ExactEqual<
    OptionalLayerField,
    OptionalKeysOf<LayerFieldsRecord>
  >;
  readonly requiredFieldsMatchModel: ExactEqual<
    RequiredLayerField,
    RequiredKeysOf<LayerFieldsRecord>
  >;
  readonly layerFieldSetMatchesModel: ExactEqual<LayerFieldSet, ExpectedLayerFieldSet>;
}>;

function verifiedLayerFieldList<const T extends readonly (keyof LayerFieldsRecord)[]>(
  _proof: LayerFieldSchemaProof,
  fields: T,
): T {
  return fields;
}

/**
 * Every top-level `Layer` field (excluding `id` and `parent`), compile-time verified to stay in
 * lockstep with `Layer`, `optionalLayerFields`, `requiredLayerFields`, and `LayerFieldSet`.
 */
export const allLayerFields = verifiedLayerFieldList(
  {
    optionalFieldsMatchModel: true,
    requiredFieldsMatchModel: true,
    layerFieldSetMatchesModel: true,
  },
  [...requiredLayerFields, ...optionalLayerFields],
);

const slotOverrideFields = SlotOverridesSchema.fields;

const layoutOverrideFields = LayoutOverrides.fields;

const textOverrideValue = Schema.Struct({
  text: Schema.String,
  runs: Schema.optionalKey(Schema.Array(TextRun)),
}).check(Schema.makeFilter(({ text, runs }) => runs === undefined || validTextRuns(text, runs)));

/** Registers for the variable that each overridden pixel property follows. */
const overrideLinkKeys = [
  "numberBindings.gap",
  "numberBindings.lineGap",
  "numberBindings.padding",
  "numberBindings.width",
  "numberBindings.height",
  "numberBindings.radius",
  "numberBindings.topLeft",
  "numberBindings.topRight",
  "numberBindings.bottomRight",
  "numberBindings.bottomLeft",
] as const;

/** Register key of one variable link in a component override. */
export type OverrideLinkKey = (typeof overrideLinkKeys)[number];

/** Registers for the typed token that each overridden property follows. */
const overrideTokenKeys = [
  "tokenBindings.opacity",
  "tokenBindings.fillOpacity",
  "tokenBindings.radius",
  "tokenBindings.topLeft",
  "tokenBindings.topRight",
  "tokenBindings.bottomRight",
  "tokenBindings.bottomLeft",
  "tokenBindings.padding",
  "tokenBindings.gap",
  "tokenBindings.lineGap",
  "tokenBindings.width",
  "tokenBindings.minWidth",
  "tokenBindings.maxWidth",
  "tokenBindings.fontFamily",
  "tokenBindings.fontWeight",
  "tokenBindings.fontSize",
  "tokenBindings.lineHeight",
  "tokenBindings.letterSpacing",
] as const;

/** Register key of one typed token link in a component override. */
export type OverrideTokenKey = (typeof overrideTokenKeys)[number];

/** Granular per-slot, per-property write for concurrent instance override merging. */
export const LayerOverrideFieldSet = Schema.Union([
  Schema.Struct({ field: Schema.Literal("text"), value: textOverrideValue }),
  Schema.Struct({ field: Schema.Literal("hidden"), value: slotOverrideFields.hidden.schema }),
  Schema.Struct({ field: Schema.Literal("opacity"), value: slotOverrideFields.opacity.schema }),
  Schema.Struct({ field: Schema.Literal("width"), value: slotOverrideFields.width.schema }),
  Schema.Struct({ field: Schema.Literal("height"), value: slotOverrideFields.height.schema }),
  Schema.Struct({
    field: Schema.Literal("widthSizing"),
    value: slotOverrideFields.widthSizing.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("heightSizing"),
    value: slotOverrideFields.heightSizing.schema,
  }),
  Schema.Struct({ field: Schema.Literal("offsetX"), value: slotOverrideFields.offsetX.schema }),
  Schema.Struct({ field: Schema.Literal("offsetY"), value: slotOverrideFields.offsetY.schema }),
  Schema.Struct({ field: Schema.Literal("fill"), value: slotOverrideFields.fill.schema }),
  Schema.Struct({
    field: Schema.Literal("typography"),
    value: slotOverrideFields.typography.schema,
  }),
  Schema.Struct({ field: Schema.Literal("exports"), value: slotOverrideFields.exports.schema }),
  Schema.Struct({ field: Schema.Literal("border"), value: slotOverrideFields.border.schema }),
  Schema.Struct({
    field: Schema.Literal("textStroke"),
    value: slotOverrideFields.textStroke.schema,
  }),
  Schema.Struct({ field: Schema.Literal("radius"), value: slotOverrideFields.radius.schema }),
  Schema.Struct({ field: Schema.Literal("outline"), value: slotOverrideFields.outline.schema }),
  Schema.Struct({ field: Schema.Literal("shadows"), value: slotOverrideFields.shadows.schema }),
  Schema.Struct({ field: Schema.Literal("filters"), value: slotOverrideFields.filters.schema }),
  Schema.Struct({
    field: Schema.Literal("otherStyles"),
    value: slotOverrideFields.otherStyles.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("layout.direction"),
    value: layoutOverrideFields.direction.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("layout.padding"),
    value: layoutOverrideFields.padding.schema,
  }),
  Schema.Struct({ field: Schema.Literal("layout.gap"), value: layoutOverrideFields.gap.schema }),
  Schema.Struct({
    field: Schema.Literal("layout.align"),
    value: layoutOverrideFields.align.schema,
  }),
  Schema.Struct({
    field: Schema.Literal("layout.justify"),
    value: layoutOverrideFields.justify.schema,
  }),
  Schema.Struct({ field: Schema.Literal("layout.wrap"), value: layoutOverrideFields.wrap.schema }),
  Schema.Struct({ field: Schema.Literal("layout.grid"), value: layoutOverrideFields.grid.schema }),
  Schema.Struct({ field: Schema.Literals(overrideLinkKeys), value: NumberVariableId }),
  Schema.Struct({ field: Schema.Literals(overrideTokenKeys), value: ThemeTokenId }),
]);

export type LayerOverrideFieldSet = typeof LayerOverrideFieldSet.Type;

/** Keys for every granular component override register, verified against `SlotOverrides`. */
const layerOverrideFieldKeys = [
  "text",
  "hidden",
  "opacity",
  "width",
  "height",
  "widthSizing",
  "heightSizing",
  "offsetX",
  "offsetY",
  "fill",
  "typography",
  "exports",
  "border",
  "textStroke",
  "radius",
  "outline",
  "shadows",
  "filters",
  "otherStyles",
  "layout.direction",
  "layout.padding",
  "layout.gap",
  "layout.align",
  "layout.justify",
  "layout.wrap",
  "layout.grid",
  ...overrideLinkKeys,
  ...overrideTokenKeys,
] as const;

export type LayerOverrideFieldKey = (typeof layerOverrideFieldKeys)[number];

const LayerOverrideFieldKeySchema = Schema.Literals(layerOverrideFieldKeys);

type ExpectedOverrideKeys =
  | Exclude<
      keyof typeof SlotOverridesSchema.Type,
      "runs" | "layout" | "numberBindings" | "tokenBindings"
    >
  | `layout.${keyof LayoutOverrides}`
  | `numberBindings.${SlotNumberProperty}`
  | `tokenBindings.${SlotTokenProperty}`;

type OverrideFieldSchemaProof = RequireAllTrue<{
  readonly overrideKeysMatchModel: ExactEqual<LayerOverrideFieldKey, ExpectedOverrideKeys>;
  readonly overrideFieldSetMatchesKeys: ExactEqual<
    LayerOverrideFieldSet["field"],
    LayerOverrideFieldKey
  >;
}>;

function verifiedOverrideKeys<const T extends readonly LayerOverrideFieldKey[]>(
  _proof: OverrideFieldSchemaProof,
  fields: T,
): T {
  return fields;
}

/** Exhaustive list of granular component override register keys. */
export const allLayerOverrideFields = verifiedOverrideKeys(
  { overrideKeysMatchModel: true, overrideFieldSetMatchesKeys: true },
  layerOverrideFieldKeys,
);

/** Stable name of one paint on a layer. It exists only in the shared room, not in the document. */
export const FillId = Schema.NonEmptyString.check(Schema.isMaxLength(192)).pipe(
  Schema.brand("FillId"),
);

export type FillId = typeof FillId.Type;

/** Names one replacement of a layer's whole list of paints. */
export const FillListId = Schema.NonEmptyString.check(Schema.isMaxLength(192)).pipe(
  Schema.brand("FillListId"),
);

export type FillListId = typeof FillListId.Type;

const {
  fill: fillField,
  fillEnabled: fillEnabledField,
  fillOpacity: fillOpacityField,
  fillBlendMode: fillBlendModeField,
  fillToken: fillTokenField,
} = layerBodyFields;

/** One paint as the layer's own fill fields hold it. Only that paint can follow tokens. */
export const StoredFill = Schema.Struct({
  fill: fillField,
  fillEnabled: fillEnabledField,
  fillOpacity: fillOpacityField,
  fillBlendMode: fillBlendModeField,
  fillToken: fillTokenField,
  /** The token that its opacity follows, which the layer keeps with its other token links. */
  fillOpacityToken: Schema.optionalKey(ThemeTokenId),
});

export type StoredFill = typeof StoredFill.Type;

/** Single-field write to one paint. Null clears the field. */
export const FillWrite = Schema.Union([
  Schema.Struct({ field: Schema.Literal("fill"), value: fillField }),
  Schema.Struct({
    field: Schema.Literal("fillEnabled"),
    value: Schema.NullOr(fillEnabledField.schema),
  }),
  Schema.Struct({
    field: Schema.Literal("fillOpacity"),
    value: Schema.NullOr(fillOpacityField.schema),
  }),
  Schema.Struct({
    field: Schema.Literal("fillBlendMode"),
    value: Schema.NullOr(fillBlendModeField.schema),
  }),
  Schema.Struct({
    field: Schema.Literal("fillToken"),
    value: Schema.NullOr(fillTokenField.schema),
  }),
  Schema.Struct({
    field: Schema.Literal("fillOpacityToken"),
    value: Schema.NullOr(ThemeTokenId),
  }),
]);

export type FillWrite = typeof FillWrite.Type;

const fillTarget = { id: LayerId, fill: FillId };

/** One paint of a layer in a shared room. */
export const FillRow = Schema.Struct({ id: FillId, order: OrderKey, paint: StoredFill });

export type FillRow = typeof FillRow.Type;

/** A removed paint. It keeps taking edits, so an undo brings back the newest version. */
export const RemovedFill = Schema.Struct({
  ...FillRow.fields,
  /** The paint was the layer's own fill, which an undo makes it again. */
  primary: Schema.optionalKey(Schema.Literal(true)),
});

export type RemovedFill = typeof RemovedFill.Type;

/** Changes to one paint of a layer, addressed by its identity instead of its position. */
export const FillOp = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("layer.fill.add"),
    ...fillTarget,
    order: OrderKey,
    paint: StoredFill,
  }),
  Schema.Struct({ op: Schema.Literal("layer.fill.remove"), ...fillTarget }),
  Schema.Struct({
    op: Schema.Literal("layer.fill.restore"),
    ...fillTarget,
    /** The paint to bring back when the room no longer keeps it. */
    copy: Schema.optionalKey(RemovedFill),
    /** The paint had the place of the layer's own fill, and takes it back from a linked one. */
    leads: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({ op: Schema.Literal("layer.fill.order"), ...fillTarget, value: OrderKey }),
  Schema.Struct({ op: Schema.Literal("layer.fill.set"), ...fillTarget, write: FillWrite }),
  /** Replace every paint at once, so the last of two replacements wins as a whole. */
  Schema.Struct({
    op: Schema.Literal("layer.fill.replace"),
    id: LayerId,
    /** Null after an undo back to the list that the layer started with. */
    list: Schema.NullOr(FillListId),
    primary: FillId,
    rows: Schema.Array(FillRow),
  }),
]);

export type FillOp = typeof FillOp.Type;

/** The token that one property of a layer follows. The one for its fill is part of that paint. */
export const LayerLink = Schema.Union([
  Schema.Struct({
    field: Schema.Literal("tokenBindings"),
    property: Schema.Literals(
      tokenBindingProperties.filter((property) => property !== "fillOpacity"),
    ),
    value: Schema.NullOr(ThemeTokenId),
  }),
  Schema.Struct({
    field: Schema.Literal("numberBindings"),
    property: Schema.Literals(numberProperties),
    value: Schema.NullOr(NumberVariableId),
  }),
]);

export type LayerLink = typeof LayerLink.Type;

const styleProperty = Schema.String.check(
  Schema.makeFilter((property) => allowedOtherStyleProperties.has(property)),
);

/** Changes to one extra CSS declaration of a layer, or to its on-off switch. */
export const StyleOp = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("layer.style.set"),
    id: LayerId,
    property: styleProperty,
    /** Null removes the declaration. */
    value: Schema.NullOr(Schema.String),
  }).check(
    Schema.makeFilter(
      ({ property, value }) => value === null || isValidOtherStyle(property, value),
    ),
  ),
  Schema.Struct({
    op: Schema.Literal("layer.style.off"),
    id: LayerId,
    property: styleProperty,
    value: Schema.Boolean,
  }),
]);

export type StyleOp = typeof StyleOp.Type;

/** One atomic LWW register write or entity lifecycle mutation in a `SyncPatch`. */
export const PatchOp = Schema.Union([
  // Document metadata registers
  Schema.Struct({ op: Schema.Literal("doc.name"), value: Schema.String }),
  Schema.Struct({ op: Schema.Literal("doc.themeMode"), value: Schema.NullOr(ThemeModeId) }),

  // Page registers
  Schema.Struct({
    op: Schema.Literal("page.create"),
    id: PageId,
    name: PageName,
    icon: Schema.optionalKey(PageIcon),
    fill: Schema.optionalKey(PageFill),
    order: OrderKey,
  }),
  Schema.Struct({ op: Schema.Literal("page.alive"), id: PageId, value: Schema.Boolean }),
  Schema.Struct({ op: Schema.Literal("page.name"), id: PageId, value: PageName }),
  Schema.Struct({ op: Schema.Literal("page.icon"), id: PageId, value: Schema.NullOr(PageIcon) }),
  Schema.Struct({ op: Schema.Literal("page.fill"), id: PageId, value: Schema.NullOr(PageFill) }),
  Schema.Struct({ op: Schema.Literal("page.order"), id: PageId, value: OrderKey }),

  // Divider registers
  Schema.Struct({ op: Schema.Literal("divider.create"), id: DividerId, order: OrderKey }),
  Schema.Struct({ op: Schema.Literal("divider.alive"), id: DividerId, value: Schema.Boolean }),
  Schema.Struct({ op: Schema.Literal("divider.order"), id: DividerId, value: OrderKey }),

  // ThemeMode registers
  Schema.Struct({
    op: Schema.Literal("themeMode.create"),
    id: ThemeModeId,
    name: ThemeMode.fields.name,
    order: OrderKey,
  }),
  Schema.Struct({ op: Schema.Literal("themeMode.alive"), id: ThemeModeId, value: Schema.Boolean }),
  Schema.Struct({
    op: Schema.Literal("themeMode.name"),
    id: ThemeModeId,
    value: ThemeMode.fields.name,
  }),
  Schema.Struct({ op: Schema.Literal("themeMode.order"), id: ThemeModeId, value: OrderKey }),

  // ColorToken registers
  Schema.Struct({
    op: Schema.Literal("colorToken.create"),
    id: ColorTokenId,
    name: ColorToken.fields.name,
    alias: Schema.optionalKey(ColorTokenId),
    value: ColorToken.fields.value,
    overrides: Schema.optionalKey(colorOverrides),
    order: OrderKey,
  }),
  Schema.Struct({
    op: Schema.Literal("colorToken.alive"),
    id: ColorTokenId,
    value: Schema.Boolean,
    /** An undo of the deletion: every place that still has the color of the token follows it again. */
    links: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({
    op: Schema.Literal("colorToken.name"),
    id: ColorTokenId,
    value: ColorToken.fields.name,
  }),
  Schema.Struct({
    op: Schema.Literal("colorToken.alias"),
    id: ColorTokenId,
    value: Schema.NullOr(ColorTokenId),
  }),
  Schema.Struct({
    op: Schema.Literal("colorToken.value"),
    id: ColorTokenId,
    value: ColorToken.fields.value,
  }),
  Schema.Struct({
    op: Schema.Literal("colorToken.overrides"),
    id: ColorTokenId,
    value: Schema.NullOr(colorOverrides),
  }),
  Schema.Struct({ op: Schema.Literal("colorToken.order"), id: ColorTokenId, value: OrderKey }),

  // TypographyToken registers
  Schema.Struct({
    op: Schema.Literal("typographyToken.create"),
    id: TypographyTokenId,
    name: TypographyToken.fields.name,
    alias: Schema.optionalKey(TypographyTokenId),
    value: TypographyToken.fields.value,
    overrides: Schema.optionalKey(typographyOverrides),
    order: OrderKey,
  }),
  Schema.Struct({
    op: Schema.Literal("typographyToken.alive"),
    id: TypographyTokenId,
    value: Schema.Boolean,
  }),
  Schema.Struct({
    op: Schema.Literal("typographyToken.name"),
    id: TypographyTokenId,
    value: TypographyToken.fields.name,
  }),
  Schema.Struct({
    op: Schema.Literal("typographyToken.alias"),
    id: TypographyTokenId,
    value: Schema.NullOr(TypographyTokenId),
  }),
  Schema.Struct({
    op: Schema.Literal("typographyToken.value"),
    id: TypographyTokenId,
    value: TypographyToken.fields.value,
  }),
  Schema.Struct({
    op: Schema.Literal("typographyToken.overrides"),
    id: TypographyTokenId,
    value: Schema.NullOr(typographyOverrides),
  }),
  Schema.Struct({
    op: Schema.Literal("typographyToken.order"),
    id: TypographyTokenId,
    value: OrderKey,
  }),

  // NumberVariable registers
  Schema.Struct({
    op: Schema.Literal("numberVariable.create"),
    id: NumberVariableId,
    name: NumberVariable.fields.name,
    alias: Schema.optionalKey(NumberVariableId),
    value: NumberVariable.fields.value,
    overrides: Schema.optionalKey(numberOverrides),
    order: OrderKey,
  }),
  Schema.Struct({
    op: Schema.Literal("numberVariable.alive"),
    id: NumberVariableId,
    value: Schema.Boolean,
  }),
  Schema.Struct({
    op: Schema.Literal("numberVariable.name"),
    id: NumberVariableId,
    value: NumberVariable.fields.name,
  }),
  Schema.Struct({
    op: Schema.Literal("numberVariable.alias"),
    id: NumberVariableId,
    value: Schema.NullOr(NumberVariableId),
  }),
  Schema.Struct({
    op: Schema.Literal("numberVariable.value"),
    id: NumberVariableId,
    value: NumberVariable.fields.value,
  }),
  Schema.Struct({
    op: Schema.Literal("numberVariable.overrides"),
    id: NumberVariableId,
    value: Schema.NullOr(numberOverrides),
  }),
  Schema.Struct({
    op: Schema.Literal("numberVariable.order"),
    id: NumberVariableId,
    value: OrderKey,
  }),

  // ThemeToken registers
  Schema.Struct({
    op: Schema.Literal("themeToken.create"),
    token: ThemeToken,
    order: OrderKey,
  }),
  Schema.Struct({
    op: Schema.Literal("themeToken.alive"),
    id: ThemeTokenId,
    value: Schema.Boolean,
  }),
  Schema.Struct({
    op: Schema.Literal("themeToken.name"),
    id: ThemeTokenId,
    value: ColorToken.fields.name,
  }),
  Schema.Struct({
    op: Schema.Literal("themeToken.alias"),
    id: ThemeTokenId,
    value: Schema.NullOr(ThemeTokenId),
  }),
  Schema.Struct({
    op: Schema.Literal("themeToken.value"),
    id: ThemeTokenId,
    value: themeTokenValue,
  }),
  Schema.Struct({
    op: Schema.Literal("themeToken.overrides"),
    id: ThemeTokenId,
    value: Schema.NullOr(themeTokenOverrides),
  }),
  Schema.Struct({
    op: Schema.Literal("themeToken.order"),
    id: ThemeTokenId,
    value: OrderKey,
  }),

  // Layer registers
  Schema.Struct({
    op: Schema.Literal("layer.create"),
    id: LayerId,
    pageId: PageId,
    parent: Schema.NullOr(LayerId),
    order: OrderKey,
    fields: LayerFieldsRecord,
  }),
  Schema.Struct({ op: Schema.Literal("layer.alive"), id: LayerId, value: Schema.Boolean }),
  Schema.Struct({ op: Schema.Literal("layer.pageId"), id: LayerId, value: PageId }),
  Schema.Struct({ op: Schema.Literal("layer.parent"), id: LayerId, value: Schema.NullOr(LayerId) }),
  Schema.Struct({ op: Schema.Literal("layer.order"), id: LayerId, value: OrderKey }),
  Schema.Struct({ op: Schema.Literal("layer.set"), id: LayerId, set: LayerFieldSet }),
  Schema.Struct({
    op: Schema.Literal("layer.unset"),
    id: LayerId,
    field: OptionalLayerFieldSchema,
  }),
  Schema.Struct({ op: Schema.Literal("layer.link"), id: LayerId, link: LayerLink }),
  Schema.Struct({
    op: Schema.Literal("layer.override.set"),
    id: LayerId,
    slot: LayerId,
    set: LayerOverrideFieldSet,
  }),
  Schema.Struct({
    op: Schema.Literal("layer.override.unset"),
    id: LayerId,
    slot: LayerId,
    field: LayerOverrideFieldKeySchema,
  }),
  ...FillOp.members,
  ...StyleOp.members,
]);

export type PatchOp = typeof PatchOp.Type;

/** A client-authored batch of register operations committed as one gesture. */
export const SyncPatch = Schema.Struct({
  opId: OpId,
  ops: Schema.Array(PatchOp),
});

export type SyncPatch = typeof SyncPatch.Type;

/** A patch accepted and assigned a global sequence number by the server. */
export const ConfirmedPatch = Schema.Struct({
  serverSeq: ServerSeq,
  patch: SyncPatch,
});

export type ConfirmedPatch = typeof ConfirmedPatch.Type;

const pageRecordSchema = Schema.Struct({
  id: PageId,
  alive: Schema.Boolean,
  name: PageName,
  icon: Schema.optionalKey(PageIcon),
  fill: Schema.optionalKey(PageFill),
  order: OrderKey,
  /** Links of the background that ended with their token, and the color each one left behind. */
  ended: Schema.optionalKey(Schema.Array(Schema.Struct({ token: ColorTokenId, color: Color }))),
});

type PageSchemaProof = RequireAllTrue<{
  readonly pageFieldsMatchModel: ExactEqual<
    Exclude<keyof DesignFile["pages"][number], "layers">,
    Exclude<keyof typeof pageRecordSchema.Type, "alive" | "order" | "ended">
  >;
}>;

/** A saved page field that has no place in the synced record fails to compile here. */
function verifiedPageRecord<T>(_proof: PageSchemaProof, record: T): T {
  return record;
}

export const PageRecord = verifiedPageRecord({ pageFieldsMatchModel: true }, pageRecordSchema);

export type PageRecord = typeof PageRecord.Type;

export const DividerRecord = Schema.Struct({
  id: DividerId,
  alive: Schema.Boolean,
  order: OrderKey,
});

export type DividerRecord = typeof DividerRecord.Type;

export const ThemeModeRecord = Schema.Struct({
  id: ThemeModeId,
  alive: Schema.Boolean,
  name: ThemeMode.fields.name,
  order: OrderKey,
});

export type ThemeModeRecord = typeof ThemeModeRecord.Type;

export const ColorTokenRecord = Schema.Struct({
  id: ColorTokenId,
  alive: Schema.Boolean,
  name: ColorToken.fields.name,
  alias: Schema.optionalKey(ColorTokenId),
  value: ColorToken.fields.value,
  overrides: Schema.optionalKey(colorOverrides),
  order: OrderKey,
  /**
   * The deleted token that this one followed, and the colors that it left. An undo of the deletion
   * gives the alias back while they are still the same.
   */
  ended: Schema.optionalKey(
    Schema.Struct({
      alias: ColorTokenId,
      value: ColorToken.fields.value,
      overrides: Schema.optionalKey(colorOverrides),
    }),
  ),
});

export type ColorTokenRecord = typeof ColorTokenRecord.Type;

export const TypographyTokenRecord = Schema.Struct({
  id: TypographyTokenId,
  alive: Schema.Boolean,
  name: TypographyToken.fields.name,
  alias: Schema.optionalKey(TypographyTokenId),
  value: TypographyToken.fields.value,
  overrides: Schema.optionalKey(typographyOverrides),
  order: OrderKey,
});

export type TypographyTokenRecord = typeof TypographyTokenRecord.Type;

export const NumberVariableRecord = Schema.Struct({
  id: NumberVariableId,
  alive: Schema.Boolean,
  name: NumberVariable.fields.name,
  alias: Schema.optionalKey(NumberVariableId),
  value: NumberVariable.fields.value,
  overrides: Schema.optionalKey(numberOverrides),
  order: OrderKey,
});

export type NumberVariableRecord = typeof NumberVariableRecord.Type;

export const ThemeTokenRecord = Schema.Struct({
  id: ThemeTokenId,
  alive: Schema.Boolean,
  token: ThemeToken,
  order: OrderKey,
});

export type ThemeTokenRecord = typeof ThemeTokenRecord.Type;

const fillPlace = { id: FillId, order: OrderKey };

/** The values of a layer that can hold color token links. */
export const linkedValues = [
  "fill",
  "border",
  "outline",
  "textStroke",
  "shadows",
  "typography",
  "runs",
] as const;

export type LinkedValue = (typeof linkedValues)[number];

/** Links to one deleted color token that a value of a layer had, for an undo of the deletion. */
export const EndedLink = Schema.Struct({
  token: ColorTokenId,
  at: Schema.Literals(linkedValues),
  /** The fill it was on. Only for the layer's own fills. */
  fill: Schema.optionalKey(FillId),
  /** The part of an instance whose override it was in. */
  slot: Schema.optionalKey(LayerId),
  /** The color it left behind. A place with another color was changed since. */
  color: Color,
  /** Names of the places, as in `color-places.ts`. */
  places: Schema.Array(Schema.String),
  /** Indexes of the places that had the same color, but no link. */
  unlinked: Schema.optionalKey(Schema.Array(Schema.Int)),
});

export type EndedLink = typeof EndedLink.Type;

/**
 * Overrides that a room added or dropped when a color token went. Without its token, an instance
 * can need an override to keep its color, or look like its main component without one.
 */
export const KeptOverride = Schema.Struct({
  /** An undo takes effect once all of them are back. */
  tokens: Schema.Array(ColorTokenId),
  slot: LayerId,
  /** The overrides with their links. */
  sets: Schema.Array(LayerOverrideFieldSet),
  /** The room dropped them. Otherwise it added them. */
  dropped: Schema.optionalKey(Schema.Literal(true)),
});

export type KeptOverride = typeof KeptOverride.Type;

export const LayerRecord = Schema.Struct({
  id: LayerId,
  alive: Schema.Boolean,
  pageId: PageId,
  parent: Schema.NullOr(LayerId),
  order: OrderKey,
  parentSeq: ServerSeq,
  fields: LayerFieldsRecord,
  /** Names and order of the paints in `fields`. Absent until someone edits the fill stack. */
  fills: Schema.optionalKey(
    Schema.Struct({
      above: Schema.Array(Schema.Struct(fillPlace)),
      primary: Schema.Struct(fillPlace),
      below: Schema.Array(Schema.Struct(fillPlace)),
      removed: Schema.Array(RemovedFill),
      /** The last replacement of the whole list. */
      list: Schema.optionalKey(FillListId),
    }),
  ),
  /** Links that ended with their color token. An undo of the deletion gives them back. */
  ended: Schema.optionalKey(Schema.Array(EndedLink)),
  kept: Schema.optionalKey(Schema.Array(KeptOverride)),
});

export type LayerRecord = typeof LayerRecord.Type;

/** Complete register-based state of a shared design document (excluding client-local state). */
export const Replica = Schema.Struct({
  version: Schema.Literal(1),
  name: Schema.String,
  themeMode: Schema.optionalKey(ThemeModeId),
  pages: Schema.Record(PageId, PageRecord),
  dividers: Schema.Record(DividerId, DividerRecord),
  themeModes: Schema.Record(ThemeModeId, ThemeModeRecord),
  colorTokens: Schema.Record(ColorTokenId, ColorTokenRecord),
  typographyTokens: Schema.Record(TypographyTokenId, TypographyTokenRecord),
  numberVariables: Schema.Record(NumberVariableId, NumberVariableRecord),
  themeTokens: Schema.optionalKey(Schema.Record(ThemeTokenId, ThemeTokenRecord)),
  layers: Schema.Record(LayerId, LayerRecord),
});

export type Replica = typeof Replica.Type;

/** Ephemeral world-space viewport of a collaborator for viewport follow mode. */
export const PresenceViewport = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  zoom: Schema.Finite.check(Schema.isGreaterThan(0)),
  width: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  height: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
});

export type PresenceViewport = typeof PresenceViewport.Type;

/** Ephemeral cursor chat message displayed next to a collaborator's cursor. */
export const CursorChat = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(200)),
  updatedAt: Schema.Finite,
});

export type CursorChat = typeof CursorChat.Type;

/** Whether a peer is a human editor/viewer or a connected MCP agent. */
export const PeerKind = Schema.Literals(["user", "mcp"]);

export type PeerKind = typeof PeerKind.Type;

/** Most selected layers that others in a room are told about. */
export const maxSharedSelection = 256;

/** Ephemeral presence payload sent by a client (~30 Hz coalesced). */
export const PresencePayload = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isMaxLength(80)),
  color: Schema.NonEmptyString.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/)),
  kind: PeerKind,
  pageId: PageId,
  cursor: Schema.NullOr(Schema.Struct({ x: Schema.Finite, y: Schema.Finite })),
  selection: Schema.Array(LayerId).check(Schema.isMaxLength(maxSharedSelection)),
  viewport: Schema.optionalKey(PresenceViewport),
  chat: Schema.optionalKey(Schema.NullOr(CursorChat)),
});

export type PresencePayload = typeof PresencePayload.Type;

/** Presence state of a connected peer broadcast by the server. */
export const PeerPresence = Schema.Struct({
  clientId: ClientId,
  name: PresencePayload.fields.name,
  color: PresencePayload.fields.color,
  kind: PeerKind,
  isGuest: Schema.optionalKey(Schema.Boolean),
  pageId: PageId,
  cursor: PresencePayload.fields.cursor,
  selection: PresencePayload.fields.selection,
  viewport: Schema.optionalKey(PresenceViewport),
  chat: Schema.optionalKey(Schema.NullOr(CursorChat)),
});

export type PeerPresence = typeof PeerPresence.Type;

/** Typed reason a server rejected a client's patch. */
export const PatchRejectReason = Schema.Literals([
  "Unauthorized",
  "InvalidPatch",
  "RateLimited",
  "PayloadTooLarge",
]);

export type PatchRejectReason = typeof PatchRejectReason.Type;

/** Typed server-level protocol error codes. */
export const ServerErrorCode = Schema.Literals([
  "Unauthorized",
  "InvalidLink",
  "LinkRevoked",
  "LinkExpired",
  "TeamOnly",
  "AccessRevoked",
  "RoomNotFound",
  "ClientIdInUse",
  "InvalidMessage",
  "RateLimited",
  "InternalError",
]);

export type ServerErrorCode = typeof ServerErrorCode.Type;

/** A client-authored idempotent comment mutation queued offline or sent live. */
export const CommentMutation = Schema.Struct({
  opId: OpId,
  action: CommentAction,
});

export type CommentMutation = typeof CommentMutation.Type;

/** A comment mutation confirmed and assigned a monotonic room `CommentSeq` by the server. */
export const ConfirmedCommentEvent = Schema.Struct({
  seq: CommentSeq,
  opId: OpId,
  author: CommentAuthorSnapshot,
  timestamp: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  action: CommentAction,
});

export type ConfirmedCommentEvent = typeof ConfirmedCommentEvent.Type;

/** Messages sent from a browser or MCP client to the collaboration server. */
export const ClientMessage = Schema.TaggedUnion({
  Join: {
    roomId: RoomId,
    clientId: ClientId,
    token: Schema.optionalKey(Schema.NonEmptyString),
    shareToken: Schema.optionalKey(Schema.NonEmptyString),
    lastSeq: ServerSeq,
    lastCommentSeq: Schema.optionalKey(CommentSeq),
    presence: PresencePayload,
  },
  PushPatch: {
    patch: SyncPatch,
  },
  PushComment: {
    mutation: CommentMutation,
  },
  SyncComments: {
    lastCommentSeq: CommentSeq,
  },
  PresenceUpdate: {
    presence: PresencePayload,
  },
  AgentPresence: {
    agentId: ClientId,
    presence: Schema.NullOr(PresencePayload),
  },
  Ping: {
    t: Schema.Finite,
  },
});

export type ClientMessage = typeof ClientMessage.Type;

/** Messages sent from the collaboration server to connected clients. */
export const ServerMessage = Schema.TaggedUnion({
  Welcome: {
    roomId: RoomId,
    role: AccessRole,
    principalId: Schema.optionalKey(PrincipalId),
    displayName: Schema.optionalKey(Schema.NonEmptyString),
    isAnonymous: Schema.optionalKey(Schema.Boolean),
    seq: ServerSeq,
    snapshot: Schema.NullOr(Replica),
    patches: Schema.Array(ConfirmedPatch),
    peers: Schema.Array(PeerPresence),
    /** The server's own version. Only sent to an app that stated one. */
    roomVersion: Schema.optionalKey(RoomVersion),
    commentIdentity: Schema.optionalKey(CommentIdentity),
  },
  RoleChanged: {
    role: AccessRole,
    reason: Schema.String,
  },
  PatchAccepted: {
    confirmed: ConfirmedPatch,
  },
  PatchRejected: {
    opId: OpId,
    reason: PatchRejectReason,
  },
  CommentsSync: {
    selfAuthorId: CommentAuthorId,
    canComment: Schema.optionalKey(Schema.Boolean),
    commentSeq: CommentSeq,
    threads: Schema.NullOr(Schema.Array(CommentThread)),
    events: Schema.Array(ConfirmedCommentEvent),
    ackedOpId: Schema.optionalKey(OpId),
  },
  CommentAccepted: {
    event: ConfirmedCommentEvent,
  },
  CommentRejected: {
    opId: OpId,
    reason: CommentRejectReason,
    message: Schema.optionalKey(Schema.String),
  },
  PresenceSnapshot: {
    peers: Schema.Array(PeerPresence),
  },
  PresenceBroadcast: {
    peer: PeerPresence,
  },
  PeerLeft: {
    clientId: ClientId,
  },
  ServerError: {
    code: ServerErrorCode,
    message: Schema.String,
  },
  Pong: {
    t: Schema.Finite,
  },
});

export type ServerMessage = typeof ServerMessage.Type;
