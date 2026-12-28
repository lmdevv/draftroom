import { useContext, useRef, useState, type ReactElement } from "react";
import { Trash2 } from "lucide-react";
import {
  tokenChange,
  tokenValue,
  type Color,
  type ColorToken,
  type ColorTokenId,
  type DesignFile,
  type TokenFields,
} from "@draftroom/core";
import { stopLayerKeys } from "./activation-keys.ts";
import {
  ColorTokenMenu,
  focusAndSelect,
  revealAlert,
  type ColorTokenMenuProps,
} from "./color-token-menu.tsx";
import { SelectField } from "./inspector-fields.tsx";
import { session } from "./session.ts";
import { TokenColorField } from "./token-color-field.tsx";
import { ActiveMode } from "./token-controls.tsx";

export type ColorTokenControlProps = Omit<
  ColorTokenMenuProps,
  "triggerRef" | "onEditToken" | "below" | "hideMeta" | "onOpenMenu"
> & {
  /** Optional design file enabling inline editing of the currently linked color token. */
  readonly design?: DesignFile;
};

type EditDraft = TokenFields<ColorTokenId, Color> & {
  readonly id: ColorTokenId;
  readonly opened: TokenFields<ColorTokenId, Color>;
};

/**
 * Inspector color token control wrapping {@link ColorTokenMenu} with inline editing
 * and deletion for the currently linked color token.
 */
export function ColorTokenControl({
  design,
  compact = false,
  ...menuProps
}: ColorTokenControlProps): ReactElement {
  const contextMode = useContext(ActiveMode);
  const mode = menuProps.mode ?? contextMode;
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [editError, setEditError] = useState<string>();
  const triggerRef = useRef<HTMLButtonElement>(null);

  const bound =
    menuProps.binding === undefined
      ? undefined
      : menuProps.tokens.find((token) => token.id === menuProps.binding);

  function openEditForm(token: ColorToken) {
    const opened: TokenFields<ColorTokenId, Color> = {
      name: token.name,
      alias: token.alias ?? null,
      value: tokenValue(token, mode?.id),
    };

    setEditError(undefined);
    setEditDraft({ id: token.id, opened, ...opened });
  }

  function closeEditForm() {
    setEditDraft(null);
    setEditError(undefined);
  }

  /** Close the form from inside. The focus goes back to where the token is shown. */
  function leaveEditForm() {
    triggerRef.current?.focus();
    closeEditForm();
  }

  function commitEdit(command: Parameters<typeof session.colorToken>[0]) {
    const err = session.colorToken(command);

    if (err !== undefined) setEditError(err);
    else leaveEditForm();
  }

  return (
    <ColorTokenMenu
      {...menuProps}
      compact={compact}
      triggerRef={triggerRef}
      hideMeta={editDraft !== null}
      onOpenMenu={closeEditForm}
      onDetach={() => {
        closeEditForm();
        menuProps.onDetach();
      }}
      {...(design !== undefined &&
        !compact && {
          onEditToken: openEditForm,
          below:
            editDraft !== null ? (
              <dialog
                open
                className="ct-edit"
                aria-label={"Edit " + menuProps.label.toLowerCase()}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.stopPropagation();
                    leaveEditForm();
                  } else stopLayerKeys(event);
                }}
              >
                <form
                  className="ct-edit-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const change = tokenChange(editDraft.id, editDraft.opened, editDraft, mode?.id);

                    if (change === undefined) leaveEditForm();
                    else commitEdit(change);
                  }}
                >
                  <label className="field">
                    <input
                      ref={focusAndSelect}
                      aria-label="Color token name"
                      placeholder="Color token name"
                      value={editDraft.name}
                      onChange={(event) => {
                        setEditError(undefined);
                        setEditDraft({ ...editDraft, name: event.currentTarget.value });
                      }}
                    />
                  </label>
                  {menuProps.tokens.length > 1 ? (
                    <div className="token-row">
                      <SelectField<ColorTokenId | "">
                        label="Alias of"
                        value={editDraft.alias ?? ""}
                        options={[
                          { value: "", label: "Independent" },
                          ...menuProps.tokens
                            .filter((token) => token.id !== editDraft.id)
                            .map((token) => ({ value: token.id, label: token.name })),
                        ]}
                        onChange={(target) => {
                          setEditError(undefined);
                          setEditDraft({ ...editDraft, alias: target === "" ? null : target });
                        }}
                      />
                    </div>
                  ) : null}
                  {editDraft.alias !== null ? (
                    <small>Use the linked token’s values in every mode.</small>
                  ) : bound?.alias !== undefined ? (
                    <small>
                      Keep the current values in every mode. Save to edit independently.
                    </small>
                  ) : (
                    <>
                      <small>
                        {mode
                          ? "Value for " +
                            mode.name +
                            " only. Names and deletion apply to all modes."
                          : "Changes apply across all pages. Deleting keeps the current style."}
                      </small>
                      {mode &&
                      bound?.overrides?.some((entry) => entry.modeId === mode.id) === true ? (
                        <button
                          type="button"
                          className="reset-mode"
                          onClick={() =>
                            commitEdit({ kind: "reset", id: editDraft.id, modeId: mode.id })
                          }
                        >
                          Reset to Base
                        </button>
                      ) : null}
                      <TokenColorField
                        label="Token"
                        design={design}
                        token={
                          mode === undefined
                            ? { id: editDraft.id }
                            : { id: editDraft.id, modeId: mode.id }
                        }
                        value={editDraft.value}
                        onCommit={(next) => setEditDraft({ ...editDraft, value: next })}
                      />
                    </>
                  )}
                  {editError !== undefined ? (
                    <p role="alert" className="ct-error" ref={revealAlert}>
                      {editError}
                    </p>
                  ) : null}
                  <div className="ct-form-actions">
                    <button
                      type="button"
                      title="Delete color token"
                      aria-label="Delete color token"
                      onClick={() => commitEdit({ kind: "delete", id: editDraft.id })}
                    >
                      <Trash2 aria-hidden="true" />
                    </button>
                    <button type="button" onClick={leaveEditForm}>
                      Cancel
                    </button>
                    <button type="submit" className="ct-primary" disabled={!editDraft.name.trim()}>
                      Save token
                    </button>
                  </div>
                </form>
              </dialog>
            ) : null,
        })}
    />
  );
}
