import "./export-controls.css";
import { useState } from "react";
import { Download } from "lucide-react";
import { SelectField, type Choice } from "./inspector-fields.tsx";
import type { ExportOptions } from "./export-layer.ts";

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
  readonly download: (options: ExportOptions) => Promise<void>;
};

/** Export settings belong to the inspector, outside document history. */
export function ExportControls({ download }: ExportControlsProps) {
  const [format, setFormat] = useState<Format>("png");
  const [scale, setScale] = useState<Scale>("2");
  const [pending, setPending] = useState(false);
  const image = format !== "tsx" && format !== "html";

  async function handleDownload() {
    if (pending) return;
    setPending(true);

    try {
      await download(image ? { format, scale: factors[scale] } : { format });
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
            void handleDownload();
          }}
        >
          <Download aria-hidden="true" />
          Download {format === "webp" ? "WebP" : format.toUpperCase()}
        </button>
      </div>
    </section>
  );
}
