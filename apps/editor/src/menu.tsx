import "./menu.css";
import { useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronRight } from "lucide-react";
import type { Point } from "@draftroom/core";

/** One entry of a menu. Groups of entries are separated by a line. */
export type MenuItem = {
  readonly id: string;
  readonly label: string;
  /** Shortcut in the platform's own notation. */
  readonly shortcut?: string | undefined;
  /** The same shortcut for assistive technology. */
  readonly ariaShortcut?: string | undefined;
  /** Extra detail beside the label, such as the scale of an image. */
  readonly detail?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly danger?: boolean | undefined;
} & (
  | { readonly run: () => void; readonly checked?: boolean | undefined }
  | { readonly items: readonly (readonly MenuItem[])[] }
);

type MenuGroups = readonly (readonly MenuItem[])[];

/** Where a menu opens: at the pointer, or below the button that opened it. */
export type MenuAnchor = Point & { readonly align?: "end" };

/** Letters typed within this time are read as one word. */
const typeAheadMs = 600;

const edge = 6;

function clamp(value: number, size: number, limit: number) {
  return Math.max(edge, Math.min(value, limit - size - edge));
}

/** A column of commands with the keyboard behaviour of a desktop menu. */
function MenuColumn({
  label,
  groups,
  place,
  close,
  back,
  passKey,
}: {
  readonly label: string;
  readonly groups: MenuGroups;
  readonly place: (menu: HTMLElement) => Point;
  readonly close: () => void;
  /** Return to the parent item. Only a submenu has one. */
  readonly back?: () => void;
  readonly passKey: (event: globalThis.KeyboardEvent) => boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });

  const [open, setOpen] = useState<{ readonly id: string; readonly box: DOMRect } | null>(null);

  const position = useEffectEvent((menu: HTMLElement) => place(menu));

  useLayoutEffect(() => {
    const menu = root.current;

    if (menu === null) return;
    const at = position(menu);
    menu.style.left = String(at.x) + "px";
    menu.style.top = String(at.y) + "px";
    entries()[0]?.focus({ preventScroll: true });
  }, []);

  /** Items of this column only. A submenu is nested inside its parent item's wrapper. */
  function entries() {
    return [...(root.current?.querySelectorAll<HTMLElement>("[data-menu-item]") ?? [])].filter(
      (item) => item.closest("[role=menu]") === root.current,
    );
  }

  function activate(item: MenuItem, element: HTMLElement) {
    if (item.disabled === true) return;

    if ("items" in item) {
      setOpen({ id: item.id, box: element.getBoundingClientRect() });

      return;
    }

    // Settings stay open, so several can be changed in a row.
    if (item.checked === undefined) close();
    item.run();
  }

  function focusTyped(key: string, at: number, focused: number) {
    const items = entries();

    const text =
      (at - typed.current.at < typeAheadMs ? typed.current.text : "") + key.toLowerCase();

    typed.current = { text, at };
    // Repeating one letter steps through the items that start with it.
    const letter = text.charAt(0);
    const repeated = text === letter.repeat(text.length);
    const query = repeated ? letter : text;
    const start = repeated ? focused + 1 : Math.max(0, focused);

    [...items.slice(start), ...items.slice(0, start)]
      .find((item) => item.dataset.label?.toLowerCase().startsWith(query) === true)
      ?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const { key } = event;

    // A shortcut works the same with its menu open.
    if (passKey(event.nativeEvent)) {
      close();

      return;
    }

    event.stopPropagation();

    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const items = entries();

    const focused = items.findIndex((item) => item === document.activeElement);

    const item = groups.flat().find((entry) => entry.id === items[focused]?.dataset.menuItem);

    // A space continues a word being typed, as in "paste to". Otherwise it runs the command.
    const typing =
      key === " " && typed.current.text !== "" && event.timeStamp - typed.current.at < typeAheadMs;

    if (typing) focusTyped(key, event.timeStamp, focused);
    else if (key === "ArrowDown") items.at((focused + 1) % items.length)?.focus();
    else if (key === "ArrowUp") items.at(focused - 1)?.focus();
    else if (key === "Home") items[0]?.focus();
    else if (key === "End") items.at(-1)?.focus();
    else if (key === "Escape") {
      if (back === undefined) close();
      else back();
    } else if (key === "Tab") close();
    else if (key === "ArrowLeft") back?.();
    else if (key === "Enter" || key === " " || key === "ArrowRight") {
      const element = items[focused];

      if (item !== undefined && element !== undefined && (key !== "ArrowRight" || "items" in item))
        activate(item, element);
    } else if (key.length === 1) focusTyped(key, event.timeStamp, focused);
    else return;
    event.preventDefault();
  }

  return (
    <div
      ref={root}
      role="menu"
      tabIndex={-1}
      aria-label={label}
      className="menu"
      onKeyDown={onKeyDown}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {groups.map((group, index) => (
        <fieldset key={index} className="menu-group">
          {group.map((item) => {
            const nested = "items" in item ? item.items : undefined;
            const checked = "items" in item ? undefined : item.checked;
            const expanded = open?.id === item.id;

            return (
              <div key={item.id} role="none">
                <button
                  type="button"
                  role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
                  tabIndex={-1}
                  data-menu-item={item.id}
                  data-label={item.label}
                  data-danger={item.danger === true ? "true" : undefined}
                  aria-label={item.label}
                  aria-checked={checked}
                  aria-disabled={item.disabled === true ? true : undefined}
                  title={item.disabled === true ? item.detail : undefined}
                  aria-haspopup={nested === undefined ? undefined : "menu"}
                  aria-expanded={nested === undefined ? undefined : expanded}
                  aria-keyshortcuts={item.ariaShortcut}
                  onPointerMove={(event) => {
                    if (document.activeElement !== event.currentTarget && !expanded)
                      event.currentTarget.focus({ preventScroll: true });

                    if (nested !== undefined && item.disabled !== true && !expanded)
                      setOpen({ id: item.id, box: event.currentTarget.getBoundingClientRect() });
                    else if (nested === undefined && open !== null) setOpen(null);
                  }}
                  onMouseDown={(event) => {
                    // Hovering already moved the focus into the submenu. The press must not take it back.
                    if (expanded) event.preventDefault();
                  }}
                  onClick={(event) => activate(item, event.currentTarget)}
                >
                  <span className="menu-check">
                    {checked === true ? <Check aria-hidden="true" /> : null}
                  </span>
                  <span className="menu-label">{item.label}</span>
                  {item.detail === undefined ? null : <small>{item.detail}</small>}
                  {nested === undefined ? (
                    item.shortcut === undefined ? null : (
                      <kbd aria-hidden="true">{item.shortcut}</kbd>
                    )
                  ) : (
                    <ChevronRight aria-hidden="true" />
                  )}
                </button>
                {nested !== undefined && expanded ? (
                  <MenuColumn
                    label={item.label}
                    groups={nested}
                    close={close}
                    passKey={passKey}
                    back={() => {
                      setOpen(null);

                      entries()
                        .find((entry) => entry.dataset.menuItem === item.id)
                        ?.focus();
                    }}
                    place={(menu) => {
                      const right = open.box.right + 2;

                      return {
                        x:
                          right + menu.offsetWidth + edge > window.innerWidth
                            ? Math.max(edge, open.box.left - menu.offsetWidth - 2)
                            : right,
                        y: clamp(open.box.top - 5, menu.offsetHeight, window.innerHeight),
                      };
                    }}
                  />
                ) : null}
              </div>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}

/** A menu above the whole editor. Closing it returns focus to where it came from. */
export function Menu({
  label,
  groups,
  anchor,
  close,
  passKey,
}: {
  readonly label: string;
  readonly groups: MenuGroups;
  readonly anchor: MenuAnchor;
  readonly close: () => void;
  /** Let the editor handle this key press and close the menu. */
  readonly passKey: (event: globalThis.KeyboardEvent) => boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  // Items can take the focus only once the popover is open.
  const [shown, setShown] = useState(false);

  useLayoutEffect(() => {
    const returnTo = document.activeElement;
    const popover = layer.current;
    popover?.showPopover();
    setShown(true);

    return () => {
      // A command may already have moved the focus, for example to rename a layer.
      const focused = document.activeElement;

      const moved =
        focused !== null && focused !== document.body && popover?.contains(focused) !== true;

      if (!moved && returnTo instanceof HTMLElement) returnTo.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div
      ref={layer}
      popover="manual"
      className="menu-layer"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {shown ? (
        <MenuColumn
          label={label}
          groups={groups.filter((group) => group.length > 0)}
          close={close}
          passKey={passKey}
          place={(menu) => ({
            x: clamp(
              anchor.align === "end" ? anchor.x - menu.offsetWidth : anchor.x,
              menu.offsetWidth,
              window.innerWidth,
            ),
            y: clamp(anchor.y, menu.offsetHeight, window.innerHeight),
          })}
        />
      ) : null}
    </div>
  );
}
