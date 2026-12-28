import { Effect, Option, Predicate, Schema } from "effect";
import {
  addBackdropFill,
  dropShadows,
  flattenGradientStops,
  formatFilterCss,
  gradientMixOf,
  isGradient,
  layerFilterCss,
  toSrgbHex,
  type Fill,
  type FillPaint,
  type ImageFill,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { borderInsets } from "./borders.ts";
import { currentDesktopFonts, desktopPreload } from "./desktop-access.ts";
import type { DesktopFont, IpcPrintPdfPage, PdfQuality } from "./desktop-protocol.ts";
import { standalone } from "./export-html.ts";
import type { Scene } from "./geometry.ts";
import { omitMix } from "./gradients.ts";
import { exportBounds } from "./hierarchy.ts";
import { decodePdfEnvelope } from "./pdf.ts";
import { flattenMask, maskWarningText, unprintableMask } from "./pdf-masks.ts";
import { surfaceSvg } from "./raster.ts";
import { shaderMinLivePixelRatio } from "./shader-render.ts";

const emptyWarnings: readonly string[] = [];

/** Quality preset controlling embedded raster image downsampling during vector PDF export. */
export type PdfQualityValue = typeof PdfQuality.Type;

export type PdfQualityPreset = {
  readonly scale: number;
  readonly jpegQuality: number;
  readonly fallbackScale: 1 | 2 | 3;
  readonly label: string;
};

/**
 * Vector PDF quality presets only downsample and re-encode embedded raster images;
 * text stays selectable and vector shapes remain resolution-independent.
 */
export const pdfQualityPresets: Record<PdfQualityValue, PdfQualityPreset> = {
  high: { scale: 2, jpegQuality: 0.92, fallbackScale: 2, label: "High" },
  medium: { scale: 1.5, jpegQuality: 0.8, fallbackScale: 2, label: "Medium" },
  low: { scale: 1, jpegQuality: 0.6, fallbackScale: 1, label: "Low" },
};

class PrintHostUnavailable extends Schema.TaggedError<
  PrintHostUnavailable,
  { readonly brand: unique symbol }
>()("PrintHostUnavailable", {}) {}

class VectorPdfFailure extends Schema.TaggedError<
  VectorPdfFailure,
  { readonly brand: unique symbol }
>()("VectorPdfFailure", {}) {}

const decodeAvailable = Schema.decodeUnknownOption(Schema.Struct({ available: Schema.Boolean }));

const decodePrintResponse = Schema.decodeUnknownOption(
  Schema.Struct({ pdf: Schema.NonEmptyString }),
);

function isImageFill(fill: Fill): fill is ImageFill {
  return !Predicate.isString(fill) && fill.kind === "image";
}

/** Compute downsampled raster pixel dimensions relative to page width without upscaling. */
export function targetRasterSize(
  naturalWidth: number,
  naturalHeight: number,
  pageWidth: number,
  scale: number,
) {
  const safeWidth = Math.max(1, Math.round(naturalWidth));
  const safeHeight = Math.max(1, Math.round(naturalHeight));
  const maxWidth = Math.max(1, Math.round(Math.max(1, pageWidth) * scale));

  if (safeWidth <= maxWidth) return { width: safeWidth, height: safeHeight };

  return {
    width: maxWidth,
    height: Math.max(1, Math.round((safeHeight * maxWidth) / safeWidth)),
  };
}

/** Return true if any RGBA pixel carries transparency (`alpha < 255`). */
export function hasTransparentPixel(rgba: Uint8ClampedArray): boolean {
  for (let index = 3; index < rgba.length; index += 4) {
    if ((rgba[index] ?? 255) < 255) return true;
  }

  return false;
}

function escapeCssString(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

function formatCssPx(value: number): string {
  return String(Number(Math.max(1, value).toFixed(3))) + "px";
}

/** Build exact CSS `@page` sizing, print color fidelity and local `@font-face` rules. */
export function printPageStyles(
  width: number,
  height: number,
  localFonts: readonly (typeof DesktopFont.Type)[] = [],
): string {
  const w = formatCssPx(width);
  const h = formatCssPx(height);

  const fontRules = localFonts.map(
    (font) =>
      '@font-face { font-family: "' +
      escapeCssString(font.family) +
      '"; font-style: ' +
      (font.italic ? "italic" : "normal") +
      "; font-weight: " +
      String(font.weight) +
      '; src: url("/fonts/' +
      font.id +
      '"); }',
  );

  return [
    "@page { size: " + w + " " + h + "; margin: 0; }",
    "html, body { margin: 0; padding: 0; width: " +
      w +
      "; height: " +
      h +
      "; overflow: hidden; -webkit-print-color-adjust: exact; print-color-adjust: exact; }",
    "* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }",
    ...fontRules,
  ].join("\n");
}

function isLocalHttpHost(): boolean {
  return (
    "location" in globalThis &&
    location.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
  );
}

/** Probe whether a vector Chromium print-to-PDF host (Electron or local dev server) is reachable. */
export async function isVectorPdfHostAvailable(): Promise<boolean> {
  if (desktopPreload !== undefined) return true;

  if (!isLocalHttpHost()) return false;

  try {
    const response = await fetch("/print-pdf", { method: "GET", cache: "no-store" });

    if (!response.ok) return false;
    const body: unknown = await response.json();
    const decoded = decodeAvailable(body);

    return Option.isSome(decoded) && decoded.value.available;
  } catch {
    return false;
  }
}

async function downsampleImageFill(
  fill: ImageFill,
  pageWidth: number,
  quality: PdfQualityValue,
  cache: Map<string, ImageFill>,
): Promise<ImageFill> {
  const preset = pdfQualityPresets[quality];
  const cacheKey = fill.src + "|" + String(Math.round(pageWidth)) + "|" + quality;
  const cached = cache.get(cacheKey);

  if (cached !== undefined) return cached;

  try {
    const image = new Image();
    image.src = fill.src;
    await image.decode();

    const naturalWidth = image.naturalWidth || fill.width;
    const naturalHeight = image.naturalHeight || fill.height;
    const target = targetRasterSize(naturalWidth, naturalHeight, pageWidth, preset.scale);
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext("2d");

    if (ctx === null) return fill;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, target.width, target.height);

    const pixels = ctx.getImageData(0, 0, target.width, target.height).data;
    const transparent = hasTransparentPixel(pixels);

    const encoded = transparent
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/jpeg", preset.jpegQuality);

    const next: ImageFill = {
      ...fill,
      src: encoded,
      width: target.width,
      height: target.height,
    };

    cache.set(cacheKey, next);

    return next;
  } catch {
    return fill;
  }
}

async function downsampleFillPaint(
  paint: FillPaint,
  pageWidth: number,
  quality: PdfQualityValue,
  cache: Map<string, ImageFill>,
): Promise<FillPaint> {
  if (!paint.fillEnabled || !isImageFill(paint.fill)) return paint;
  const next = await downsampleImageFill(paint.fill, pageWidth, quality, cache);

  return next === paint.fill ? paint : { ...paint, fill: next };
}

function collectVisibleSubtree(scene: Scene, root: Layer): Layer[] {
  const result: Layer[] = [];
  const stack: Layer[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined) break;
    result.push(current);
    const children = scene.children.get(current.id);

    if (children === undefined) continue;

    for (let index = children.length - 1; index >= 0; index--) {
      const child = children[index];

      if (child !== undefined && !child.hidden) stack.push(child);
    }
  }

  return result;
}

function hasEmbeddedImage(layer: Layer): boolean {
  if (layer.fillEnabled !== false && isImageFill(layer.fill)) return true;

  if (layer.fillStack === undefined) return false;

  return (
    layer.fillStack.above.some((paint) => paint.fillEnabled && isImageFill(paint.fill)) ||
    layer.fillStack.below.some((paint) => paint.fillEnabled && isImageFill(paint.fill))
  );
}

async function downsampleLayerImages(
  layer: Layer,
  pageWidth: number,
  quality: PdfQualityValue,
  cache: Map<string, ImageFill>,
): Promise<Layer> {
  if (!hasEmbeddedImage(layer)) return layer;

  const primary =
    layer.fillEnabled !== false && isImageFill(layer.fill)
      ? await downsampleImageFill(layer.fill, pageWidth, quality, cache)
      : layer.fill;

  const fillStack =
    layer.fillStack === undefined
      ? undefined
      : {
          above: await Promise.all(
            layer.fillStack.above.map((paint) =>
              downsampleFillPaint(paint, pageWidth, quality, cache),
            ),
          ),
          below: await Promise.all(
            layer.fillStack.below.map((paint) =>
              downsampleFillPaint(paint, pageWidth, quality, cache),
            ),
          ),
        };

  return fillStack === undefined
    ? { ...layer, fill: primary }
    : { ...layer, fill: primary, fillStack };
}

function replaceLayersInScene(scene: Scene, root: Layer, updates: ReadonlyMap<LayerId, Layer>) {
  if (updates.size === 0) return { scene, root };
  const byId = new Map(scene.byId);

  for (const [id, layer] of updates) byId.set(id, layer);

  const children = new Map<LayerId | null, readonly Layer[]>();

  for (const [parentId, items] of scene.children) {
    children.set(
      parentId,
      items.map((item) => updates.get(item.id) ?? item),
    );
  }

  const nextScene: Scene = { byId, children, scroll: scene.scroll };

  return { scene: nextScene, root: updates.get(root.id) ?? root };
}

/** Chromium prints every gradient mixed in sRGB, so spell the other color spaces out in stops. */
function printableFill(fill: Fill): Fill {
  if (!isGradient(fill)) return fill;
  const mix = gradientMixOf(fill.stops, fill.mix);

  if (mix === undefined) return fill;

  const stops = flattenGradientStops(fill.stops, mix).map(({ position, color, opacity }) => ({
    position,
    color: toSrgbHex(color),
    opacity,
  }));

  return { ...omitMix(fill), stops };
}

const printableRow = (row: FillPaint): FillPaint => ({ ...row, fill: printableFill(row.fill) });

function printableGradients(scene: Scene, root: Layer) {
  const updates = new Map<LayerId, Layer>();

  for (const layer of collectVisibleSubtree(scene, root)) {
    const { fillStack } = layer;

    updates.set(layer.id, {
      ...layer,
      fill: printableFill(layer.fill),
      ...(fillStack !== undefined && {
        fillStack: {
          above: fillStack.above.map(printableRow),
          below: fillStack.below.map(printableRow),
        },
      }),
    });
  }

  return replaceLayersInScene(scene, root, updates);
}

const downsampleSceneRasters = Effect.fn("pdf.downsampleRasters")(function* (
  scene: Scene,
  root: Layer,
  pageWidth: number,
  quality: PdfQualityValue,
) {
  const visible = collectVisibleSubtree(scene, root);

  if (!visible.some(hasEmbeddedImage)) return { scene, root };

  const updates = yield* Effect.tryPromise({
    try: async () => {
      const cache = new Map<string, ImageFill>();
      const map = new Map<LayerId, Layer>();

      await Promise.all(
        visible.map(async (layer) => {
          if (!hasEmbeddedImage(layer)) return;
          const next = await downsampleLayerImages(layer, pageWidth, quality, cache);

          if (next !== layer) map.set(layer.id, next);
        }),
      );

      return map;
    },
    catch: () => new VectorPdfFailure(),
  });

  return replaceLayersInScene(scene, root, updates);
});

/** Scale pixel lengths in a CSS filter chain (such as `blur(6px)`) for high-DPI canvas baking. */
export function scaleBackdropFilterCss(filterCss: string, scale: number): string {
  return filterCss.replaceAll(/blur\((-?\d+(?:\.\d+)?)px\)/g, (_match, raw: string) => {
    const px = Number.parseFloat(raw);
    const scaled = Number((px * scale).toFixed(3));

    return "blur(" + String(scaled) + "px)";
  });
}

/** Classification result for flattening a layer's CSS `backdrop-filter` into vector PDF output. */
export type BackdropClassification =
  | {
      readonly kind: "supported";
      readonly filterCss: string;
      readonly blurRadiusPx: number;
    }
  | {
      readonly kind: "unsupported";
      readonly reason: string;
    };

function hasTransform(layer: Layer): boolean {
  const normalized = ((layer.rotation % 360) + 360) % 360;
  const rotated = normalized > 1e-4 && Math.abs(normalized - 360) > 1e-4;

  return rotated || layer.flipX === true || layer.flipY === true;
}

function hasNonNormalBlend(layer: Layer): boolean {
  return layer.blendMode !== undefined && layer.blendMode !== "normal";
}

function ancestorsWithinRoot(scene: Scene, root: Layer, layer: Layer): readonly Layer[] {
  const chain: Layer[] = [];
  let cursor = layer.parent;

  while (cursor !== null) {
    const parent = scene.byId.get(cursor);

    if (parent === undefined) break;
    chain.push(parent);

    if (parent.id === root.id) break;
    cursor = parent.parent;
  }

  return chain;
}

/** Determine whether a layer's CSS `backdrop-filter` can be flattened accurately for PDF printing. */
export function classifyBackdropLayer(
  scene: Scene,
  root: Layer,
  layer: Layer,
): BackdropClassification {
  const filterCss = formatFilterCss(layer.filters, "backdrop");

  if (filterCss === undefined) {
    return { kind: "unsupported", reason: "no visible backdrop filter" };
  }

  if (
    layer.path !== undefined ||
    (layer.kind !== "Frame" && layer.kind !== "Rectangle" && layer.kind !== "Ellipse")
  ) {
    return { kind: "unsupported", reason: "non-rectangular shape" };
  }

  const ancestors = ancestorsWithinRoot(scene, root, layer);

  if (hasTransform(layer) || ancestors.some(hasTransform)) {
    return { kind: "unsupported", reason: "rotation or flip" };
  }

  if (hasNonNormalBlend(layer) || ancestors.some(hasNonNormalBlend)) {
    return { kind: "unsupported", reason: "blend mode" };
  }

  if (layerFilterCss(layer) !== undefined) {
    return { kind: "unsupported", reason: "combined layer and backdrop filter" };
  }

  if (ancestors.some((node) => formatFilterCss(node.filters, "backdrop") !== undefined)) {
    return { kind: "unsupported", reason: "nested backdrop filter" };
  }

  if (ancestors.some((node) => node.layout !== undefined)) {
    return { kind: "unsupported", reason: "auto-layout container" };
  }

  if (
    ancestors.some((node) => {
      const offset = scene.scroll.get(node.id);

      return offset !== undefined && (offset.x !== 0 || offset.y !== 0);
    })
  ) {
    return { kind: "unsupported", reason: "scrolled container" };
  }

  let blurRadiusPx = 0;

  for (const entry of layer.filters ?? []) {
    if (entry.visible && entry.target === "backdrop" && entry.kind === "blur") {
      blurRadiusPx = Math.max(blurRadiusPx, entry.value);
    }
  }

  return { kind: "supported", filterCss, blurRadiusPx };
}

/** Human-readable warning emitted when a backdrop filter cannot be flattened accurately into PDF. */
export function backdropWarningText(layerName: string, reason: string): string {
  const label = layerName.trim() || "Layer";

  return (
    "Backdrop filter on “" +
    label +
    "” could not be flattened for PDF (" +
    reason +
    "); exported without backdrop filter."
  );
}

function stripBackdropFilters(layer: Layer): Layer {
  if (layer.filters === undefined) return layer;
  const remaining = layer.filters.filter((entry) => entry.target !== "backdrop");

  return { ...layer, filters: remaining };
}

function replaceLayerInScene(scene: Scene, root: Layer, nextLayer: Layer) {
  return replaceLayersInScene(scene, root, new Map([[nextLayer.id, nextLayer]]));
}

function layerBoxInExportRoot(scene: Scene, root: Layer, layer: Layer) {
  const rootBox = exportBounds(root);
  let x = 0;
  let y = 0;
  let current: Layer | undefined = layer;

  while (current !== undefined && current.id !== root.id) {
    const parent: Layer | undefined =
      current.parent === null ? undefined : scene.byId.get(current.parent);

    const inset = parent !== undefined ? borderInsets(parent.border) : { left: 0, top: 0 };
    x += current.x + inset.left;
    y += current.y + inset.top;
    current = parent;
  }

  return {
    x: x + (root.x - rootBox.x),
    y: y + (root.y - rootBox.y),
    width: Math.max(1, layer.width),
    height: Math.max(1, layer.height),
    rootWidth: Math.max(1, rootBox.width),
    rootHeight: Math.max(1, rootBox.height),
  };
}

function buildSceneBehindLayer(
  scene: Scene,
  root: Layer,
  orderedSubtree: readonly Layer[],
  targetIndex: number,
  ancestors: ReadonlySet<LayerId>,
) {
  const allowed = new Set<LayerId>(ancestors);
  allowed.add(root.id);

  for (let index = 0; index < targetIndex; index++) {
    const item = orderedSubtree[index];

    if (item !== undefined) allowed.add(item.id);
  }

  const byId = new Map<LayerId, Layer>();
  const children = new Map<LayerId | null, readonly Layer[]>();

  for (const [id, item] of scene.byId) {
    if (allowed.has(id)) byId.set(id, item);
  }

  for (const [parentId, items] of scene.children) {
    const kept = items.filter((item) => allowed.has(item.id));
    children.set(parentId, kept);
  }

  return {
    scene: { byId, children, scroll: scene.scroll },
    root: byId.get(root.id) ?? root,
  };
}

const maxBackdropPixels = 8 * 1024 * 1024;

async function bakeBackdropImage(
  behindScene: Scene,
  behindRoot: Layer,
  layerBox: ReturnType<typeof layerBoxInExportRoot>,
  filterCss: string,
  blurRadiusPx: number,
  quality: PdfQualityValue,
): Promise<ImageFill | undefined> {
  const desiredScale = pdfQualityPresets[quality].scale;
  const maxScaleForArea = Math.sqrt(maxBackdropPixels / (layerBox.width * layerBox.height));
  const scale = Math.max(1, Math.min(desiredScale, maxScaleForArea));

  const outWidth = Math.max(1, Math.round(layerBox.width * scale));
  const outHeight = Math.max(1, Math.round(layerBox.height * scale));
  const padCss = Math.ceil(blurRadiusPx * 3);

  const cropX = Math.max(0, Math.floor(layerBox.x - padCss));
  const cropY = Math.max(0, Math.floor(layerBox.y - padCss));

  const cropRight = Math.min(
    Math.ceil(layerBox.rootWidth),
    Math.ceil(layerBox.x + layerBox.width + padCss),
  );

  const cropBottom = Math.min(
    Math.ceil(layerBox.rootHeight),
    Math.ceil(layerBox.y + layerBox.height + padCss),
  );

  const cropWidth = Math.max(1, cropRight - cropX);
  const cropHeight = Math.max(1, cropBottom - cropY);
  const rawWidth = Math.max(1, Math.round(cropWidth * scale));
  const rawHeight = Math.max(1, Math.round(cropHeight * scale));

  if (rawWidth * rawHeight > maxBackdropPixels) return undefined;

  const rendered = await Effect.runPromise(
    Effect.option(standalone(behindScene, behindRoot, "image")),
  );

  if (Option.isNone(rendered)) return undefined;

  try {
    const svg = surfaceSvg({
      css: rendered.value.css,
      selected: rendered.value.selected,
      width: rawWidth,
      height: rawHeight,
      area: { x: cropX, y: cropY, width: cropWidth, height: cropHeight },
      bounds: { width: layerBox.rootWidth, height: layerBox.rootHeight },
    });

    const image = new Image();
    image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await image.decode();

    const padPx = Math.ceil(padCss * scale);
    const padded = document.createElement("canvas");
    padded.width = rawWidth + padPx * 2;
    padded.height = rawHeight + padPx * 2;
    const padCtx = padded.getContext("2d");

    if (padCtx === null) return undefined;
    padCtx.drawImage(image, padPx, padPx, rawWidth, rawHeight);

    // Clamp artboard edges into the blur margin so Gaussian blur never darkens borders.
    if (padPx > 0) {
      padCtx.drawImage(padded, padPx, padPx, rawWidth, 1, padPx, 0, rawWidth, padPx);
      padCtx.drawImage(
        padded,
        padPx,
        padPx + rawHeight - 1,
        rawWidth,
        1,
        padPx,
        padPx + rawHeight,
        rawWidth,
        padPx,
      );
      padCtx.drawImage(padded, padPx, 0, 1, padded.height, 0, 0, padPx, padded.height);
      padCtx.drawImage(
        padded,
        padPx + rawWidth - 1,
        0,
        1,
        padded.height,
        padPx + rawWidth,
        0,
        padPx,
        padded.height,
      );
    }

    const output = document.createElement("canvas");
    output.width = outWidth;
    output.height = outHeight;
    const outCtx = output.getContext("2d");

    if (outCtx === null) return undefined;
    outCtx.filter = scaleBackdropFilterCss(filterCss, scale);
    outCtx.drawImage(
      padded,
      Math.round((cropX - layerBox.x) * scale) - padPx,
      Math.round((cropY - layerBox.y) * scale) - padPx,
    );

    const dataUrl = output.toDataURL("image/png");

    return {
      kind: "image",
      src: dataUrl,
      width: outWidth,
      height: outHeight,
      fit: "fill",
    };
  } catch {
    return undefined;
  }
}

const flattenBackdropFilters = Effect.fn("pdf.flattenBackdropFilters")(function* (
  scene: Scene,
  root: Layer,
  quality: PdfQualityValue,
) {
  const ordered = collectVisibleSubtree(scene, root);

  const backdropTargets = ordered.filter(
    (layer) => formatFilterCss(layer.filters, "backdrop") !== undefined,
  );

  if (backdropTargets.length === 0) {
    return { scene, root, warnings: emptyWarnings };
  }

  let currentScene = scene;
  let currentRoot = root;
  const warnings: string[] = [];

  for (const originalLayer of backdropTargets) {
    const liveOrdered = collectVisibleSubtree(currentScene, currentRoot);
    const targetIndex = liveOrdered.findIndex((item) => item.id === originalLayer.id);
    const liveLayer = targetIndex >= 0 ? liveOrdered[targetIndex] : undefined;

    if (liveLayer === undefined) continue;
    const decision = classifyBackdropLayer(currentScene, currentRoot, liveLayer);

    if (decision.kind === "unsupported") {
      warnings.push(backdropWarningText(liveLayer.name, decision.reason));

      const updated = replaceLayerInScene(
        currentScene,
        currentRoot,
        stripBackdropFilters(liveLayer),
      );

      currentScene = updated.scene;
      currentRoot = updated.root;
      continue;
    }

    const ancestorIds = new Set(
      ancestorsWithinRoot(currentScene, currentRoot, liveLayer).map((n) => n.id),
    );

    const behind = buildSceneBehindLayer(
      currentScene,
      currentRoot,
      liveOrdered,
      targetIndex,
      ancestorIds,
    );

    const layerBox = layerBoxInExportRoot(currentScene, currentRoot, liveLayer);

    const baked = yield* Effect.promise(() =>
      bakeBackdropImage(
        behind.scene,
        behind.root,
        layerBox,
        decision.filterCss,
        decision.blurRadiusPx,
        quality,
      ),
    );

    if (baked === undefined) {
      warnings.push(backdropWarningText(liveLayer.name, "rendering limit"));

      const updated = replaceLayerInScene(
        currentScene,
        currentRoot,
        stripBackdropFilters(liveLayer),
      );

      currentScene = updated.scene;
      currentRoot = updated.root;
      continue;
    }

    const cleaned = stripBackdropFilters(liveLayer);
    const updated = replaceLayerInScene(currentScene, currentRoot, addBackdropFill(cleaned, baked));
    currentScene = updated.scene;
    currentRoot = updated.root;
  }

  return { scene: currentScene, root: currentRoot, warnings };
});

const flattenMasks = Effect.fn("pdf.flattenMasks")(function* (
  scene: Scene,
  root: Layer,
  quality: PdfQualityValue,
) {
  const { scale } = pdfQualityPresets[quality];
  const updates = new Map<LayerId, Layer>();
  const warnings: string[] = [];

  for (const layer of collectVisibleSubtree(scene, root)) {
    const mask = unprintableMask(layer);

    if (mask === undefined) continue;
    const flat = yield* Effect.promise(() => flattenMask(layer, mask, scale));

    if (flat !== undefined) updates.set(layer.id, flat);
    warnings.push(maskWarningText(layer.name, flat !== undefined));
  }

  return { ...replaceLayersInScene(scene, root, updates), warnings };
});

/**
 * Explain that a drop shadow turns its layer into an image.
 *
 * The browser paints a CSS filter as pixels when it prints, and PDF has no such effect of its own.
 */
export function dropShadowWarningText(layerName: string): string {
  return (
    "Drop shadow on “" +
    (layerName.trim() || "Layer") +
    "” exported as an image. Its text and shapes look the same but are not selectable or vector."
  );
}

/** Render one artboard or layer into a standalone printable HTML page sized to its CSS box. */
export const buildPrintablePage = Effect.fn("pdf.buildPrintablePage")(function* (
  scene: Scene,
  layer: Layer,
  quality: PdfQualityValue,
  resample: boolean = true,
) {
  const bounds = exportBounds(layer);
  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);

  const downsampled = resample
    ? yield* downsampleSceneRasters(scene, layer, width, quality)
    : { scene, root: layer };

  const flattened = yield* flattenBackdropFilters(downsampled.scene, downsampled.root, quality);

  const masked = yield* flattenMasks(flattened.scene, flattened.root, quality);
  const printed = printableGradients(masked.scene, masked.root);

  const { doc, missingFonts } = yield* standalone(printed.scene, printed.root, "html", {
    pixelRatio: shaderMinLivePixelRatio,
    embedLocalFonts: false,
  });

  const printStyle = doc.createElement("style");
  printStyle.textContent = printPageStyles(width, height, currentDesktopFonts());
  doc.head.append(printStyle);

  const page = {
    html: "<!doctype html>\n" + doc.documentElement.outerHTML,
    width,
    height,
  } satisfies typeof IpcPrintPdfPage.Type;

  const rasterized = collectVisibleSubtree(scene, layer)
    .filter((item) => dropShadows(item).length > 0)
    .map((item) => dropShadowWarningText(item.name));

  return {
    page,
    warnings: [...flattened.warnings, ...masked.warnings, ...rasterized],
    missingFonts,
  };
});

/** Print validated HTML pages to vector PDF through Electron IPC or the local dev server host. */
export const printVectorPdfPages = Effect.fn("pdf.printVectorPages")(function* (
  pages: readonly [typeof IpcPrintPdfPage.Type, ...(typeof IpcPrintPdfPage.Type)[]],
) {
  const preload = desktopPreload;

  if (preload !== undefined) {
    const encoded = yield* Effect.tryPromise({
      try: () => preload.printPdf({ pages }),
      catch: () => new VectorPdfFailure(),
    });

    const valid = encoded === null ? Option.none() : decodePdfEnvelope(encoded);

    if (Option.isNone(valid)) return yield* new VectorPdfFailure();

    return valid.value;
  }

  const available = yield* Effect.promise(() => isVectorPdfHostAvailable());

  if (!available) return yield* new PrintHostUnavailable();

  const response = yield* Effect.tryPromise({
    try: async () => {
      const reply = await fetch("/print-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pages }),
      });

      if (reply.status === 404 || reply.status === 501) return "unavailable" as const;

      if (!reply.ok) return "failed" as const;
      const body: unknown = await reply.json();
      const parsed = decodePrintResponse(body);

      if (Option.isNone(parsed)) return "failed" as const;
      const valid = decodePdfEnvelope(parsed.value.pdf);

      return Option.isSome(valid) ? valid.value : ("failed" as const);
    },
    catch: () => new VectorPdfFailure(),
  });

  if (response === "unavailable") return yield* new PrintHostUnavailable();

  if (response === "failed" || !Predicate.isString(response)) return yield* new VectorPdfFailure();

  return response;
});
