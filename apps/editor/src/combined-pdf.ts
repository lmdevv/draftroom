import type { Layer, LayerId } from "@draftroom/core";
import { isVisibleArtboard } from "./artboard.ts";
import type { Scene } from "./geometry.ts";
import type { InvalidPdfExport } from "./mcp-pdf.ts";
import { pdfPageLimit } from "./mcp-protocol.ts";

/** Selected top-level roots in document order, keeping hidden roots so combined export can report them. */
export function selectedRootLayers(
  layers: readonly Layer[],
  selection: ReadonlySet<LayerId>,
): readonly Layer[] {
  const skipped = new Set<LayerId>();
  const roots: Layer[] = [];

  for (const layer of layers) {
    if (layer.parent !== null && skipped.has(layer.parent)) {
      skipped.add(layer.id);
      continue;
    }

    if (selection.has(layer.id)) {
      skipped.add(layer.id);
      roots.push(layer);
    }
  }

  return roots;
}

/** A top-level frame with no visible child layers. */
function isEmptyFrame(scene: Scene, frame: Layer): boolean {
  const children = scene.children.get(frame.id);

  return children === undefined || !children.some((child) => !child.hidden);
}

function formatNames(layers: readonly Layer[]): string {
  return layers.map((layer) => layer.name).join(", ");
}

export type CombinedPdfPlan =
  | {
      readonly ok: true;
      readonly artboards: readonly [Layer, ...Layer[]];
      readonly warnings: readonly string[];
    }
  | { readonly ok: false; readonly reason: string };

/** Validate selected layers for a combined multi-page PDF and report hidden, empty, or non-frame layers. */
export function planCombinedPdf(scene: Scene, selected: readonly Layer[]): CombinedPdfPlan {
  const hidden: Layer[] = [];
  const nonArtboards: Layer[] = [];
  const artboards: Layer[] = [];

  for (const layer of selected) {
    const measured = scene.byId.get(layer.id) ?? layer;

    if (measured.hidden) {
      hidden.push(measured);
    } else if (isVisibleArtboard(measured)) {
      artboards.push(measured);
    } else {
      nonArtboards.push(measured);
    }
  }

  const [first, ...rest] = artboards;

  if (first === undefined) {
    if (hidden.length > 0 && nonArtboards.length === 0) {
      return {
        ok: false,
        reason:
          "Cannot export combined PDF: selected " +
          (hidden.length === 1 ? "frame is" : "frames are") +
          " hidden (" +
          formatNames(hidden) +
          ").",
      };
    }

    if (nonArtboards.length > 0) {
      return {
        ok: false,
        reason: "Combined PDF requires top-level frames (" + formatNames(nonArtboards) + ").",
      };
    }

    return { ok: false, reason: "Select visible frames to export a combined PDF." };
  }

  if (artboards.length > pdfPageLimit) {
    return {
      ok: false,
      reason: "Too many frames for one PDF. Select at most " + String(pdfPageLimit) + " frames.",
    };
  }

  const empty = artboards.filter((frame) => isEmptyFrame(scene, frame));
  const warnings: string[] = [];

  if (hidden.length > 0) {
    warnings.push(
      "Skipped hidden " +
        (hidden.length === 1 ? "frame" : "frames") +
        ": " +
        formatNames(hidden) +
        ".",
    );
  }

  if (nonArtboards.length > 0) {
    warnings.push(
      "Skipped non-frame " +
        (nonArtboards.length === 1 ? "layer" : "layers") +
        ": " +
        formatNames(nonArtboards) +
        ".",
    );
  }

  if (empty.length > 0) {
    warnings.push(
      "Empty " + (empty.length === 1 ? "frame" : "frames") + ": " + formatNames(empty) + ".",
    );
  }

  return { ok: true, artboards: [first, ...rest], warnings };
}

/** User-facing status copy for combined PDF export failures. */
export function combinedPdfErrorMessage(reason: InvalidPdfExport["reason"]): string {
  switch (reason) {
    case "NoArtboards":
      return "Select visible frames to export a combined PDF.";
    case "DuplicateArtboard":
      return "Each frame can appear only once in a combined PDF.";
    case "NotArtboard":
      return "Combined PDF requires visible top-level frames.";
    case "PdfTooLarge":
      return "Combined PDF is too large. Select fewer frames or choose a lower PDF quality.";
  }

  return reason satisfies never;
}
