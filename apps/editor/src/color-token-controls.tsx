import "./color-token-controls.css";
import { useState, type KeyboardEvent } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ColorTokenId, type ColorToken, type ColorTokenCommand, type Layer } from "@draftroom/core";
import { SelectField } from "./inspector-fields.tsx";
import { session } from "./session.ts";

type Props = { layer: Layer; tokens: readonly ColorToken[] };

type Draft =
  | { kind: "create"; name: string }
  | { kind: "edit"; id: ColorTokenId; name: string; value: string };

/** Keep a readable, stable CSS property even when the token is renamed. */
function tokenId(name: string) {
  const slug =
    name
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.join("-") ?? "swatch";

  return ColorTokenId.make(slug + "-" + crypto.randomUUID().slice(0, 8));
}

function focusName(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

function revealError(alert: HTMLParagraphElement | null) {
  if (alert === null) return;
  alert.parentElement?.querySelector("input")?.focus({ preventScroll: true });
  alert.scrollIntoView({ block: "nearest" });
}

export function ColorTokenControls({ layer, tokens }: Props) {
  const bound = tokens.find((token) => token.id === layer.fillToken);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<string>();
  const layerId = layer.id;

  function close() {
    setDraft(undefined);
    setError(undefined);
  }

  function cancelOnEscape(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
  }

  function commit(command: ColorTokenCommand) {
    const errorMessage = session.colorToken(command);

    if (errorMessage !== undefined) setError(errorMessage);
    else close();
  }

  return (
    <div className="color-tokens">
      {draft === undefined ? (
        <div className="token-row">
          {tokens.length > 0 ? (
            <SelectField<ColorTokenId | "">
              label="Fill token"
              value={bound?.id ?? ""}
              options={[
                { value: "", label: bound ? "Detach" : "None" },
                ...tokens.map(({ id, name }) => ({ value: id, label: name })),
              ]}
              onChange={(id) =>
                commit(id === "" ? { kind: "detach", layerId } : { kind: "bind", id, layerId })
              }
            />
          ) : null}
          {bound ? (
            <button
              type="button"
              className="fill-toggle"
              title="Edit color token"
              aria-label="Edit color token"
              onClick={() => setDraft({ kind: "edit", ...bound })}
            >
              <Pencil />
            </button>
          ) : null}
          <button
            type="button"
            title="Create color token"
            aria-label="Create color token"
            className={tokens.length > 0 ? "fill-toggle" : "new-token"}
            onClick={() => setDraft({ kind: "create", name: "" })}
          >
            <Plus />
            {tokens.length === 0 ? "Create color token" : null}
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            commit(
              draft.kind === "edit"
                ? draft
                : { kind: "create", id: tokenId(draft.name), name: draft.name, layerId },
            );
          }}
        >
          <label className="field">
            <input
              ref={focusName}
              onKeyDown={cancelOnEscape}
              aria-label="Color token name"
              placeholder="Color token name"
              value={draft.name}
              onChange={(e) => {
                setError(undefined);
                setDraft({ ...draft, name: e.currentTarget.value });
              }}
            />
          </label>
          {draft.kind === "edit" ? (
            <>
              <label className="field">
                <input
                  onKeyDown={cancelOnEscape}
                  type="color"
                  aria-label="Token color"
                  value={draft.value}
                  onChange={(e) => setDraft({ ...draft, value: e.currentTarget.value })}
                />
                {draft.value.toUpperCase()}
              </label>
              <small>Edits apply across all pages. Deleting keeps each layer’s color.</small>
            </>
          ) : null}
          <div className="token-row">
            {draft.kind === "edit" ? (
              <button
                type="button"
                title="Delete color token"
                aria-label="Delete color token"
                onClick={() => commit({ kind: "delete", id: draft.id })}
              >
                <Trash2 />
              </button>
            ) : null}
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button type="submit" disabled={!draft.name.trim()}>
              Save token
            </button>
          </div>
        </form>
      )}
      {error !== undefined ? (
        <p role="alert" ref={revealError}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
