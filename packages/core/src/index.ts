import { Effect, Equal, Predicate, Schema, Struct } from "effect";
import { settleFitted, settlePlaced, unmeasured, updateLayers, type Shown } from "./resize.ts";
import { nameFromText } from "./text-names.ts";
import { orderLayers, type LayerOrder } from "./order.ts";
import { checkSheet } from "./checked-sheet.ts";
import { detachRemovedFill } from "./token-links.ts";
import {
  documentSchema,
  editableRoots,
  storedDocumentSchema,
  type Sheet,
  type Layer,
  type LayerId,
} from "./model.ts";

import { applyTextEdit } from "./rich-text.ts";
import { hasColorLinks, withoutColorLinks } from "./color-links.ts";
import { settleFlowStyles } from "./flow-styles.ts";
import { axis, flowAxis } from "./layer-style.ts";
import { normalizeOtherStylesDisabled } from "./other-styles.ts";
import { svgGroupIds } from "./svg-group.ts";

export { randomFileName } from "./file-names.ts";

export {
  applyTextEdit,
  readRangePaint,
  sliceTextRuns,
  replaceTextRange,
  validTextRuns,
  SafeUrl,
  segmentText,
  styleRange,
  styleRangePaint,
  TextRun,
  type SelectedRangePaint,
  type TextRangePaint,
  type TextStylePatch,
} from "./rich-text.ts";

export {
  Color,
  ColorNotation,
  HueChangeRule,
  HUE_SLIDER_ORIGIN,
  parseColor,
  colorSpaceOf,
  colorToOklab,
  colorToOklchChannels,
  oklchChannelsToOklab,
  oklabToOklch,
  oklabToSrgbChannels,
  oklabToDisplayP3Channels,
  srgbChannelsOf,
  displayP3ChannelsOf,
  srgbHexFromChannels,
  srgbChannelsToHsl,
  hslToSrgbChannels,
  oklchToSrgbHex,
  oklchToDisplayP3Color,
  isOklchInGamut,
  maxOklchChroma,
  oklchGamutCusp,
  mapOklchToGamut,
  okhsvToOklch,
  oklchToOkhsv,
  fillOkhsvImageData,
  hueFromSliderFraction,
  sliderFractionFromHue,
  formatColorNotation,
  formatRowCssCopy,
  toSrgbHex,
  fitSrgb,
  toDisplayP3,
  toOklch,
  displayP3,
  oklch,
  isOutOfSrgbGamut,
  isOutOfDisplayP3Gamut,
  formatCssColor,
  type Channels,
  type ColorSpace,
  type Gamut,
} from "./color.ts";

export {
  needsColorEngine,
  parseColorNotation,
  parseCssColor,
  parseOpaqueCssColor,
  parseTokenColor,
  readTokenColorReference,
  readColorEdit,
  type ColorTokenLookup,
  type ParsedCssColor,
} from "./color-input.ts";

export {
  canBeContentSlot,
  canResetContentSlots,
  contentSlotFrames,
  contentSlotProblem,
  defaultContentSlot,
  dropLostOverrideTokens,
  enclosingInstanceOf,
  instanceContentSlots,
  instanceStructure,
  isInstanceContentSlot,
  isOwnContentSlot,
  nextContentSlotName,
  reachableComponents,
  changeComponent,
  detachInstance,
  isInstanceModified,
  ownsAxis,
  propagateComponents,
  variantValue,
  type ComponentCommand,
} from "./components.ts";

export { VectorPath, type Anchor } from "./path.ts";

export { GridTracks, GridPlacement, GridAutoTracks } from "./grid.ts";

export {
  constrained,
  sharedPins,
  stretchShares,
  stretchSpan,
  withShares,
  type StretchShares,
} from "./stretch.ts";

export {
  fixedDimensions,
  fixedSizing,
  formatPercent,
  formatSignedPercent,
  freezeFill,
  parentContentBox,
  relativePercent,
  relativeSizing,
  sizingLimits,
  sizingWithMode,
  stretchPercent,
  type Shown,
} from "./resize.ts";

export { importTokens, exportTokens } from "./token-file.ts";

export {
  Breakpoint,
  BreakpointId,
  BreakpointError,
  defaultBreakpointPresets,
  isBreakpointArtboard,
  activeBreakpointOf,
  sortBreakpoints,
  validLayerBreakpoints,
  validDocumentBreakpoints,
  resizeArtboardToWidth,
  addBreakpoint,
  updateBreakpoint,
  removeBreakpoint,
  selectBreakpoint,
  changeBreakpoint,
  type BreakpointInput,
  type BreakpointPatch,
  type BreakpointCommand,
} from "./breakpoints.ts";

export { changeTheme, type ThemeCommand } from "./themes.ts";

export { copyLayers, indexBranches } from "./copy.ts";

export { decodeLayers, encodeLayers, layerClipboardMarker } from "./transfer.ts";

export { encodeStyles, pasteStyles, type StyleTarget } from "./style-transfer.ts";

export { parentsFirst, updatedIds } from "./style-updates.ts";

export {
  encodeTheme,
  pasteTheme,
  themeClipboardMarker,
  ThemeTransferError,
  type ThemePasteResult,
  type ThemePasteSummary,
} from "./theme-transfer.ts";

export { pasteAtTargets, type PasteMode } from "./paste-at.ts";

export {
  selectionColorScope,
  collectSelectionColors,
  ownFillUse,
  replaceSelectionColor,
  replaceSelectionColorOpacity,
  bindSelectionColorToken,
  detachSelectionColorToken,
  type SelectionColorEntry,
} from "./selection-colors.ts";

export {
  alignColorTokens,
  followColorTokens,
  followOverrideColorTokens,
  followPageColorToken,
  hasColorLinks,
  hasNewColorLinks,
  hasNewOverrideColorLinks,
  hasOverrideColorLinks,
  hasPageColorLink,
  keepColorLinks,
  keepPageColorLink,
  layerColorBindings,
  sameTokenColor,
  unusedColorTokens,
  usedColorTokens,
  validColorLinks,
  validPageColorLink,
  withoutColorLinks,
  withoutNewColorLinks,
  withoutNewFillColorLinks,
  withoutNewOverrideColorLinks,
  withoutPageColorLink,
} from "./color-links.ts";

export {
  Outline,
  OutlineStyle,
  outlineStyles,
  defaultOutline,
  visibleOutline,
  outlineOf,
  outlineOutset,
  outlineCss,
} from "./outline.ts";

export { expandedCorners, parseRadius, radiusStyle } from "./corners.ts";

export {
  gradientCss,
  isGradient,
  isSizedRadial,
  paintColor,
  type Gradient,
  type SizedRadialGradient,
} from "./paint-css.ts";

export { parseGradientCss, type GradientBox } from "./gradient-css.ts";

export {
  cropStops,
  flattenGradientStops,
  gradientMixOf,
  hintFactor,
  interpolateStops,
  sampleGradientAt,
  type SampledStop,
  type SvgGradientStop,
} from "./gradient-sample.ts";

export {
  boxShadowCss,
  dropShadowCss,
  dropShadows,
  layerFilterCss,
  newShadow,
  parseShadowCss,
  splitDropShadows,
  type Shadow,
  type ShadowType,
} from "./shadows.ts";

export {
  keepsWords,
  lineBreakPatch,
  textWrapCss,
  textWrapOf,
  verticalAlignCss,
  type TextLayout,
} from "./text-layout.ts";

export {
  addBorderSide,
  borderInsets,
  borderOutsets,
  borderSpace,
  paintedBorder,
} from "./borders.ts";

export {
  hasStack,
  imageStyle,
  orderedFills,
  paintSurface,
  addBackdropFill,
  fillBlendCss,
  fillBlendModes,
  lowestVisibleFill,
  parseBackgroundBlendMode,
  primaryIndex,
  solidFromGradient,
  stackStyle,
  stackSurface,
  type PaintSurface,
  type ShaderSurface,
} from "./fill-css.ts";

export {
  isBaselineAlign,
  setLayoutAlign,
  setLayoutDirection,
  type BasicAlign,
  type FrameLayout,
  type LayoutDirection,
  type RowAlign,
} from "./layout.ts";

export {
  axis,
  contentPerspective,
  paddedItemStyles,
  flowAxis,
  frameStyle,
  isHollow,
  layerStyle,
  paintOrder,
  savedStyles,
  stackLevel,
  type StyleHost,
} from "./layer-style.ts";

export { fontStack, typeCss, underlineCss } from "./type-style.ts";

export { nameFromText } from "./text-names.ts";

export { cssDeclaration, cssDeclarations } from "./css-declarations.ts";

export { InvalidStyle, stylePatch } from "./style-patch.ts";

export { findLostEdit, lostEditReason, settleEdit } from "./settle.ts";

export { readBreakText, type BreakText } from "./html-text.ts";

export {
  OtherStyles,
  OtherStylesDisabled,
  activeOtherStyles,
  allowedOtherStyleProperties,
  canvasExcludedOtherStyles,
  isValidOtherStyle,
  isValidTranslationTransform,
  maxOtherStyleCount,
  maxOtherStylesTotalChars,
  maxOtherStyleValueLength,
  normalizeOtherStyleProperty,
  otherStyleReactKey,
  parseOtherStyleDeclaration,
  splitTopLevel,
  itemStyleProperties,
} from "./other-styles.ts";

export {
  isZeroCssLength,
  pixels,
  resolveCssPixels,
  settleCssLengths,
  type CssLengthContext,
} from "./css-length.ts";

export {
  addTranslateCss,
  freePlacement,
  placeFree,
  placementShift,
  placingProperties,
  splitTransformCss,
  translateShift,
} from "./css-translate.ts";

export { standInSides, movedLayer, sidesFromPlace, wrapperStyles } from "./flow-styles.ts";

export {
  alignSelfValues,
  clearAxisItemStyles,
  expandOtherStyleShorthand,
  hasFlexItemSizing,
  hasMarginOtherStyle,
  hasSizingOtherStyle,
  isOtherStyleShorthand,
  itemOrder,
  justifySelfValues,
  layerItemStyles,
  managedItemStyleProperties,
  marginProperties,
  mergeLayerTransformCss,
  omitOtherStyles,
  otherStyleShorthands,
  parseAspectRatioValue,
  parseItemPlacementStyles,
  parseOrExpandOtherStyle,
  ratioSides,
  type AlignSelfValue,
  type ItemPlacementStyles,
  type JustifySelfValue,
} from "./item-styles.ts";

export {
  edgeVisible,
  paintEdits,
  type PaintChannel,
  visibleStroke,
  strokeOf,
  strokePatch,
  swapPaints,
  textStrokeOrderOf,
} from "./paints.ts";

export type { LayerOrder } from "./order.ts";

export {
  applyShaderPreset,
  clearShaderImage,
  defaultShaderFill,
  isClearedShaderImage,
  isShaderKind,
  legacyShaderDefaultFit,
  legacyShaderKinds,
  LegacyShaderFillStruct,
  migrateLegacyShaderFill,
  migrateOmittedShaderDefaults,
  patchShaderFill,
  setShaderColorSlot,
  shaderColorSlotValue,
  shaderDefinition,
  ShaderFill,
  ShaderFillStruct,
  ShaderFit,
  shaderFitModes,
  shaderFrameBounds,
  ShaderGroup,
  shaderGroupLabels,
  shaderGroups,
  shaderImageSrc,
  shaderIntensityBounds,
  ShaderKind,
  shaderKinds,
  shaderOffsetBounds,
  shaderPrimaryColors,
  shaderRegistry,
  shaderRotationBounds,
  shaderScaleBounds,
  shaderSeedBounds,
  shaderSpeedBounds,
  validShaderFill,
  withShaderColorToken,
  type DefaultShaderOptions,
  type LegacyShaderFill,
  type LegacyShaderKind,
  type ShaderBooleanParam,
  type ShaderColorLimits,
  type ShaderColorParam,
  type ShaderDefinition,
  type ShaderEnumOption,
  type ShaderEnumParam,
  type ShaderFillPatch,
  type ShaderImageProcessor,
  type ShaderNumberParam,
  type ShaderNumberUnit,
  type ShaderParamDef,
  type ShaderParamValue,
  type ShaderPresetDef,
  type ShaderRange,
} from "./shaders.ts";

export {
  assignExportFileNames,
  defaultExportSuffix,
  exportColorSpaces,
  exportFileExtension,
  exportFileName,
  exportPdfQualities,
  exportSizePresets,
  ExportSuffix,
  formatExportSize,
  isPositiveExportScale,
  isRasterExport,
  LayerExport,
  layerExportFormats,
  LayerExports,
  LayerExportSize,
  maxLayerExports,
  nextLayerExport,
  nonRasterExportFormats,
  parseExportSizeInput,
  rasterExportFormats,
  sanitizeExportSegment,
  toRasterSize,
  updateExportRowFormat,
  updateExportRowSize,
  updateExportRowSuffix,
  type ExportColorSpace,
  type ExportPdfQuality,
  type LayerExportFormat,
  type RasterExportFormat,
  type RasterLayerExport,
} from "./exports.ts";

export {
  LayerFilter,
  FilterKind,
  FilterTarget,
  filterKinds,
  filterTargets,
  filterSpecs,
  defaultFilter,
  nextFilter,
  blurFilter,
  migrateLegacyBlur,
  hasVisibleFilters,
  totalLayerBlur,
  formatFilterCss,
  parseFilterCss,
  type FilterSpec,
  type FilterUnit,
  type ParsedFilterCss,
} from "./filters.ts";

export {
  ComponentId,
  ComponentLink,
  ComponentPropId,
  ContentSlotName,
  LayoutOverrides,
  SlotOverridesSchema,
  VariantId,
  type ComponentProp,
  type PaddingOverride,
  type SlotOverrides,
  type SlotTokenProperty,
  borderStyles,
  type BorderEdge,
  type Border,
  type TextStrokeOrder,
  blendModes,
  type BlendMode,
  gradientMixes,
  gradientReach,
  type GradientMix,
  type GradientStop,
  type RadialRadius,
  Fill,
  isShaderFill,
  ImageFill,
  FillPaint,
  GridDefinition,
  ThemeMode,
  ThemeModeId,
  layerModes,
  tokenValue,
  type ModeValue,
  NumberVariable,
  NumberVariableId,
  numberProperties,
  numberValue,
  type NumberProperty,
  ThemeToken,
  ThemeTokenId,
  themeTokenKinds,
  numericThemeTokenKinds,
  themeTokenCssPrefix,
  themeTokenValueSchemas,
  themeTokenValue,
  opacityFromPercent,
  percentFromOpacity,
  tokenBindingProperties,
  textTokenBindingProperties,
  tokenBindingKind,
  tokenBindingValue,
  canBindTokenProperty,
  validTokenBinding,
  type ThemeTokenKind,
  type NumericThemeTokenKind,
  type ThemeTokenOf,
  type ThemeTokenValue,
  type TokenBindingProperty,
  type TextTokenBindingProperty,
  ColorToken,
  ColorTokenId,
  TypographyTokenId,
  TypographyToken,
  typeStyleOf,
  editableRoots,
  Layer,
  LayerId,
  type LayerSizing,
  type SizingMode,
  maxGuideCount,
  type LayoutGuide,
  type Sheet,
} from "./model.ts";

export {
  changeNumberVariable,
  type NumberVariableCommand,
  changeColorToken,
  changeTypographyToken,
  changeThemeToken,
  convertNumberVariableKind,
  type NumberConversionEdit,
  InvalidThemeToken,
  isValidThemeTokenValue,
  mergeTypeStyle,
  tokenChange,
  type TokenCommand,
  type TokenFields,
  type ColorTokenCommand,
  type TypographyTokenCommand,
  type ThemeTokenCommand,
} from "./tokens.ts";

export {
  deleteTokens,
  duplicateTokens,
  reorderTokens,
  type DuplicateTokensResult,
  type TokenMoveDirection,
  type TokenRef,
} from "./token-batch.ts";

export {
  classifyCssTokenPaste,
  CssTokenPasteError,
  cssTokenPasteErrorCodes,
  formatTokensCss,
  isCompleteTokenCss,
  maxCssTokenPasteChars,
  maxCssTokenPasteCount,
  parseCssTokens,
  pasteCssTokens,
  pasteOverCssTokens,
  type CssTokenKind,
  type CssTokenPasteErrorCode,
  type CssTokenPasteOverResult,
  type CssTokenPasteResult,
  type ParsedCssToken,
} from "./token-clipboard.ts";

export { assignNumber, assignTokenValues, reconcileTokens } from "./token-links.ts";

export {
  identityMatrix,
  normalizeAngle,
  layerMatrix,
  invertOrthogonal,
  mulMatrix,
  applyMatrix,
  matrixDeterminant,
  decomposeOrthogonal,
  layerTransformCss,
  layerFlipCss,
  layerSvgTransform,
  parseLayerTransformCss,
  transformOriginShift,
  type Matrix2D,
  type LayerTransform,
  type ParsedLayerTransform,
} from "./transforms.ts";

export { PageFill, defaultPageFill, pageFillOf } from "./page-fill.ts";

export {
  PageId,
  DividerId,
  PageIcon,
  PageName,
  PageUpdate,
  pageList,
  nextPageName,
  arrangePages,
  updatePages,
  activePage,
  changePage,
  fromSheet,
  design as designSchema,
  isDesign,
  designWriter,
  isDesignIncremental,
  readDesign,
  readDesignWithComments,
  writeDesign,
  writeDesignWithComments,
  type DesignWithComments,
  previewSheet,
  withSheet,
  InvalidPageEdit,
  type DesignFile,
  type PageCommand,
} from "./pages.ts";

export {
  OrderKey,
  compareOrderKeys,
  orderKeyBetween,
  orderKeysBetween,
  initialOrderKeys,
} from "./order-key.ts";

export {
  AccessRole,
  AgentCredentialId,
  ClientId,
  ClientMessage,
  CommentMutation,
  ConfirmedCommentEvent,
  ColorTokenRecord,
  ConfirmedPatch,
  CursorChat,
  DividerRecord,
  EmailAddress,
  InvitationId,
  LayerFieldSet,
  LayerFieldsRecord,
  FillId,
  LayerRecord,
  LinkAccess,
  MemberId,
  NumberVariableRecord,
  OpId,
  OperationSeq,
  OptionalLayerFieldSchema,
  PageRecord,
  PatchOp,
  PatchRejectReason,
  PeerKind,
  maxSharedSelection,
  PeerPresence,
  PresencePayload,
  PresenceViewport,
  PrincipalId,
  Replica,
  RoomId,
  ServerErrorCode,
  ServerMessage,
  ServerSeq,
  ShareLinkId,
  SyncPatch,
  TeamId,
  ThemeModeRecord,
  TypographyTokenRecord,
  canEditRole,
  canManageAccessRole,
  optionalLayerFields,
  requiredLayerFields,
  type OptionalLayerField,
  type RequiredLayerField,
} from "./collab-schema.ts";

export {
  fillIds,
  reconcileFillNames,
  samePaint,
  type NamedFill,
  type NamedFills,
} from "./collab-fills.ts";

export { renameFills, type FillRenames } from "./collab-fill-names.ts";

export {
  addRoomVersion,
  canReadCommentAction,
  colorLinkVersion,
  CONTENT_SLOTS_ROOM_VERSION,
  instanceSizeVersion,
  parseRoomVersion,
  ROOM_VERSION,
  roomVersionParameter,
  sharedRoomVersion,
  storesFillNames,
  RoomVersion,
  itemStylesVersion,
  shaderLinkVersion,
  svgPanelsVersion,
  UNSTATED_ROOM_VERSION,
} from "./room-version.ts";

export {
  canStyleLayer,
  isFillEnabled,
  isSvgGroup,
  svgGroupIds,
  svgGroupNumberProperties,
  svgGroupTokenProperties,
} from "./svg-group.ts";

export {
  changeShaderColor,
  shaderColors,
  withShaderColor,
  type ShaderColorRef,
} from "./shader-colors.ts";

export {
  canReadPatch,
  hasSvgGroupStylesInReplica,
  namesItemStyles,
  namesSvgGroupStyles,
  patchForOlderApp,
  patchFromOlderApp,
  replicaForOlderApp,
  type RoomChange,
} from "./older-app.ts";

export {
  applyCommentAction,
  authorizeCommentAction,
  canDeleteCommentThread,
  CommentAction,
  CommentAnchor,
  CommentAttachment,
  CommentAttachmentId,
  CommentAttachmentMime,
  CommentAuthorId,
  LOCAL_COMMENT_AUTHOR_ID,
  mapThreadMessages,
  CommentAuthorSnapshot,
  CommentIdentity,
  CommentInvalidError,
  CommentLimitExceededError,
  CommentMessage,
  CommentMessageId,
  CommentNotFoundError,
  CommentReaction,
  CommentReactionEmoji,
  CommentRejectReason,
  CommentSeq,
  CommentSortMode,
  CommentStatus,
  CommentThread,
  CommentThreadId,
  CommentUnauthorizedError,
  createLayerCommentAnchor,
  decodedBase64Bytes,
  DEFAULT_COMMENT_REACTIONS,
  DEFAULT_MAX_LOCAL_COMMENT_ATTACHMENT_BYTES,
  DEFAULT_MAX_LOCAL_COMMENT_MESSAGES,
  DEFAULT_MAX_LOCAL_COMMENT_THREADS,
  DEFAULT_MAX_ROOM_COMMENT_ATTACHMENT_BYTES,
  DEFAULT_MAX_ROOM_COMMENT_MESSAGES,
  DEFAULT_MAX_ROOM_COMMENT_THREADS,
  filterAndSortCommentThreads,
  isCommentThreadUnread,
  isValidCommentAttachmentDataUrl,
  layerLocalToParent,
  layerLocalToWorld,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_NAME_LENGTH,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_COMMENT_BODY_LENGTH,
  MAX_REACTION_EMOJI_LENGTH,
  parentToLayerLocal,
  resolveCommentAnchor,
  worldToLayerLocal,
  type CommentAccessRole,
  type CommentPageLike,
  type CommentPageSceneOverride,
  type CommentPoint,
  type CommentThreadFilter,
  type CommentThreadReadState,
  type ResolvedCommentAnchor,
  type ResolvedCommentThread,
} from "./comments.ts";

export {
  CommentThreadNotFound,
  getCommentThread,
  listCommentThreadAuthors,
  listCommentThreads,
  UNTRUSTED_COMMENT_NOTICE,
} from "./mcp-comments.ts";

export { getGuide, GuideTopic } from "./mcp-guides.ts";

export {
  extractFillImage,
  FillImageLayerNotFound,
  NoImageFill,
  type ExtractedFillImage,
  type FillImageMimeType,
} from "./mcp-fill-image.ts";

export {
  defaultDisplayNameFromEmail,
  isMultipleInviteInput,
  parseBulkInviteText,
  parseEmailAddress,
  type BulkInviteParseResult,
  type DuplicateInviteEntry,
  type ExistingInviteContext,
  type InviteDuplicateReason,
  type MalformedInviteEntry,
  type ParsedInviteRecipient,
} from "./invite-parse.ts";

export {
  applyPatch,
  buildUndoPatch,
  canonicalDesignJson,
  canonicalJson,
  hasContentSlots,
  hasInstanceSizeOverrides,
  hasNewColorLinksInReplica,
  namesContentSlots,
  namesInstanceSizeOverrides,
  namesNewColorLinks,
  withoutDeletedColorLinks,
  withoutDeletedInstanceSizeOverrides,
  withoutDeletedSlots,
  captureUndoEntry,
  mergeUndoEntries,
  designToReplica,
  diffDesigns,
  deletingColorsLast,
  diffReplica,
  explicitPatch,
  normalizeReplica,
  rebasePending,
  replicaToDesign,
  settleSavedLinks,
  type NormalizationCache,
  type RegisterDelta,
  type UndoPatchResult,
} from "./collab-replica.ts";

export {
  artworkFields,
  BridgeCall,
  ClientInfo,
  describeMcpToolSpec,
  EditCall,
  editTools,
  ExportFormat,
  ExportMimeType,
  FileCall,
  FileId,
  fileTools,
  FolderId,
  Greeting,
  isEditToolName,
  mcpInstructions,
  mcpPaths,
  McpServerMessage,
  mcpServerInfo,
  pdfPageLimit,
  PdfQuality,
  Query,
  ReadCall,
  Reply,
  ReplyAttachment,
  sanitizeClientField,
  ToolCall,
  toolResult,
  tools,
  type SessionMode,
} from "./mcp-protocol.ts";

export {
  LocalFamily,
  GoogleFamily,
  isGoogleFamily,
  googleFamilyName,
  googleFamilyOf,
  FontAxisTag,
  FontFeatureTag,
  FontAxes,
  FontFeatures,
  fontAxisBounds,
  fontFeatureBounds,
  underlineStyles,
  underlineBounds,
  TextUnderline,
  isUnderlineVisible,
  visibleDecoration,
  visibleUnderlinePaint,
  webFontFamilies,
  webFontFor,
  webFonts,
  matchFontWeight,
  type WebFamily,
  genericFontFamilies,
  typographyOf,
  automaticLineHeight,
  automaticLineHeightCss,
  isLineHeight,
  isTypeMetric,
  lineHeightFactor,
  Typography,
} from "./typography.ts";

export type Box = Pick<Layer, "x" | "y" | "width" | "height">;

export type Point = Pick<Layer, "x" | "y">;

export type Camera = Point & { readonly zoom: number };

export type DimensionPatch = Partial<
  Pick<Layer, "width" | "height" | "widthSizing" | "heightSizing">
>;

/** Target pose and optional dimension updates for each root moved by a reparent command. */
export type ReparentPlacement = Pick<Layer, "x" | "y" | "rotation"> &
  Partial<Pick<Layer, "flipX" | "flipY">> &
  DimensionPatch & {
    readonly pins?: Layer["pins"];
  };

export type Patch = Partial<Omit<Layer, "id" | "parent" | "kind">>;

/**
 * An insertion moves a subtree before a sibling, or to the end for a null target. A stack turns a
 * frame into a flow and puts its listed children in that order.
 */
export type Command =
  | {
      readonly kind: "reparent";
      readonly parent: LayerId | null;
      readonly placements: ReadonlyMap<LayerId, ReparentPlacement>;
      /** Place moved branches before this sibling in `parent`, or last when `null`. */
      readonly before?: LayerId | null;
    }
  | {
      readonly kind: "wrap";
      readonly frame: Layer;
      /** Put the frame after its siblings instead of in the place of its last member. */
      readonly front?: true;
      readonly members: ReadonlyMap<LayerId, Point & DimensionPatch>;
    }
  | {
      readonly kind: "ungroup";
      readonly ids: ReadonlySet<LayerId>;
      readonly placements: ReadonlyMap<
        LayerId,
        Pick<Layer, "x" | "y" | "rotation"> &
          Partial<Pick<Layer, "flipX" | "flipY">> &
          DimensionPatch
      >;
    }
  | {
      readonly kind: "stack";
      readonly id: LayerId;
      readonly patch: Patch;
      readonly children: readonly LayerId[];
      readonly childEdits?: ReadonlyMap<LayerId, Patch>;
    }
  | { readonly kind: "insert"; readonly id: LayerId; readonly before: LayerId | null }
  | { readonly kind: "add"; readonly layers: readonly Layer[]; readonly before?: LayerId | null }
  /**
   * Place each copied branch directly above the layer it came from, or the frame it left. A copy
   * from another page has no source here and goes to the front.
   */
  | {
      readonly kind: "duplicate";
      readonly layers: readonly Layer[];
      readonly sources: ReadonlyMap<LayerId, LayerId>;
    }
  | {
      readonly kind: "shape";
      readonly ids: ReadonlySet<LayerId>;
      readonly layerKind: "Rectangle" | "Ellipse" | "Frame";
    }
  | {
      readonly kind: "change";
      readonly edits: ReadonlyMap<LayerId, Patch>;
      /** Also place these branches after their siblings. */
      readonly raise?: ReadonlySet<LayerId>;
      /** Detach primary `fillToken` on these layers (keeping resolved color) in the same edit. */
      readonly detachFillTokens?: ReadonlySet<LayerId>;
    }
  | { readonly kind: "remove"; readonly ids: ReadonlySet<LayerId> }
  | { readonly kind: "rename"; readonly name: string }
  | {
      readonly kind: "order";
      readonly ids: ReadonlySet<LayerId>;
      readonly direction: LayerOrder;
      /** Move only past siblings that flow in the same stack. */
      readonly flow?: true;
    };

export const readSheet = Schema.decodeUnknownEffect(Schema.fromJsonString(storedDocumentSchema));

export const writeSheet = Schema.encodeEffect(Schema.fromJsonString(documentSchema));

export function descendants(doc: Sheet, ids: ReadonlySet<LayerId>) {
  const result = new Set(ids);

  for (const item of doc.layers)
    if (item.parent !== null && result.has(item.parent)) result.add(item.id);

  return result;
}

/**
 * Layers from the top of the layer list to the bottom, each parent before its children. Siblings
 * keep their saved order, but the saved list as a whole may mix branches.
 */
export function inTreeOrder(layers: readonly Layer[]): readonly Layer[] {
  const children = Map.groupBy(layers, (layer) => layer.parent);
  const pending = children.get(null)?.toReversed() ?? [];
  const ordered: Layer[] = [];

  for (let layer = pending.pop(); layer !== undefined; layer = pending.pop()) {
    ordered.push(layer);
    pending.push(...(children.get(layer.id)?.toReversed() ?? []));
  }

  return ordered;
}

/** Returns the source only for a move between editable branches of a validated tree. */
export function movableLayer(
  layers: ReadonlyMap<LayerId, Layer>,
  id: LayerId,
  parent: LayerId | null,
): Layer | undefined {
  const source = layers.get(id);

  if (source === undefined || source.parent === parent || source.locked || source.hidden)
    return undefined;

  for (let cursor of [source.parent, parent]) {
    while (cursor !== null) {
      const frame = layers.get(cursor);

      if (frame?.kind !== "Frame" || frame.locked || frame.hidden || cursor === id)
        return undefined;
      cursor = frame.parent;
    }
  }

  return source;
}

/** The layer itself, or the ancestor of it, that sits directly inside the parent. */
function branchIn(
  byId: ReadonlyMap<LayerId, Layer>,
  id: LayerId,
  parent: LayerId | null,
): LayerId | undefined {
  let layer = byId.get(id);

  while (layer !== undefined && layer.parent !== parent)
    layer = layer.parent === null ? undefined : byId.get(layer.parent);

  return layer?.id;
}

type Placed = { readonly branch: readonly Layer[]; readonly above: LayerId | undefined };

/** Put each branch directly above a sibling, or after every layer when it has none. */
function placeAbove(doc: Sheet, placed: readonly Placed[]): Sheet {
  const groups = Map.groupBy(placed, (item) => item.above);
  const layers = [...doc.layers];

  for (const [above, items] of groups) {
    const at = above === undefined ? -1 : layers.findIndex((layer) => layer.id === above);
    const parent = layers[at]?.parent;

    const next =
      parent === undefined
        ? -1
        : layers.findIndex((layer, index) => index > at && layer.parent === parent);

    layers.splice(next < 0 ? layers.length : next, 0, ...items.flatMap((item) => item.branch));
  }

  return { ...doc, layers };
}

function addDuplicates(
  doc: Sheet,
  copies: readonly Layer[],
  sources: ReadonlyMap<LayerId, LayerId>,
): Sheet {
  const byId = new Map(doc.layers.map((layer) => [layer.id, layer]));
  const copied = new Set(copies.map((copy) => copy.id));

  // Someone else may have deleted a source or a target since the copy began. A copy without its
  // source goes to the front, and one without its target has no place left.
  const placed = copies.flatMap((copy) => {
    if (copy.parent !== null && (copied.has(copy.parent) || !byId.has(copy.parent))) return [];
    const source = sources.get(copy.id);
    const ids = descendants({ ...doc, layers: copies }, new Set([copy.id]));

    return [
      {
        branch: copies.filter((layer) => ids.has(layer.id)),
        above: source === undefined ? undefined : branchIn(byId, source, copy.parent),
      },
    ];
  });

  return placed.length === 0 ? doc : placeAbove(doc, placed);
}

function isStack(layer: Layer | undefined): boolean {
  return layer?.layout !== undefined && layer.layout.direction !== "free";
}

function applyPlacement(
  layer: Layer,
  parent: LayerId | null,
  placement: ReparentPlacement,
  inStack: boolean,
  wasInStack: boolean,
): Layer {
  const pins =
    parent === null
      ? null
      : placement.pins !== undefined
        ? placement.pins
        : inStack
          ? wasInStack && layer.pins != null
            ? layer.pins
            : null
          : (layer.pins ?? null);

  const base = parent === null ? layer : Struct.omit(layer, ["breakpoints", "activeBreakpoint"]);

  let next: Layer = {
    ...base,
    parent,
    x: placement.x,
    y: placement.y,
    rotation: placement.rotation,
    width: placement.width ?? layer.width,
    height: placement.height ?? layer.height,
    pins,
  };

  if (placement.flipX !== undefined) next = { ...next, flipX: placement.flipX };

  if (placement.flipY !== undefined) next = { ...next, flipY: placement.flipY };

  if (placement.widthSizing !== undefined) next = { ...next, widthSizing: placement.widthSizing };

  if (placement.heightSizing !== undefined)
    next = { ...next, heightSizing: placement.heightSizing };

  return next;
}

function reparent(doc: Sheet, command: Extract<Command, { kind: "reparent" }>): Sheet {
  const { parent, placements, before } = command;

  if (placements.size === 0) return doc;

  const ids = new Set(placements.keys());
  // Layers from different frames land in the order that the layer list shows.
  const roots = editableRoots(inTreeOrder(doc.layers), ids);

  // A protected, missing or overlapping selection invalidates the entire gesture.
  if (
    roots.length !== ids.size ||
    (before === undefined &&
      roots.every(
        (layer) => layer.parent === parent && placements.get(layer.id)?.pins === undefined,
      ))
  )
    return doc;

  const subtree = descendants(doc, ids);
  const target = parent === null ? undefined : editableRoots(doc.layers, new Set([parent]))[0];

  if (parent !== null && (target?.kind !== "Frame" || subtree.has(parent))) return doc;

  const inStack = isStack(target);
  const byId = new Map(doc.layers.map((layer) => [layer.id, layer]));

  const layers = doc.layers.map((layer) => {
    const placement = placements.get(layer.id);

    if (placement === undefined) return layer;
    const oldParent = layer.parent === null ? undefined : byId.get(layer.parent);

    return applyPlacement(layer, parent, placement, inStack, isStack(oldParent));
  });

  if (before !== undefined) {
    const moving = roots.flatMap((root) => {
      const branch = descendants(doc, new Set([root.id]));

      return layers.filter((layer) => branch.has(layer.id));
    });

    const remaining = layers.filter((layer) => !subtree.has(layer.id));
    let anchor: LayerId | null = before;

    if (anchor !== null && subtree.has(anchor)) {
      const from = doc.layers.findIndex((item) => item.id === anchor && item.parent === parent);

      anchor =
        from < 0
          ? null
          : (doc.layers
              .slice(from + 1)
              .find((item) => item.parent === parent && !subtree.has(item.id))?.id ?? null);
    }

    const at =
      anchor === null
        ? remaining.length
        : remaining.findIndex((item) => item.id === anchor && item.parent === parent);

    remaining.splice(at < 0 ? remaining.length : at, 0, ...moving);

    if (
      remaining.length === doc.layers.length &&
      remaining.every((layer, index) => Equal.equals(layer, doc.layers[index]))
    )
      return doc;

    return { ...doc, layers: remaining };
  }

  // A layer that leaves a frame lands directly above it. One that enters a frame goes to the front.
  // A layer that is already in the target keeps its place.
  const entering = roots.filter((root) => root.parent !== parent);
  const leaving = descendants(doc, new Set(entering.map((root) => root.id)));

  return placeAbove(
    { ...doc, layers: layers.filter((layer) => !leaving.has(layer.id)) },
    entering.map((root) => {
      const branch = descendants(doc, new Set([root.id]));

      return {
        branch: layers.filter((layer) => branch.has(layer.id)),
        above: branchIn(byId, root.id, parent),
      };
    }),
  );
}

/** Put whole branches in the given order. Every other layer keeps its place. */
function sortBranches(layers: readonly Layer[], order: readonly LayerId[]): readonly Layer[] {
  const branches = new Map<LayerId, Layer[]>(order.map((id) => [id, []]));
  const roots = new Map<LayerId, LayerId>();

  for (const layer of layers) {
    const root = branches.has(layer.id)
      ? layer.id
      : layer.parent === null
        ? undefined
        : roots.get(layer.parent);

    if (root === undefined) continue;
    roots.set(layer.id, root);
    branches.get(root)?.push(layer);
  }

  const sorted = branches.values();

  return layers.flatMap((layer) => {
    if (!roots.has(layer.id)) return [layer];

    return roots.get(layer.id) === layer.id ? (sorted.next().value ?? []) : [];
  });
}

function stack(doc: Sheet, command: Extract<Command, { kind: "stack" }>): Sheet {
  const { id, patch, children, childEdits } = command;
  const frame = doc.layers.find((layer) => layer.id === id);

  if (frame?.kind !== "Frame" || frame.locked || frame.hidden) return doc;
  const listed = new Set(children);

  const layers = doc.layers.map((layer) => {
    if (layer.id === id) return patchLayer(layer, patch);
    const extra = childEdits?.get(layer.id);

    if (layer.parent === id && listed.has(layer.id) && !layer.locked)
      return extra === undefined
        ? { ...layer, pins: null }
        : { ...patchLayer(layer, extra), pins: null };

    return extra === undefined ? layer : patchLayer(layer, extra);
  });

  // Locked children keep their pins and their place in the order.
  const owned = children.filter((child) =>
    layers.some((layer) => layer.id === child && layer.parent === id && !layer.locked),
  );

  return { ...doc, layers: sortBranches(layers, owned) };
}

function wrap(doc: Sheet, command: Extract<Command, { kind: "wrap" }>): Sheet {
  const { frame, members } = command;

  if (frame.kind !== "Frame" || members.size === 0 || (frame.group === true && members.size < 2))
    return doc;
  const byId = new Map(doc.layers.map((layer) => [layer.id, layer]));

  if (byId.has(frame.id)) return doc;

  for (const id of members.keys()) {
    const item = byId.get(id);

    if (item === undefined || item.hidden || item.locked || item.parent !== frame.parent)
      return doc;
  }

  let parent = frame.parent;

  while (parent !== null) {
    const node = byId.get(parent);

    if (node === undefined || node.locked || node.hidden) return doc;
    parent = node.parent;
  }

  const tree = descendants(doc, new Set(members.keys()));
  const rest: Layer[] = [];
  const moved: Layer[] = [];
  const flex = frame.layout !== undefined && frame.layout.direction !== "free";
  let at = 0;

  for (const layer of doc.layers) {
    const pose = members.get(layer.id);

    if (pose !== undefined) {
      at = rest.length;
      const base = Struct.omit(layer, ["breakpoints", "activeBreakpoint"]);
      const child = { ...base, ...pose, parent: frame.id };
      moved.push(flex ? { ...child, pins: null } : child);
    } else if (tree.has(layer.id)) moved.push(layer);
    else rest.push(layer);
  }

  // A flow follows document order, so the members decide it. Elsewhere that order is the paint order.
  const inside = flex ? sortBranches(moved, [...members.keys()]) : moved;

  if (command.front === true) at = rest.length;

  return { ...doc, layers: [...rest.slice(0, at), frame, ...inside, ...rest.slice(at)] };
}

/** Frames that Ungroup may dissolve. A component would lose what its instances follow. */
export function canDissolve(layer: Layer) {
  return (
    layer.kind === "Frame" &&
    !layer.locked &&
    layer.componentId === undefined &&
    layer.variantOf === undefined &&
    layer.instanceOf === undefined &&
    layer.sourceNodeId === undefined
  );
}

function ungroup(doc: Sheet, { ids, placements }: Extract<Command, { kind: "ungroup" }>): Sheet {
  const frames = new Map(
    editableRoots(doc.layers, ids).flatMap((layer) =>
      canDissolve(layer) ? [[layer.id, layer] as const] : [],
    ),
  );

  if (frames.size === 0) return doc;
  const byId = new Map(doc.layers.map((layer) => [layer.id, layer]));
  const layers: Layer[] = [];

  // Each child takes the place its frame had among the siblings.
  for (const layer of inTreeOrder(doc.layers)) {
    if (frames.has(layer.id)) continue;
    const frame = layer.parent === null ? undefined : frames.get(layer.parent);

    if (frame === undefined) {
      layers.push(layer);
      continue;
    }

    const placement = placements.get(layer.id);

    if (placement === undefined) return doc;
    const outer = frame.parent === null ? undefined : byId.get(frame.parent);

    const stacked = axis(frame) !== undefined || frame.layout?.direction === "grid";

    // In a stack or grid, pins mean that the child is absolute, and it stays so.
    const free =
      outer !== undefined &&
      (flowAxis(outer, frame) === undefined || (stacked && layer.pins != null));

    // Without pins, the children of an absolute frame would join the stack around it.
    const pins = layer.pins ?? (axis(outer) === undefined ? null : frame.pins) ?? null;

    layers.push({ ...layer, ...placement, parent: frame.parent, pins: free ? pins : null });
  }

  return { ...doc, layers };
}

/** A text layer that nobody has renamed keeps the name of its words. */
function followText(layer: Layer, edit: Patch): Patch {
  if (
    layer.kind !== "Text" ||
    edit.text === undefined ||
    edit.name !== undefined ||
    layer.sourceNodeId !== undefined ||
    (layer.name !== "Text" && layer.name !== nameFromText(layer.text))
  )
    return edit;

  return { ...edit, name: nameFromText(edit.text) };
}

/** One layer with a change applied, as a `change` command does for each of its layers. */
export function patchLayer(layer: Layer, patch: Patch): Layer {
  const edit = followText(layer, patch);
  let next: Layer = { ...detachRemovedFill(layer, edit), ...edit };

  if (edit.text !== undefined && edit.runs === undefined && layer.runs !== undefined)
    next = { ...next, runs: applyTextEdit(layer.text, edit.text, layer.runs) };

  if (edit.runs?.length === 0 && layer.sourceNodeId === undefined)
    next = Struct.omit(next, ["runs"]);

  if (edit.fillBlendMode === "normal") next = Struct.omit(next, ["fillBlendMode"]);

  if (edit.otherStyles !== undefined && Object.keys(edit.otherStyles).length === 0)
    return Struct.omit(next, ["otherStyles", "otherStylesDisabled"]);

  if (edit.otherStyles === undefined && edit.otherStylesDisabled === undefined) return next;
  const disabled = normalizeOtherStylesDisabled(next.otherStyles, next.otherStylesDisabled);

  return disabled === undefined
    ? Struct.omit(next, ["otherStylesDisabled"])
    : { ...next, otherStylesDisabled: disabled };
}

function ownId({ id }: Layer) {
  return id;
}

/** What a command wrote to a layer that it moved in the tree or copied. */
function placedBy(doc: Sheet, command: Command): Omit<Parameters<typeof settlePlaced>[2], "shown"> {
  const source = ownId;

  switch (command.kind) {
    case "reparent":
    case "ungroup":
      return { source, written: ({ id }) => command.placements.get(id) };
    case "wrap":
      return { source, written: ({ id }) => command.members.get(id) };
    case "stack":
      return { source, written: ({ id }) => command.childEdits?.get(id) };
    case "duplicate": {
      const byId = new Map(doc.layers.map((layer) => [layer.id, layer]));
      const original = ({ id }: Layer) => command.sources.get(id) ?? id;

      return {
        source: original,
        written: (copy) => {
          const from = byId.get(original(copy));

          if (from === undefined || from.parent !== copy.parent) return copy;

          // A saved box can be older than the one on screen, so only a change to it counts.
          return Struct.pick(
            copy,
            (["x", "y", "width", "height"] as const).filter((key) => copy[key] !== from[key]),
          );
        },
      };
    }

    case "change":
      return { source, written: ({ id }) => command.edits.get(id) };
    case "add":
    case "insert":
    case "order":
    case "remove":
    case "rename":
    case "shape":
      return { source, written: () => undefined };
  }

  return command satisfies never;
}

type Moving = "change" | "duplicate" | "reparent" | "stack" | "ungroup" | "wrap";

const movingKinds: ReadonlySet<Command["kind"]> = new Set<Moving>([
  "change",
  "duplicate",
  "reparent",
  "stack",
  "ungroup",
  "wrap",
]);

/** Whether a command can give a layer another parent, layout or placement style. */
function moves(command: Command): command is Extract<Command, { kind: Moving }> {
  return movingKinds.has(command.kind);
}

/**
 * Computes the next document for both interactive previews and validated commits.
 *
 * @param shown - The layers at their size on screen before the command. Positions and sizes in a
 *   command are in those coordinates. Without a browser the saved sizes stand in for them.
 */
export function apply(doc: Sheet, command: Command, shown: Shown = unmeasured): Sheet {
  const next = run(doc, command, shown);

  if (next === doc) return doc;

  const wrote = { ...placedBy(doc, command), shown };

  const placed =
    command.kind === "change" ? next.layers : settlePlaced(doc.layers, next.layers, wrote);

  const styled = moves(command)
    ? settleFlowStyles(doc.layers, placed, { ...wrote, kind: command.kind })
    : placed;

  const settled = dropRootSlots(settleFitted(styled, doc.layers, shown));

  return {
    ...next,
    layers:
      command.kind === "remove" ||
      command.kind === "reparent" ||
      command.kind === "add" ||
      command.kind === "duplicate" ||
      command.kind === "shape"
        ? sanitizeOrdinaryGroups(doc.layers, settled)
        : settled,
  };
}

const ordinaryGroupDisallowedKeys = [
  "fillToken",
  "fillBlendMode",
  "fillStack",
  "shadows",
  "shadowType",
] as const;

/** Strip SVG-only surface styles from a group that lost its last path or gained a non-path child. */
function sanitizeOrdinaryGroups(
  before: readonly Layer[],
  layers: readonly Layer[],
): readonly Layer[] {
  const beforeSvgGroups = svgGroupIds(before);

  if (beforeSvgGroups.size === 0) return layers;
  const svgGroups = svgGroupIds(layers);

  const next = layers.map((layer) => {
    if (layer.group !== true || !beforeSvgGroups.has(layer.id) || svgGroups.has(layer.id))
      return layer;

    const needsStrip =
      !Predicate.isString(layer.fill) ||
      !Predicate.isNumber(layer.radius) ||
      layer.fillToken !== undefined ||
      layer.fillBlendMode !== undefined ||
      layer.fillStack !== undefined ||
      (layer.shadows !== undefined && layer.shadows.length > 0) ||
      layer.shadowType !== undefined ||
      hasColorLinks(layer) ||
      (layer.numberBindings !== undefined && Object.keys(layer.numberBindings).length > 0) ||
      (layer.tokenBindings !== undefined &&
        Object.keys(layer.tokenBindings).some((prop) => prop !== "opacity"));

    if (!needsStrip) return layer;
    let cleaned: Layer = Struct.omit(withoutColorLinks(layer), ordinaryGroupDisallowedKeys);

    if (!Predicate.isString(cleaned.fill)) cleaned = { ...cleaned, fill: "#000000" };

    if (!Predicate.isNumber(cleaned.radius)) cleaned = { ...cleaned, radius: 0 };

    if (cleaned.numberBindings !== undefined) cleaned = Struct.omit(cleaned, ["numberBindings"]);

    if (cleaned.tokenBindings !== undefined) {
      const opacityBinding = cleaned.tokenBindings.opacity;

      cleaned =
        opacityBinding === undefined
          ? Struct.omit(cleaned, ["tokenBindings"])
          : { ...cleaned, tokenBindings: { opacity: opacityBinding } };
    }

    return cleaned;
  });

  return next.every((layer, index) => layer === layers[index]) ? layers : next;
}

/** Nothing on the page itself belongs to a component, so a slot that lands there is a plain frame. */
function dropRootSlots(layers: readonly Layer[]): readonly Layer[] {
  if (!layers.some((layer) => layer.parent === null && layer.contentSlot !== undefined))
    return layers;

  return layers.map((layer) =>
    layer.parent === null && layer.contentSlot !== undefined
      ? Struct.omit(layer, ["contentSlot", "contentSlotCleared"])
      : layer,
  );
}

function run(doc: Sheet, command: Command, shown: Shown): Sheet {
  switch (command.kind) {
    case "reparent":
      return reparent(doc, command);
    case "wrap":
      return wrap(doc, command);
    case "stack":
      return stack(doc, command);
    case "ungroup":
      return ungroup(doc, command);
    case "rename":
      return { ...doc, name: command.name };
    case "add": {
      const at = doc.layers.findIndex((item) => item.id === command.before);
      const sibling = doc.layers[at];

      // The sibling can disappear while someone draws or types.
      if (sibling === undefined) return { ...doc, layers: [...doc.layers, ...command.layers] };

      // Only branches that enter the sibling's parent go before it. The rest go to the front.
      const joining = descendants(
        { ...doc, layers: command.layers },
        new Set(
          command.layers
            .filter((layer) => layer.parent === sibling.parent)
            .map((layer) => layer.id),
        ),
      );

      return {
        ...doc,
        layers: [
          ...doc.layers.slice(0, at),
          ...command.layers.filter((layer) => joining.has(layer.id)),
          ...doc.layers.slice(at),
          ...command.layers.filter((layer) => !joining.has(layer.id)),
        ],
      };
    }

    case "duplicate":
      return addDuplicates(doc, command.layers, command.sources);

    case "remove": {
      const removing = descendants(doc, command.ids);

      return { ...doc, layers: doc.layers.filter((layer) => !removing.has(layer.id)) };
    }

    case "shape": {
      const roots = new Set(editableRoots(doc.layers, command.ids));

      return {
        ...doc,
        layers: doc.layers.map((layer): Layer => {
          if (
            !roots.has(layer) ||
            layer.sourceNodeId !== undefined ||
            layer.kind === command.layerKind
          )
            return layer;

          if (layer.kind === "Ellipse" && command.layerKind === "Rectangle")
            return {
              ...Struct.omit(layer, ["rectangleCorners"]),
              kind: "Rectangle",
              radius: layer.rectangleCorners ?? layer.radius,
            };

          if (layer.kind !== "Rectangle") return layer;

          if (command.layerKind === "Frame")
            return {
              ...layer,
              kind: "Frame",
              overflow: "visible",
              name: layer.name === "Rectangle" ? "Frame" : layer.name,
            };

          return Predicate.isNumber(layer.radius)
            ? { ...layer, kind: "Ellipse" }
            : { ...layer, kind: "Ellipse", rectangleCorners: layer.radius, radius: 0 };
        }),
      };
    }

    case "change": {
      const changed = {
        ...doc,
        layers: updateLayers(
          doc.layers,
          (layer) => {
            const edit = command.edits.get(layer.id);

            const detach =
              command.detachFillTokens?.has(layer.id) === true && layer.fillToken !== undefined;

            if (edit === undefined) return detach ? Struct.omit(layer, ["fillToken"]) : layer;
            const patched = patchLayer(layer, edit);

            return detach && edit.fillToken === undefined
              ? Struct.omit(patched, ["fillToken"])
              : patched;
          },
          { written: command.edits, shown },
        ),
      };

      return command.raise === undefined ? changed : orderLayers(changed, command.raise, "front");
    }

    case "order":
      return orderLayers(doc, command.ids, command.direction, command.flow);
    case "insert": {
      const group = descendants(doc, new Set([command.id]));
      const moving = doc.layers.filter((item) => group.has(item.id));
      const first = moving[0];

      if (first === undefined) return doc;
      const remaining = doc.layers.filter((item) => !group.has(item.id));

      const position =
        command.before === null
          ? remaining.length
          : remaining.findIndex(
              (item) => item.id === command.before && item.parent === first.parent,
            );

      if (position < 0) return doc;
      remaining.splice(position, 0, ...moving);

      return { ...doc, layers: remaining };
    }
  }

  return command satisfies never;
}

export const commit = Effect.fnUntraced(function* (doc: Sheet, command: Command, shown?: Shown) {
  const next = apply(doc, command, shown);
  const checked = yield* checkSheet(next);

  return next === doc ? doc : checked;
});

export function toWorld(camera: Camera, at: Point): Point {
  return { x: (at.x - camera.x) / camera.zoom, y: (at.y - camera.y) / camera.zoom };
}

/** Apply the same scale limits to cursor zoom and camera fitting. */
export function clampZoom(scale: number) {
  return Math.min(256, Math.max(0.02, scale));
}

/** Scale around a fixed point in viewport coordinates. */
export function zoomAt(camera: Camera, at: Point, factor: number): Camera {
  const world = toWorld(camera, at);
  const zoom = clampZoom(camera.zoom * factor);

  return { zoom, x: at.x - world.x * zoom, y: at.y - world.y * zoom };
}

export function newLayer(
  id: LayerId,
  kind: Layer["kind"],
  box: Box,
  parent: LayerId | null = null,
): Layer {
  const layer: Layer = {
    id,
    kind,
    parent,
    ...box,
    name: kind,
    fill: {
      Path: "#9d9bff",
      Frame: "#ffffff",
      Text: "#22222a",
      Rectangle: "#9d9bff",
      Ellipse: "#9d9bff",
    }[kind],
    rotation: 0,
    opacity: 1,
    radius: 0,
    text: "Text",
    fontSize: 28,
    bold: false,
    hidden: false,
    locked: false,
  };

  if (kind !== "Path") return layer;

  return {
    ...layer,
    path: {
      width: box.width,
      height: box.height,
      closed: false,
      nodes: [
        { x: 0, y: 0 },
        { x: box.width, y: box.height },
      ],
    },
    fillEnabled: false,
    border: { color: "#242333", width: 2, placement: "center" },
  };
}
