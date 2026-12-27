import "./token-controls.css";
import { createContext, useContext, useState, type KeyboardEvent, type ReactNode } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import {
  tokenChange,
  tokenValue,
  type ModeValue,
  type ThemeMode,
  type ThemeModeId,
  type LayerId,
  type TokenCommand,
  type TokenFields,
} from "@draftroom/core";
import { SelectField } from "./inspector-fields.tsx";
import { tokenId } from "./token-id.ts";

export const ActiveMode = createContext<ThemeMode | undefined>(undefined);

const labels = {
  color: { item: "color token", name: "Color token name", select: "Fill token" },
  typography: { item: "typography token", name: "Typography token name", select: "Type token" },
  number: { item: "number variable", name: "Number variable name", select: "Number variable" },
};

type Props<Id extends string, Value> = {
  layerId: LayerId;
  binding: Id | undefined;
  kind: "color" | "typography" | "number";
  tokens: readonly (ModeValue<Value> & {
    readonly id: Id;
    readonly name: string;
    readonly alias?: Id;
  })[];
  identify: (id: string) => Id;
  dispatch: (command: TokenCommand<Id, Value>) => string | undefined;
  /** Put the changed parts of a value on top of what the value is by now. */
  merge?: (opened: Value, left: Value, current: Value) => Value;
  renderFields: (
    value: Value,
    update: (next: Value) => void,
    edited: { readonly id: Id; readonly modeId?: ThemeModeId },
  ) => ReactNode;
  children?: ReactNode;
};

function focusName(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

function revealError(alert: HTMLParagraphElement | null) {
  if (alert === null) return;
  alert.parentElement?.querySelector("input")?.focus({ preventScroll: true });
  alert.scrollIntoView({ block: "nearest" });
}

export function TokenControls<Id extends string, Value>(props: Props<Id, Value>) {
  const mode = useContext(ActiveMode);

  return <TokenForm key={mode?.id ?? "base"} mode={mode} {...props} />;
}

function TokenForm<Id extends string, Value>({
  mode,
  layerId,
  binding,
  kind,
  tokens,
  identify,
  dispatch,
  merge,
  renderFields,
  children,
}: Props<Id, Value> & { mode: ThemeMode | undefined }) {
  type Draft =
    | (TokenFields<Id, Value> & {
        kind: "edit";
        id: Id;
        opened: TokenFields<Id, Value>;
      })
    | { kind: "create"; name: string };

  const { item, name: nameLabel, select } = labels[kind];
  const bound = tokens.find((token) => token.id === binding);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<string>();

  function close() {
    setDraft(undefined);
    setError(undefined);
  }

  function cancelOnEscape(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
  }

  function commit(command: TokenCommand<Id, Value>) {
    const errorMessage = dispatch(command);

    if (errorMessage !== undefined) setError(errorMessage);
    else close();
  }

  return (
    <div className="token-controls">
      {draft === undefined ? (
        <div className="token-row" title={bound?.name}>
          {tokens.length > 0 ? (
            <SelectField<Id | "">
              label={select}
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
              title={"Edit " + item}
              aria-label={"Edit " + item}
              onClick={() => {
                const opened = {
                  name: bound.name,
                  alias: bound.alias ?? null,
                  value: tokenValue(bound, mode?.id),
                };

                setDraft({ kind: "edit", id: bound.id, opened, ...opened });
              }}
            >
              <Pencil />
            </button>
          ) : null}
          <button
            type="button"
            title={"Create " + item}
            aria-label={"Create " + item}
            className={tokens.length > 0 ? "fill-toggle" : "new-token"}
            onClick={() => setDraft({ kind: "create", name: "" })}
          >
            <Plus />
            {tokens.length === 0 ? "Create " + item : null}
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();

            if (draft.kind === "create") {
              commit({
                kind: "create",
                id: identify(tokenId(draft.name)),
                name: draft.name,
                layerId,
              });

              return;
            }

            const change = tokenChange(draft.id, draft.opened, draft, mode?.id);
            const current = tokens.find((token) => token.id === draft.id);

            if (change === undefined) close();
            else if (change.kind === "edit" && merge !== undefined && current !== undefined)
              commit({
                ...change,
                value: merge(draft.opened.value, change.value, tokenValue(current, mode?.id)),
              });
            else commit(change);
          }}
        >
          <label className="field">
            <input
              ref={focusName}
              onKeyDown={cancelOnEscape}
              aria-label={nameLabel}
              placeholder={nameLabel}
              value={draft.name}
              onChange={(e) => {
                setError(undefined);
                setDraft({ ...draft, name: e.currentTarget.value });
              }}
            />
          </label>
          {draft.kind === "edit" ? (
            <>
              {tokens.length > 1 ? (
                <div className="token-row">
                  <SelectField<Id | "">
                    label="Alias of"
                    value={draft.alias ?? ""}
                    options={[
                      { value: "", label: "Independent" },
                      ...tokens
                        .filter((token) => token.id !== draft.id)
                        .map((token) => ({ value: token.id, label: token.name })),
                    ]}
                    onChange={(target) => {
                      setError(undefined);
                      setDraft({ ...draft, alias: target === "" ? null : target });
                    }}
                  />
                </div>
              ) : null}
              {draft.alias !== null ? (
                <small>Use the linked token’s values in every mode.</small>
              ) : bound?.alias !== undefined ? (
                <small>Keep the current values in every mode. Save to edit independently.</small>
              ) : (
                <>
                  <small>
                    {mode
                      ? "Value for " + mode.name + " only. Names and deletion apply to all modes."
                      : "Changes apply across all pages. Deleting keeps the current style."}
                  </small>
                  {mode && bound?.overrides?.some((entry) => entry.modeId === mode.id) === true ? (
                    <button
                      type="button"
                      className="reset-mode"
                      onClick={() => commit({ kind: "reset", id: draft.id, modeId: mode.id })}
                    >
                      Reset to Base
                    </button>
                  ) : null}
                  {renderFields(draft.value, (value) => setDraft({ ...draft, value }), draft)}
                </>
              )}
            </>
          ) : null}
          <div className="token-row">
            {draft.kind === "edit" ? (
              <button
                type="button"
                title={"Delete " + item}
                aria-label={"Delete " + item}
                onClick={() => commit({ kind: "delete", id: draft.id })}
              >
                <Trash2 />
              </button>
            ) : null}
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button type="submit" disabled={!draft.name.trim()}>
              {kind === "number" ? "Save variable" : "Save token"}
            </button>
          </div>
        </form>
      )}
      {error !== undefined ? (
        <p role="alert" ref={revealError}>
          {error}
        </p>
      ) : null}
      {draft === undefined && bound?.alias !== undefined ? (
        <small className="token-source">
          Alias of {tokens.find((token) => token.id === bound.alias)?.name}
        </small>
      ) : null}
      {draft === undefined && mode && bound ? (
        <small className="token-source">
          {mode.name} ·{" "}
          {bound.overrides?.some((entry) => entry.modeId === mode.id) === true
            ? "Override"
            : "Using Base"}
        </small>
      ) : null}
      {draft?.kind !== "edit" ? children : null}
    </div>
  );
}
