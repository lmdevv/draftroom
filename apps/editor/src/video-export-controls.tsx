import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { Download, X } from "lucide-react";
import type { Layer } from "@draftroom/core";
import { imageDimensions, type ExportSize } from "./export-size.ts";
import {
  evenVideoDimensions,
  isVideoExportSupported,
  maxVideoDuration,
  minVideoDuration,
  type VideoExportOptions,
  type VideoExportProgress,
} from "./export-video.ts";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { useRenderedSize } from "./resize-controls.tsx";
import type { SavedVideo } from "./export-memory.ts";
import "./video-export-controls.css";

const fpsChoices: readonly Choice<"24" | "30" | "60">[] = [
  { value: "24", label: "24 FPS" },
  { value: "30", label: "30 FPS" },
  { value: "60", label: "60 FPS" },
];

const frameRates = { "24": 24, "30": 30, "60": 60 } as const;

/** Callback contract for running a cancellable MP4 export from the inspector panel. */
export type VideoExportHandler = (options: VideoExportOptions) => Promise<boolean>;

/** Video export settings, progress indicator, cancellation, and browser-support notice. */
export function VideoExportControls({
  layer,
  scene,
  stage,
  scale,
  onExportVideo,
  save,
  start: requested,
  started,
}: {
  readonly layer: Layer;
  readonly scene: Scene;
  readonly stage: RefObject<HTMLElement | null>;
  readonly scale: ExportSize;
  readonly onExportVideo: VideoExportHandler;
  /** Remember these settings for the next export of this layer. */
  readonly save: (settings: SavedVideo) => void;
  /** Start right away, with saved settings when there are some. */
  readonly start: { readonly settings: SavedVideo | undefined } | undefined;
  readonly started: () => void;
}) {
  const [duration, setDuration] = useState(3);
  const [fps, setFps] = useState<"24" | "30" | "60">("30");
  const [progress, setProgress] = useState<VideoExportProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const supported = isVideoExportSupported();

  const { width, height } = useRenderedSize(layer, stage);
  const bounds = exportBounds({ ...layer, x: 0, y: 0, width, height }, scene);
  const raw = imageDimensions(bounds, scale);
  const even = evenVideoDimensions(raw.width, raw.height);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  async function start(settings: SavedVideo) {
    if (busy || !supported) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setProgress({
      phase: "preparing",
      completedFrames: 0,
      totalFrames: Math.max(1, Math.round(settings.duration * settings.fps)),
    });

    try {
      const done = await onExportVideo({
        scale: settings.scale,
        duration: settings.duration,
        fps: settings.fps,
        signal: controller.signal,
        onProgress: (next) => {
          if (!controller.signal.aborted) setProgress(next);
        },
      });

      if (done) save(settings);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
      setProgress(null);
    }
  }

  const startRequested = useEffectEvent((settings: SavedVideo | undefined) => {
    if (settings !== undefined) {
      setDuration(settings.duration);
      setFps(`${settings.fps}`);
    }

    started();
    void start(settings ?? { format: "mp4", scale, duration, fps: frameRates[fps] });
  });

  useEffect(() => {
    if (requested !== undefined) startRequested(requested.settings);
  }, [requested]);

  function cancel() {
    abortRef.current?.abort();
  }

  const percent =
    progress !== null && progress.totalFrames > 0
      ? Math.round((progress.completedFrames / progress.totalFrames) * 100)
      : 0;

  const statusLabel = (() => {
    if (progress === null) return "";

    switch (progress.phase) {
      case "preparing":
        return "Preparing video…";
      case "finalizing":
        return "Finalizing MP4…";
      case "encoding":
        return (
          "Encoding " +
          String(percent) +
          "% (" +
          String(progress.completedFrames) +
          " / " +
          String(progress.totalFrames) +
          ")"
        );
    }

    return progress.phase satisfies never;
  })();

  return (
    <div className="video-export">
      <NumberField
        label="Video duration"
        caption="Duration (s)"
        value={duration}
        min={minVideoDuration}
        max={maxVideoDuration}
        onCommit={setDuration}
      />
      <SelectField label="Frame rate" value={fps} options={fpsChoices} onChange={setFps} />
      {even !== undefined && (even.paddedX || even.paddedY) ? (
        <p className="video-export-note">
          Encoded as {even.codedWidth} × {even.codedHeight} px (1 px edge padding for even video
          dimensions, no scaling).
        </p>
      ) : null}
      {!supported ? (
        <output className="video-export-error">
          Video export requires WebCodecs (VideoEncoder), which is unavailable in this browser.
        </output>
      ) : null}
      {busy && progress !== null ? (
        <output className="video-export-progress" aria-live="polite">
          <progress value={progress.completedFrames} max={progress.totalFrames} />
          <div className="video-export-progress-row">
            <span>{statusLabel}</span>
            <button
              type="button"
              className="video-export-cancel"
              aria-label="Cancel video export"
              onClick={cancel}
            >
              <X size={12} aria-hidden="true" />
              Cancel
            </button>
          </div>
        </output>
      ) : null}
      <button
        type="button"
        className="export-action"
        disabled={busy || !supported}
        aria-busy={busy}
        onClick={() => {
          void start({ format: "mp4", scale, duration, fps: frameRates[fps] });
        }}
      >
        <Download aria-hidden="true" />
        Download MP4
      </button>
    </div>
  );
}
