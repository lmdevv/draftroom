import { Effect, Result } from "effect";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { X } from "lucide-react";
import type { ImageFill, Layer, LayerId } from "@draftroom/core";
import { pathData } from "./path-geometry.ts";
import {
  defaultVectorizeOptions,
  vectorizeLimits,
  type VectorizeOptions,
  type VectorizeResult,
} from "./vectorize-core.ts";
import {
  buildVectorizedLayers,
  extractImageRaster,
  vectorizeRaster,
  type ExtractedRaster,
} from "./vectorize.ts";
import "./vectorize-dialog.css";

function VectorPreviewSvg({ result }: { readonly result: VectorizeResult }): ReactElement {
  return (
    <svg
      viewBox={"0 0 " + String(result.width) + " " + String(result.height)}
      width={result.width}
      height={result.height}
      aria-label="Vectorize preview"
    >
      {result.regions.map((region, index) => {
        const contours = [region.path, ...(region.path.subpaths ?? [])];

        const d = contours
          .map((contour) =>
            pathData(
              contour.nodes.map((node) => ({
                ...node,
                x: node.x + region.x,
                y: node.y + region.y,
              })),
              contour.closed,
            ),
          )
          .join(" ");

        return (
          <path
            key={index}
            d={d}
            fill={region.color}
            fillRule={region.path.fillRule ?? "evenodd"}
          />
        );
      })}
    </svg>
  );
}

/** Modal dialog for tracing a raster image fill into editable vector path layers with live preview. */
export function VectorizeDialog({
  layer,
  fill,
  fresh,
  onCommit,
  onClose,
}: {
  readonly layer: Layer;
  readonly fill: ImageFill;
  readonly fresh: () => LayerId;
  readonly onCommit: (layers: readonly Layer[]) => Promise<void>;
  readonly onClose: () => void;
}): ReactElement {
  const titleId = useId();
  const colorsId = useId();
  const detailId = useId();
  const pointsId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [options, setOptions] = useState<VectorizeOptions>(defaultVectorizeOptions);
  const [raster, setRaster] = useState<ExtractedRaster | null>(null);
  const [preview, setPreview] = useState<VectorizeResult | null>(null);
  const [busy, setBusy] = useState(true);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const node = dialogRef.current;
    node?.showModal();

    return () => node?.close();
  }, []);

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError(null);

    async function load() {
      const outcome = await Effect.runPromise(
        Effect.result(extractImageRaster(fill, layer.width, layer.height)),
      );

      if (!active) return;

      if (Result.isSuccess(outcome)) {
        setRaster(outcome.success);
      } else {
        setBusy(false);
        setError(outcome.failure.reason);
      }
    }

    void load();

    return () => {
      active = false;
    };
  }, [fill, layer.width, layer.height]);

  useEffect(() => {
    if (raster === null) return undefined;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError(null);
    const activeRaster = raster;

    async function run() {
      const outcome = await Effect.runPromise(
        Effect.result(vectorizeRaster(activeRaster, options, controller.signal)),
      );

      if (controller.signal.aborted) return;

      setBusy(false);

      if (Result.isSuccess(outcome)) {
        setPreview(outcome.success);
        setError(null);
      } else if (outcome.failure.code !== "Cancelled") {
        setPreview(null);
        setError(outcome.failure.reason);
      }
    }

    void run();

    return () => {
      controller.abort();
    };
  }, [raster, options]);

  function handleCancel() {
    abortRef.current?.abort();
    onClose();
  }

  async function handleApply() {
    if (preview === null || busy || committing) return;
    setCommitting(true);

    try {
      const built = buildVectorizedLayers(layer, preview, fresh);

      if (built.length > 0) await onCommit(built);
      onClose();
    } finally {
      setCommitting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="vectorize-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        handleCancel();
      }}
    >
      <div className="vectorize-dialog-inner">
        <div className="vectorize-dialog-head">
          <h2 id={titleId}>Vectorize image</h2>
          <button
            type="button"
            className="vectorize-dialog-close"
            aria-label="Close vectorize dialog"
            onClick={handleCancel}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="vectorize-preview-grid">
          <div className="vectorize-preview-pane">
            <span className="vectorize-preview-label">Source image</span>
            <div className="vectorize-preview-stage">
              <img src={fill.src} alt="" />
            </div>
          </div>
          <div className="vectorize-preview-pane">
            <span className="vectorize-preview-label">Vector preview</span>
            <div className="vectorize-preview-stage">
              {preview !== null ? (
                <VectorPreviewSvg result={preview} />
              ) : (
                <output>{busy ? "Tracing paths…" : "No preview"}</output>
              )}
            </div>
          </div>
        </div>
        <div className="vectorize-controls">
          <label className="vectorize-slider-row" htmlFor={colorsId}>
            <span>Colors</span>
            <input
              id={colorsId}
              type="range"
              aria-label="Vectorize colors"
              min={vectorizeLimits.minColors}
              max={vectorizeLimits.maxColors}
              value={options.colors}
              onChange={(event) => {
                const next = Number.parseInt(event.currentTarget.value, 10);
                setOptions((current) => ({ ...current, colors: next }));
              }}
            />
            <output>{options.colors}</output>
          </label>
          <label className="vectorize-slider-row" htmlFor={detailId}>
            <span>Detail</span>
            <input
              id={detailId}
              type="range"
              aria-label="Vectorize detail"
              min={vectorizeLimits.minDetail}
              max={vectorizeLimits.maxDetail}
              value={options.detail}
              onChange={(event) => {
                const next = Number.parseInt(event.currentTarget.value, 10);
                setOptions((current) => ({ ...current, detail: next }));
              }}
            />
            <output>{options.detail}</output>
          </label>
          <label className="vectorize-slider-row" htmlFor={pointsId}>
            <span>Point limit</span>
            <input
              id={pointsId}
              type="range"
              aria-label="Vectorize point limit"
              min={vectorizeLimits.minPoints}
              max={vectorizeLimits.maxPoints}
              step={20}
              value={options.maxPoints}
              onChange={(event) => {
                const next = Number.parseInt(event.currentTarget.value, 10);
                setOptions((current) => ({ ...current, maxPoints: next }));
              }}
            />
            <output>{options.maxPoints}</output>
          </label>
          <label className="vectorize-checkbox">
            <input
              type="checkbox"
              aria-label="Ignore background"
              checked={options.ignoreBackground}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setOptions((current) => ({ ...current, ignoreBackground: checked }));
              }}
            />
            Ignore background
          </label>
        </div>
        <div className="vectorize-meta">
          <output>
            {busy
              ? "Vectorizing in worker…"
              : preview !== null
                ? String(preview.regions.length) +
                  (preview.regions.length === 1 ? " path · " : " paths · ") +
                  String(preview.totalPoints) +
                  " points"
                : ""}
          </output>
          <span>One undo restores the image.</span>
        </div>
        {error !== null ? <output className="vectorize-error">{error}</output> : null}
        <div className="vectorize-actions">
          <button type="button" className="vectorize-cancel" onClick={handleCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="vectorize-apply"
            disabled={busy || committing || preview === null}
            onClick={() => {
              void handleApply();
            }}
          >
            Replace with vectors
          </button>
        </div>
      </div>
    </dialog>
  );
}
