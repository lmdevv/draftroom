import { Effect, Schema } from "effect";
import {
  activeOtherStyles,
  activePage,
  contentSlotFrames,
  extractFillImage,
  flowAxis,
  freePlacement,
  getGuide,
  indexBranches,
  type ComponentId,
  type DesignFile,
  type Layer,
  toWorld,
  typographyOf,
  variantValue,
  type LayerId,
  type Sheet,
  type PageId,
  type Camera,
  getCommentThread,
  listCommentThreadAuthors,
  listCommentThreads,
  savedSpacing,
  stackOverlap,
} from "@draftroom/core";
import { tokenLists } from "./mcp-bindings.ts";
import { loadGoogleFontCatalog } from "./google-fonts-catalog.ts";
import { fontFamilyBatchInfo, fontFamilyInfo, type LocalFace } from "./mcp-fonts.ts";
import { indexFile, layoutsFor } from "./mcp-pages.ts";
import { exportIdiomaticComponent, formatCopiedCode } from "./code-export.ts";
import {
  collectVisibleSubtree,
  linkedComponentIndex,
  linkedSizeWarnings,
  renderBranch,
} from "./export-html.ts";
import { exportComponent, exportLinkedJsx } from "./export-jsx.ts";
import { prepareShaderAssets } from "./shader-gl.ts";
import { exportNodesForMcp } from "./mcp-export.ts";
import { combineArtboards, InvalidPdfExport } from "./mcp-pdf.ts";
import { screenshot } from "./raster.ts";
import { findNodes, SearchScopeNotFound } from "./mcp-search.ts";
import { describeShaders } from "./mcp-shaders.ts";
import { pdfPageLimit, type ReadCall } from "./mcp-protocol.ts";
import { inspectPage, treeReader } from "./mcp-tree.ts";
import { sceneOverrideForPage } from "./comment-geometry.ts";
import { commentStore } from "./comment-store.ts";
import { indexScene } from "./geometry.ts";

export type Inspection = {
  localFonts: readonly LocalFace[] | null;
  design: DesignFile;
  sheet: Sheet;
  selection: ReadonlySet<LayerId>;
  camera: Camera;
  stage: HTMLElement;
};

class NodeNotFound extends Schema.TaggedError<NodeNotFound, { readonly brand: unique symbol }>()(
  "NodeNotFound",
  { nodeId: Schema.String },
) {}

class NodeHidden extends Schema.TaggedError<NodeHidden, { readonly brand: unique symbol }>()(
  "NodeHidden",
  { nodeId: Schema.String },
) {}

class NotAComponent extends Schema.TaggedError<NotAComponent, { readonly brand: unique symbol }>()(
  "NotAComponent",
  { nodeId: Schema.String },
) {}

/**
 * The margins and translation that a layer has itself, where the canvas draws others. The place of
 * a free layer includes them, and a negative gap draws margins that belong to the stack.
 */
function ownPlacement(layer: Layer | undefined, parent: Layer | undefined) {
  if (layer === undefined) return {};
  const flows = flowAxis(parent, layer) !== undefined;
  const overlaps = flows && stackOverlap(parent?.layout) !== undefined;

  if (flows && !overlaps) return {};

  const styles =
    (overlaps
      ? activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled)
      : freePlacement(layer, parent, "code").styles) ?? {};

  const side = (name: string) => styles["margin-" + name] ?? "0px";
  const margins = [side("top"), side("right"), side("bottom"), side("left")] as const;
  const [marginTop, marginRight, marginBottom, marginLeft] = margins;
  const { translate } = styles;

  return {
    ...((overlaps || margins.some((margin) => margin !== "0px")) && {
      margin: margins.join(" "),
      marginTop,
      marginRight,
      marginBottom,
      marginLeft,
    }),
    ...(translate !== undefined && !flows && { translate }),
  };
}

function renderedStyles(
  element: HTMLElement | undefined,
  layer: Layer | undefined,
  parent: Layer | undefined,
) {
  if (element === undefined) return null;
  const otherStyles = activeOtherStyles(layer?.otherStyles, layer?.otherStylesDisabled);
  const disabledOtherStyles = layer?.otherStylesDisabled;
  const box = getComputedStyle(element);
  const overlay = element.querySelector(":scope > [data-border]");
  const stroke = overlay ? getComputedStyle(overlay) : box;

  const content = element.querySelector(
    ":scope > .contents, :scope > .copy, :scope > .inline-text > .inline-lines > .copy",
  );

  const inner = content === null ? box : getComputedStyle(content);
  const text = content?.classList.contains("copy") === true;

  return {
    position: box.position,
    width: box.width,
    height: box.height,
    opacity: box.opacity,
    filter: box.filter,
    backdropFilter: box.backdropFilter,
    mixBlendMode: box.mixBlendMode,
    boxShadow: box.getPropertyValue("--layer-shadow").trim() || "none",
    backgroundColor: box.backgroundColor,
    backgroundImage: box.backgroundImage,
    backgroundBlendMode: box.backgroundBlendMode,
    backgroundClip: box.backgroundClip,
    border: stroke.border,
    borderTop: stroke.borderTop,
    borderRight: stroke.borderRight,
    borderBottom: stroke.borderBottom,
    borderLeft: stroke.borderLeft,
    borderPlacement: overlay?.getAttribute("data-border") ?? "inside",
    borderRadius: box.borderRadius,
    outline: box.outline,
    outlineOffset: box.outlineOffset,
    transform: box.transform,
    translate: box.translate,
    margin: box.margin,
    marginTop: box.marginTop,
    marginRight: box.marginRight,
    marginBottom: box.marginBottom,
    marginLeft: box.marginLeft,
    ...ownPlacement(layer, parent),
    alignSelf: box.alignSelf,
    justifySelf: box.justifySelf,
    flexGrow: box.flexGrow,
    flexShrink: box.flexShrink,
    flexBasis: box.flexBasis,
    order: box.order,
    minWidth: box.minWidth,
    maxWidth: box.maxWidth,
    minHeight: box.minHeight,
    maxHeight: box.maxHeight,
    aspectRatio: box.aspectRatio,
    zIndex: box.zIndex,
    perspective: box.perspective,
    isolation: box.isolation,
    color: inner.color,
    WebkitTextStrokeColor: inner.webkitTextStrokeColor,
    WebkitTextStrokeWidth: inner.webkitTextStrokeWidth,
    paintOrder: inner.paintOrder,
    maskImage: box.maskImage,
    clipPath: box.clipPath,
    display: inner.display,
    gridTemplateColumns: inner.gridTemplateColumns,
    gridTemplateRows: inner.gridTemplateRows,
    gridAutoFlow: inner.gridAutoFlow,
    gridAutoColumns: inner.gridAutoColumns,
    gridAutoRows: inner.gridAutoRows,
    gridColumn: box.gridColumn,
    gridRow: box.gridRow,
    flexDirection: inner.flexDirection,
    flexWrap: inner.flexWrap,
    alignContent: text ? box.alignContent : inner.alignContent,
    rowGap: inner.rowGap,
    columnGap: inner.columnGap,
    alignItems: inner.alignItems,
    justifyContent: inner.justifyContent,
    padding: inner.padding,
    gap: inner.gap,
    ...(layer && savedSpacing(layer)),
    overflow: inner.overflow,
    fontFamily: inner.fontFamily,
    fontSize: inner.fontSize,
    fontWeight: inner.fontWeight,
    fontStyle: inner.fontStyle,
    fontOpticalSizing: inner.fontOpticalSizing,
    fontVariationSettings: inner.fontVariationSettings,
    fontFeatureSettings: inner.fontFeatureSettings,
    lineHeight: inner.lineHeight,
    letterSpacing: inner.letterSpacing,
    textAlign: inner.textAlign,
    textTransform: inner.textTransform,
    textDecorationLine: inner.textDecorationLine,
    textDecorationColor: inner.textDecorationColor,
    textDecorationThickness: inner.textDecorationThickness,
    textUnderlineOffset: inner.textUnderlineOffset,
    textDecorationStyle: inner.textDecorationStyle,
    ...(text && {
      whiteSpace: inner.whiteSpace,
      textWrap: inner.textWrap,
      wordBreak: inner.wordBreak,
    }),
    ...(otherStyles !== undefined && { otherStyles }),
    ...(disabledOtherStyles !== undefined && { disabledOtherStyles }),
  };
}

/** Every layer with saved export rows that is not inside a hidden branch, in page order. */
function savedExportIds(design: DesignFile): readonly LayerId[] {
  return design.pages.flatMap(({ layers }) => {
    const hidden = new Set<LayerId>();
    const ids: LayerId[] = [];

    for (const layer of layers) {
      if (layer.hidden || (layer.parent !== null && hidden.has(layer.parent))) hidden.add(layer.id);
      else if ((layer.exports ?? []).length > 0) ids.push(layer.id);
    }

    return ids;
  });
}

/** Resolve all IDs against a single file revision and retain the caller's order. */
export const inspect = Effect.fn("mcp.inspect")(function* (call: ReadCall, view: Inspection) {
  const { design, stage, camera, selection } = view;

  if (call.name === "get_font_family_info") {
    const catalog = yield* loadGoogleFontCatalog.pipe(Effect.orElseSucceed(() => undefined));
    const web = Array.from(stage.ownerDocument.fonts);

    if (call.arguments.familyNames !== undefined) {
      return {
        data: fontFamilyBatchInfo(call.arguments.familyNames, web, view.localFonts, catalog),
      };
    }

    return {
      data: fontFamilyInfo(call.arguments.family ?? "", web, view.localFonts, catalog),
    };
  }

  if (call.name === "get_guide") return { data: getGuide(call.arguments.topic) };

  if (call.name === "list_shaders") return { data: describeShaders(call.arguments) };

  if (call.name === "find_nodes") return yield* findNodes(design, call.arguments);

  if (call.name === "get_fill_image") {
    return yield* extractFillImage(design, call.arguments.nodeId, call.arguments.fillIndex).pipe(
      Effect.catchTag("FillImageLayerNotFound", ({ nodeId }) =>
        Effect.fail(new NodeNotFound({ nodeId })),
      ),
    );
  }

  if (call.name === "list_comment_threads") {
    return {
      data: listCommentThreads(
        design,
        commentStore.getSnapshot().threads,
        call.arguments,
        sceneOverrideForPage(design.activePageId, indexScene(view.sheet, stage)),
      ),
    };
  }

  if (call.name === "list_comment_thread_authors") {
    return {
      data: listCommentThreadAuthors(
        design,
        commentStore.getSnapshot().threads,
        call.arguments,
        sceneOverrideForPage(design.activePageId, indexScene(view.sheet, stage)),
      ),
    };
  }

  if (call.name === "get_comment_thread") {
    return {
      data: yield* getCommentThread(
        design,
        commentStore.getSnapshot().threads,
        call.arguments,
        sceneOverrideForPage(design.activePageId, indexScene(view.sheet, stage)),
      ),
    };
  }

  const identity = { name: design.name, version: design.version };

  const document =
    call.name === "get_basic_info" || call.name === "get_node_info" || call.name === "get_tokens"
      ? { ...identity, themeMode: design.themeMode ?? null, themeModes: design.themeModes ?? [] }
      : identity;

  if (call.name === "get_tokens")
    return {
      data: {
        document,
        ...tokenLists(design),
      },
    };
  const { pages, owners, layers, roots, sources, summaries } = indexFile(design);
  const layout = layoutsFor(design, stage);

  const inspectSource = Effect.fn("mcp.inspectSource")(function* (pageId: PageId) {
    const source = sources.get(pageId);

    if (source === undefined) return yield* new SearchScopeNotFound();

    return inspectPage(yield* layout(source), pageId, pageId === design.activePageId);
  });

  if (call.name === "get_basic_info") {
    const pageId = call.arguments.pageId ?? design.activePageId;
    const page = summaries.get(pageId);
    const source = sources.get(pageId);

    if (page === undefined || source === undefined) return yield* new SearchScopeNotFound();
    const tree = yield* inspectSource(pageId);
    const artboards = tree.roots.filter((layer) => layer.kind === "Frame" && layer.group !== true);

    const fonts = source.layers
      .filter((node) => node.kind === "Text")
      .map((node) => typographyOf(node).family);

    return {
      data: {
        document,
        page,
        pages,
        fontFamilies: Array.from(new Set(fonts)),
        artboards: artboards.map(tree.summary),
        roots: tree.roots.map(tree.summary),
      },
    };
  }

  if (call.name === "get_selection") {
    const page = summaries.get(design.activePageId);

    if (page === undefined) return yield* new SearchScopeNotFound();
    const tree = yield* inspectSource(page.id);

    const viewport = {
      ...toWorld(camera, { x: 0, y: 0 }),
      width: stage.clientWidth / camera.zoom,
      height: stage.clientHeight / camera.zoom,
      zoom: camera.zoom,
    };

    const selected = view.sheet.layers.filter((layer) => selection.has(layer.id));

    return { data: { document, page, selection: selected.map(tree.summary), viewport } };
  }

  const target = Effect.fn("mcp.renderTarget")(function* (nodeId: LayerId) {
    const source = owners.get(nodeId);

    if (source === undefined) return yield* new NodeNotFound({ nodeId });
    const { scene, elements } = yield* inspectSource(source.id);
    const node = scene.byId.get(nodeId);

    if (node === undefined) return yield* new NodeNotFound({ nodeId });

    if (!elements.has(nodeId)) return yield* new NodeHidden({ nodeId });

    return { scene, node, pageId: source.id };
  });

  if (call.name === "export_combined_pdf") {
    const { order = "canvas", scale = 1, quality = "high" } = call.arguments;
    const ids = call.arguments.nodeIds ?? [...selection];

    if (!ids.length) return yield* new InvalidPdfExport({ reason: "NoArtboards" });

    if (ids.length > pdfPageLimit) return yield* new InvalidPdfExport({ reason: "PdfTooLarge" });

    if (new Set(ids).size !== ids.length)
      return yield* new InvalidPdfExport({ reason: "DuplicateArtboard" });

    // Capture live geometry before an inactive page can yield to the next editor revision.
    const active = activePage(design);

    if (ids.some((id) => owners.get(id) === active)) yield* layout(active);

    const targets = yield* Effect.forEach(ids, target);

    return yield* combineArtboards(design, targets, order, scale, quality);
  }

  if (call.name === "export") {
    const { nodeId, nodeIds } = call.arguments;
    const ids = nodeIds ?? (nodeId === undefined ? savedExportIds(design) : [nodeId]);

    const active = activePage(design);

    if (ids.some((id) => owners.get(id) === active)) yield* layout(active);

    const targets = yield* Effect.forEach(ids, target);

    return yield* exportNodesForMcp(targets, call.arguments);
  }

  if (call.name === "get_jsx_component" || call.name === "export_jsx_component") {
    const clean = call.name === "export_jsx_component";
    const mains = new Map<ComponentId, Layer>();

    for (const page of design.pages) {
      for (const layer of page.layers) {
        if (layer.componentId !== undefined) mains.set(layer.componentId, layer);
      }
    }

    let resolvedComponentId = call.arguments.componentId;

    if (call.arguments.nodeId !== undefined) {
      const targetLayer = layers.get(call.arguments.nodeId);

      if (targetLayer === undefined)
        return yield* new NodeNotFound({ nodeId: call.arguments.nodeId });
      const ownerId = targetLayer.componentId ?? targetLayer.variantOf ?? targetLayer.instanceOf;

      if (ownerId === undefined) return yield* new NotAComponent({ nodeId: call.arguments.nodeId });

      if (resolvedComponentId !== undefined && resolvedComponentId !== ownerId)
        return yield* new NotAComponent({ nodeId: call.arguments.nodeId });
      resolvedComponentId = ownerId;
    }

    const main = resolvedComponentId === undefined ? undefined : mains.get(resolvedComponentId);

    if (main === undefined || main.componentId === undefined)
      return yield* new NodeNotFound({
        nodeId: call.arguments.nodeId ?? call.arguments.componentId ?? "",
      });

    const mainPage = owners.get(main.id);

    if (mainPage === undefined) return yield* new NodeNotFound({ nodeId: main.id });
    const mainTree = yield* inspectSource(mainPage.id);
    const mainMeasured = mainTree.scene.byId.get(main.id) ?? main;

    const variantLayers: { readonly pageId: PageId; readonly layer: Layer }[] = [];
    const instanceIds: LayerId[] = [];

    for (const page of design.pages) {
      for (const layer of page.layers) {
        if (layer.variantOf === main.componentId) variantLayers.push({ pageId: page.id, layer });
        else if (layer.instanceOf === main.componentId) instanceIds.push(layer.id);
      }
    }

    const measuredVariants = yield* Effect.forEach(variantLayers, ({ pageId, layer }) =>
      inspectSource(pageId).pipe(
        Effect.map((tree) => ({
          scene: tree.scene,
          frame: tree.scene.byId.get(layer.id) ?? layer,
        })),
      ),
    );

    const styleMode = call.arguments.styles ?? "inline";
    const linkedComponents = linkedComponentIndex(design);

    const warnings = [{ scene: mainTree.scene, frame: mainMeasured }, ...measuredVariants].flatMap(
      ({ scene, frame }) => linkedSizeWarnings(scene, frame, linkedComponents),
    );

    const {
      code: jsx,
      missingFonts,
      componentName,
    } = clean
      ? yield* exportIdiomaticComponent(mainTree.scene, mainMeasured, styleMode, {
          variants: measuredVariants,
          linkedComponents,
          liveShaders: call.arguments.liveShaders === true,
          named: true,
          embedFonts: true,
        })
      : yield* exportComponent(mainTree.scene, mainMeasured, styleMode, {
          variants: measuredVariants,
          linkedComponents,
          liveShaders: call.arguments.liveShaders === true,
          clean: false,
        });

    const propDescriptors: Schema.JsonObject[] = [];

    for (const prop of main.componentProps ?? []) {
      if (prop.kind === "variant") {
        const options = Array.from(
          new Set([main, ...variantLayers.map((v) => v.layer)].map((f) => variantValue(f, prop))),
        );

        propDescriptors.push({
          id: prop.id,
          name: prop.name,
          kind: prop.kind,
          defaultValue: prop.defaultValue,
          options,
        });
        continue;
      }

      const slotLayer = layers.get(prop.slot);

      propDescriptors.push({
        id: prop.id,
        name: prop.name,
        kind: prop.kind,
        slot: prop.slot,
        slotName: slotLayer?.name ?? null,
        defaultValue:
          prop.kind === "text"
            ? (slotLayer?.text ?? "")
            : slotLayer !== undefined
              ? !slotLayer.hidden
              : true,
      });
    }

    const variantDescriptors: Schema.JsonObject[] = variantLayers.map(({ pageId, layer }) => ({
      nodeId: layer.id,
      variantId: layer.variantId ?? null,
      pageId,
      name: layer.name,
      variantProps: layer.variantProps ?? {},
    }));

    const mainBranch = indexBranches(design)(main.id) ?? [main];

    const slotDescriptors: Schema.JsonObject[] = contentSlotFrames(mainBranch).map((slotFrame) => ({
      name: slotFrame.contentSlot ?? "",
      nodeId: slotFrame.id,
      layerName: slotFrame.name,
      hasDefaultContent: (mainTree.scene.children.get(slotFrame.id)?.length ?? 0) > 0,
    }));

    return {
      data: {
        componentId: main.componentId,
        nodeId: main.id,
        pageId: mainPage.id,
        name: main.name,
        ...(clean && { componentName }),
        styles: styleMode,
        jsx,
        props: propDescriptors,
        slots: slotDescriptors,
        variants: variantDescriptors,
        componentLink: main.componentLink ?? null,
        instanceCount: instanceIds.length,
        instanceIds,
        ...(missingFonts.length > 0 && { missingFonts }),
        ...(warnings.length > 0 && { note: Array.from(new Set(warnings)).join(" ") }),
      },
    };
  }

  if (call.name === "get_screenshot" || call.name === "get_jsx" || call.name === "export_jsx") {
    const { nodeId } = call.arguments;
    const { scene, node, pageId } = yield* target(nodeId);

    if (call.name === "get_screenshot") {
      const { data, png } = yield* screenshot(
        scene,
        node,
        call.arguments.scale ?? 1,
        call.arguments.region,
      );

      return { data, attachment: { mimeType: "image/png" as const, data: png } };
    }

    const clean = call.name === "export_jsx";
    const linkedComponents = linkedComponentIndex(design);
    const warnings = linkedSizeWarnings(scene, node, linkedComponents);
    const note = warnings.length > 0 ? { note: warnings.join(" ") } : {};

    if (clean) {
      if (call.arguments.liveShaders !== true) {
        yield* prepareShaderAssets(collectVisibleSubtree(scene, node));
      }

      const { code: jsx, imports } = formatCopiedCode(
        scene,
        node,
        call.arguments.styles ?? "inline",
        {
          linkedComponents,
          liveShaders: call.arguments.liveShaders === true,
        },
      );

      if (imports.length > 0) return { data: { nodeId, pageId, jsx, imports, ...note } };

      return { data: { nodeId, pageId, jsx } };
    }

    const { selected, props, linked, liveShaders } = yield* renderBranch(scene, node, "jsx", {
      linkedComponents,
      liveShaders: call.arguments.liveShaders === true,
    });

    const { jsx, imports } = exportLinkedJsx(
      selected,
      props,
      call.arguments.styles,
      undefined,
      linked,
      liveShaders,
      false,
    );

    if (imports.length > 0) return { data: { nodeId, pageId, jsx, imports, ...note } };

    return { data: { nodeId, pageId, jsx } };
  }

  const nodes: Schema.JsonObject[] = [];
  const notFound: LayerId[] = [];
  const used = new Set<PageId>();
  const reader = call.name === "get_computed_styles" ? undefined : treeReader(call, design);

  for (const id of call.arguments.nodeIds) {
    const source = owners.get(id) ?? roots.get(id);

    if (source === undefined) {
      notFound.push(id);
      continue;
    }

    if (reader !== undefined && !reader.includeRoot()) continue;
    used.add(source.id);
    const tree = yield* inspectSource(source.id);

    if (reader === undefined) {
      const layer = layers.get(id);

      nodes.push({
        id,
        pageId: source.id,
        styles: renderedStyles(
          tree.elements.get(id),
          layer,
          layer?.parent == null ? undefined : layers.get(layer.parent),
        ),
      });
    } else {
      nodes.push(reader.read(tree, layers.get(id) ?? { kind: "Page", id, name: source.name }));
    }
  }

  if (nodes.length === 0) return yield* new NodeNotFound({ nodeId: call.arguments.nodeIds[0] });
  const [only] = used;
  const page = used.size === 1 && only !== undefined ? (summaries.get(only) ?? null) : null;
  const data = { document, page, nodes, notFound };

  if (reader === undefined) return { data };

  return { data: { ...data, ...reader.result(nodes) } };
});
