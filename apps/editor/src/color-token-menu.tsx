import {
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { Check, Pencil, Plus, Unlink2 } from "lucide-react";
import {
  ColorTokenId,
  tokenValue,
  toSrgbHex,
  type Color,
  type ColorToken,
  type ThemeMode,
} from "@draftroom/core";
import { stopActivationKeys, stopLayerKeys } from "./activation-keys.ts";
import { ActiveMode } from "./token-controls.tsx";
import { tokenId } from "./token-id.ts";
import "./color-token-control.css";

/** Four circles in a 2×2 grid — Paper's universal color-token trigger icon. */
function FourCirclesIcon(): ReactElement {
  return (
    <svg
      className="ct-four-circles"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="4.5" cy="4.5" r="2.2" />
      <circle cx="11.5" cy="4.5" r="2.2" />
      <circle cx="4.5" cy="11.5" r="2.2" />
      <circle cx="11.5" cy="11.5" r="2.2" />
    </svg>
  );
}

export type ColorTokenMenuProps = {
  /** Accessible name for the token trigger button (e.g. "Fill token", "Border token"). */
  readonly label: string;
  /** Current color value used as the default when creating a new color token. */
  readonly value: Color;
  /** Linked color token ID, or undefined when unlinked or mixed. */
  readonly binding: ColorTokenId | undefined;
  /** True when a multi-selection has differing token bindings across selected layers. */
  readonly mixed?: boolean;
  /** Available color tokens in the current document. */
  readonly tokens: readonly ColorToken[];
  /** Explicit theme mode; defaults to `ActiveMode` context. */
  readonly mode?: ThemeMode | undefined;
  /** Convert resolved token colors to 6-digit sRGB hex (for shader color slots). */
  readonly hexOnly?: boolean;
  /** Extra class name on the linked badge wrapper (e.g. "shader-token-badge"). */
  readonly badgeClassName?: string;
  /** Render compactly without mode subtitles (for pickers/toolbars). */
  readonly compact?: boolean;
  /** The trigger, for an external inline form that gives the focus back when it closes. */
  readonly triggerRef?: Ref<HTMLButtonElement | null>;
  /** Optional handler to open an inline editor for the linked token. */
  readonly onEditToken?: (bound: ColorToken) => void;
  /** Optional content rendered beneath the trigger/pill (e.g. inline token edit form). */
  readonly below?: ReactNode;
  /** Hide mode/alias subtitles while an external inline form is open. */
  readonly hideMeta?: boolean;
  /** Called when the menu opens so external inline forms can close. */
  readonly onOpenMenu?: () => void;
  /** Called when the user selects an existing color token from the menu. */
  readonly onSelect: (tokenId: ColorTokenId, resolvedColor: Color) => void;
  /** Called when the user detaches via the detach button or Backspace. */
  readonly onDetach: () => void;
  /** Create a new color token from `value` and bind this color; returns error message on failure. */
  readonly onCreate: (id: ColorTokenId, name: string) => string | undefined;
};

const POPOVER_WIDTH = 228;

const POPOVER_MAX_HEIGHT = 280;

const POPOVER_GAP = 6;

const VIEWPORT_PAD = 8;

export function focusAndSelect(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

export function revealAlert(alert: HTMLParagraphElement | null) {
  if (alert === null) return;
  alert.parentElement?.querySelector("input")?.focus({ preventScroll: true });
  alert.scrollIntoView({ block: "nearest" });
}

function resolveColor(token: ColorToken, mode: ThemeMode | undefined, hexOnly: boolean): Color {
  const raw = tokenValue(token, mode?.id);

  return hexOnly ? toSrgbHex(raw) : raw;
}

/** Holding the Enter that chose something must not press the button that has the focus next. */
function ignoreHeldEnter(event: KeyboardEvent<HTMLElement>) {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}

/** Keys pressed in the open menu belong to it, not to the selected layers. */
function handlePopoverKeyDown(event: KeyboardEvent<HTMLElement>) {
  ignoreHeldEnter(event);
  stopLayerKeys(event);
}

function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  handlePopoverKeyDown(event);

  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  event.stopPropagation();

  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  );

  if (items.length === 0) return;
  const focused = document.activeElement;
  const index = focused instanceof HTMLButtonElement ? items.indexOf(focused) : -1;
  const delta = event.key === "ArrowDown" ? 1 : -1;
  items[(index + delta + items.length) % items.length]?.focus();
}

/**
 * Core four-circle color token trigger, searchable menu, inline token creation,
 * linked token pill with detach button, and Backspace-to-detach support.
 */
export function ColorTokenMenu({
  label,
  value,
  binding,
  mixed = false,
  tokens,
  mode: explicitMode,
  hexOnly = false,
  badgeClassName,
  compact = false,
  triggerRef: givenTriggerRef,
  onEditToken,
  below,
  hideMeta = false,
  onOpenMenu,
  onSelect,
  onDetach,
  onCreate,
}: ColorTokenMenuProps): ReactElement {
  const contextMode = useContext(ActiveMode);
  const mode = explicitMode ?? contextMode;

  const [menuView, setMenuView] = useState<"closed" | "search" | "create">("closed");
  const [query, setQuery] = useState("");
  const [createName, setCreateName] = useState("");
  const [createError, setCreateError] = useState<string>();
  const [pos, setPos] = useState({ left: VIEWPORT_PAD, top: 64 });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  /** The trigger got the focus from a click elsewhere, so nobody sees that it has it. */
  const focusedByMouse = useRef(false);
  useImperativeHandle<HTMLButtonElement | null, HTMLButtonElement | null>(
    givenTriggerRef,
    () => triggerRef.current,
    [],
  );

  const bound = binding === undefined ? undefined : tokens.find((token) => token.id === binding);
  const open = menuView !== "closed";
  const trimmedQuery = query.trim().toLowerCase();

  const filtered =
    trimmedQuery === ""
      ? tokens
      : tokens.filter(
          (token) =>
            token.name.toLowerCase().includes(trimmedQuery) ||
            token.id.toLowerCase().includes(trimmedQuery),
        );

  function closeMenu(restoreFocus = false) {
    setMenuView("closed");
    setQuery("");
    setCreateName("");
    setCreateError(undefined);

    if (restoreFocus) queueMicrotask(() => triggerRef.current?.focus());
  }

  function openSearchMenu() {
    onOpenMenu?.();
    setQuery("");
    setCreateError(undefined);
    setMenuView("search");
  }

  function toggleMenu() {
    if (open) closeMenu(false);
    else openSearchMenu();
  }

  function startCreate(initial = "") {
    setCreateName(initial);
    setCreateError(undefined);
    setMenuView("create");
  }

  function selectToken(token: ColorToken) {
    onSelect(token.id, resolveColor(token, mode, hexOnly));
    closeMenu(true);
  }

  function submitCreate() {
    const id = ColorTokenId.make(tokenId(createName));
    const err = onCreate(id, createName);

    if (err !== undefined) {
      setCreateError(err);

      return;
    }

    closeMenu(true);
  }

  /** The trigger stays when the link goes, so the next key press still belongs to this control. */
  function detach() {
    triggerRef.current?.focus();
    closeMenu(false);
    onDetach();
  }

  /** A click has a count, and a key press on a button has none. */
  function noteMouse(event: MouseEvent) {
    focusedByMouse.current = event.detail > 0;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    // After a choice with the mouse, holding Space moves the canvas like it does everywhere else.
    if (event.key === " " && focusedByMouse.current) return;
    ignoreHeldEnter(event);
    stopActivationKeys(event);

    // The editor would select the next layer, and Edit and Detach would be out of reach.
    if (event.key === "Tab") event.stopPropagation();

    if (event.key !== "Backspace" && event.key !== "Delete") return;
    event.preventDefault();
    event.stopPropagation();

    if (bound !== undefined || mixed) detach();
  }

  useLayoutEffect(() => {
    if (!open) return undefined;

    function position() {
      const anchor = triggerRef.current;

      if (anchor === null) return;
      const rect = anchor.getBoundingClientRect();
      const width = popoverRef.current?.offsetWidth ?? POPOVER_WIDTH;
      const height = popoverRef.current?.offsetHeight ?? POPOVER_MAX_HEIGHT;

      const left = Math.max(
        VIEWPORT_PAD,
        Math.min(rect.right - width, window.innerWidth - width - VIEWPORT_PAD),
      );

      const belowTop = rect.bottom + POPOVER_GAP;

      const top =
        belowTop + height <= window.innerHeight - VIEWPORT_PAD
          ? belowTop
          : Math.max(VIEWPORT_PAD, rect.top - height - POPOVER_GAP);

      setPos((current) => (current.left === left && current.top === top ? current : { left, top }));
    }

    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);

    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, menuView, filtered.length]);

  useEffect(() => {
    if (menuView === "search") searchRef.current?.focus({ preventScroll: true });
  }, [menuView]);

  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target;

      if (!(target instanceof Node)) return;

      if (popoverRef.current?.contains(target) === true) return;

      if (triggerRef.current?.contains(target) === true) return;
      closeMenu(false);
    };

    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    };

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleEscape, true);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleEscape, true);
    };
  }, [open]);

  const actionLabel = label.toLowerCase();

  const linkedClassName =
    badgeClassName !== undefined && badgeClassName !== ""
      ? "ct-linked " + badgeClassName
      : "ct-linked";

  const popover = open
    ? createPortal(
        <div
          ref={popoverRef}
          className="ct-popover"
          data-ct-popover="true"
          style={{ left: pos.left, top: pos.top }}
          onPointerDown={(event) => event.stopPropagation()}
          onClickCapture={noteMouse}
          onKeyDownCapture={() => {
            focusedByMouse.current = false;
          }}
        >
          {menuView === "search" ? (
            <>
              <input
                ref={searchRef}
                type="search"
                className="ct-search"
                aria-label="Search color tokens"
                placeholder="Search color tokens…"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  handlePopoverKeyDown(event);

                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    popoverRef.current
                      ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
                      ?.focus();
                  } else if (event.key === "Enter" && !event.repeat) {
                    event.preventDefault();

                    if (filtered.length === 1 && filtered[0] !== undefined) {
                      selectToken(filtered[0]);
                    } else if (filtered.length === 0 && query.trim() !== "") {
                      startCreate(query.trim());
                    }
                  }
                }}
              />
              <div
                className="ct-list"
                role="menu"
                tabIndex={-1}
                aria-label={label + " menu"}
                onKeyDown={handleMenuKeyDown}
              >
                {mixed ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="ct-option ct-option-detach"
                    onClick={detach}
                  >
                    <Unlink2 aria-hidden="true" />
                    <span className="ct-option-name">Detach mixed tokens</span>
                  </button>
                ) : null}
                {filtered.length === 0 ? (
                  <div className="ct-empty">
                    {tokens.length === 0 ? "No color tokens yet" : "No matching color tokens"}
                  </div>
                ) : (
                  filtered.map((token) => {
                    const resolved = resolveColor(token, mode, hexOnly);
                    const active = token.id === bound?.id;

                    return (
                      <button
                        key={token.id}
                        type="button"
                        role="menuitem"
                        className="ct-option"
                        data-active={active ? "true" : undefined}
                        onClick={() => selectToken(token)}
                      >
                        <span className="ct-swatch" style={{ backgroundColor: resolved }} />
                        <span className="ct-option-name">{token.name}</span>
                        <span className="ct-option-value">{resolved}</span>
                        {active ? (
                          <span className="ct-option-check" aria-hidden="true">
                            <Check />
                          </span>
                        ) : null}
                      </button>
                    );
                  })
                )}
              </div>
              <div className="ct-footer">
                <button
                  type="button"
                  className="ct-create-btn"
                  onKeyDown={handlePopoverKeyDown}
                  onClick={() => startCreate(query.trim())}
                >
                  <Plus aria-hidden="true" />
                  <span>Create color token</span>
                </button>
              </div>
            </>
          ) : (
            <form
              className="ct-create-form"
              onSubmit={(event) => {
                event.preventDefault();
                submitCreate();
              }}
            >
              <div className="ct-create-preview">
                <span className="ct-swatch" style={{ backgroundColor: value }} />
                <span>{value}</span>
              </div>
              <label className="field">
                <input
                  ref={focusAndSelect}
                  aria-label="Color token name"
                  placeholder="Color token name"
                  value={createName}
                  onKeyDown={handlePopoverKeyDown}
                  onChange={(event) => {
                    setCreateError(undefined);
                    setCreateName(event.currentTarget.value);
                  }}
                />
              </label>
              {createError !== undefined ? (
                <p role="alert" className="ct-error" ref={revealAlert}>
                  {createError}
                </p>
              ) : null}
              <div className="ct-form-actions">
                <button
                  type="button"
                  onKeyDown={handlePopoverKeyDown}
                  onClick={() => setMenuView("search")}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="ct-primary"
                  disabled={!createName.trim()}
                  onKeyDown={handlePopoverKeyDown}
                >
                  Save token
                </button>
              </div>
            </form>
          )}
        </div>,
        document.body,
      )
    : null;

  return (
    <div className={compact ? "ct-control is-compact" : "ct-control"}>
      <div className={bound === undefined ? "ct-unlinked" : linkedClassName}>
        <button
          ref={triggerRef}
          type="button"
          className={bound !== undefined ? "ct-pill" : mixed ? "ct-trigger is-mixed" : "ct-trigger"}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-pressed={bound !== undefined ? undefined : mixed ? "mixed" : false}
          data-token-id={bound?.id}
          title={
            bound !== undefined
              ? bound.name + " (Backspace to detach)"
              : mixed
                ? "Mixed color tokens"
                : label
          }
          onKeyDown={handleKeyDown}
          onBlur={() => {
            focusedByMouse.current = false;
          }}
          onClick={toggleMenu}
        >
          <FourCirclesIcon />
          {bound !== undefined ? <span className="ct-pill-name">{bound.name}</span> : null}
        </button>
        {bound !== undefined && onEditToken !== undefined ? (
          <button
            type="button"
            className="ct-icon-btn"
            title={"Edit " + bound.name}
            aria-label={"Edit " + actionLabel}
            onKeyDown={handleKeyDown}
            onClick={() => {
              closeMenu(false);
              onEditToken(bound);
            }}
          >
            <Pencil aria-hidden="true" />
          </button>
        ) : null}
        {bound !== undefined ? (
          <button
            type="button"
            className="ct-detach"
            title={"Detach " + bound.name}
            aria-label={"Detach " + actionLabel}
            onKeyDown={handleKeyDown}
            onClick={(event) => {
              detach();
              noteMouse(event);
            }}
          >
            <Unlink2 aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {!compact && !hideMeta && bound?.alias !== undefined ? (
        <small className="ct-meta">
          Alias of {tokens.find((token) => token.id === bound.alias)?.name}
        </small>
      ) : null}

      {!compact && !hideMeta && mode !== undefined && bound !== undefined ? (
        <small className="ct-meta">
          {mode.name} ·{" "}
          {bound.overrides?.some((entry) => entry.modeId === mode.id) === true
            ? "Override"
            : "Using Base"}
        </small>
      ) : null}

      {below}
      {popover}
    </div>
  );
}
