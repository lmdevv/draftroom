import "./figma-images-dialog.css";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type SubmitEvent,
} from "react";
import { Redacted } from "effect";
import { ImageDown, X } from "lucide-react";
import { desktopKey } from "./desktop-access.ts";
import {
  clearSessionFigmaToken,
  getDesktopFigmaTokenStatus,
  getSessionFigmaToken,
  hasSessionFigmaToken,
  removeDesktopFigmaToken,
  setSessionFigmaToken,
  type PendingFigmaImages,
} from "./figma-images.ts";

/** Submission payload produced by {@link FigmaImagesDialog}. */
export type FigmaImagesSubmission = {
  readonly fileKey: string;
  readonly token: Redacted.Redacted | null;
  readonly rememberToken?: boolean;
  readonly useSavedToken?: boolean;
};

/** What came of a fetch, and whether the keyring took the token when it was asked to. */
export type FigmaImagesOutcome = { readonly tokenSaved?: boolean } & (
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string }
);

/** Said after a fetch whose token the keyring refused. */
export const tokenNotSavedNotice =
  "The system keyring refused the token, so it is only kept for this session.";

/**
 * Small modal dialog that asks for a Figma personal access token to fetch missing pasted images.
 * In a browser (or desktop without OS protected storage), tokens stay in tab memory only.
 * In the desktop app with OS protected storage, users may optionally opt in to remember the token
 * in the encrypted system keyring and remove it at any time.
 */
export function FigmaImagesDialog({
  pending,
  onFetch,
  close,
}: {
  readonly pending: PendingFigmaImages;
  readonly onFetch: (submission: FigmaImagesSubmission) => Promise<FigmaImagesOutcome>;
  readonly close: () => void;
}): ReactElement {
  const titleId = useId();
  const descId = useId();
  const fileKeyId = useId();
  const tokenId = useId();
  const rememberId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const tokenInput = useRef<HTMLInputElement>(null);
  const [fileKey, setFileKey] = useState(pending.fileKey ?? "");
  const [tokenText, setTokenText] = useState("");
  const [savedInMemory, setSavedInMemory] = useState(hasSessionFigmaToken());
  const [keyringAvailable, setKeyringAvailable] = useState(false);
  const [savedInKeyring, setSavedInKeyring] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const [rememberChecked, setRememberChecked] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    tokenInput.current?.focus();

    return () => node?.close();
  }, []);

  useEffect(() => {
    if (desktopKey === undefined) return undefined;
    let active = true;

    const loadStatus = async () => {
      const status = await getDesktopFigmaTokenStatus();

      if (!active) return;
      setKeyringAvailable(status.available);
      setSavedInKeyring(status.saved);
      setUnreadable(status.unreadable === true);
    };

    void loadStatus();

    return () => {
      active = false;
    };
  }, []);

  const usesSaved = savedInKeyring && !unreadable;

  const names = Array.from(new Set(pending.items.map((item) => item.layerName.trim() || "Image")));

  const summary =
    names.length <= 5
      ? names.join(", ")
      : names.slice(0, 5).join(", ") + " and " + String(names.length - 5) + " more";

  async function handleRemoveSavedToken() {
    if (removing || submitting) return;
    setRemoving(true);
    setError(null);

    try {
      const removed = await removeDesktopFigmaToken();

      if (!removed.ok) {
        setError(removed.reason);

        return;
      }

      clearSessionFigmaToken();
      setSavedInMemory(false);
      setSavedInKeyring(false);
      setUnreadable(false);
      setKeyringAvailable(removed.status.available);
      setRememberChecked(false);
      setTokenText("");
    } finally {
      setRemoving(false);
    }
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting || removing) return;
    const trimmedKey = fileKey.trim();

    if (trimmedKey === "") {
      setError("Enter the Figma file key from the file URL.");

      return;
    }

    const entered = tokenText.trim();
    const shouldRemember = keyringAvailable && rememberChecked && entered !== "";
    let submission: FigmaImagesSubmission;

    if (entered !== "") {
      if (shouldRemember) {
        submission = {
          fileKey: trimmedKey,
          token: Redacted.make(entered),
          rememberToken: true,
        };
      } else {
        const stored = setSessionFigmaToken(entered);

        if (stored === null) {
          setError("Enter a Figma personal access token.");
          tokenInput.current?.focus();

          return;
        }

        setSavedInMemory(true);
        submission = { fileKey: trimmedKey, token: stored };
      }
    } else if (usesSaved) {
      submission = { fileKey: trimmedKey, token: null, useSavedToken: true };
    } else {
      const memoryToken = getSessionFigmaToken();

      if (memoryToken === null) {
        setError("Enter a Figma personal access token.");
        tokenInput.current?.focus();

        return;
      }

      submission = { fileKey: trimmedKey, token: memoryToken };
    }

    setSubmitting(true);
    setError(null);
    const result = await onFetch(submission);
    setSubmitting(false);

    if (shouldRemember && result.tokenSaved === true) {
      clearSessionFigmaToken();
      setSavedInMemory(false);
      setSavedInKeyring(true);
      setUnreadable(false);
    } else if (shouldRemember && result.tokenSaved === false) {
      setSessionFigmaToken(entered);
      setSavedInMemory(true);
      setRememberChecked(false);
    }

    if (result.ok) close();
    else
      setError(
        shouldRemember && result.tokenSaved === false
          ? result.reason + " " + tokenNotSavedNotice
          : result.reason,
      );
  }

  const tokenPlaceholder = usesSaved
    ? "Using saved token from system keyring (enter new to replace)"
    : savedInMemory
      ? "Using token held in memory (enter new to replace)"
      : "figd_...";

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
            {savedInKeyring ? (
              <button
                type="button"
                className="figma-images-link"
                disabled={removing || submitting}
                onClick={() => {
                  void handleRemoveSavedToken();
                }}
              >
                {removing ? "Removing…" : "Remove saved token"}
              </button>
            ) : savedInMemory ? (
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
            placeholder={tokenPlaceholder}
            spellCheck={false}
            autoComplete="off"
            value={tokenText}
            onChange={(event) => {
              setTokenText(event.currentTarget.value);
              setError(null);
            }}
          />
          {unreadable ? (
            <p className="figma-images-error">
              The saved token cannot be read. Remove it or enter a new one.
            </p>
          ) : null}
          {keyringAvailable ? (
            <label className="figma-images-remember" htmlFor={rememberId}>
              <input
                id={rememberId}
                type="checkbox"
                checked={rememberChecked}
                disabled={submitting || removing}
                onChange={(event) => {
                  setRememberChecked(event.currentTarget.checked);
                  setError(null);
                }}
              />
              <span>Remember token in system keyring</span>
            </label>
          ) : null}
          <p className="figma-images-note">
            {keyringAvailable
              ? "Unless you check the box above, the token stays in memory for this session only. Never saved to documents, browser storage, rooms, logs, or URLs."
              : "Kept in memory for this tab only — never saved to your document, browser storage, logs, or URLs."}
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
