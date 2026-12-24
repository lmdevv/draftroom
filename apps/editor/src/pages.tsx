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
import { ArrowDown, ArrowUp, Ellipsis, Files, FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { PageId, type DesignFile, type PageCommand } from "@draftroom/core";

type PagesProps = {
  readonly design: DesignFile;
  readonly change: (command: PageCommand) => void;
};

type PageEntry = DesignFile["pages"][number];

const VIEWPORT_MARGIN = 8;

const MENU_GAP = 6;

function nextPageName(pages: DesignFile["pages"]): string {
  const taken = new Set(pages.map((page) => page.name.trim()));
  let number = Math.max(2, pages.length + 1);

  while (taken.has(`Page ${String(number)}`)) number += 1;

  return `Page ${String(number)}`;
}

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
 * renaming, reordering, and deleting document pages.
 */
export function Pages({ design, change }: PagesProps): ReactElement {
  const headingId = useId();
  const menuId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const switchRefs = useRef(new Map<PageId, HTMLButtonElement>());
  const renameHandledRef = useRef(false);
  const restoreFocusIdRef = useRef<PageId | null>(null);
  const [editingId, setEditingId] = useState<PageId | null>(null);
  const [draft, setDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);

  const activeIndex = design.pages.findIndex((page) => page.id === design.activePageId);
  const activePage = activeIndex >= 0 ? design.pages[activeIndex] : undefined;
  const canMoveUp = activeIndex > 0;
  const canMoveDown = activeIndex >= 0 && activeIndex < design.pages.length - 1;
  const canDelete = design.pages.length > 1;

  function closeMenu() {
    const menu = menuRef.current;

    if (menu !== null && menu.matches(":popover-open")) menu.hidePopover();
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
  }, [menuOpen, design.pages.length, activeIndex]);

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
      closeMenu();
      triggerRef.current?.focus({ preventScroll: true });

      return;
    }

    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    )
      return;

    const menu = menuRef.current;

    if (menu === null) return;

    const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));

    if (buttons.length === 0) return;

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
    const step = event.key === "ArrowDown" ? 1 : -1;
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

  function handleMoveUp() {
    if (activePage === undefined || !canMoveUp) return;

    closeMenu();
    change({ kind: "move", id: activePage.id, index: activeIndex - 1 });
  }

  function handleMoveDown() {
    if (activePage === undefined || !canMoveDown) return;

    closeMenu();
    change({ kind: "move", id: activePage.id, index: activeIndex + 1 });
  }

  function handleDeleteAction() {
    if (activePage === undefined || !canDelete) return;

    closeMenu();
    change({ kind: "delete", id: activePage.id });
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
        {design.pages.map((page) => {
          const isActive = page.id === design.activePageId;
          const isEditing = editingId === page.id;

          return (
            <li key={page.id} className="pages-row" data-active={isActive ? "true" : undefined}>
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
                    handleInputKeyDown(event, page);
                  }}
                  onBlur={() => {
                    commitRename(page, false);
                  }}
                />
              ) : (
                <>
                  <button
                    ref={(node) => {
                      if (node === null) switchRefs.current.delete(page.id);
                      else switchRefs.current.set(page.id, node);
                    }}
                    type="button"
                    className="pages-switch"
                    aria-label={"Switch to " + page.name}
                    aria-current={isActive ? "page" : undefined}
                    title={page.name}
                    onKeyDown={handleButtonKeyDown}
                    onClick={() => {
                      if (!isActive) change({ kind: "select", id: page.id });
                    }}
                    onDoubleClick={() => {
                      startRename(page);
                    }}
                  >
                    <FileText aria-hidden="true" />
                    <span className="pages-switch-name">{page.name}</span>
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
          onClick={handleMoveUp}
        >
          <ArrowUp aria-hidden="true" />
          Move page up
        </button>
        <button
          type="button"
          className="pages-menu-item"
          disabled={!canMoveDown}
          onKeyDown={handleMenuButtonKeyDown}
          onClick={handleMoveDown}
        >
          <ArrowDown aria-hidden="true" />
          Move page down
        </button>
        <hr className="pages-menu-divider" />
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
      </dialog>
    </section>
  );
}
