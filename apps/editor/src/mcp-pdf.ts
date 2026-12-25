import { Effect, Schema } from "effect";
import type { DesignFile, Layer, PageId } from "@draftroom/core";
import { isVisibleArtboard } from "./artboard-title.tsx";
import { imageDimensions } from "./export-size.ts";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { encodePdf } from "./pdf.ts";
import { screenshot } from "./raster.ts";

export class InvalidPdfExport extends Schema.TaggedError<
  InvalidPdfExport,
  { readonly brand: unique symbol }
>()("InvalidPdfExport", {
  reason: Schema.Literals(["NoArtboards", "DuplicateArtboard", "NotArtboard", "PdfTooLarge"]),
}) {}

type Target = { readonly node: Layer; readonly scene: Scene; readonly pageId: PageId };

// Bound retained RGBA artwork to 128 MiB and keep base64 plus metadata under the 100 MiB socket limit.
const pixelBudget = 32 * 1024 * 1024;

const maxEncodedLength = 90 * 1024 * 1024;

export const combineArtboards = Effect.fn("mcp.combineArtboards")(function* (
  file: DesignFile,
  targets: readonly Target[],
  order: "canvas" | "request",
  scale: 1 | 2 | 3,
) {
  const positions = new Map(file.pages.map(({ id }, index) => [id, index]));

  const boards = targets.map(({ node, scene, pageId }) => ({
    scene,
    node,
    pageId,
    position: positions.get(pageId) ?? 0,
    bounds: exportBounds(node),
  }));

  if (order === "canvas")
    boards.sort(
      (a, b) => a.position - b.position || a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x,
    );

  let pixels = 0;

  for (const { node, bounds } of boards) {
    if (!isVisibleArtboard(node)) return yield* new InvalidPdfExport({ reason: "NotArtboard" });
    const size = imageDimensions(bounds, scale);
    pixels += size.width * size.height;

    if (pixels > pixelBudget) return yield* new InvalidPdfExport({ reason: "PdfTooLarge" });
  }

  const rendered = yield* Effect.forEach(boards, ({ scene, node, bounds }) =>
    screenshot(scene, node, scale).pipe(
      Effect.map(({ png, missingFonts }) => ({
        image: { width: bounds.width, height: bounds.height, png },
        missingFonts,
      })),
    ),
  );

  const missingSet = new Set<string>();

  for (const item of rendered) {
    for (const family of item.missingFonts) missingSet.add(family);
  }

  const missingFonts = Array.from(missingSet);

  const pdf = yield* encodePdf(rendered.map((item) => item.image));

  if (pdf.length > maxEncodedLength) return yield* new InvalidPdfExport({ reason: "PdfTooLarge" });

  const pages = boards.map(({ node, pageId, bounds }) => ({
    nodeId: node.id,
    name: node.name,
    pageId,
    width: bounds.width,
    height: bounds.height,
  }));

  return {
    data: { pages, order, scale, ...(missingFonts.length > 0 && { missingFonts }) },
    attachment: { mimeType: "application/pdf" as const, data: pdf },
  };
});
