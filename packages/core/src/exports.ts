import { Predicate, Schema } from "effect";

/** Maximum number of saved export rows attached to a single layer. */
export const maxLayerExports = 32;

/** Supported raster export formats. */
export const rasterExportFormats = ["png", "jpeg", "webp", "avif"] as const;

/** Raster format identifier for a saved export row. */
export type RasterExportFormat = (typeof rasterExportFormats)[number];

/** Supported non-raster saved export formats. */
export const nonRasterExportFormats = ["pdf", "svg", "tsx", "tailwind", "html", "css"] as const;

/** All formats supported in a layer's saved export list. */
export const layerExportFormats = [...rasterExportFormats, ...nonRasterExportFormats] as const;

/** Format identifier for a saved export row. */
export type LayerExportFormat = (typeof layerExportFormats)[number];

/** Supported color spaces for raster export rows. */
export const exportColorSpaces = ["srgb", "display-p3"] as const;

/** Output color space for raster export rows. */
export type ExportColorSpace = (typeof exportColorSpaces)[number];

/** Supported PDF quality presets for PDF export rows. */
export const exportPdfQualities = ["high", "medium", "low"] as const;

/** PDF quality preset identifier. */
export type ExportPdfQuality = (typeof exportPdfQualities)[number];

const positiveScale = Schema.Finite.check(Schema.isGreaterThan(0));

const positivePixels = Schema.Int.check(Schema.isGreaterThan(0));

/** Output sizing rule for raster export rows: scale multiplier, target width, or target height. */
export const LayerExportSize = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("scale"), value: positiveScale }),
  Schema.Struct({ kind: Schema.Literal("width"), pixels: positivePixels }),
  Schema.Struct({ kind: Schema.Literal("height"), pixels: positivePixels }),
]);

/** Validated output sizing rule for a raster export row. */
export type LayerExportSize = typeof LayerExportSize.Type;

function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;

    if (code < 32 || code === 127) return true;
  }

  return false;
}

/** Optional file name suffix appended between the layer name and file extension. */
export const ExportSuffix = Schema.String.check(
  Schema.isMaxLength(120),
  Schema.makeFilter((value) => !hasControlChar(value)),
);

/** Validated file name suffix for a saved export row. */
export type ExportSuffix = typeof ExportSuffix.Type;

/** One saved export specification attached to a layer. */
export const LayerExport = Schema.Union([
  Schema.Struct({
    format: Schema.Literal("png"),
    size: LayerExportSize,
    suffix: Schema.optionalKey(ExportSuffix),
    colorSpace: Schema.optionalKey(Schema.Literals(exportColorSpaces)),
  }),
  Schema.Struct({
    format: Schema.Literals(["jpeg", "webp", "avif"]),
    size: LayerExportSize,
    suffix: Schema.optionalKey(ExportSuffix),
    colorSpace: Schema.optionalKey(Schema.Literal("srgb")),
  }),
  Schema.Struct({
    format: Schema.Literal("pdf"),
    quality: Schema.optionalKey(Schema.Literals(exportPdfQualities)),
    suffix: Schema.optionalKey(ExportSuffix),
  }),
  Schema.Struct({
    format: Schema.Literals(["tsx", "tailwind"]),
    liveShaders: Schema.optionalKey(Schema.Boolean),
    suffix: Schema.optionalKey(ExportSuffix),
  }),
  Schema.Struct({
    format: Schema.Literals(["svg", "html", "css"]),
    suffix: Schema.optionalKey(ExportSuffix),
  }),
]);

/** Validated saved export specification for a single row. */
export type LayerExport = typeof LayerExport.Type;

/** Raster saved export row carrying pixel sizing and color space settings. */
export type RasterLayerExport = Extract<LayerExport, { readonly size: LayerExportSize }>;

/** Validated ordered list of saved export rows for a layer. */
export const LayerExports = Schema.Array(LayerExport).check(Schema.isMaxLength(maxLayerExports));

/** Ordered list of saved export specifications attached to a layer. */
export type LayerExports = typeof LayerExports.Type;

/** Standard size presets offered in the export row size picker. */
export const exportSizePresets: readonly {
  readonly label: string;
  readonly size: LayerExportSize;
}[] = [
  { label: "0.5x", size: { kind: "scale", value: 0.5 } },
  { label: "1x", size: { kind: "scale", value: 1 } },
  { label: "2x", size: { kind: "scale", value: 2 } },
  { label: "3x", size: { kind: "scale", value: 3 } },
  { label: "4x", size: { kind: "scale", value: 4 } },
  { label: "720p", size: { kind: "height", pixels: 720 } },
  { label: "1080p", size: { kind: "height", pixels: 1080 } },
  { label: "1440p", size: { kind: "height", pixels: 1440 } },
  { label: "2160p", size: { kind: "height", pixels: 2160 } },
  { label: "512w", size: { kind: "width", pixels: 512 } },
  { label: "512h", size: { kind: "height", pixels: 512 } },
];

const standardHeightPresets = new Set([720, 1080, 1440, 2160]);

/** Narrow a saved export row to a raster format that carries `size` and `colorSpace`. */
export function isRasterExport(row: LayerExport): row is RasterLayerExport {
  return (
    row.format === "png" || row.format === "jpeg" || row.format === "webp" || row.format === "avif"
  );
}

/** Format a raster export size into its compact canonical display token (e.g. `2x`, `1080p`, `512w`). */
export function formatExportSize(size: LayerExportSize): string {
  switch (size.kind) {
    case "scale":
      return String(size.value) + "x";
    case "width":
      return String(size.pixels) + "w";
    case "height":
      return String(size.pixels) + (standardHeightPresets.has(size.pixels) ? "p" : "h");
  }

  return size satisfies never;
}

/**
 * Parse a typed export size string such as `0.5x`, `2`, `720p`, `1080p`, `512w`, or `512h`.
 * Returns `undefined` when the input is not a positive finite scale or positive integer pixel target.
 */
export function parseExportSizeInput(raw: string): LayerExportSize | undefined {
  const trimmed = raw.trim().toLowerCase();

  if (trimmed.length === 0) return undefined;

  const widthMatch = /^(\d+)\s*w$/.exec(trimmed);

  if (widthMatch?.[1] !== undefined) {
    const pixels = Number(widthMatch[1]);

    return Number.isSafeInteger(pixels) && pixels > 0 ? { kind: "width", pixels } : undefined;
  }

  const heightMatch = /^(\d+)\s*[hp]$/.exec(trimmed);

  if (heightMatch?.[1] !== undefined) {
    const pixels = Number(heightMatch[1]);

    return Number.isSafeInteger(pixels) && pixels > 0 ? { kind: "height", pixels } : undefined;
  }

  const scaleMatch = /^(\d+(?:\.\d+)?|\.\d+)\s*[x×]?$/.exec(trimmed);

  if (scaleMatch?.[1] !== undefined) {
    const value = Number(scaleMatch[1]);

    return Number.isFinite(value) && value > 0 ? { kind: "scale", value } : undefined;
  }

  return undefined;
}

/** Default auto-populated filename suffix for a raster export size (`@2x` for 2x, empty for 1x or pixel targets). */
export function defaultExportSuffix(size: LayerExportSize): string {
  if (size.kind === "scale" && size.value !== 1) return "@" + String(size.value) + "x";

  return "";
}

function applySuffixToRaster(row: RasterLayerExport, suffix: string): RasterLayerExport {
  if (suffix.length > 0) return { ...row, suffix };

  switch (row.format) {
    case "png":
      return row.colorSpace === undefined
        ? { format: "png", size: row.size }
        : { format: "png", size: row.size, colorSpace: row.colorSpace };
    case "jpeg":
    case "webp":
    case "avif":
      return row.colorSpace === undefined
        ? { format: row.format, size: row.size }
        : { format: row.format, size: row.size, colorSpace: row.colorSpace };
  }

  return row satisfies never;
}

function applySuffixToRow(row: LayerExport, suffix: string): LayerExport {
  if (isRasterExport(row)) return applySuffixToRaster(row, suffix);

  if (suffix.length > 0) return { ...row, suffix };

  switch (row.format) {
    case "pdf":
      return row.quality === undefined
        ? { format: "pdf" }
        : { format: "pdf", quality: row.quality };
    case "tsx":
    case "tailwind":
      return row.liveShaders === undefined
        ? { format: row.format }
        : { format: row.format, liveShaders: row.liveShaders };
    case "svg":
    case "html":
    case "css":
      return { format: row.format };
  }

  return row satisfies never;
}

/**
 * Choose the next saved export row inserted at the top when pressing `+`.
 *
 * Frames and layers >= 256 px on either side start at 1x (`1x -> 2x -> 3x -> 3x`).
 * Small non-Frame layers (< 256 px in both dimensions) start at 2x (`2x -> 3x -> 3x`).
 */
export function nextLayerExport(
  layer: { readonly kind: string; readonly width: number; readonly height: number },
  existing: readonly LayerExport[],
): LayerExport {
  const top = existing[0];
  let scale: number;

  if (top === undefined) {
    scale = layer.kind !== "Frame" && layer.width < 256 && layer.height < 256 ? 2 : 1;
  } else if (isRasterExport(top) && top.size.kind === "scale") {
    scale = top.size.value < 2 ? 2 : 3;
  } else {
    scale = 3;
  }

  const size: LayerExportSize = { kind: "scale", value: scale };
  const suffix = defaultExportSuffix(size);

  return suffix.length > 0
    ? { format: "png", size, suffix, colorSpace: "srgb" }
    : { format: "png", size, colorSpace: "srgb" };
}

/** Update a raster row's size while keeping a custom suffix intact and refreshing an auto-generated suffix. */
export function updateExportRowSize(
  row: RasterLayerExport,
  nextSize: LayerExportSize,
): RasterLayerExport {
  const currentSuffix = row.suffix ?? "";
  const wasAuto = currentSuffix === defaultExportSuffix(row.size);
  const nextSuffix = wasAuto ? defaultExportSuffix(nextSize) : currentSuffix;

  return applySuffixToRaster({ ...row, size: nextSize }, nextSuffix);
}

/** Switch a row's export format while preserving compatible options and any user-authored suffix. */
export function updateExportRowFormat(
  row: LayerExport,
  nextFormat: LayerExportFormat,
): LayerExport {
  if (row.format === nextFormat) return row;

  const currentSuffix = row.suffix ?? "";
  const previousDefault = isRasterExport(row) ? defaultExportSuffix(row.size) : "";

  const suffix =
    !isRasterExport(row) || currentSuffix !== previousDefault ? currentSuffix : undefined;

  if (
    nextFormat === "png" ||
    nextFormat === "jpeg" ||
    nextFormat === "webp" ||
    nextFormat === "avif"
  ) {
    const size: LayerExportSize = isRasterExport(row) ? row.size : { kind: "scale", value: 1 };
    const nextSuffix = suffix ?? defaultExportSuffix(size);

    if (nextFormat === "png") {
      const colorSpace = isRasterExport(row) ? (row.colorSpace ?? "srgb") : "srgb";

      return applySuffixToRaster({ format: "png", size, colorSpace }, nextSuffix);
    }

    return applySuffixToRaster({ format: nextFormat, size, colorSpace: "srgb" }, nextSuffix);
  }

  const nonRasterSuffix = suffix ?? "";

  if (nextFormat === "pdf") {
    return applySuffixToRow({ format: "pdf", quality: "high" }, nonRasterSuffix);
  }

  if (nextFormat === "tsx" || nextFormat === "tailwind") {
    const liveShaders =
      row.format === "tsx" || row.format === "tailwind" ? row.liveShaders : undefined;

    return applySuffixToRow(
      liveShaders === undefined ? { format: nextFormat } : { format: nextFormat, liveShaders },
      nonRasterSuffix,
    );
  }

  return applySuffixToRow({ format: nextFormat }, nonRasterSuffix);
}

/** Update a saved export row's suffix, omitting the key when empty. */
export function updateExportRowSuffix(row: LayerExport, suffix: string): LayerExport {
  return applySuffixToRow(row, suffix);
}

/** File extension written for a given export format. */
export function exportFileExtension(format: LayerExportFormat): string {
  if (format === "jpeg") return "jpg";

  if (format === "tailwind") return "tsx";

  return format;
}

/**
 * Sanitize a file name component (layer name or suffix) so exported file names never contain
 * control characters or path separators while keeping ordinary spaces and characters intact.
 */
export function sanitizeExportSegment(value: string): string {
  let out = "";

  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;

    if (code < 32 || code === 127) continue;

    if (char === "/" || char === "\\") {
      out += "-";
      continue;
    }

    out += char;
  }

  return out;
}

/** Most file systems refuse names over 255 bytes. This leaves room to number equal names. */
const longestStem = 240;

const longestSuffix = 120;

function fitBytes(value: string, limit: number): string {
  const encoder = new TextEncoder();
  let used = 0;
  let out = "";

  for (const char of value) {
    used += encoder.encode(char).length;

    if (used > limit) break;
    out += char;
  }

  return out;
}

function exportFileParts(layerName: string, suffix: string | undefined, format: LayerExportFormat) {
  const cleanSuffix = fitBytes(sanitizeExportSegment(suffix ?? ""), longestSuffix);
  const room = longestStem - new TextEncoder().encode(cleanSuffix).length;
  const cleanName = fitBytes(sanitizeExportSegment(layerName).trim(), room);

  const combined =
    (cleanName.length === 0 || /^\.+$/.test(cleanName) ? "layer" : cleanName) + cleanSuffix;

  const stem = /^\.+$/.test(combined.trim()) ? "layer" : combined;

  return { stem, extension: exportFileExtension(format) };
}

/** Build a sanitized `<layer name><suffix>.<ext>` file name for one export job. */
export function exportFileName(
  layerName: string,
  suffix: string | undefined,
  format: LayerExportFormat,
): string {
  const { stem, extension } = exportFileParts(layerName, suffix, format);

  return stem + "." + extension;
}

/**
 * Assign distinct, sanitized file names for a batch of export entries.
 * Colliding names (compared case-insensitively) receive `-2`, `-3`, ... before the extension.
 */
export function assignExportFileNames(
  entries: readonly {
    readonly layerName: string;
    readonly suffix?: string | undefined;
    readonly format: LayerExportFormat;
  }[],
): readonly string[] {
  const used = new Set<string>();
  const names: string[] = [];

  for (const entry of entries) {
    const { stem, extension } = exportFileParts(entry.layerName, entry.suffix, entry.format);
    let candidate = stem + "." + extension;
    let index = 2;

    while (used.has(candidate.toLowerCase())) {
      candidate = stem + "-" + String(index) + "." + extension;
      index += 1;
    }

    used.add(candidate.toLowerCase());
    names.push(candidate);
  }

  return names;
}

/** Convert a schema `LayerExportSize` to a raster scale number or target pixel axis. */
export function toRasterSize(
  size: LayerExportSize,
): number | { readonly axis: "width" | "height"; readonly pixels: number } {
  if (size.kind === "scale") return size.value;

  return { axis: size.kind, pixels: size.pixels };
}

/** Type guard for positive finite numbers used when validating export scales. */
export function isPositiveExportScale(value: unknown): value is number {
  return Predicate.isNumber(value) && Number.isFinite(value) && value > 0;
}
