import { Effect, Schema } from "effect";
import type { DesignFile, Layer, PageId } from "@draftroom/core";
import { isVisibleArtboard } from "./artboard.ts";
import { imageDimensions } from "./export-size.ts";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { encodePdf, PdfFailure } from "./pdf.ts";
import { buildPrintablePage, printVectorPdfPages, type PdfQualityValue } from "./pdf-vector.ts";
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

const emptyWarnings: readonly string[] = [];

function collectMissingFonts(groups: readonly (readonly string[])[]): readonly string[] {
  const unique = new Set<string>();

  for (const group of groups) {
    for (const family of group) unique.add(family);
  }

  return Array.from(unique);
}

export const combineArtboards = Effect.fn("mcp.combineArtboards")(function* (
  file: DesignFile,
  targets: readonly Target[],
  order: "canvas" | "request",
  scale: 1 | 2 | 3,
  quality: PdfQualityValue = "high",
) {
  const positions = new Map(file.pages.map(({ id }, index) => [id, index]));

  const boards = targets.map(({ node, scene, pageId }) => ({
    scene,
    node,
    pageId,
    position: positions.get(pageId) ?? 0,
    bounds: exportBounds(node, scene),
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

  const renderRaster = () =>
    Effect.forEach(boards, ({ scene, node, bounds }) =>
      screenshot(scene, node, scale).pipe(
        Effect.map(({ png, missingFonts }) => ({
          image: { width: bounds.width, height: bounds.height, png },
          missingFonts,
        })),
      ),
    ).pipe(
      Effect.flatMap((rendered) =>
        encodePdf(rendered.map((item) => item.image)).pipe(
          Effect.map((pdf) => ({
            pdf,
            mode: "raster" as const,
            warnings: emptyWarnings,
            missingFonts: collectMissingFonts(rendered.map((item) => item.missingFonts)),
          })),
        ),
      ),
    );

  const renderVector = () =>
    Effect.gen(function* () {
      const printable = yield* Effect.forEach(boards, ({ scene, node }) =>
        buildPrintablePage(scene, node, quality),
      );

      const pagesToPrint = printable.map((entry) => entry.page);
      const warnings = printable.flatMap((entry) => entry.warnings);
      const missingFonts = collectMissingFonts(printable.map((entry) => entry.missingFonts));
      const [first, ...rest] = pagesToPrint;

      if (first === undefined) return yield* new InvalidPdfExport({ reason: "NoArtboards" });
      const pdf = yield* printVectorPdfPages([first, ...rest]);

      return { pdf, mode: "vector" as const, warnings, missingFonts };
    });

  const { pdf, mode, warnings, missingFonts } = yield* renderVector().pipe(
    Effect.catchTag("PrintHostUnavailable", renderRaster),
    Effect.catchTags({
      HtmlFailure: () => Effect.fail(new PdfFailure()),
      VectorPdfFailure: () => Effect.fail(new PdfFailure()),
    }),
  );

  if (pdf.length > maxEncodedLength) return yield* new InvalidPdfExport({ reason: "PdfTooLarge" });

  const pages = boards.map(({ node, pageId, bounds }) => ({
    nodeId: node.id,
    name: node.name,
    pageId,
    width: bounds.width,
    height: bounds.height,
  }));

  return {
    data: {
      pages,
      order,
      scale,
      quality,
      mode,
      ...(warnings.length > 0 && { warnings: [...warnings] }),
      ...(missingFonts.length > 0 && { missingFonts }),
    },
    attachment: { mimeType: "application/pdf" as const, data: pdf },
  };
});
