import "./web-snapshot-dialog.css";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type SubmitEvent,
} from "react";
import { Schema } from "effect";
import { Globe, Upload, X } from "lucide-react";
import {
  SnapshotViewportWidth,
  defaultSnapshotViewportWidth,
  maxSnapshotViewportWidth,
  minSnapshotViewportWidth,
  snapshotViewportPresets,
} from "./import-snapshot.ts";

/** Submission payload produced by {@link WebSnapshotDialog}. */
export type WebSnapshotSubmission = {
  readonly source: string;
  readonly viewportWidth: number;
  readonly name?: string;
};

/** Modal dialog for capturing pasted HTML+CSS or a local `.html` snapshot at a chosen viewport width. */
export function WebSnapshotDialog({
  onImport,
  close,
}: {
  readonly onImport: (
    submission: WebSnapshotSubmission,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
  readonly close: () => void;
}): ReactElement {
  const titleId = useId();
  const descId = useId();
  const widthId = useId();
  const markupId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [source, setSource] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState(defaultSnapshotViewportWidth);
  const [widthText, setWidthText] = useState(String(defaultSnapshotViewportWidth));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    textarea.current?.focus();

    return () => node?.close();
  }, []);

  function choosePreset(width: number) {
    setViewportWidth(width);
    setWidthText(String(width));
    setError(null);
  }

  async function handleFileChange(file: File | undefined) {
    if (file === undefined) return;

    try {
      const content = await file.text();
      setSource(content);
      setFileName(file.name);
      setError(null);
    } catch {
      setError("Could not read the selected HTML file.");
    }
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting) return;

    if (source.trim() === "") {
      setError("Paste HTML markup or choose an HTML snapshot file.");
      textarea.current?.focus();

      return;
    }

    const parsedWidth = Number(widthText.trim());

    if (!Schema.is(SnapshotViewportWidth)(parsedWidth)) {
      setError(
        "Enter a whole viewport width from " +
          String(minSnapshotViewportWidth) +
          " to " +
          String(maxSnapshotViewportWidth) +
          " px.",
      );

      return;
    }

    setSubmitting(true);
    setError(null);
    const derivedName = fileName?.replace(/\.[^.]+$/, "").trim();

    const submission: WebSnapshotSubmission =
      derivedName !== undefined && derivedName !== ""
        ? { source, viewportWidth: parsedWidth, name: derivedName }
        : { source, viewportWidth: parsedWidth };

    const result = await onImport(submission);
    setSubmitting(false);

    if (result.ok) close();
    else setError(result.reason);
  }

  return (
    <dialog
      ref={dialog}
      className="snapshot-dialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(event) => {
        event.preventDefault();

        if (!submitting) close();
      }}
    >
      <div className="snapshot-header">
        <h2 id={titleId}>
          <Globe aria-hidden="true" />
          Import web snapshot
        </h2>
        <button
          type="button"
          className="snapshot-close"
          aria-label="Close"
          disabled={submitting}
          onClick={close}
        >
          <X aria-hidden="true" />
        </button>
      </div>

      <p id={descId} className="snapshot-description">
        Capture local HTML and <code>&lt;style&gt;</code> stylesheets as editable native layers.
        Scripts and external network requests are blocked.
      </p>

      <form
        className="snapshot-form"
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
      >
        <div className="snapshot-section">
          <div className="snapshot-row-header">
            <span className="snapshot-label">Viewport width</span>
            <label className="snapshot-width-input" htmlFor={widthId}>
              <input
                id={widthId}
                type="number"
                inputMode="numeric"
                aria-label="Viewport width"
                min={minSnapshotViewportWidth}
                max={maxSnapshotViewportWidth}
                step={1}
                value={widthText}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setWidthText(next);
                  const numeric = Number(next);

                  if (Number.isInteger(numeric)) setViewportWidth(numeric);
                  setError(null);
                }}
              />
              <span>px</span>
            </label>
          </div>
          <fieldset className="snapshot-presets" aria-label="Viewport presets">
            {snapshotViewportPresets.map((preset) => {
              const active = viewportWidth === preset.width;

              return (
                <button
                  key={preset.id}
                  type="button"
                  className="snapshot-preset"
                  aria-pressed={active}
                  onClick={() => choosePreset(preset.width)}
                >
                  <span>{preset.label}</span>
                  <small>{preset.width}</small>
                </button>
              );
            })}
          </fieldset>
        </div>

        <div className="snapshot-section">
          <div className="snapshot-row-header">
            <label className="snapshot-label" htmlFor={markupId}>
              HTML &amp; CSS snapshot
            </label>
            <div className="snapshot-file-controls">
              {fileName !== null ? <span className="snapshot-file-badge">{fileName}</span> : null}
              <button
                type="button"
                className="snapshot-secondary"
                onClick={() => fileInput.current?.click()}
              >
                <Upload aria-hidden="true" />
                Load .html file
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".html,.htm,text/html"
                aria-label="Snapshot HTML file"
                hidden
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  void handleFileChange(file);
                }}
              />
            </div>
          </div>
          <textarea
            ref={textarea}
            id={markupId}
            className="snapshot-textarea"
            aria-label="HTML snapshot"
            placeholder="Paste an HTML document or snippet with <style> rules, or load a local .html file…"
            spellCheck={false}
            value={source}
            onChange={(event) => {
              setSource(event.currentTarget.value);
              setError(null);
            }}
          />
        </div>

        {error !== null ? (
          <p className="snapshot-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="snapshot-actions">
          <button
            type="button"
            className="snapshot-secondary"
            disabled={submitting}
            onClick={close}
          >
            Cancel
          </button>
          <button type="submit" className="snapshot-primary" disabled={submitting}>
            {submitting ? "Importing…" : "Import snapshot"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
