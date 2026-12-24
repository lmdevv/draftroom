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
  { value: "html", label: "HTML" },
];

const factors = { "1": 1, "2": 2, "3": 3 } as const;

type Scale = keyof typeof factors;

const scales: readonly Choice<Scale>[] = [
  { value: "1", label: "1×" },
  { value: "2", label: "2×" },
  { value: "3", label: "3×" },
];

type ExportControlsProps = {
  readonly onExport: (request: ExportRequest) => Promise<void>;
};

/** Export settings belong to the inspector, outside document history. */
export function ExportControls({ onExport }: ExportControlsProps) {
  const [format, setFormat] = useState<Format>("png");
  const [scale, setScale] = useState<Scale>("2");
  const [pending, setPending] = useState(false);
  const image = format !== "tsx" && format !== "html";
  const size = factors[scale];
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
          Download {format === "webp" ? "WebP" : format.toUpperCase()}
        </button>
        <div className="copy-actions">
          <button
            type="button"
            title="Copy React (Alt+R)"
            aria-keyshortcuts="Alt+R"
            disabled={pending}
            onClick={() => {
              void send({ destination: "clipboard", format: "react" });
            }}
          >
            Copy React
          </button>
          <button
            type="button"
            disabled={pending}
            title={"Copy PNG at " + scale + "×"}
            onClick={() => {
              void send({ destination: "clipboard", format: "png", scale: size });
            }}
          >
            Copy PNG
          </button>
        </div>
      </div>
    </section>
  );
}
