import { useLayoutEffect, useRef } from "react";
import { Schema } from "effect";
import type { LayerId } from "@draftroom/core";
import { pdfQualityPresets, type PdfQualityValue } from "./pdf-vector.ts";
import { useLocalPreference } from "./preferences.ts";
import { sizeLabel } from "./export-size.ts";

const size = Schema.Union([
  Schema.Literals([1, 2, 3]),
  Schema.Struct({
    axis: Schema.Literals(["width", "height"]),
    pixels: Schema.Finite.check(Schema.isGreaterThan(0)),
  }),
]);

const video = Schema.Struct({
  format: Schema.Literal("mp4"),
  scale: size,
  duration: Schema.Finite.check(Schema.isGreaterThan(0)),
  fps: Schema.Literals([24, 30, 60]),
});

/** Settings of a layer's last download, which the export shortcut repeats. */
const settings = Schema.Union([
  Schema.Struct({ format: Schema.Literals(["png", "jpeg", "webp", "avif"]), scale: size }),
  Schema.Struct({
    format: Schema.Literal("pdf"),
    quality: Schema.Literals(["high", "medium", "low"] satisfies PdfQualityValue[]),
    combine: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    format: Schema.Literals(["tsx", "tailwind"]),
    liveShaders: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ format: Schema.Literals(["html", "css", "svg"]) }),
  video,
]);

export type SavedExport = typeof settings.Type;

export type SavedVideo = typeof video.Type;

const memoryPreference = {
  key: "draftroom.export-settings.v1",
  codec: Schema.fromJsonString(
    Schema.Array(Schema.Struct({ file: Schema.String, layer: Schema.String, settings })),
  ),
  defaultValue: [],
  readWarning: "Could not read export settings. Choose them again in Export.",
  saveWarning: "Could not save export settings. They apply to this tab only.",
};

/** Older entries are dropped, because deleted layers and files never clear theirs. */
const limit = 200;

/** Remember how each layer was last exported. The document itself never changes. */
export function useExportMemory(file: string) {
  const { value, change, warning } = useLocalPreference(memoryPreference);
  const latest = useRef(file);
  /** Every name the open document has had since it was opened, latest last. */
  const names = useRef<readonly string[]>([]);

  useLayoutEffect(() => {
    latest.current = file;

    // Another document was opened.
    if (names.current.at(-1) !== file) names.current = [];
  }, [file]);

  return {
    warning,
    find: (layer: LayerId): SavedExport | undefined =>
      value.find((entry) => entry.layer === layer && entry.file === file)?.settings,
    /** Save one set of settings for every exported layer. */
    save: (layers: readonly LayerId[], next: SavedExport) => {
      // A long export may finish after its document was saved under another name.
      const target = names.current.includes(file) ? latest.current : file;

      change((current) =>
        [
          ...layers.map((layer) => ({ file: target, layer, settings: next })),
          ...current.filter(
            (entry) => entry.file !== target || !layers.some((layer) => layer === entry.layer),
          ),
        ].slice(0, limit),
      );
    },
    /** Give another file the same settings, for example the file a document is saved to. */
    copy: (from: string, to: string) => {
      names.current = [...(names.current.length === 0 ? [from] : names.current), to];
      change((current) =>
        [
          ...current.flatMap((entry) => (entry.file === from ? [{ ...entry, file: to }] : [])),
          ...current.filter((entry) => entry.file !== to),
        ].slice(0, limit),
      );
    },
  };
}

/** Name saved settings the way the Export section does. */
export function savedExportLabel(saved: SavedExport): string {
  switch (saved.format) {
    case "png":
    case "jpeg":
    case "avif":
      return saved.format.toUpperCase() + " · " + sizeLabel(saved.scale);
    case "webp":
      return "WebP · " + sizeLabel(saved.scale);
    case "pdf":
      return (
        "PDF · " +
        pdfQualityPresets[saved.quality].label +
        (saved.combine === true ? " · Combined" : "")
      );
    case "tsx":
      return "React TSX";
    case "tailwind":
      return "Tailwind TSX";
    case "mp4":
      return "MP4 · " + String(saved.duration) + " s";
    case "html":
    case "css":
    case "svg":
      return saved.format.toUpperCase();
  }

  return saved satisfies never;
}
