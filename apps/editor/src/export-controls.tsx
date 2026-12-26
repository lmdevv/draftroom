import { ReplaceMixed } from "./mixed-controls.tsx";
import { shared } from "./inspector-selection.ts";
import type { useExportSettings } from "./export-settings.ts";
import { Predicate } from "effect";
import "./export-controls.css";
import { useEffect, useState, type RefObject } from "react";
import { Download } from "lucide-react";
import type { Layer } from "@draftroom/core";
import { imageDimensions, sizeLabel, type ExportSize } from "./export-size.ts";
import { useRenderedSize } from "./resize-controls.tsx";
import { exportBounds } from "./hierarchy.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import type { ExportOptions, ExportRequest } from "./export-layer.ts";
import { VideoExportControls, type VideoExportHandler } from "./video-export-controls.tsx";
import { isVectorPdfHostAvailable, pdfQualityPresets, type PdfQualityValue } from "./pdf-vector.ts";

type Format = ExportOptions["format"] | "mp4";

const formats: readonly Choice<Format>[] = [
  { value: "svg", label: "SVG" },
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPEG" },
  { value: "webp", label: "WebP" },
  { value: "avif", label: "AVIF" },
  { value: "mp4", label: "MP4 Video" },
  { value: "pdf", label: "PDF" },
  { value: "tsx", label: "React TSX" },
  { value: "tailwind", label: "Tailwind TSX" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
];

const pdfQualities: readonly Choice<PdfQualityValue>[] = [
  { value: "high", label: pdfQualityPresets.high.label },
  { value: "medium", label: pdfQualityPresets.medium.label },
  { value: "low", label: pdfQualityPresets.low.label },
];

export const codeChoices = [
  { format: "react", name: "React", key: "R" },
  { format: "tailwind", name: "Tailwind", key: "T" },
] as const;

/** ARIA key shortcuts for copying the selected layer as a PNG. */
export const pngKeyShortcuts = "Control+Shift+C Meta+Shift+C";

/** Accessible tooltip for PNG clipboard buttons at the active export scale. */
export function pngCopyTitle(scale: ExportSize): string {
  return "Copy PNG at " + sizeLabel(scale) + " (Ctrl or Command + Shift + C)";
}

/** Match physical copy shortcuts for PNG and code formats regardless of modifier-shifted characters. */
export function copyShortcut(event: KeyboardEvent): "png" | "tailwind" | "react" | undefined {
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey)
    return event.code === "KeyC" ? "png" : undefined;

  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;

  return codeChoices.find(({ key }) => event.code === "Key" + key)?.format;
}

const exportFactors = { "1": 1, "2": 2, "3": 3 } as const;

type Scale = keyof typeof exportFactors | "custom";

const scales: readonly Choice<Scale>[] = [
  { value: "1", label: "1×" },
  { value: "2", label: "2×" },
  { value: "3", label: "3×" },
  { value: "custom", label: "Custom" },
];

export type ExportControlsProps = ReturnType<typeof useExportSettings> & {
  readonly onExport: (request: ExportRequest) => Promise<void>;
  readonly onExportVideo: VideoExportHandler;
};

type Selection = {
  readonly layers: readonly Layer[];
  readonly layer: Layer;
  readonly stage: RefObject<HTMLElement | null>;
};

function ImageSize({
  layers,
  layer,
  stage,
  scale,
  setScale,
}: Selection & { scale: ExportSize; setScale: (scale: ExportSize) => void }) {
  const { width, height } = useRenderedSize(layer, stage);
  const bounds = exportBounds({ ...layer, x: 0, y: 0, width, height });
  const dimensions = imageDimensions(bounds, scale);

  const displayed = (axis: "width" | "height") =>
    layers.length === 1
      ? dimensions[axis]
      : shared(layers, (item) => imageDimensions(exportBounds(item), scale)[axis]);

  const preset: Scale = Predicate.isNumber(scale) ? `${scale}` : "custom";

  return (
    <>
      <SelectField
        label="Export scale"
        value={preset}
        options={scales}
        onChange={(key) =>
          setScale(
            key === "custom"
              ? { axis: "width", pixels: Math.max(1, dimensions.width) }
              : exportFactors[key],
          )
        }
      />
      <div className="fields">
        <NumberField
          label="Export width"
          caption="W"
          value={displayed("width")}
          min={1}
          integer
          onCommit={(pixels) => setScale({ axis: "width", pixels })}
        />
        <NumberField
          label="Export height"
          caption="H"
          value={displayed("height")}
          min={1}
          integer
          onCommit={(pixels) => setScale({ axis: "height", pixels })}
        />
      </div>
    </>
  );
}

/** Downloads and clipboard copies use the same scale outside document history. */
export function ExportControls({
  layer,
  layers,
  stage,
  settings,
  mixed,
  setSettings,
  onExport,
  onExportVideo,
}: ExportControlsProps & Selection) {
  const { format, scale, pdfQuality, liveShaders } = settings;
  const multiple = layers.length > 1;
  const [vectorPdfAvailable, setVectorPdfAvailable] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const video = format === "mp4";

  useEffect(() => {
    if (format !== "pdf") return undefined;
    let cancelled = false;

    async function probe() {
      const available = await isVectorPdfHostAvailable();

      if (!cancelled) setVectorPdfAvailable(available);
    }

    void probe();

    return () => {
      cancelled = true;
    };
  }, [format]);

  if (mixed)
    return (
      <section>
        <h2>Export</h2>
        <ReplaceMixed
          name="export settings"
          source={layer.name}
          replace={() => setSettings(settings)}
        />
      </section>
    );
  const fileType = format === "tailwind" ? "tsx" : format;
  const image = format === "png" || format === "jpeg" || format === "webp" || format === "avif";
  const reactFormat = format === "tsx" || format === "tailwind";

  const download: ExportOptions | undefined = video
    ? undefined
    : image
      ? { format, scale }
      : format === "pdf"
        ? { format, quality: pdfQuality }
        : reactFormat
          ? { format, liveShaders }
          : { format };

  async function send(request: ExportRequest) {
    if (pending) return;
    setPending(true);

    try {
      await onExport(request);
    } finally {
      setPending(false);
    }
  }

  return (
    <section>
      <h2>Export</h2>
      <div className="export-controls">
        <SelectField
          label="Export format"
          value={format}
          options={formats}
          onChange={(next) => setSettings({ format: next })}
        />
        {image || video ? (
          <ImageSize
            layers={layers}
            layer={layer}
            stage={stage}
            scale={scale}
            setScale={(next) => setSettings({ scale: next })}
          />
        ) : null}
        {video ? (
          <VideoExportControls
            layer={layer}
            stage={stage}
            scale={scale}
            onExportVideo={onExportVideo}
          />
        ) : null}
        {format === "pdf" ? (
          <>
            <SelectField
              label="PDF quality"
              value={pdfQuality}
              options={pdfQualities}
              onChange={(next) => setSettings({ pdfQuality: next })}
            />
            {vectorPdfAvailable === false ? (
              <output className="export-fallback-note">
                Raster PDF (browser fallback): vector PDF printing requires the desktop app or local
                host.
              </output>
            ) : null}
          </>
        ) : null}
        {reactFormat ? (
          <label className="canvas-option">
            <input
              type="checkbox"
              aria-label="Live React shaders"
              checked={liveShaders}
              onChange={(event) => setSettings({ liveShaders: event.currentTarget.checked })}
            />
            Live React shaders
          </label>
        ) : null}
        {download !== undefined ? (
          <button
            type="button"
            className="export-action"
            disabled={pending}
            aria-busy={pending}
            onClick={() => {
              void send({ destination: "download", ...download });
            }}
          >
            <Download aria-hidden="true" />
            {multiple
              ? "Export " + String(layers.length) + " elements"
              : "Download " + (fileType === "webp" ? "WebP" : fileType.toUpperCase())}
          </button>
        ) : null}
        {multiple ? null : (
          <fieldset className="copy-actions">
            <legend>Copy as</legend>
            {codeChoices.map(({ format: target, name, key }) => (
              <button
                key={target}
                type="button"
                title={"Copy " + name + " (Alt+" + key + ")"}
                aria-label={"Copy " + name}
                aria-keyshortcuts={"Alt+" + key}
                disabled={pending}
                onClick={() => {
                  void send({ destination: "clipboard", format: target, liveShaders });
                }}
              >
                {name}
              </button>
            ))}
            <button
              type="button"
              aria-label="Copy PNG"
              aria-keyshortcuts={pngKeyShortcuts}
              disabled={pending}
              title={pngCopyTitle(scale)}
              onClick={() => {
                void send({ destination: "clipboard", format: "png", scale });
              }}
            >
              PNG
            </button>
            <button
              type="button"
              aria-label="Copy clone tag"
              disabled={pending}
              title="Copy an HTML reference to this layer for use in this file"
              onClick={() => {
                void send({ destination: "clipboard", format: "clone" });
              }}
            >
              Clone tag
            </button>
          </fieldset>
        )}
      </div>
    </section>
  );
}
