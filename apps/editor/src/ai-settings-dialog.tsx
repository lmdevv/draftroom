import { useEffect, useRef, useState, type ReactElement, type SubmitEvent } from "react";
import { Effect, Result } from "effect";
import { KeyRound, ShieldAlert, Trash2, X } from "lucide-react";
import { clearHostAiKey, setHostAiKey, type AiHostState } from "./ai-client.ts";

type Props = {
  readonly hostState: AiHostState;
  readonly onHostStateChange: (next: AiHostState) => void;
  readonly onOpenOfflineGenerator: () => void;
  readonly onClose: () => void;
};

/** Small modal dialog that posts an OpenRouter key once to the local host without retaining it. */
export function AiSettingsDialog({
  hostState,
  onHostStateChange,
  onOpenOfflineGenerator,
  onClose,
}: Props): ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (dialog !== null && !dialog.open) dialog.showModal();
  }, []);

  async function handleSave(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = inputRef.current;
    const raw = input?.value.trim() ?? "";

    // Clear the DOM field immediately so the key never lingers in the page or state.
    if (input !== null) input.value = "";

    if (raw.length === 0) {
      setError("Enter your OpenRouter API key.");

      return;
    }

    setBusy(true);
    setError(null);
    setFeedback(null);

    const outcome = await Effect.runPromise(Effect.result(setHostAiKey(raw)));
    setBusy(false);

    if (Result.isFailure(outcome)) {
      setError(outcome.failure.message);

      return;
    }

    onHostStateChange(outcome.success);
    setFeedback("OpenRouter key connected on this host.");
  }

  async function handleRemove() {
    setBusy(true);
    setError(null);
    setFeedback(null);

    const outcome = await Effect.runPromise(Effect.result(clearHostAiKey()));
    setBusy(false);

    if (Result.isFailure(outcome)) {
      setError(outcome.failure.message);

      return;
    }

    onHostStateChange(outcome.success);
    setFeedback(
      outcome.success.configured && outcome.success.source === "env"
        ? "Cleared session key. Host OPENROUTER_API_KEY is still active."
        : "OpenRouter key removed.",
    );
  }

  const statusLabel = !hostState.hostAvailable
    ? "Static build — no local host"
    : !hostState.configured
      ? "Not connected"
      : hostState.source === "encrypted"
        ? "Connected (encrypted on this device)"
        : hostState.source === "env"
          ? "Connected (OPENROUTER_API_KEY)"
          : "Connected (session memory only)";

  return (
    <dialog
      ref={dialogRef}
      className="ai-settings-dialog"
      aria-label="OpenRouter API key"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="ai-settings-head">
        <h2>
          <KeyRound aria-hidden="true" />
          OpenRouter API key
        </h2>
        <button type="button" aria-label="Close AI settings" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>

      <div className="ai-settings-status-row">
        <span
          className="ai-settings-badge"
          data-connected={hostState.configured ? "true" : "false"}
        >
          {statusLabel}
        </span>
        {hostState.hostAvailable && hostState.configured && hostState.source !== "env" ? (
          <button
            type="button"
            className="ai-settings-remove"
            disabled={busy}
            onClick={() => {
              void handleRemove();
            }}
          >
            <Trash2 aria-hidden="true" />
            Remove key
          </button>
        ) : null}
      </div>

      {hostState.hostAvailable && hostState.persistenceWarning !== undefined ? (
        <output className="ai-settings-warning">
          <ShieldAlert aria-hidden="true" />
          <span>{hostState.persistenceWarning}</span>
        </output>
      ) : null}

      {!hostState.hostAvailable ? (
        <div className="ai-settings-static">
          <p>
            Live OpenRouter models require the Draftroom desktop app or local development host so
            your key stays off the page. You can still create artwork locally with the offline
            generator.
          </p>
          <button
            type="button"
            className="ai-bar-primary"
            onClick={() => {
              onClose();
              onOpenOfflineGenerator();
            }}
          >
            Open offline generator
          </button>
        </div>
      ) : (
        <form className="ai-settings-form" onSubmit={(event) => void handleSave(event)}>
          <label>
            {hostState.configured ? "Replace OpenRouter API key" : "OpenRouter API key"}
            <input
              ref={inputRef}
              type="password"
              name="openrouter-api-key"
              autoComplete="off"
              spellCheck={false}
              placeholder="sk-or-v1-..."
              disabled={busy}
            />
          </label>
          <p className="ai-settings-help">
            Sent once to your local Draftroom host and never stored in documents, browser storage,
            or shared rooms. Prompts and selected artwork go to OpenRouter and the chosen model
            provider only when you click Create, and your account is charged.
          </p>
          {error !== null ? (
            <p className="ai-settings-error" role="alert">
              {error}
            </p>
          ) : null}
          {feedback !== null ? <output className="ai-settings-feedback">{feedback}</output> : null}
          <div className="ai-settings-actions">
            <button
              type="button"
              className="ai-bar-secondary"
              onClick={() => {
                onClose();
                onOpenOfflineGenerator();
              }}
            >
              Offline generator
            </button>
            <button type="submit" className="ai-bar-primary" disabled={busy}>
              {busy ? "Saving…" : "Save key"}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
