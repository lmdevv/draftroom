import "./export-controls.css";
import { useState } from "react";
import { Download } from "lucide-react";
import { SelectField, type Choice } from "./inspector-fields.tsx";
import type { ExportOptions, ExportRequest } from "./export-layer.ts";

type Format = ExportOptions["format"];

const formats: readonly Choice<Format>[] = [
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPEG" },
  { value: "webp", label: "WebP" },
  { value: "tsx", label: "React TSX" },
  { value: "tailwind", label: "Tailwind TSX" },
  { value: "html", label: "HTML" },
];

export const codeChoices = [
  { format: "react", name: "React", key: "R" },
  { format: "tailwind", name: "Tailwind", key: "T" },
] as const;

/** ARIA key shortcuts for copying the selected layer as a PNG. */
export const pngKeyShortcuts = "Control+Shift+C Meta+Shift+C";

/** Accessible tooltip for PNG clipboard buttons at the active export scale. */
export function pngCopyTitle(scale: 1 | 2 | 3): string {
  return "Copy PNG at " + String(scale) + "× (Ctrl or Command + Shift + C)";
}

/** Match physical copy shortcuts for PNG and code formats regardless of modifier-shifted characters. */
export function copyShortcut(event: KeyboardEvent): "png" | "tailwind" | "react" | undefined {
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey)
    return event.code === "KeyC" ? "png" : undefined;

  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;

  return codeChoices.find(({ key }) => event.code === "Key" + key)?.format;
}

export const exportFactors = { "1": 1, "2": 2, "3": 3 } as const;

type Scale = keyof typeof exportFactors;

const scales: readonly Choice<Scale>[] = [
  { value: "1", label: "1×" },
  { value: "2", label: "2×" },
  { value: "3", label: "3×" },
];

export type ExportControlsProps = {
  readonly scale: Scale;
  readonly setScale: (scale: Scale) => void;
  readonly onExport: (request: ExportRequest) => Promise<void>;
};

/** Downloads and clipboard copies use the same scale outside document history. */
export function ExportControls({ scale, setScale, onExport }: ExportControlsProps) {
  const [format, setFormat] = useState<Format>("png");
  const [pending, setPending] = useState(false);
  const fileType = format === "tailwind" ? "tsx" : format;
  const image = format === "png" || format === "jpeg" || format === "webp";
  const size = exportFactors[scale];
  const download: ExportOptions = image ? { format, scale: size } : { format };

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
        <SelectField label="Export format" value={format} options={formats} onChange={setFormat} />
        {image ? (
          <SelectField label="Export scale" value={scale} options={scales} onChange={setScale} />
        ) : null}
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
          Download {fileType === "webp" ? "WebP" : fileType.toUpperCase()}
        </button>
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
                void send({ destination: "clipboard", format: target });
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
            title={pngCopyTitle(size)}
            onClick={() => {
              void send({ destination: "clipboard", format: "png", scale: size });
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
      </div>
    </section>
  );
}
