import { Effect, Redacted } from "effect";
import { useLayoutEffect, useRef, useState, type ReactElement, type SubmitEvent } from "react";
import { X } from "lucide-react";
import { connection } from "./live-artwork.ts";
import type { Connection } from "./openrouter-protocol.ts";

type Settings = {
  readonly state: Connection | undefined;
  readonly update: (next: Connection) => void;
  readonly close: () => void;
};

const messages = {
  none: "Enter your key or set OPENROUTER_API_KEY on the host.",
  environment: "Using the host environment key. Removing it disconnects this session.",
  session: "Connected for this session only. The host keeps your key in memory.",
  encrypted: "Connected. Your desktop profile stores the encrypted key.",
};

/** Clear the uncontrolled password field immediately, including on failed connections. */
export function ArtworkSettings({ state, update, close }: Settings): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();

    return () => node?.close();
  }, []);

  function change(action: "remove" | Redacted.Redacted) {
    if (busy) return;
    setBusy(true);
    setError("");
    Effect.runFork(
      connection(action).pipe(
        Effect.match({
          onFailure: ({ reason }) => {
            setError(reason);
            setBusy(false);
          },
          onSuccess: (next) => {
            update(next);
            setBusy(false);
          },
        }),
      ),
    );
  }

  function connect(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = password.current;

    if (!field || field.value.trim() === "") return;
    const key = Redacted.make(field.value.trim());
    field.value = "";
    change(key);
  }

  return (
    <dialog className="art-settings" ref={dialog} onCancel={close} aria-label="OpenRouter settings">
      <div className="art-row">
        <h2>OpenRouter</h2>
        <button type="button" aria-label="Close settings" onClick={close}>
          <X />
        </button>
      </div>
      <p>{messages[state?.storage ?? "none"]}</p>
      <p>
        Sending a prompt or selected artwork shares it with OpenRouter and the model provider. Your
        OpenRouter account is charged for each result.
      </p>
      <form onSubmit={connect} autoComplete="off">
        <label>
          OpenRouter API key
          <input
            ref={password}
            type="password"
            maxLength={1024}
            required
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="art-row">
          {state?.storage !== "none" ? (
            <button type="button" disabled={busy} onClick={() => change("remove")}>
              Remove key
            </button>
          ) : null}
          <button type="submit" disabled={busy} className="art-primary">
            {busy ? "Updating…" : "Connect"}
          </button>
        </div>
      </form>
      {error !== "" ? <p role="alert">{error}</p> : null}
    </dialog>
  );
}
