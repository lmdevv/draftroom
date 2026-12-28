import "./theme-controls.css";
import { useContext, useRef, useState } from "react";
import { Download, FileJson, Upload, Pencil, Plus, Trash2 } from "lucide-react";
import {
  ThemeModeId,
  type DesignFile,
  type Layer,
  type ThemeCommand,
  type ThemeMode,
} from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { SelectField } from "./inspector-fields.tsx";
import { ActiveMode } from "./token-controls.tsx";
import { tokenId } from "./token-id.ts";
import { session } from "./session.ts";

/** Whether a design defines any tokens, variables, or theme modes that can be copied. */
export function hasDesignTheme(design: DesignFile): boolean {
  return (
    [design.colorTokens, design.themeTokens, design.typographyTokens, design.numberVariables].some(
      (items) => (items?.length ?? 0) > 0,
    ) || (design.themeModes?.length ?? 0) > 0
  );
}

/** Only walk the selected layer's ancestors when drawing the inspector. */
export function currentMode(design: DesignFile, scene: Scene, layer: Layer) {
  if (!design.themeModes) return undefined;
  let ancestor: Layer | undefined = layer;

  while (ancestor && ancestor.themeMode === undefined && ancestor.parent !== null) {
    ancestor = scene.byId.get(ancestor.parent);
  }

  const id = ancestor?.themeMode === undefined ? design.themeMode : ancestor.themeMode;

  return design.themeModes.find((mode) => mode.id === id);
}

type Draft = { kind: "create"; name: string } | ({ kind: "rename" | "delete" } & ThemeMode);

function focusName(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

export function ThemeControls({
  design,
  frame,
  readOnly = false,
}: {
  design: DesignFile;
  frame?: Layer;
  readOnly?: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<string>();
  const inherited = useContext(ActiveMode);
  const modes = design.themeModes ?? [];
  const active = frame ? inherited : modes.find((mode) => mode.id === design.themeMode);

  const options = [
    { value: "base", label: "Base" } as const,
    ...modes.map(({ id, name }) => ({ value: id, label: name })),
  ];

  const hasTokens = [
    design.colorTokens,
    design.themeTokens,
    design.typographyTokens,
    design.numberVariables,
  ].some((items) => (items?.length ?? 0) > 0);

  // Tailwind has no theme names for number variables and type styles.
  const hasTailwindTokens = [design.colorTokens, design.themeTokens].some(
    (items) => (items?.length ?? 0) > 0,
  );

  const hasTheme = hasDesignTheme(design);

  function close() {
    setDraft(undefined);
    setError(undefined);
  }

  function apply(command: ThemeCommand) {
    const problem = session.theme(command);

    if (problem !== undefined) setError(problem);
    else close();
  }

  if (readOnly && !hasTheme) return null;

  return (
    <section className="theme-controls theme-controls-dock">
      <div className="fill-head">
        <h2>Theme</h2>
        {!draft ? (
          <>
            {!readOnly && active ? (
              <button
                type="button"
                className="fill-toggle"
                title="Rename theme mode"
                aria-label="Rename theme mode"
                onClick={() => setDraft({ ...active, kind: "rename" })}
              >
                <Pencil />
              </button>
            ) : null}
            {readOnly ? null : (
              <>
                <input
                  type="file"
                  hidden
                  ref={picker}
                  accept=".json,application/json"
                  aria-label="Token JSON file"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";

                    if (file) void session.importTokens(file);
                  }}
                />
                <button
                  type="button"
                  className="fill-toggle"
                  title="Import tokens JSON"
                  aria-label="Import tokens JSON"
                  onClick={() => picker.current?.click()}
                >
                  <Upload />
                </button>
              </>
            )}
            {hasTokens ? (
              <>
                <button
                  type="button"
                  className="fill-toggle"
                  title="Export tokens JSON"
                  aria-label="Export tokens JSON"
                  onClick={session.downloadTokens}
                >
                  <FileJson />
                </button>
                <button
                  type="button"
                  className="fill-toggle"
                  title="Download theme CSS"
                  aria-label="Download theme CSS"
                  onClick={session.downloadThemes}
                >
                  <Download />
                </button>
              </>
            ) : null}
            {readOnly ? null : (
              <button
                type="button"
                className="fill-toggle"
                title="Create theme mode"
                aria-label="Create theme mode"
                onClick={() => setDraft({ kind: "create", name: "" })}
              >
                <Plus />
              </button>
            )}
          </>
        ) : null}
      </div>
      {draft ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();

            if (draft.kind === "create")
              apply({
                kind: "create",
                name: draft.name,
                id: ThemeModeId.make(tokenId(draft.name)),
                ...(frame && { frameId: frame.id }),
              });
            else if (draft.kind === "delete") apply({ kind: "delete", id: draft.id });
            else apply({ kind: "rename", id: draft.id, name: draft.name });
          }}
        >
          {draft.kind === "delete" ? (
            <small>
              Delete {draft.name} and its overrides across all pages? Frames will inherit their
              enclosing mode.
            </small>
          ) : (
            <label className="field">
              <input
                aria-label="Theme mode name"
                placeholder="Theme mode name"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.stopPropagation();
                    close();
                  }
                }}
                ref={focusName}
                value={draft.name}
                onChange={(event) => {
                  setError(undefined);
                  setDraft({ ...draft, name: event.currentTarget.value });
                }}
              />
            </label>
          )}
          {draft.kind === "create" ? (
            <small>
              {frame
                ? "Apply to this frame. Other frames keep their mode."
                : "Apply to the document. Explicit frame choices stay in place."}
            </small>
          ) : null}
          <div className="token-row">
            {draft.kind === "rename" ? (
              <button
                type="button"
                title="Delete theme mode"
                aria-label="Delete theme mode"
                onClick={() => setDraft({ ...draft, kind: "delete" })}
              >
                <Trash2 />
              </button>
            ) : null}
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button type="submit" disabled={draft.kind !== "delete" && !draft.name.trim()}>
              {draft.kind === "delete" ? "Confirm deletion" : "Save mode"}
            </button>
          </div>
        </form>
      ) : !readOnly && modes.length > 0 ? (
        <div className="theme-fields">
          <SelectField<ThemeModeId | "base">
            label="Document mode"
            value={design.themeMode ?? "base"}
            options={options}
            onChange={(mode) => apply({ kind: "document", mode: mode === "base" ? null : mode })}
          />
          {frame ? (
            <SelectField<ThemeModeId | "base" | "inherit">
              label="Frame mode"
              value={frame.themeMode === undefined ? "inherit" : (frame.themeMode ?? "base")}
              options={[
                {
                  value: "inherit",
                  label:
                    frame.themeMode === undefined
                      ? "Inherit · " + (active?.name ?? "Base")
                      : "Inherit",
                },
                ...options,
              ]}
              onChange={(mode) =>
                apply({ kind: "frame", frameId: frame.id, mode: mode === "base" ? null : mode })
              }
            />
          ) : null}
          {hasTokens ? (
            <code title="CSS scope">{'data-theme="' + (active?.id ?? "base") + '"'}</code>
          ) : null}
        </div>
      ) : null}
      {draft === undefined ? (
        <div className="theme-transfer">
          <button type="button" disabled={!hasTheme} onClick={() => void session.copyTheme()}>
            Copy theme
          </button>
          {readOnly ? null : (
            <button type="button" onClick={() => void session.pasteTheme()}>
              Paste theme
            </button>
          )}
          {hasTailwindTokens ? (
            <button
              type="button"
              className="theme-tailwind"
              onClick={session.downloadTailwindTheme}
            >
              Download Tailwind theme CSS
            </button>
          ) : null}
        </div>
      ) : null}
      {error !== undefined ? <p role="alert">{error}</p> : null}
    </section>
  );
}
