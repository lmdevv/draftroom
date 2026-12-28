import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Copy, Trash2, X } from "lucide-react";
import { Equal, Predicate, Schema } from "effect";
import {
  ColorTokenId,
  isLineHeight,
  isTypeMetric,
  mergeTypeStyle,
  lowestGap,
  NumberVariableId,
  ThemeTokenId,
  tokenChange,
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
import { stopLayerKeys } from "./activation-keys.ts";
import { DesktopFonts } from "./desktop-bridge.ts";
import { needsEnterKey, useFloatingWindow } from "./floating-window.ts";
import { FontMenu } from "./font-menu.tsx";
import { collectFileFamilies } from "./font-menu-model.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { holdOpenEdit } from "./open-edit.ts";
import { session } from "./session.ts";
import { descriptorByKind, type MenuTokenKind } from "./theme-panel-model.ts";
import { TokenColorField } from "./token-color-field.tsx";
import { tokenId } from "./token-id.ts";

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

export function refOfEditDraft(draft: EditDraft): TokenRef {
  if (draft.kind === "color") return { family: "color", id: draft.id };

  if (draft.kind === "typography") return { family: "typography", id: draft.id };

  if (draft.kind === "number") return { family: "number", id: draft.id };

  return { family: "theme", kind: draft.kind, id: draft.id };
}

/** Saved text fields have no spaces around them. */
function cleanDraft(draft: TokenDraft): TokenDraft {
  if (draft.kind === "typography") {
    const { fontSize, typography } = draft.value;

    return {
      ...draft,
      value: {
        fontSize,
        typography: {
          ...typography,
          lineHeight: typography.lineHeight.trim(),
          letterSpacing: typography.letterSpacing.trim(),
        },
      },
    };
  }

  return draft.kind === "lineHeight" || draft.kind === "letterSpacing"
    ? { ...draft, value: String(draft.value).trim() }
    : draft;
}

/** The command for what the person changed. Undefined when the token stays as it was. */
function changeOf<Id extends string, Value>(draft: EditState<Id, Value>) {
  return tokenChange(
    draft.id,
    {
      name: draft.initialName,
      value: draft.shown,
      alias: draft.initialAlias === "" ? null : draft.initialAlias,
    },
    { name: draft.name, value: draft.value, alias: draft.alias === "" ? null : draft.alias },
    draft.theme?.id,
  );
}

function isEditDirty(draft: EditDraft): boolean {
  if (draft.kind === "color") return changeOf(draft) !== undefined;

  if (draft.kind === "typography") return changeOf(draft) !== undefined;

  if (draft.kind === "number")
    return draft.targetKind !== "number" || changeOf(draft) !== undefined;

  return changeOf(draft) !== undefined;
}

function tokenExists(ref: TokenRef): boolean {
  const { colorTokens, numberVariables, themeTokens, typographyTokens } = session.get().design;

  const tokens = {
    color: colorTokens,
    number: numberVariables,
    theme: themeTokens,
    typography: typographyTokens,
  }[ref.family];

  return tokens?.some((token) => token.id === ref.id) === true;
}

/** Say why a value cannot be saved. The other fields only offer valid values. */
function valueProblem(draft: TokenDraft): string | undefined {
  const { lineHeight, letterSpacing } =
    draft.kind === "typography"
      ? draft.value.typography
      : {
          lineHeight: draft.kind === "lineHeight" ? String(draft.value) : "auto",
          letterSpacing: draft.kind === "letterSpacing" ? String(draft.value) : "0%",
        };

  if (!isLineHeight(lineHeight)) return "Enter auto or a positive line height (number, px, or %).";

  return isTypeMetric("letterSpacing", letterSpacing)
    ? undefined
    : "Enter a valid letter spacing (px or %).";
}

/** Save an edit and return the problem, if any. Other people's changes to the token stay. */
function saveEdit(draft: EditDraft): string | undefined {
  if (draft.kind === "color") {
    const command = changeOf(draft);

    return command && session.colorToken(command);
  }

  if (draft.kind === "typography") {
    const command = changeOf(draft);

    if (command?.kind !== "edit") return command && session.typographyToken(command);
    const current = session.get().design.typographyTokens?.find((token) => token.id === draft.id);

    return session.typographyToken({
      ...command,
      value:
        current === undefined
          ? command.value
          : mergeTypeStyle(draft.shown, command.value, tokenValue(current, draft.theme?.id)),
    });
  }

  if (draft.kind === "number") {
    const { id, name, initialName, value, shown, theme, targetKind } = draft;

    if (targetKind === "number") {
      const command = changeOf(draft);

      return command && session.numberVariable(command);
    }

    const current = session.get().design.numberVariables?.find((token) => token.id === id);

    return session.convertNumberVariableKind({
      kind: "convert",
      id,
      targetKind,
      name: name.trim() === initialName ? (current?.name ?? initialName) : name.trim(),
      ...(value !== shown && {
        edit: { value, ...(theme !== undefined && { modeId: theme.id }) },
      }),
    });
  }

  const command = changeOf(draft);

  return command && session.themeToken(command);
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

function commitDraft(entered: TokenDraft, allowEmptyCreateDismiss: boolean): CommitOutcome {
  const draft = cleanDraft(entered);
  const name = draft.name.trim();

  if (draft.mode === "create" && name === "" && allowEmptyCreateDismiss) return { ok: true };

  if (draft.mode === "edit" && !isEditDirty(draft)) return { ok: true };

  if (name === "") return { ok: false, error: "Enter a token name." };

  const invalid = valueProblem(draft);

  if (invalid !== undefined) return { ok: false, error: invalid };

  if (draft.mode === "edit") {
    const problem = saveEdit(draft);

    return problem === undefined ? { ok: true } : { ok: false, error: problem };
  }

  if (draft.kind === "color") {
    const id = ColorTokenId.make(tokenId(name));
    const problem = session.colorToken({ kind: "define", id, name, value: draft.value });

    return problem === undefined
      ? { ok: true, createdRef: { family: "color", id } }
      : { ok: false, error: problem };
  }

  const id = ThemeTokenId.make(tokenId(name));
  const command = buildDefineCommand(draft.kind, id, name, draft.value);

  if (command === undefined) return { ok: false, error: "Enter a valid token value." };
  const problem = session.themeToken(command);

  return problem === undefined
    ? { ok: true, createdRef: { family: "theme", kind: draft.kind, id } }
    : { ok: false, error: problem };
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

/** What a field of the window opens beside it. The color picker can also sample the canvas. */
const attachedWindows = ".font-menu-popover, .color-popover, .eyedropper";

/** The native list of a select closes on Escape by itself. Older browsers cannot tell. */
function hasOpenList(root: HTMLElement): boolean {
  return (
    root.querySelector('[aria-haspopup][aria-expanded="true"]') !== null ||
    (CSS.supports("selector(select:open)") && root.querySelector("select:open") !== null)
  );
}

/** Clipboard keys outside a text field would copy, cut or paste canvas layers. */
function stopLayerClipboard(event: ClipboardEvent<HTMLElement>) {
  event.stopPropagation();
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
  ref: rootRef,
  onClose,
  onDuplicated,
  onCreated,
}: {
  readonly design: DesignFile;
  readonly initialDraft: TokenDraft;
  readonly anchor: PopoverAnchor;
  readonly googleFontsEnabled: boolean;
  readonly ref: RefObject<HTMLDialogElement | null>;
  /** Called once. The focus goes back to the list unless the person went somewhere else. */
  readonly onClose: (returnFocus: boolean) => void;
  readonly onDuplicated: (ref: TokenRef) => void;
  readonly onCreated: (ref: TokenRef) => void;
}) {
  const localFamilies = useContext(DesktopFonts);
  const fileFamilies = useMemo(() => collectFileFamilies(design), [design]);

  const [draft, setDraftState] = useState<TokenDraft>(initialDraft);
  const [error, setError] = useState<string>();
  const [basePos, setBasePos] = useState({ left: anchor.x, top: anchor.y });
  const floating = useFloatingWindow({ panelRef: rootRef, resetKey: anchor });
  const draftRef = useRef<TokenDraft>(initialDraft);
  const settledRef = useRef(false);

  function updateDraft(next: TokenDraft) {
    draftRef.current = next;
    setError(undefined);
    setDraftState(next);
  }

  function flushFocusedInput() {
    const active = document.activeElement;

    if (
      active instanceof HTMLElement &&
      (rootRef.current?.contains(active) === true || active.closest(".color-popover") !== null)
    ) {
      active.blur();
    }
  }

  /** Close without saving again. */
  function close(returnFocus = true) {
    settledRef.current = true;
    onClose(returnFocus);
  }

  /** Close when somebody else deleted the token. Nothing can be saved then. */
  function closeDeleted(returnFocus: boolean): boolean {
    const latest = cleanDraft(draftRef.current);

    if (latest.mode === "create" || tokenExists(refOfEditDraft(latest))) return false;

    if (isEditDirty(latest))
      session.reportNotice("“" + latest.initialName + "” was deleted. Your change was not saved.");
    close(returnFocus);

    return true;
  }

  function saveAndClose({ dismissEmpty = true, returnFocus = true } = {}): boolean {
    flushFocusedInput();

    if (closeDeleted(returnFocus)) return true;
    const outcome = commitDraft(draftRef.current, dismissEmpty);

    if (!outcome.ok) {
      setError(outcome.error);

      return false;
    }

    // The new token takes the focus from here.
    close(returnFocus && outcome.createdRef === undefined);

    if (outcome.createdRef !== undefined) onCreated(outcome.createdRef);

    return true;
  }

  /** The window has to go now. Save what is valid and say so when something is not. */
  function saveBeforeLeaving() {
    if (settledRef.current) return;
    flushFocusedInput();

    if (closeDeleted(false)) return;
    const latest = draftRef.current;
    const outcome = commitDraft(latest, true);

    if (!outcome.ok)
      session.reportNotice("“" + latest.name.trim() + "” was not saved. " + outcome.error);
    close(false);
  }

  // Leaving the tab, the file or the page saves like every other way of closing.
  const leave = useEffectEvent(saveBeforeLeaving);

  useEffect(() => {
    const release = holdOpenEdit(() => leave());

    function onPageHide() {
      leave();
    }

    window.addEventListener("pagehide", onPageHide);

    return () => {
      window.removeEventListener("pagehide", onPageHide);
      release();
    };
  }, []);

  // Position the floating window beside the clicked row without overflowing the viewport.
  useLayoutEffect(() => {
    function place() {
      const el = rootRef.current;

      if (el === null) return;
      const rect = el.getBoundingClientRect();

      const pos = clampPopoverPosition(
        anchor,
        rect.width > 0 ? rect.width : 256,
        rect.height > 0 ? rect.height : 220,
      );

      setBasePos((current) =>
        current.left === pos.x && current.top === pos.y ? current : { left: pos.x, top: pos.y },
      );
    }

    place();
    window.addEventListener("resize", place);

    return () => window.removeEventListener("resize", place);
  }, [anchor, rootRef]);

  const handleOutsidePointerDown = useEffectEvent((event: PointerEvent) => {
    const target = event.target;

    if (!(target instanceof Node)) return;

    if (rootRef.current?.contains(target) === true) return;

    if (target instanceof Element && target.closest(attachedWindows) !== null) return;

    saveAndClose({ returnFocus: false });
  });

  const handleWindowKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.isComposing) return;

    if (event.key === "Escape") {
      // A list or color picker of the window closes first, by its own listener.
      if (rootRef.current !== null && hasOpenList(rootRef.current)) return;
      event.preventDefault();
      event.stopPropagation();
      saveAndClose();

      return;
    }

    if (
      event.key === "Enter" &&
      !event.repeat &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      if (rootRef.current !== null && hasOpenList(rootRef.current)) return;

      if (document.querySelector(attachedWindows) !== null) return;

      if (needsEnterKey(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      // Only a window without any input closes unsaved.
      flushFocusedInput();
      saveAndClose({ dismissEmpty: Equal.equals(draftRef.current, initialDraft) });
    }
  });

  // Close and save on click outside the editing window and its attached windows.
  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      handleOutsidePointerDown(event);
    }

    function onWindowKeyDown(event: globalThis.KeyboardEvent) {
      handleWindowKey(event);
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
      tabIndex={-1}
      aria-label={headerTitle}
      className="theme-popover"
      style={{ left: basePos.left, top: basePos.top, ...floating.style }}
      onKeyDown={(event) => {
        // Holding the Enter that opened the window must not close it again.
        if (event.key === "Enter" && event.repeat) event.preventDefault();
        stopLayerKeys(event);
      }}
      onCopy={stopLayerClipboard}
      onCut={stopLayerClipboard}
      onPaste={stopLayerClipboard}
    >
      <div
        className="theme-popover-head"
        data-dragging={floating.dragging || undefined}
        {...floating.handleProps}
      >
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
                  if (!saveAndClose()) return;
                  const [created] = session.duplicateTokens([refOfEditDraft(draft)]);

                  if (created !== undefined) onDuplicated(created);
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
                  close();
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
            onClick={() => saveAndClose()}
          >
            <X />
          </button>
        </div>
      </div>

      <form
        className="theme-popover-body"
        onSubmit={(event) => {
          event.preventDefault();
          saveAndClose({ dismissEmpty: false });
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
            ref={focusNameInput}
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
                      else close();
                    }}
                  >
                    Reset to Base
                  </button>
                ) : null}
              </div>
            ) : null}

            {draft.kind === "color" ? (
              <TokenColorField
                label="Token value"
                design={design}
                {...(draft.mode === "edit" && {
                  token: {
                    id: draft.id,
                    ...(draft.theme !== undefined && { modeId: draft.theme.id }),
                  },
                })}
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
                min={draft.kind === "number" ? lowestGap : 0}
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
            <button type="button" onClick={() => close()}>
              Cancel
            </button>
            <button type="submit" disabled={draft.name.trim() === ""}>
              Save token
            </button>
          </div>
        ) : (
          <>
            {error === undefined ? null : (
              <div className="theme-popover-footer">
                <button type="button" onClick={() => close()}>
                  Discard changes
                </button>
              </div>
            )}
            <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
          </>
        )}
      </form>
    </dialog>
  );

  return createPortal(content, document.body);
}
