import "./figma-images-dialog.css";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type SubmitEvent,
} from "react";
import type { Redacted } from "effect";
import { ImageDown, X } from "lucide-react";
import {
  clearSessionFigmaToken,
  getSessionFigmaToken,
  hasSessionFigmaToken,
  setSessionFigmaToken,
  type PendingFigmaImages,
} from "./figma-images.ts";

/** Submission payload produced by {@link FigmaImagesDialog}. */
export type FigmaImagesSubmission = {
  readonly fileKey: string;
  readonly token: Redacted.Redacted;
};

/** Small modal dialog that asks for an in-memory Figma token to fetch missing pasted images. */
export function FigmaImagesDialog({
  pending,
  onFetch,
  close,
}: {
  readonly pending: PendingFigmaImages;
  readonly onFetch: (
    submission: FigmaImagesSubmission,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
  readonly close: () => void;
}): ReactElement {
  const titleId = useId();
  const descId = useId();
  const fileKeyId = useId();
  const tokenId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const tokenInput = useRef<HTMLInputElement>(null);
  const [fileKey, setFileKey] = useState(pending.fileKey ?? "");
  const [tokenText, setTokenText] = useState("");
  const [savedInMemory, setSavedInMemory] = useState(hasSessionFigmaToken());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    tokenInput.current?.focus();

    return () => node?.close();
  }, []);

  const names = Array.from(new Set(pending.items.map((item) => item.layerName.trim() || "Image")));

  const summary =
    names.length <= 5
      ? names.join(", ")
      : names.slice(0, 5).join(", ") + " and " + String(names.length - 5) + " more";

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting) return;
    const trimmedKey = fileKey.trim();

    if (trimmedKey === "") {
      setError("Enter the Figma file key from the file URL.");

      return;
    }

    const token =
      tokenText.trim() !== "" ? setSessionFigmaToken(tokenText) : getSessionFigmaToken();

    if (token === null) {
      setError("Enter a Figma personal access token.");
      tokenInput.current?.focus();

      return;
    }

    setSavedInMemory(true);
    setSubmitting(true);
    setError(null);
    const result = await onFetch({ fileKey: trimmedKey, token });
    setSubmitting(false);

    if (result.ok) close();
    else setError(result.reason);
  }

  return (
    <dialog
      ref={dialog}
      className="figma-images-dialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(event) => {
        event.preventDefault();

        if (!submitting) close();
      }}
    >
      <div className="figma-images-header">
        <h2 id={titleId}>
          <ImageDown aria-hidden="true" />
          Fetch Figma images
        </h2>
        <button
          type="button"
          className="figma-images-close"
          aria-label="Close"
          disabled={submitting}
          onClick={close}
        >
          <X aria-hidden="true" />
        </button>
      </div>

      <p id={descId} className="figma-images-description">
        Figma clipboards omit raster image bytes. Supply a personal access token to download the
        missing fills from <code>api.figma.com</code>.
      </p>

      <div className="figma-images-list">
        <strong>Missing images ({pending.items.length}):</strong> {summary}
      </div>

      <form
        className="figma-images-form"
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
      >
        <div className="figma-images-field">
          <label className="figma-images-label" htmlFor={fileKeyId}>
            Figma file key
          </label>
          <input
            id={fileKeyId}
            className="figma-images-input"
            type="text"
            aria-label="Figma file key"
            placeholder="e.g. AbCdEf123456"
            spellCheck={false}
            autoComplete="off"
            value={fileKey}
            onChange={(event) => {
              setFileKey(event.currentTarget.value);
              setError(null);
            }}
          />
        </div>

        <div className="figma-images-field">
          <div className="figma-images-label-row">
            <label className="figma-images-label" htmlFor={tokenId}>
              Figma personal access token
            </label>
            {savedInMemory ? (
              <button
                type="button"
                className="figma-images-link"
                onClick={() => {
                  clearSessionFigmaToken();
                  setSavedInMemory(false);
                  setTokenText("");
                }}
              >
                Clear memory token
              </button>
            ) : null}
          </div>
          <input
            ref={tokenInput}
            id={tokenId}
            className="figma-images-input"
            type="password"
            aria-label="Figma personal access token"
            placeholder={
              savedInMemory ? "Using token held in memory (enter new to replace)" : "figd_..."
            }
            spellCheck={false}
            autoComplete="off"
            value={tokenText}
            onChange={(event) => {
              setTokenText(event.currentTarget.value);
              setError(null);
            }}
          />
          <p className="figma-images-note">
            Kept in memory for this tab only — never saved to your document, browser storage, logs,
            or URLs.
          </p>
        </div>

        {error !== null ? (
          <p className="figma-images-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="figma-images-actions">
          <button
            type="button"
            className="figma-images-secondary"
            disabled={submitting}
            onClick={close}
          >
            Cancel
          </button>
          <button type="submit" className="figma-images-primary" disabled={submitting}>
            {submitting ? "Fetching…" : "Fetch images"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
