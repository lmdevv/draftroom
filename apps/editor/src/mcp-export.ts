import { Effect, Schema } from "effect";
import { Base64 } from "effect/encoding";
import type { ExportFormat, ExportMimeType, Layer, PageId, ReplyAttachment } from "@draftroom/core";
import { exportLayer } from "./export-layer.ts";
import { exportVideo } from "./export-video.ts";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { imageDimensions } from "./export-size.ts";
import type { ReadCall } from "./mcp-protocol.ts";

/** Total raw byte budget across all exported assets in one MCP `export` call (24 MiB). */
const maxMcpExportBytes = 24 * 1024 * 1024;

/** Formats currently produced by Draftroom's inspector export pipeline. */
const supportedExportFormats = ["png", "jpg", "jpeg", "webp", "avif", "svg", "pdf", "mp4"] as const;

/** Typed error for unsupported export formats, size limit overflows, or encoding failures. */
class McpExportError extends Schema.TaggedError<
  McpExportError,
  { readonly brand: unique symbol }
>()("McpExportError", {
  code: Schema.Literals(["UnsupportedFormat", "ExportTooLarge", "ExportFailed"]),
  message: Schema.String,
  format: Schema.optionalKey(Schema.String),
  maxBytes: Schema.optionalKey(Schema.Int),
  actualBytes: Schema.optionalKey(Schema.Int),
}) {}

type ExportTarget = {
  readonly node: Layer;
  readonly scene: Scene;
  readonly pageId: PageId;
};

type ExportArgs = Extract<ReadCall, { readonly name: "export" }>["arguments"];

function mimeForFormat(format: Exclude<ExportFormat, "webm">): ExportMimeType {
  switch (format) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "avif":
      return "image/avif";
    case "svg":
      return "image/svg+xml";
    case "pdf":
      return "application/pdf";
    case "mp4":
      return "video/mp4";
  }

  return format satisfies never;
}

const blobToBase64 = Effect.fn("mcp.export.blobToBase64")(function* (blob: Blob) {
  const buffer = yield* Effect.tryPromise({
    try: () => blob.arrayBuffer(),
    catch: () =>
      new McpExportError({
        code: "ExportFailed",
        message: "Could not read exported binary data.",
      }),
  });

  return Base64.encode(new Uint8Array(buffer));
});

function layerExportOptions(
  format: Exclude<ExportFormat, "webm" | "mp4">,
  scale: 1 | 2 | 3,
  args: ExportArgs,
) {
  switch (format) {
    case "svg":
      return { format: "svg" } as const;
    case "pdf":
      return {
        format: "pdf",
        quality: args.pdfQuality ?? "high",
        resample: args.pdfResampling ?? true,
      } as const;
    case "jpg":
    case "jpeg":
      return { format: "jpeg", scale } as const;
    case "png":
    case "webp":
    case "avif":
      return { format, scale } as const;
  }

  return format satisfies never;
}

/** Enforce the total raw byte budget across all exported assets in one MCP `export` call. */
export function checkExportSize(
  format: ExportFormat,
  totalBytes: number,
  maxBytes: number = maxMcpExportBytes,
): Effect.Effect<void, McpExportError> {
  if (totalBytes <= maxBytes) return Effect.void;

  return Effect.fail(
    new McpExportError({
      code: "ExportTooLarge",
      format,
      maxBytes,
      actualBytes: totalBytes,
      message:
        "Exported data (" +
        String(totalBytes) +
        " bytes) exceeds the " +
        String(maxBytes) +
        "-byte MCP transfer limit. Reduce scale, duration, or number of nodes.",
    }),
  );
}

/**
 * Export one or more measured nodes using Draftroom's inspector export and video pipelines.
 * Never writes to disk; bounds total output size and returns clear typed errors on limits or unsupported formats.
 */
export const exportNodesForMcp = Effect.fn("mcp.exportNodes")(function* (
  targets: readonly ExportTarget[],
  args: ExportArgs,
  maxBytes: number = maxMcpExportBytes,
) {
  if (args.format === "webm") {
    return yield* new McpExportError({
      code: "UnsupportedFormat",
      format: "webm",
      message:
        "Draftroom does not support WebM video export yet. Supported formats: " +
        supportedExportFormats.join(", ") +
        ".",
    });
  }

  const format = args.format;
  const scale = args.scale ?? 1;
  const mimeType = mimeForFormat(format);
  const exports: Schema.JsonObject[] = [];
  const attachments: ReplyAttachment[] = [];
  let totalBytes = 0;

  for (const { node, scene, pageId } of targets) {
    const bounds = exportBounds(node);

    if (format === "mp4") {
      const duration = args.durationSeconds ?? 3;
      const fps = args.fps ?? 30;
      const video = yield* exportVideo(scene, node, { scale, duration, fps });

      totalBytes += video.blob.size;
      yield* checkExportSize(format, totalBytes, maxBytes);

      const encoded = yield* blobToBase64(video.blob);

      attachments.push({ mimeType, data: encoded, name: video.name });
      exports.push({
        nodeId: node.id,
        pageId,
        name: video.name,
        format,
        mimeType,
        byteLength: video.blob.size,
        width: video.width,
        height: video.height,
        durationSeconds: video.duration,
        fps: video.fps,
        frameCount: video.frameCount,
        codec: video.codec,
        ...(video.missingFonts.length > 0 && { missingFonts: [...video.missingFonts] }),
      });
      continue;
    }

    const request = layerExportOptions(format, scale, args);
    const exported = yield* exportLayer(scene, node, request);
    totalBytes += exported.blob.size;
    yield* checkExportSize(format, totalBytes, maxBytes);

    const encoded = yield* blobToBase64(exported.blob);

    const dims =
      format === "svg" || format === "pdf"
        ? { width: Math.max(1, bounds.width), height: Math.max(1, bounds.height) }
        : imageDimensions(bounds, scale);

    const warnings = "warnings" in exported ? exported.warnings : undefined;

    attachments.push({ mimeType, data: encoded, name: exported.name });
    exports.push({
      nodeId: node.id,
      pageId,
      name: exported.name,
      format,
      mimeType,
      byteLength: exported.blob.size,
      width: dims.width,
      height: dims.height,
      ...(format !== "svg" && format !== "pdf" && { scale }),
      ...(format === "pdf" && {
        pdfQuality: args.pdfQuality ?? "high",
        pdfResampling: args.pdfResampling ?? true,
      }),
      ...(warnings !== undefined && warnings.length > 0 && { warnings: [...warnings] }),
      ...(exported.missingFonts.length > 0 && { missingFonts: [...exported.missingFonts] }),
    });
  }

  const [first, ...rest] = attachments;

  const data: Schema.JsonObject = {
    format,
    mimeType,
    totalBytes,
    exports,
  };

  if (first === undefined) return { data };

  if (rest.length === 0) return { data, attachment: first };

  return { data, attachments: [first, ...rest] as const };
});
