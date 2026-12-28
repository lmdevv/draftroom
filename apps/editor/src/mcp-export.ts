import { Effect, Predicate, Schema } from "effect";
import { Base64 } from "effect/encoding";
import {
  assignExportFileNames,
  type ExportFormat,
  type ExportMimeType,
  type Layer,
  type LayerExportFormat,
  type PageId,
  type ReplyAttachment,
} from "@draftroom/core";
import { exportLayer, exportOptionsFromRow, type ExportOptions } from "./export-layer.ts";
import { exportVideo } from "./export-video.ts";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { imageDimensions } from "./export-size.ts";
import type { ReadCall } from "./mcp-protocol.ts";

/** Total raw byte budget across all exported assets in one MCP `export` call (24 MiB). */
const maxMcpExportBytes = 24 * 1024 * 1024;

/** Formats currently produced by Draftroom's inspector export pipeline. */
const supportedExportFormats = ["png", "jpg", "jpeg", "webp", "avif", "svg", "pdf", "mp4"] as const;

/** Typed error for unsupported formats, missing saved rows, size limits, or encoding failures. */
class McpExportError extends Schema.TaggedError<
  McpExportError,
  { readonly brand: unique symbol }
>()("McpExportError", {
  code: Schema.Literals(["UnsupportedFormat", "ExportTooLarge", "ExportFailed", "NoSavedExports"]),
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

/** One file to produce, in the order of the reply. */
type ExportJob = {
  readonly target: ExportTarget;
  readonly options: ExportOptions;
  readonly fileName?: string;
};

function mimeForFormat(format: ExportOptions["format"]): ExportMimeType {
  switch (format) {
    case "png":
    case "jpeg":
    case "webp":
    case "avif":
      return `image/${format}`;
    case "svg":
      return "image/svg+xml";
    case "pdf":
      return "application/pdf";
    case "html":
    case "css":
      return `text/${format}`;
    case "tsx":
    case "tailwind":
      return "text/plain";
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
  args: ExportArgs,
): ExportOptions {
  switch (format) {
    case "svg":
      return { format: "svg" };
    case "pdf":
      return {
        format: "pdf",
        quality: args.pdfQuality ?? "high",
        resample: args.pdfResampling ?? true,
      };
    case "jpg":
    case "jpeg":
      return { format: "jpeg", scale: args.scale ?? 1 };
    case "png":
    case "webp":
    case "avif":
      return { format, scale: args.scale ?? 1 };
  }

  return format satisfies never;
}

/** The part of a file's description that depends on its format. */
function describeOptions(node: Layer, scene: Scene, options: ExportOptions) {
  const bounds = exportBounds(node, scene);
  const size = { width: Math.max(1, bounds.width), height: Math.max(1, bounds.height) };

  switch (options.format) {
    case "png":
    case "jpeg":
    case "webp":
    case "avif":
      return {
        ...imageDimensions(bounds, options.scale),
        ...(Predicate.isNumber(options.scale) && { scale: options.scale }),
      };
    case "pdf":
      return { ...size, pdfQuality: options.quality, pdfResampling: options.resample ?? true };
    case "svg":
      return size;
    case "html":
    case "css":
    case "tsx":
    case "tailwind":
      return {};
  }

  return options satisfies never;
}

/** Turn the rows saved on each node into files, named as the inspector names its downloads. */
const savedJobs = Effect.fn("mcp.export.savedJobs")(function* (targets: readonly ExportTarget[]) {
  const without = targets.filter(({ node }) => (node.exports ?? []).length === 0);

  if (targets.length === 0 || without.length > 0)
    return yield* new McpExportError({
      code: "NoSavedExports",
      message:
        (targets.length === 0
          ? "No visible layer in this file has saved exports."
          : "These nodes have no saved exports: " +
            without.map(({ node }) => node.id).join(", ") +
            ".") + " Save rows with set_exports, or pass a format.",
    });

  const rows = targets.flatMap((target) =>
    (target.node.exports ?? []).map((row) => ({ target, row })),
  );

  const names = assignExportFileNames(
    rows.map(({ target, row }) => ({
      layerName: target.node.name,
      suffix: row.suffix,
      format: row.format,
    })),
  );

  return rows.map(({ target, row }, index): ExportJob => {
    const options = exportOptionsFromRow(row);
    const fileName = names[index];

    return fileName === undefined ? { target, options } : { target, options, fileName };
  });
});

/** Enforce the total raw byte budget across all exported assets in one MCP `export` call. */
export function checkExportSize(
  format: LayerExportFormat | ExportFormat,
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

  const exports: Schema.JsonObject[] = [];
  const attachments: ReplyAttachment[] = [];
  let totalBytes = 0;

  const attach = Effect.fn("mcp.export.attach")(function* (
    { node, pageId }: ExportTarget,
    file: { readonly name: string; readonly blob: Blob; readonly missingFonts: readonly string[] },
    format: LayerExportFormat | ExportFormat,
    mimeType: ExportMimeType,
    details: Readonly<Record<string, Schema.Json>>,
  ) {
    totalBytes += file.blob.size;
    yield* checkExportSize(format, totalBytes, maxBytes);

    attachments.push({ mimeType, data: yield* blobToBase64(file.blob), name: file.name });
    exports.push({
      nodeId: node.id,
      pageId,
      name: file.name,
      format,
      mimeType,
      byteLength: file.blob.size,
      ...details,
      ...(file.missingFonts.length > 0 && { missingFonts: [...file.missingFonts] }),
    });
  });

  const { format } = args;

  if (format === "mp4") {
    for (const target of targets) {
      const video = yield* exportVideo(target.scene, target.node, {
        scale: args.scale ?? 1,
        duration: args.durationSeconds ?? 3,
        fps: args.fps ?? 30,
      });

      yield* attach(target, video, format, "video/mp4", {
        width: video.width,
        height: video.height,
        durationSeconds: video.duration,
        fps: video.fps,
        frameCount: video.frameCount,
        codec: video.codec,
      });
    }
  } else {
    const jobs =
      format === undefined
        ? yield* savedJobs(targets)
        : targets.map((target): ExportJob => ({
            target,
            options: layerExportOptions(format, args),
          }));

    for (const { target, options, fileName } of jobs) {
      const exported = yield* exportLayer(target.scene, target.node, options, fileName);
      const warnings = "warnings" in exported ? exported.warnings : [];

      yield* attach(target, exported, format ?? options.format, mimeForFormat(options.format), {
        ...describeOptions(target.node, target.scene, options),
        ...(warnings.length > 0 && { warnings: [...warnings] }),
      });
    }
  }

  const [first, ...rest] = attachments;

  const data: Schema.JsonObject = {
    ...(format === undefined
      ? { savedExports: true }
      : { format, mimeType: exports[0]?.mimeType ?? null }),
    totalBytes,
    exports,
  };

  if (first === undefined) return { data };

  if (rest.length === 0) return { data, attachment: first };

  return { data, attachments: [first, ...rest] as const };
});
