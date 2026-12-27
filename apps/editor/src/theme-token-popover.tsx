import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Copy, Trash2, X } from "lucide-react";
import { Equal, Predicate, Schema } from "effect";
import {
  ColorTokenId,
  isLineHeight,
  isTypeMetric,
  NumberVariableId,
  ThemeTokenId,
  tokenValue,
  Typography,
  type ColorToken,
  type DesignFile,
  type ModeValue,
  type NumberVariable,
  type NumericThemeTokenKind,
  type ThemeMode,
  type ThemeToken,
  type ThemeTokenCommand,
  type ThemeTokenKind,
  type TokenRef,
  TypographyTokenId,
  type TypographyToken,
} from "@draftroom/core";
import { ColorPicker } from "./color-picker.tsx";
import { DesktopFonts } from "./desktop-bridge.ts";
import { FontMenu } from "./font-menu.tsx";
import { collectFileFamilies } from "./font-menu-model.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { session } from "./session.ts";
import { descriptorByKind, type MenuTokenKind } from "./theme-panel-model.ts";
import { tokenId } from "./token-controls.tsx";

const isFontFamily = Schema.is(Typography.fields.family);

const weightPresets: readonly Choice<string>[] = [
  { value: "100", label: "100 Thin" },
  { value: "200", label: "200 Extra light" },
  { value: "300", label: "300 Light" },
  { value: "400", label: "400 Regular" },
  { value: "500", label: "500 Medium" },
  { value: "600", label: "600 Semibold" },
  { value: "700", label: "700 Bold" },
  { value: "800", label: "800 Extra bold" },
  { value: "900", label: "900 Black" },
];

const convertKindOptions: readonly Choice<"number" | NumericThemeTokenKind>[] = [
  { value: "number", label: "Number (untyped)" },
  { value: "spacing", label: "Spacing (--spacing-*)" },
  { value: "radius", label: "Radius (--radius-*)" },
  { value: "container", label: "Container (--container-*)" },
  { value: "breakpoint", label: "Breakpoint (--breakpoint-*)" },
  { value: "opacity", label: "Opacity (--opacity-*)" },
  { value: "fontSize", label: "Font size (--text-*)" },
  { value: "fontWeight", label: "Font weight (--font-weight-*)" },
];

/** Anchor rectangle next to the clicked token row or trigger button. */
export type PopoverAnchor = {
  readonly x: number;
  readonly y: number;
};

/** What an edit popover opened with, so closing writes only what changed and nothing when idle. */
type EditState<Id extends string, Value> = {
  readonly mode: "edit";
  readonly id: Id;
  readonly initialName: string;
  readonly name: string;
  readonly value: Value;
  readonly shown: Value;
  readonly theme: ThemeMode | undefined;
  readonly alias: Id | "";
  readonly initialAlias: Id | "";
  readonly hadAlias: boolean;
  readonly hasOverride: boolean;
};

export type TokenDraft =
  | {
      readonly mode: "create";
      readonly kind: "color";
      readonly name: string;
      readonly value: string;
    }
  | ({ readonly kind: "color" } & EditState<ColorTokenId, string>)
  | {
      readonly mode: "create";
      readonly kind: ThemeTokenKind;
      readonly name: string;
      readonly value: ThemeToken["value"];
    }
  | ({ readonly kind: ThemeTokenKind } & EditState<ThemeTokenId, ThemeToken["value"]>)
  | ({
      readonly kind: "typography";
    } & EditState<TypographyTokenId, TypographyToken["value"]>)
  | ({
      readonly kind: "number";
      readonly targetKind: "number" | NumericThemeTokenKind;
    } & EditState<NumberVariableId, number>);

function editState<Id extends string, Value>(
  token: ModeValue<Value> & { readonly id: Id; readonly name: string; readonly alias?: Id },
  theme: ThemeMode | undefined,
): EditState<Id, Value> {
  const value = tokenValue(token, theme?.id);
  const initialAlias = token.alias ?? "";

  return {
    mode: "edit",
    id: token.id,
    initialName: token.name,
    name: token.name,
    value,
    shown: value,
    theme,
    alias: initialAlias,
    initialAlias,
    hadAlias: token.alias !== undefined,
    hasOverride:
      theme !== undefined && token.overrides?.some((entry) => entry.modeId === theme.id) === true,
  };
}

export function createDraft(kind: MenuTokenKind): TokenDraft {
  switch (kind) {
    case "color":
      return { mode: "create", kind: "color", name: "", value: "#3b82f6" };
    case "opacity":
      return { mode: "create", kind: "opacity", name: "", value: 50 };
    case "radius":
      return { mode: "create", kind: "radius", name: "", value: 8 };
    case "spacing":
      return { mode: "create", kind: "spacing", name: "", value: 16 };
    case "container":
      return { mode: "create", kind: "container", name: "", value: 448 };
    case "breakpoint":
      return { mode: "create", kind: "breakpoint", name: "", value: 768 };
    case "fontFamily":
      return { mode: "create", kind: "fontFamily", name: "", value: "Inter Variable" };
    case "fontWeight":
      return { mode: "create", kind: "fontWeight", name: "", value: 600 };
    case "fontSize":
      return { mode: "create", kind: "fontSize", name: "", value: 16 };
    case "lineHeight":
      return { mode: "create", kind: "lineHeight", name: "", value: "150%" };
    case "letterSpacing":
      return { mode: "create", kind: "letterSpacing", name: "", value: "0%" };
  }

  return kind satisfies never;
}

export function draftFromRef(
  design: DesignFile,
  ref: TokenRef,
  activeMode: ThemeMode | undefined,
): TokenDraft | undefined {
  if (ref.family === "color") {
    const token = design.colorTokens?.find((item) => item.id === ref.id);

    return token === undefined ? undefined : { kind: "color", ...editState(token, activeMode) };
  }

  if (ref.family === "theme") {
    const token = design.themeTokens?.find((item) => item.id === ref.id);

    return token === undefined
      ? undefined
      : {
          kind: token.kind,
          ...editState<ThemeTokenId, ThemeToken["value"]>(token, activeMode),
        };
  }

  if (ref.family === "typography") {
    const token = design.typographyTokens?.find((item) => item.id === ref.id);

    return token === undefined
      ? undefined
      : { kind: "typography", ...editState(token, activeMode) };
  }

  const variable = design.numberVariables?.find((item) => item.id === ref.id);

  return variable === undefined
    ? undefined
    : { kind: "number", targetKind: "number", ...editState(variable, activeMode) };
}

type EditDraft = Extract<TokenDraft, { readonly mode: "edit" }>;

function refOfEditDraft(draft: EditDraft): TokenRef {
  if (draft.kind === "color") return { family: "color", id: draft.id };

  if (draft.kind === "typography") return { family: "typography", id: draft.id };

  if (draft.kind === "number") return { family: "number", id: draft.id };

  return { family: "theme", kind: draft.kind, id: draft.id };
}

function isEditDirty(draft: EditDraft): boolean {
  const trimmed = draft.name.trim();

  if (trimmed !== draft.initialName) return true;

  if (draft.alias !== draft.initialAlias) return true;

  if (draft.kind === "number" && draft.targetKind !== "number") return true;

  if (draft.kind === "lineHeight" || draft.kind === "letterSpacing") {
    return String(draft.value).trim() !== String(draft.shown).trim();
  }

  return !Equal.equals(draft.value, draft.shown);
}

function saveCommand<Id extends string, Value>(
  draft: EditState<Id, Value>,
  name: string,
  value: Value,
) {
  const { id, alias, hadAlias, shown, theme } = draft;

  if (alias !== "" || hadAlias || Equal.equals(value, shown))
    return { kind: "alias", id, name, target: alias === "" ? null : alias } as const;

  return {
    kind: "edit",
    id,
    name,
    value,
    ...(theme !== undefined && { modeId: theme.id }),
  } as const;
}

function buildDefineCommand(
  kind: ThemeTokenKind,
  id: ThemeTokenId,
  name: string,
  value: ThemeToken["value"],
): ThemeTokenCommand | undefined {
  switch (kind) {
    case "opacity":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "opacity", id, name, value }
        : undefined;
    case "radius":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "radius", id, name, value }
        : undefined;
    case "spacing":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "spacing", id, name, value }
        : undefined;
    case "container":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "container", id, name, value }
        : undefined;
    case "breakpoint":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "breakpoint", id, name, value }
        : undefined;
    case "fontWeight":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "fontWeight", id, name, value }
        : undefined;
    case "fontSize":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "fontSize", id, name, value }
        : undefined;
    case "fontFamily":
      return isFontFamily(value)
        ? { kind: "define", tokenKind: "fontFamily", id, name, value }
        : undefined;
    case "lineHeight":
      return Predicate.isString(value)
        ? { kind: "define", tokenKind: "lineHeight", id, name, value }
        : undefined;
    case "letterSpacing":
      return Predicate.isString(value)
        ? { kind: "define", tokenKind: "letterSpacing", id, name, value }
        : undefined;
  }

  return kind satisfies never;
}

function resetValue(draft: EditDraft, theme: ThemeMode): string | undefined {
  const modeId = theme.id;

  if (draft.kind === "color") return session.colorToken({ kind: "reset", id: draft.id, modeId });

  if (draft.kind === "typography")
    return session.typographyToken({ kind: "reset", id: draft.id, modeId });

  if (draft.kind === "number")
    return session.numberVariable({ kind: "reset", id: draft.id, modeId });

  return session.themeToken({ kind: "reset", id: draft.id, modeId });
}

type CommitOutcome =
  | { readonly ok: true; readonly createdRef?: TokenRef }
  | { readonly ok: false; readonly error: string };

function commitDraft(draft: TokenDraft, allowEmptyCreateDismiss: boolean): CommitOutcome {
  const trimmed = draft.name.trim();

  if (draft.mode === "create" && trimmed === "" && allowEmptyCreateDismiss) {
    return { ok: true };
  }

  if (trimmed === "") return { ok: false, error: "Enter a token name." };

  if (draft.mode === "edit" && !isEditDirty(draft)) return { ok: true };

  if (draft.kind === "color") {
    if (draft.mode === "create") {
      const id = ColorTokenId.make(tokenId(trimmed));

      const problem = session.colorToken({
        kind: "define",
        id,
        name: trimmed,
        value: draft.value,
      });

      return problem === undefined
        ? { ok: true, createdRef: { family: "color", id } }
        : { ok: false, error: problem };
    }

    const problem = session.colorToken(saveCommand(draft, trimmed, draft.value));

    return problem === undefined ? { ok: true } : { ok: false, error: problem };
  }

  if (draft.kind === "typography") {
    if (!isLineHeight(draft.value.typography.lineHeight.trim())) {
      return { ok: false, error: "Enter auto or a positive line height (number, px, or %)." };
    }

    if (!isTypeMetric("letterSpacing", draft.value.typography.letterSpacing.trim())) {
      return { ok: false, error: "Enter a valid letter spacing (px or %)." };
    }

    const nextValue: TypographyToken["value"] = {
      fontSize: draft.value.fontSize,
      typography: {
        ...draft.value.typography,
        lineHeight: draft.value.typography.lineHeight.trim(),
        letterSpacing: draft.value.typography.letterSpacing.trim(),
      },
    };

    const problem = session.typographyToken(saveCommand(draft, trimmed, nextValue));

    return problem === undefined ? { ok: true } : { ok: false, error: problem };
  }

  if (draft.kind === "number") {
    const { id, value, shown, theme, targetKind } = draft;

    const problem =
      targetKind === "number"
        ? session.numberVariable(saveCommand(draft, trimmed, value))
        : session.convertNumberVariableKind({
            kind: "convert",
            id,
            targetKind,
            name: trimmed,
            ...(value !== shown && {
              edit: { value, ...(theme !== undefined && { modeId: theme.id }) },
            }),
          });

    return problem === undefined ? { ok: true } : { ok: false, error: problem };
  }

  if (draft.kind === "lineHeight" && !isLineHeight(String(draft.value).trim())) {
    return { ok: false, error: "Enter auto or a positive line height (number, px, or %)." };
  }

  if (
    draft.kind === "letterSpacing" &&
    !isTypeMetric("letterSpacing", String(draft.value).trim())
  ) {
    return { ok: false, error: "Enter a valid letter spacing (px or %)." };
  }

  const cleanValue =
    draft.kind === "lineHeight" || draft.kind === "letterSpacing"
      ? String(draft.value).trim()
      : draft.value;

  if (draft.mode === "create") {
    const id = ThemeTokenId.make(tokenId(trimmed));
    const command = buildDefineCommand(draft.kind, id, trimmed, cleanValue);

    if (command === undefined) return { ok: false, error: "Enter a valid token value." };
    const problem = session.themeToken(command);

    return problem === undefined
      ? { ok: true, createdRef: { family: "theme", kind: draft.kind, id } }
      : { ok: false, error: problem };
  }

  const problem = session.themeToken(saveCommand(draft, trimmed, cleanValue));

  return problem === undefined ? { ok: true } : { ok: false, error: problem };
}

function clampPopoverPosition(anchor: PopoverAnchor, width: number, height: number) {
  const edge = 8;
  const maxX = Math.max(edge, window.innerWidth - width - edge);
  const maxY = Math.max(edge, window.innerHeight - height - edge);

  return {
    x: Math.max(edge, Math.min(anchor.x, maxX)),
    y: Math.max(edge, Math.min(anchor.y, maxY)),
  };
}

function focusNameInput(input: HTMLInputElement | null) {
  input?.focus({ preventScroll: true });
  input?.select();
}

/**
 * Small floating editing window opened next to a clicked token row (or + menu trigger).
 * Saves automatically on close when anything changed and adds nothing to history when unchanged.
 */
export function ThemeTokenPopover({
  design,
  initialDraft,
  anchor,
  googleFontsEnabled,
  onClose,
  onDuplicated,
  onDeleted,
  onCreated,
}: {
  readonly design: DesignFile;
  readonly initialDraft: TokenDraft;
  readonly anchor: PopoverAnchor;
  readonly googleFontsEnabled: boolean;
  readonly onClose: () => void;
  readonly onDuplicated: (ref: TokenRef) => void;
  readonly onDeleted: () => void;
  readonly onCreated: (ref: TokenRef) => void;
}) {
  const localFamilies = useContext(DesktopFonts);
  const fileFamilies = useMemo(() => collectFileFamilies(design), [design]);

  const [draft, setDraftState] = useState<TokenDraft>(initialDraft);
  const [error, setError] = useState<string>();
  const draftRef = useRef<TokenDraft>(initialDraft);
  const rootRef = useRef<HTMLDialogElement>(null);

  function updateDraft(next: TokenDraft) {
    draftRef.current = next;
    setError(undefined);
    setDraftState(next);
  }

  function flushFocusedInput() {
    const active = document.activeElement;

    if (active instanceof HTMLElement && rootRef.current?.contains(active) === true) {
      active.blur();
    }
  }

  function saveAndClose(allowEmptyCreateDismiss: boolean) {
    flushFocusedInput();
    const outcome = commitDraft(draftRef.current, allowEmptyCreateDismiss);

    if (!outcome.ok) {
      setError(outcome.error);

      return;
    }

    if (outcome.createdRef !== undefined) onCreated(outcome.createdRef);
    onClose();
  }

  // Position the floating window beside the clicked row without overflowing the viewport.
  useLayoutEffect(() => {
    const el = rootRef.current;

    if (el === null) return;
    const rect = el.getBoundingClientRect();

    const pos = clampPopoverPosition(
      anchor,
      rect.width > 0 ? rect.width : 256,
      rect.height > 0 ? rect.height : 220,
    );

    el.style.left = String(pos.x) + "px";
    el.style.top = String(pos.y) + "px";
  }, [anchor]);

  const handleOutsidePointerDown = useEffectEvent((event: PointerEvent) => {
    const target = event.target;

    if (!(target instanceof Node)) return;

    if (rootRef.current?.contains(target) === true) return;

    if (target instanceof Element && target.closest(".font-menu-popover") !== null) return;

    saveAndClose(true);
  });

  const handleEscapeKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  });

  // Close and save on click outside the editing window (ignoring portal FontMenu popovers).
  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      handleOutsidePointerDown(event);
    }

    function onWindowKeyDown(event: globalThis.KeyboardEvent) {
      handleEscapeKey(event);
    }

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onWindowKeyDown, true);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onWindowKeyDown, true);
    };
  }, []);

  const colors: readonly ColorToken[] = design.colorTokens ?? [];
  const typed = design.themeTokens ?? [];
  const types = design.typographyTokens ?? [];
  const numbers: readonly NumberVariable[] = design.numberVariables ?? [];

  const descriptor =
    draft.kind === "number" || draft.kind === "typography"
      ? undefined
      : descriptorByKind.get(draft.kind);

  let heading: string;
  let prefix: string;

  if (draft.kind === "number") {
    heading = "Number variable";
    prefix = "--number-*";
  } else if (draft.kind === "typography") {
    heading = "Type style";
    prefix = "--type-*";
  } else {
    heading = descriptor?.label ?? draft.kind;
    prefix = descriptor?.prefix ?? "";
  }

  const sameKindAliases =
    draft.mode !== "edit"
      ? []
      : draft.kind === "color"
        ? colors.filter((token) => token.id !== draft.id)
        : draft.kind === "typography"
          ? types.filter((token) => token.id !== draft.id)
          : draft.kind === "number"
            ? numbers.filter((token) => token.id !== draft.id)
            : typed.filter((token) => token.kind === draft.kind && token.id !== draft.id);

  const converting = draft.kind === "number" && draft.targetKind !== "number";

  const endingLinks = converting
    ? numbers.flatMap((token) => (token.alias === draft.id ? [token.name] : []))
    : [];

  const linked =
    draft.mode === "edit" && (converting ? draft.hadAlias : draft.alias !== "" || draft.hadAlias);

  const headerTitle = draft.mode === "create" ? "New " + heading : heading;

  const content = (
    <dialog
      ref={rootRef}
      open
      aria-label={headerTitle}
      className="theme-popover"
      style={{ left: anchor.x, top: anchor.y }}
    >
      <div className="theme-popover-head">
        <div className="theme-popover-title">
          <strong>{headerTitle}</strong>
          <code>{prefix}</code>
        </div>
        <div className="theme-popover-actions">
          {draft.mode === "edit" ? (
            <>
              <button
                type="button"
                title="Duplicate token"
                aria-label="Duplicate token"
                onClick={() => {
                  flushFocusedInput();

                  if (draftRef.current.mode === "edit" && isEditDirty(draftRef.current)) {
                    const outcome = commitDraft(draftRef.current, false);

                    if (!outcome.ok) {
                      setError(outcome.error);

                      return;
                    }
                  }

                  const [created] = session.duplicateTokens([refOfEditDraft(draft)]);

                  if (created !== undefined) onDuplicated(created);
                  else onClose();
                }}
              >
                <Copy />
              </button>
              <button
                type="button"
                title="Delete token"
                aria-label="Delete token"
                onClick={() => {
                  session.deleteTokens([refOfEditDraft(draft)]);
                  onDeleted();
                }}
              >
                <Trash2 />
              </button>
            </>
          ) : null}
          <button
            type="button"
            title="Close"
            aria-label="Close token editor"
            onClick={() => saveAndClose(true)}
          >
            <X />
          </button>
        </div>
      </div>

      <form
        className="theme-popover-body"
        onSubmit={(event) => {
          event.preventDefault();
          saveAndClose(false);
        }}
      >
        {draft.kind === "color" ? (
          <div
            className="theme-popover-swatch"
            data-testid="token-popover-swatch"
            style={{ background: draft.value }}
            title={draft.value}
          />
        ) : null}

        <label className="field">
          <span>Name</span>
          <input
            ref={draft.mode === "create" ? focusNameInput : undefined}
            aria-label="Token name"
            placeholder="e.g. md, blue-500, sans"
            value={draft.name}
            onChange={(event) => updateDraft({ ...draft, name: event.currentTarget.value })}
          />
        </label>

        {draft.kind === "number" ? (
          <SelectField<"number" | NumericThemeTokenKind>
            label="Token kind"
            value={draft.targetKind}
            options={convertKindOptions}
            onChange={(targetKind) => updateDraft({ ...draft, targetKind })}
          />
        ) : null}

        {draft.mode === "edit" && !converting && sameKindAliases.length > 0 ? (
          <SelectField<string>
            label="Alias of"
            value={draft.alias}
            options={[
              { value: "", label: "Independent" },
              ...sameKindAliases.map((token) => ({ value: token.id, label: token.name })),
            ]}
            onChange={(nextAlias) => {
              if (draft.kind === "color") {
                updateDraft({
                  ...draft,
                  alias: nextAlias === "" ? "" : ColorTokenId.make(nextAlias),
                });
              } else if (draft.kind === "typography") {
                updateDraft({
                  ...draft,
                  alias: nextAlias === "" ? "" : TypographyTokenId.make(nextAlias),
                });
              } else if (draft.kind === "number") {
                updateDraft({
                  ...draft,
                  alias: nextAlias === "" ? "" : NumberVariableId.make(nextAlias),
                });
              } else {
                updateDraft({
                  ...draft,
                  alias: nextAlias === "" ? "" : ThemeTokenId.make(nextAlias),
                });
              }
            }}
          />
        ) : null}

        {converting ? (
          <small>
            Converts this legacy number variable into a typed token. Compatible layer bindings
            migrate automatically.
            {endingLinks.length > 0
              ? " These variables stop following it and keep their values: " +
                endingLinks.join(", ") +
                "."
              : null}
          </small>
        ) : null}

        {linked ? (
          <small>
            {converting
              ? "It stops following its alias and keeps its values in every mode."
              : draft.alias !== ""
                ? "Follows the linked token in every mode."
                : "Close or press Enter to unlink and edit independently."}
          </small>
        ) : (
          <>
            {draft.mode === "edit" && draft.theme !== undefined ? (
              <div className="theme-popover-mode">
                <small>Editing value for {draft.theme.name}.</small>
                {draft.hasOverride ? (
                  <button
                    type="button"
                    className="reset-mode"
                    onClick={() => {
                      if (draft.theme === undefined) return;
                      const problem = resetValue(draft, draft.theme);

                      if (problem !== undefined) setError(problem);
                      else onClose();
                    }}
                  >
                    Reset to Base
                  </button>
                ) : null}
              </div>
            ) : null}

            {draft.kind === "color" ? (
              <ColorPicker
                label="Token value"
                value={draft.value}
                onCommit={(value) => updateDraft({ ...draft, value })}
              />
            ) : draft.kind === "opacity" ? (
              <NumberField
                label="Token value"
                caption="Opacity"
                percentage
                min={0}
                max={100}
                value={Predicate.isNumber(draft.value) ? draft.value : 50}
                onCommit={(value) => updateDraft({ ...draft, value })}
              />
            ) : draft.kind === "radius" || draft.kind === "spacing" || draft.kind === "number" ? (
              <NumberField
                label="Token value"
                caption="Pixels"
                min={0}
                value={Predicate.isNumber(draft.value) ? draft.value : 0}
                onCommit={(value) => updateDraft({ ...draft, value })}
              />
            ) : draft.kind === "container" ||
              draft.kind === "breakpoint" ||
              draft.kind === "fontSize" ? (
              <NumberField
                label="Token value"
                caption="Pixels"
                min={1}
                value={Predicate.isNumber(draft.value) ? draft.value : 16}
                onCommit={(value) => updateDraft({ ...draft, value })}
              />
            ) : draft.kind === "fontFamily" ? (
              <FontMenu
                value={isFontFamily(draft.value) ? draft.value : "Inter Variable"}
                fileFamilies={fileFamilies}
                localFamilies={localFamilies}
                googleFontsEnabled={googleFontsEnabled}
                onChange={(family) => updateDraft({ ...draft, value: family })}
              />
            ) : draft.kind === "fontWeight" ? (
              <>
                <SelectField
                  label="Weight preset"
                  value={
                    weightPresets.some((p) => p.value === String(draft.value))
                      ? String(draft.value)
                      : undefined
                  }
                  options={weightPresets}
                  onChange={(next) => updateDraft({ ...draft, value: Number(next) })}
                />
                <NumberField
                  label="Token value"
                  caption="Weight"
                  integer
                  min={1}
                  max={1000}
                  value={Predicate.isNumber(draft.value) ? draft.value : 400}
                  onCommit={(value) => updateDraft({ ...draft, value })}
                />
              </>
            ) : draft.kind === "typography" ? (
              <>
                <FontMenu
                  value={draft.value.typography.family}
                  fileFamilies={fileFamilies}
                  localFamilies={localFamilies}
                  googleFontsEnabled={googleFontsEnabled}
                  onChange={(family) =>
                    updateDraft({
                      ...draft,
                      value: {
                        ...draft.value,
                        typography: { ...draft.value.typography, family },
                      },
                    })
                  }
                />
                <NumberField
                  label="Token font size"
                  caption="Size"
                  min={1}
                  value={draft.value.fontSize}
                  onCommit={(fontSize) =>
                    updateDraft({ ...draft, value: { ...draft.value, fontSize } })
                  }
                />
                <NumberField
                  label="Token font weight"
                  caption="Weight"
                  integer
                  min={1}
                  max={1000}
                  value={draft.value.typography.weight}
                  onCommit={(weight) =>
                    updateDraft({
                      ...draft,
                      value: {
                        ...draft.value,
                        typography: { ...draft.value.typography, weight },
                      },
                    })
                  }
                />
                <label className="field">
                  <span>Leading</span>
                  <input
                    aria-label="Token line height"
                    value={draft.value.typography.lineHeight}
                    onChange={(event) =>
                      updateDraft({
                        ...draft,
                        value: {
                          ...draft.value,
                          typography: {
                            ...draft.value.typography,
                            lineHeight: event.currentTarget.value,
                          },
                        },
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>Tracking</span>
                  <input
                    aria-label="Token letter spacing"
                    value={draft.value.typography.letterSpacing}
                    onChange={(event) =>
                      updateDraft({
                        ...draft,
                        value: {
                          ...draft.value,
                          typography: {
                            ...draft.value.typography,
                            letterSpacing: event.currentTarget.value,
                          },
                        },
                      })
                    }
                  />
                </label>
              </>
            ) : (
              <label className="field">
                <span>{draft.kind === "lineHeight" ? "Leading" : "Tracking"}</span>
                <input
                  aria-label="Token value"
                  placeholder={
                    draft.kind === "lineHeight" ? "150%, 1.5, 24px, auto" : "-2.5% or 0.5px"
                  }
                  value={String(draft.value)}
                  onChange={(event) => updateDraft({ ...draft, value: event.currentTarget.value })}
                />
              </label>
            )}
          </>
        )}

        {error !== undefined ? <p role="alert">{error}</p> : null}

        {draft.mode === "create" ? (
          <div className="theme-popover-footer">
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" disabled={draft.name.trim() === ""}>
              Save token
            </button>
          </div>
        ) : (
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        )}
      </form>
    </dialog>
  );

  return createPortal(content, document.body);
}
