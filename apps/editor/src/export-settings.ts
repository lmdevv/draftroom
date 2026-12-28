import type { Layer, LayerId } from "@draftroom/core";
import { useState } from "react";
import type { ExportSize } from "./export-size.ts";
import type { ExportOptions } from "./export-layer.ts";
import type { PdfQualityValue } from "./pdf-vector.ts";
import { shared } from "./inspector-selection.ts";

type Settings = {
  readonly format: ExportOptions["format"] | "mp4";
  readonly scale: ExportSize;
  readonly pdfQuality: PdfQualityValue;
  readonly pdfCombine: boolean;
  readonly liveShaders: boolean;
};

const defaults: Settings = {
  format: "png",
  scale: 2,
  pdfQuality: "high",
  pdfCombine: true,
  liveShaders: false,
};

type ExportPreferences = {
  readonly settings: Settings;
  readonly mixed: boolean;
  readonly setSettings: (patch: Partial<Settings>) => void;
};

/** Output preferences stay local to this open file, outside document edits and undo. */
export function useExportSettings(file: symbol, layers: readonly Layer[]): ExportPreferences {
  const [saved, setSaved] = useState({ file, values: new Map<LayerId, Settings>() });

  const read = (layer: Layer) =>
    saved.file === file ? (saved.values.get(layer.id) ?? defaults) : defaults;

  const first = layers[0];
  const settings = first ? read(first) : defaults;

  return {
    settings,
    mixed: layers.length > 1 && shared(layers, read) === undefined,
    setSettings: (patch) => {
      const values = new Map(saved.file === file ? saved.values : undefined);

      for (const layer of layers) values.set(layer.id, { ...settings, ...patch });
      setSaved({ file, values });
    },
  };
}
