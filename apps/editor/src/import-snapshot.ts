import { decodeWebSnapshot, type LayerId, type Point } from "@draftroom/core";
import { drawSvg, usualDrawingTime, type DrawingBudget } from "@draftroom/page-snapshot";
import { Effect, Schema } from "effect";
import { loadGoogleFontCatalog } from "./google-fonts-catalog.ts";
import {
  SnapshotImportError,
  convertSnapshotDocument,
  type SnapshotConversion,
} from "./snapshot-convert.ts";
import { cleanSnapshot, measureSandbox } from "./snapshot-sandbox.ts";

/** Minimum supported capture viewport width in CSS pixels. */
export const minSnapshotViewportWidth = 240;

/** Maximum supported capture viewport width in CSS pixels. */
export const maxSnapshotViewportWidth = 4096;

/** Default desktop capture viewport width in CSS pixels. */
export const defaultSnapshotViewportWidth = 1440;

/** Validated viewport width used to size the offscreen snapshot capture sandbox. */
export const SnapshotViewportWidth = Schema.Int.check(
  Schema.isBetween({ minimum: minSnapshotViewportWidth, maximum: maxSnapshotViewportWidth }),
);

/** Named viewport preset shown in the web snapshot import dialog. */
type SnapshotViewportPreset = {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
};

/** Standard desktop, laptop, tablet, and mobile capture widths. */
export const snapshotViewportPresets: readonly SnapshotViewportPreset[] = [
  { id: "desktop", label: "Desktop", width: 1440, height: 900 },
  { id: "laptop", label: "Laptop", width: 1280, height: 800 },
  { id: "tablet", label: "Tablet", width: 768, height: 1024 },
  { id: "mobile", label: "Mobile", width: 390, height: 844 },
];

/** Options controlling where and at what viewport width a web snapshot is captured. */
export type SnapshotCaptureOptions = {
  readonly viewportWidth?: number;
  readonly origin: Point;
  readonly name?: string;
};

/** Without the list of fonts a page gets the bundled ones, which is better than no page. */
const knownFonts = loadGoogleFontCatalog.pipe(
  Effect.map((catalog): Pick<SnapshotConversion, "catalog"> => ({ catalog })),
  Effect.orElseSucceed((): Pick<SnapshotConversion, "catalog"> => ({})),
);

/** Draw the vector drawings of one import, which share one budget of time. */
function drawVectors(): NonNullable<SnapshotConversion["drawSvg"]> {
  const budget: DrawingBudget = { milliseconds: usualDrawingTime };

  return (markup, size) => Effect.promise(() => drawSvg(markup, size, budget));
}

/**
 * Render an untrusted HTML + CSS snapshot inside a script-blocked, CSP-hardened offscreen iframe
 * at the requested viewport width, then convert the computed DOM layout and styles into validated
 * native Draftroom layers.
 */
export const importWebSnapshot = Effect.fn("snapshot.import")(function* (
  source: string,
  options: SnapshotCaptureOptions,
  fresh: () => LayerId,
) {
  if (source.trim() === "")
    return yield* new SnapshotImportError({
      reason: "Paste HTML markup or choose an HTML snapshot file.",
    });

  const width = options.viewportWidth ?? defaultSnapshotViewportWidth;

  if (!Schema.is(SnapshotViewportWidth)(width))
    return yield* new SnapshotImportError({
      reason:
        "Viewport width must be a whole number from " +
        String(minSnapshotViewportWidth) +
        " to " +
        String(maxSnapshotViewportWidth) +
        ".",
    });

  const height = snapshotViewportPresets.find((preset) => preset.width === width)?.height ?? 900;
  const measured = yield* measureSandbox(source, { width, height });

  if (measured.body.children.length === 0)
    return yield* new SnapshotImportError({
      reason: "No visible HTML elements found in the snapshot.",
    });

  return yield* convertSnapshotDocument(
    measured,
    { ...options, ...(yield* knownFonts), drawSvg: drawVectors() },
    fresh,
  );
});

/**
 * Decode, clean and convert an untrusted clipboard snapshot of the browser extension into native
 * Draftroom layers ready for direct placement on the canvas.
 */
export const importClipboardSnapshot = Effect.fn("snapshot.importClipboard")(function* (
  text: string,
  fresh: () => LayerId,
) {
  const decoded = yield* decodeWebSnapshot(text);

  return yield* convertSnapshotDocument(
    cleanSnapshot(decoded),
    { origin: { x: 0, y: 0 }, ...(yield* knownFonts), drawSvg: drawVectors() },
    fresh,
  );
});
