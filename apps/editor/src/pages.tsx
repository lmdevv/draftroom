import "./pages.css";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ToggleEvent,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  Ellipsis,
  Files,
  Pencil,
  Plus,
  RotateCcw,
  SeparatorHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  DividerId,
  nextPageName,
  PageId,
  pageList,
  type DesignFile,
  type PageCommand,
  type PageIcon,
} from "@draftroom/core";
import { PAGE_ICON_OPTIONS, PageGlyph } from "./page-icons.tsx";

type PagesProps = {
  readonly design: DesignFile;
  readonly change: (command: PageCommand) => void;
};

type PageEntry = DesignFile["pages"][number];

const VIEWPORT_MARGIN = 8;

const MENU_GAP = 6;

const ICON_GRID_COLUMNS = 6;

function positionMenu(trigger: HTMLButtonElement | null, menu: HTMLDialogElement | null) {
  if (trigger === null || menu === null) return;

  const rect = trigger.getBoundingClientRect();

  const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - menu.offsetWidth - VIEWPORT_MARGIN);

  const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.right - menu.offsetWidth, maxLeft));

  const maxTop = Math.max(
    VIEWPORT_MARGIN,
    window.innerHeight - menu.offsetHeight - VIEWPORT_MARGIN,
  );

  const below = rect.bottom + MENU_GAP;
  const above = rect.top - menu.offsetHeight - MENU_GAP;

  const preferredTop =
    below + menu.offsetHeight <= window.innerHeight - VIEWPORT_MARGIN ? below : above;

  const top = Math.max(VIEWPORT_MARGIN, Math.min(preferredTop, maxTop));

  menu.style.left = `${String(Math.round(left))}px`;
  menu.style.top = `${String(Math.round(top))}px`;
}

function handleButtonKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
  if (event.key === " " || event.key === "Enter") event.stopPropagation();
}

/**
 * Compact page list above Layers in the left sidebar for adding, switching,
 * renaming, styling, dividing, reordering, and deleting document pages.
 */
export function Pages({ design, change }: PagesProps): ReactElement {
  const headingId = useId();
  const menuId = useId();
  const iconHeadingId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDialogElement>(null);
  const iconGridRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const switchRefs = useRef(new Map<PageId, HTMLButtonElement>());
  const renameHandledRef = useRef(false);
  const restoreFocusIdRef = useRef<PageId | null>(null);
  const [editingId, setEditingId] = useState<PageId | null>(null);
  const [draft, setDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);

  const entries = pageList(design);

  const activeIndex = entries.findIndex(
    (entry) => entry.type === "page" && entry.id === design.activePageId,
  );

  const activeEntry = activeIndex >= 0 ? entries[activeIndex] : undefined;
  const activePage = activeEntry?.type === "page" ? activeEntry : undefined;
  const canMoveUp = activeIndex > 0;
  const canMoveDown = activeIndex >= 0 && activeIndex < entries.length - 1;
  const canDelete = design.pages.length > 1;

  function closeMenu(restoreTrigger = false) {
    const menu = menuRef.current;
    const hadFocus = menu !== null && menu.contains(document.activeElement);

    if (menu !== null && menu.matches(":popover-open")) menu.hidePopover();

    if (restoreTrigger && hadFocus) triggerRef.current?.focus({ preventScroll: true });
  }

  function startRename(page: PageEntry) {
    closeMenu();
    renameHandledRef.current = false;
    setEditingId(page.id);
    setDraft(page.name);
  }

  function commitRename(page: PageEntry, restoreFocus: boolean) {
    if (renameHandledRef.current) return;

    renameHandledRef.current = true;

    if (restoreFocus) restoreFocusIdRef.current = page.id;

    const trimmed = draft.trim();
    setEditingId(null);

    if (trimmed !== "" && trimmed !== page.name) {
      change({ kind: "rename", id: page.id, name: trimmed });
    }
  }

  function cancelRename(pageId: PageId) {
    if (renameHandledRef.current) return;

    renameHandledRef.current = true;
    restoreFocusIdRef.current = pageId;
    setEditingId(null);
  }

  useLayoutEffect(() => {
    if (editingId !== null) {
      const input = inputRef.current;

      if (input !== null) {
        input.focus();
        input.select();
      }

      return;
    }

    if (restoreFocusIdRef.current !== null) {
      const target = switchRefs.current.get(restoreFocusIdRef.current);
      restoreFocusIdRef.current = null;
      target?.focus({ preventScroll: true });
    }
  }, [editingId]);

  useLayoutEffect(() => {
    if (!menuOpen) return;

    positionMenu(triggerRef.current, menuRef.current);
  }, [menuOpen, entries.length, activeIndex]);

  useEffect(() => {
    const menu = menuRef.current;

    if (menu !== null && menu.matches(":popover-open")) menu.hidePopover();

    switchRefs.current.get(design.activePageId)?.scrollIntoView({ block: "nearest" });
  }, [design.activePageId]);

  useEffect(() => {
    if (!menuOpen) return undefined;

    const list = listRef.current;

    function syncMenuPosition() {
      positionMenu(triggerRef.current, menuRef.current);
    }

    window.addEventListener("resize", syncMenuPosition);
    list?.addEventListener("scroll", syncMenuPosition, { passive: true });

    return () => {
      window.removeEventListener("resize", syncMenuPosition);
      list?.removeEventListener("scroll", syncMenuPosition);
    };
  }, [menuOpen]);

  function handleMenuToggle(event: ToggleEvent<HTMLDialogElement>) {
    const isOpen = event.newState === "open";
    setMenuOpen(isOpen);

    if (isOpen) positionMenu(triggerRef.current, menuRef.current);
  }

  function handleMenuButtonKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    event.stopPropagation();

    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);

      return;
    }

    const isHorizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    const isVertical = event.key === "ArrowDown" || event.key === "ArrowUp";

    if (!isHorizontal && !isVertical && event.key !== "Home" && event.key !== "End") return;

    const menu = menuRef.current;

    if (menu === null) return;

    const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));

    if (buttons.length === 0) return;

    const grid = iconGridRef.current;
    const inGrid = grid !== null && grid.contains(event.currentTarget);

    if (isHorizontal && !inGrid) return;

    event.preventDefault();

    if (event.key === "Home") {
      buttons[0]?.focus({ preventScroll: true });

      return;
    }

    if (event.key === "End") {
      buttons[buttons.length - 1]?.focus({ preventScroll: true });

      return;
    }

    const index = buttons.indexOf(event.currentTarget);

    if (inGrid && isVertical) {
      const gridButtons = Array.from(
        grid.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
      );

      const gridIndex = gridButtons.indexOf(event.currentTarget);

      if (gridIndex >= 0) {
        const nextGridIndex =
          event.key === "ArrowDown" ? gridIndex + ICON_GRID_COLUMNS : gridIndex - ICON_GRID_COLUMNS;

        if (nextGridIndex >= 0 && nextGridIndex < gridButtons.length) {
          gridButtons[nextGridIndex]?.focus({ preventScroll: true });

          return;
        }

        if (event.key === "ArrowDown") {
          buttons[0]?.focus({ preventScroll: true });

          return;
        }

        const firstGridIndex = buttons.findIndex((button) => grid.contains(button));
        const previousIndex = firstGridIndex > 0 ? firstGridIndex - 1 : buttons.length - 1;
        buttons[previousIndex]?.focus({ preventScroll: true });

        return;
      }
    }

    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (index + step + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus({ preventScroll: true });
  }

  function handleInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>, page: PageEntry) {
    event.stopPropagation();

    if (event.nativeEvent.isComposing) return;

    if (event.key === "Enter") {
      event.preventDefault();
      commitRename(page, true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancelRename(page.id);
    }
  }

  function handleAddPage() {
    closeMenu();
    change({
      kind: "add",
      id: PageId.make(crypto.randomUUID()),
      name: nextPageName(design.pages),
    });
  }

  function handleRenameAction() {
    if (activePage === undefined) return;

    startRename(activePage);
  }

  function handleMoveUp(restoreFocus: boolean) {
    if (activePage === undefined || !canMoveUp) return;

    closeMenu(restoreFocus);
    change({ kind: "move", id: activePage.id, index: activeIndex - 1 });
  }

  function handleMoveDown(restoreFocus: boolean) {
    if (activePage === undefined || !canMoveDown) return;

    closeMenu(restoreFocus);
    change({ kind: "move", id: activePage.id, index: activeIndex + 1 });
  }

  function handleDeleteAction() {
    if (activePage === undefined || !canDelete) return;

    closeMenu();
    change({ kind: "delete", id: activePage.id });
  }

  function handleAddDivider(restoreFocus: boolean) {
    if (activePage === undefined) return;

    closeMenu(restoreFocus);
    change({
      kind: "insertDivider",
      id: DividerId.make(crypto.randomUUID()),
      after: activePage.id,
    });
  }

  function handleSelectIcon(icon: PageIcon, restoreFocus: boolean) {
    if (activePage === undefined) return;

    closeMenu(restoreFocus);
    change({ kind: "icon", id: activePage.id, icon });
  }

  function handleResetIcon(restoreFocus: boolean) {
    if (activePage?.icon === undefined) return;

    closeMenu(restoreFocus);
    change({ kind: "icon", id: activePage.id, icon: null });
  }

  function handleRemoveDivider(id: DividerId, restoreFocus: boolean) {
    closeMenu();
    change({ kind: "removeDivider", id });

    if (restoreFocus) switchRefs.current.get(design.activePageId)?.focus({ preventScroll: true });
  }

  return (
    <section className="pages-section" aria-labelledby={headingId}>
      <div className="pages-header">
        <h2 id={headingId} className="pages-heading">
          <Files aria-hidden="true" />
          Pages
        </h2>
        <span className="pages-count" aria-hidden="true">
          {design.pages.length}
        </span>
        <button
          type="button"
          className="pages-add"
          aria-label="Add page"
          title="Add page"
          onKeyDown={handleButtonKeyDown}
          onClick={handleAddPage}
        >
          <Plus aria-hidden="true" />
        </button>
      </div>

      <ul ref={listRef} className="pages-list">
        {entries.map((entry) => {
          if (entry.type === "divider") {
            return (
              <li key={entry.id} className="pages-divider-row" data-divider-id={entry.id}>
                <hr className="pages-divider-line" aria-label="Page divider" />
                <button
                  type="button"
                  className="pages-divider-remove"
                  aria-label="Remove divider"
                  title="Remove divider"
                  onKeyDown={handleButtonKeyDown}
                  onClick={(event) => {
                    handleRemoveDivider(entry.id, event.detail === 0);
                  }}
                >
                  <X aria-hidden="true" />
                </button>
              </li>
            );
          }

          const isActive = entry.id === design.activePageId;
          const isEditing = editingId === entry.id;

          return (
            <li key={entry.id} className="pages-row" data-active={isActive ? "true" : undefined}>
              <span className="pages-indicator" aria-hidden="true" />
              {isEditing ? (
                <input
                  ref={inputRef}
                  type="text"
                  className="pages-input"
                  aria-label="Page name"
                  value={draft}
                  onChange={(event) => {
                    setDraft(event.currentTarget.value);
                  }}
                  onKeyDown={(event) => {
                    handleInputKeyDown(event, entry);
                  }}
                  onBlur={() => {
                    commitRename(entry, false);
                  }}
                />
              ) : (
                <>
                  <button
                    ref={(node) => {
                      if (node === null) switchRefs.current.delete(entry.id);
                      else switchRefs.current.set(entry.id, node);
                    }}
                    type="button"
                    className="pages-switch"
                    aria-label={"Switch to " + entry.name}
                    aria-current={isActive ? "page" : undefined}
                    title={entry.name}
                    onKeyDown={handleButtonKeyDown}
                    onClick={() => {
                      if (!isActive) change({ kind: "select", id: entry.id });
                    }}
                    onDoubleClick={() => {
                      startRename(entry);
                    }}
                  >
                    <PageGlyph icon={entry.icon} />
                    <span className="pages-switch-name">{entry.name}</span>
                  </button>
                  {isActive ? (
                    <button
                      ref={triggerRef}
                      type="button"
                      className="pages-actions-trigger"
                      aria-label="Page actions"
                      aria-expanded={menuOpen}
                      aria-controls={menuId}
                      aria-haspopup="dialog"
                      popoverTarget={menuId}
                      popoverTargetAction="toggle"
                      title="Page actions"
                      onKeyDown={handleButtonKeyDown}
                    >
                      <Ellipsis aria-hidden="true" />
                    </button>
                  ) : null}
                </>
              )}
            </li>
          );
        })}
      </ul>

      <dialog
        ref={menuRef}
        id={menuId}
        className="pages-menu"
        popover="auto"
        aria-label="Page actions"
        tabIndex={-1}
        onToggle={handleMenuToggle}
      >
        <button
          type="button"
          className="pages-menu-item"
          disabled={activePage === undefined}
          onKeyDown={handleMenuButtonKeyDown}
          onClick={handleRenameAction}
        >
          <Pencil aria-hidden="true" />
          Rename page
        </button>
        <button
          type="button"
          className="pages-menu-item"
          disabled={!canMoveUp}
          onKeyDown={handleMenuButtonKeyDown}
          onClick={(event) => {
            handleMoveUp(event.detail === 0);
          }}
        >
          <ArrowUp aria-hidden="true" />
          Move page up
        </button>
        <button
          type="button"
          className="pages-menu-item"
          disabled={!canMoveDown}
          onKeyDown={handleMenuButtonKeyDown}
          onClick={(event) => {
            handleMoveDown(event.detail === 0);
          }}
        >
          <ArrowDown aria-hidden="true" />
          Move page down
        </button>
        <hr className="pages-menu-divider" aria-hidden="true" />
        <button
          type="button"
          className="pages-menu-item pages-menu-item-danger"
          disabled={!canDelete}
          onKeyDown={handleMenuButtonKeyDown}
          onClick={handleDeleteAction}
        >
          <Trash2 aria-hidden="true" />
          Delete page
        </button>
        <hr className="pages-menu-divider" aria-hidden="true" />
        <button
          type="button"
          className="pages-menu-item"
          disabled={activePage === undefined}
          onKeyDown={handleMenuButtonKeyDown}
          onClick={(event) => {
            handleAddDivider(event.detail === 0);
          }}
        >
          <SeparatorHorizontal aria-hidden="true" />
          Add divider
        </button>
        <hr className="pages-menu-divider" aria-hidden="true" />
        <fieldset className="pages-icon-picker" aria-labelledby={iconHeadingId}>
          <div className="pages-icon-header">
            <span id={iconHeadingId} className="pages-icon-heading">
              Page icon
            </span>
            <button
              type="button"
              className="pages-icon-reset"
              aria-label="Reset page icon"
              title="Reset page icon"
              disabled={activePage?.icon === undefined}
              onKeyDown={handleMenuButtonKeyDown}
              onClick={(event) => {
                handleResetIcon(event.detail === 0);
              }}
            >
              <RotateCcw aria-hidden="true" />
              Reset
            </button>
          </div>
          <div ref={iconGridRef} className="pages-icon-grid">
            {PAGE_ICON_OPTIONS.map(({ id, label, Icon }) => {
              const isSelected = activePage?.icon === id;

              return (
                <button
                  key={id}
                  type="button"
                  className="pages-icon-option"
                  aria-label={"Use " + label + " icon"}
                  aria-pressed={isSelected}
                  title={label}
                  disabled={activePage === undefined}
                  onKeyDown={handleMenuButtonKeyDown}
                  onClick={(event) => {
                    handleSelectIcon(id, event.detail === 0);
                  }}
                >
                  <Icon aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </fieldset>
      </dialog>
    </section>
  );
}
