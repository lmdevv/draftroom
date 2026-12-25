import "./web-snapshot.css";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Effect } from "effect";
import { FileCode2, X } from "lucide-react";
import { viewportPresets, type SnapshotRequest } from "./import-snapshot.ts";

function readSnapshot(file: File) {
  return Effect.tryPromise({
    try: () => file.text(),
    catch: () => "Could not read " + file.name + ".",
  });
}

/**
 * Modal for pasting or choosing a saved HTML document and capturing it at a preset viewport width.
 * Rendering happens in the importer's sandboxed frame. This dialog only collects the request.
 */
export function WebSnapshot({
  close,
  submit,
}: {
  readonly close: () => void;
  readonly submit: (request: SnapshotRequest) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [html, setHtml] = useState("");
  const [width, setWidth] = useState<number>(viewportPresets[0].width);
  const [note, setNote] = useState<string | null>(null);
  const titleId = useId();
  const hintId = useId();

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    node?.querySelector("textarea")?.focus();

    return () => node?.close();
  }, []);

  const ready = html.trim() !== "";

  return (
    <dialog
      ref={dialog}
      className="web-snapshot"
      aria-labelledby={titleId}
      aria-describedby={hintId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();

          if (!ready) return;
          submit({ html, width });
        }}
      >
        <div className="web-snapshot-header">
          <h2 id={titleId}>Import web snapshot</h2>
          <button type="button" aria-label="Close" title="Close" onClick={close}>
            <X aria-hidden="true" />
          </button>
        </div>
        <p id={hintId} className="web-snapshot-hint">
          Paste a complete HTML document with its &lt;style&gt; sheets, or choose a saved .html
          snapshot. Scripts and remote resources never load.
        </p>
        <textarea
          aria-label="Snapshot HTML"
          spellCheck={false}
          placeholder={"<!doctype html>\n<style>…</style>\n<main>…</main>"}
          value={html}
          onChange={(event) => {
            setHtml(event.currentTarget.value);
            setNote(null);
          }}
        />
        <div className="web-snapshot-file">
          <button type="button" onClick={() => picker.current?.click()}>
            <FileCode2 aria-hidden="true" />
            Choose HTML file
          </button>
          <output aria-live="polite">{note}</output>
          <input
            ref={picker}
            type="file"
            hidden
            aria-label="Snapshot file"
            accept=".html,.htm,text/html"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";

              if (file === undefined) return;
              void Effect.runPromise(
                readSnapshot(file).pipe(
                  Effect.match({
                    onFailure: setNote,
                    onSuccess: (text) => {
                      setHtml(text);
                      setNote("Loaded " + file.name);
                    },
                  }),
                ),
              );
            }}
          />
        </div>
        <fieldset className="web-snapshot-widths">
          <legend>Viewport width</legend>
          {viewportPresets.map((preset) => (
            <label key={preset.width}>
              <input
                type="radio"
                name="snapshot-width"
                value={preset.width}
                checked={width === preset.width}
                onChange={() => setWidth(preset.width)}
              />
              <span>
                {preset.width}
                <small>{preset.label}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="web-snapshot-actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="web-snapshot-submit" disabled={!ready}>
            Import
          </button>
        </div>
      </form>
    </dialog>
  );
}
