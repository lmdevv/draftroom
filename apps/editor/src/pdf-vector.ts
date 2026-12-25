import { Effect, Option, Predicate, Schema } from "effect";
import type { Fill, FillPaint, ImageFill, Layer, LayerId } from "@draftroom/core";
import { currentDesktopFonts, desktopPreload } from "./desktop-access.ts";
import type { DesktopFont, IpcPrintPdfPage, PdfQuality } from "./desktop-protocol.ts";
import { standalone } from "./export-html.ts";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { decodePdfEnvelope } from "./pdf.ts";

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
});

/** Render one artboard or layer into a standalone printable HTML page sized to its CSS box. */
export const buildPrintablePage = Effect.fn("pdf.buildPrintablePage")(function* (
  scene: Scene,
  layer: Layer,
  quality: PdfQualityValue,
) {
  const bounds = exportBounds(layer);
  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);

  const prepared = yield* downsampleSceneRasters(scene, layer, width, quality);
  const { doc } = yield* standalone(prepared.scene, prepared.root, "html");
  const printStyle = doc.createElement("style");
  printStyle.textContent = printPageStyles(width, height, currentDesktopFonts());
  doc.head.append(printStyle);

  return {
    html: "<!doctype html>\n" + doc.documentElement.outerHTML,
    width,
    height,
  } satisfies typeof IpcPrintPdfPage.Type;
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
