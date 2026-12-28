import "./pages.css";
import { dragRatio, dropEdgeOf, dropIndex, type DropEdge } from "./drag-order.ts";
import { Menu, type MenuAnchor, type MenuItem } from "./menu.tsx";
import { useSidebarMenu } from "./sidebar-menu.ts";
import {
  DEFAULT_PAGE_LIST_MAX_HEIGHT,
  MIN_PAGE_LIST_HEIGHT,
  clampPageListHeight,
  maxPageListHeight,
} from "./panel-sizes.ts";
import { ResizeSeparator } from "./resize-separator.tsx";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactElement,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Ellipsis,
  Files,
  Link2,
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

type PageListResizeProps = {
  readonly height: number | null;
  readonly onCommit: (height: number) => void;
  readonly onReset: () => void;
};

type PagesProps = {
  readonly design: DesignFile;
  readonly change: (command: PageCommand) => void;
  readonly onCopyLink?: (pageId: PageId) => void;
  readonly canCopyTheme?: boolean;
  readonly onCopyTheme?: () => void;
  readonly onPasteTheme?: () => void;
  readonly readOnly?: boolean;
  readonly resize?: PageListResizeProps;
};

type PageEntry = DesignFile["pages"][number];

const ICON_GRID_COLUMNS = 6;

function handleButtonKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
  if (event.key === " " || event.key === "Enter") event.stopPropagation();
}

/**
 * Compact page list above Layers in the left sidebar for adding, switching,
 * renaming, styling, dividing, reordering, and deleting document pages.
 */
export function Pages({
  design,
  change,
  onCopyLink,
  canCopyTheme = false,
  onCopyTheme,
  onPasteTheme,
  readOnly = false,
  resize,
}: PagesProps): ReactElement {
  const headingId = useId();
  const listId = useId();
  const menuId = useId();
  const iconHeadingId = useId();
  const { triggerRef, menuRef, menuOpen, handleMenuToggle, toggleMenu } = useSidebarMenu();
  const sectionRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const iconGridRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const switchRefs = useRef(new Map<PageId, HTMLButtonElement>());
  const renameHandledRef = useRef(false);
  const restoreFocusIdRef = useRef<PageId | null>(null);
  const [editingId, setEditingId] = useState<PageId | null>(null);
  const [draft, setDraft] = useState("");
  const [panelHeight, setPanelHeight] = useState(800);
  const [measuredListHeight, setMeasuredListHeight] = useState(DEFAULT_PAGE_LIST_MAX_HEIGHT);
  const [draftListHeight, setDraftListHeight] = useState<number | null>(null);

  const [listOpen, setListOpen] = useState(true);

  const [rowMenu, setRowMenu] = useState<{
    readonly id: PageId | DividerId;
    readonly anchor: MenuAnchor;
  } | null>(null);

  const [dragging, setDragging] = useState<number | null>(null);

  const [dropTarget, setDropTarget] = useState<{
    readonly index: number;
    readonly edge: DropEdge;
  } | null>(null);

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

  function startRename(page: Pick<PageEntry, "id" | "name">) {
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

  useEffect(() => {
    const menu = menuRef.current;

    if (menu !== null && menu.matches(":popover-open")) menu.hidePopover();

    switchRefs.current.get(design.activePageId)?.scrollIntoView({ block: "nearest" });
  }, [design.activePageId, menuRef]);

  useLayoutEffect(() => {
    const panel = sectionRef.current?.closest<HTMLElement>(".left-panel");
    const list = listRef.current;

    if (panel === null || panel === undefined) return undefined;

    function measure() {
      if (panel !== null && panel !== undefined && panel.clientHeight > 0) {
        setPanelHeight(panel.clientHeight);
      }

      if (list !== null) {
        const nextHeight = Math.round(list.getBoundingClientRect().height);

        if (nextHeight > 0) setMeasuredListHeight(nextHeight);
      }
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);

    if (list !== null) observer.observe(list);

    return () => observer.disconnect();
  }, [listOpen]);

  const maxListHeight = maxPageListHeight(panelHeight);

  const effectiveListHeight = clampPageListHeight(
    draftListHeight ?? resize?.height ?? null,
    panelHeight,
  );

  const currentListHeight =
    effectiveListHeight ??
    Math.min(maxListHeight, Math.max(MIN_PAGE_LIST_HEIGHT, measuredListHeight));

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

    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      commitRename(page, true);
    }
  }

  /** A new page opens with its name ready to be replaced. */
  function handleAddPage() {
    const id = PageId.make(crypto.randomUUID());
    const name = nextPageName(design.pages);
    change({ kind: "add", id, name });
    startRename({ id, name });
  }

  function endDrag() {
    setDragging(null);
    setDropTarget(null);
  }

  function dividerCommands(id: DividerId): readonly (readonly MenuItem[])[] {
    return [
      [
        {
          id: "duplicate",
          label: "Duplicate divider",
          run: () =>
            change({
              kind: "insertDivider",
              id: DividerId.make(crypto.randomUUID()),
              after: id,
            }),
        },
        {
          id: "delete",
          label: "Delete divider",
          run: () => change({ kind: "removeDivider", id }),
        },
      ],
    ];
  }

  /** Commands for any page or divider, without switching to it. */
  function rowCommands(entryId: PageId | DividerId): readonly (readonly MenuItem[])[] {
    const index = entries.findIndex((entry) => entry.id === entryId);
    const page = entries[index];

    if (page === undefined) return [];

    if (page.type === "divider") return dividerCommands(page.id);
    const { id } = page;

    const link: readonly MenuItem[] =
      onCopyLink === undefined
        ? []
        : [{ id: "link", label: "Copy link", run: () => onCopyLink(id) }];

    const theme: readonly MenuItem[] = [
      ...(onCopyTheme === undefined
        ? []
        : [
            {
              id: "copy-theme",
              label: "Copy theme",
              disabled: !canCopyTheme,
              run: onCopyTheme,
            },
          ]),
      ...(!readOnly && onPasteTheme !== undefined
        ? [{ id: "paste-theme", label: "Paste theme", run: onPasteTheme }]
        : []),
    ];

    if (readOnly) return [link, theme].filter((group) => group.length > 0);

    return [
      [...link, { id: "rename", label: "Rename page", run: () => startRename(page) }],
      [
        {
          id: "up",
          label: "Move page up",
          disabled: index === 0,
          run: () => change({ kind: "move", id, index: index - 1 }),
        },
        {
          id: "down",
          label: "Move page down",
          disabled: index === entries.length - 1,
          run: () => change({ kind: "move", id, index: index + 1 }),
        },
      ],
      [
        {
          id: "divider",
          label: "Add divider",
          run: () =>
            change({
              kind: "insertDivider",
              id: DividerId.make(crypto.randomUUID()),
              after: id,
            }),
        },
        {
          id: "icon",
          label: "Page icon",
          items: [
            PAGE_ICON_OPTIONS.map((option) => ({
              id: option.id,
              label: option.label,
              checked: page.icon === option.id,
              run: () => change({ kind: "icon", id, icon: option.id }),
            })),
            [
              {
                id: "reset",
                label: "Reset page icon",
                disabled: page.icon === undefined,
                run: () => change({ kind: "icon", id, icon: null }),
              },
            ],
          ],
        },
      ],
      ...(theme.length > 0 ? [theme] : []),
      [
        {
          id: "delete",
          label: "Delete page",
          disabled: !canDelete,
          run: () => change({ kind: "delete", id }),
        },
      ],
    ];
  }

  const dropProps = (index: number) => ({
    "data-drop-edge": dropTarget?.index === index ? dropTarget.edge : undefined,
    onDragOver: (event: DragEvent<HTMLLIElement>) => {
      if (dragging === null || dragging === index) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const edge = dropEdgeOf(dragging, index, dragRatio(event));
      setDropTarget((current) =>
        current?.index === index && current.edge === edge ? current : { index, edge },
      );
    },
    onDrop: (event: DragEvent<HTMLLIElement>) => {
      const moved = dragging === null ? undefined : entries[dragging];

      if (dragging === null || moved === undefined) return;
      event.preventDefault();
      const edge = dropEdgeOf(dragging, index, dragRatio(event));
      endDrag();

      if (dragging !== index)
        change({ kind: "move", id: moved.id, index: dropIndex(dragging, index, edge) });
    },
  });

  function openRowMenu(id: PageId | DividerId, event: MouseEvent) {
    event.preventDefault();
    closeMenu();
    setRowMenu({ id, anchor: { x: event.clientX, y: event.clientY } });
  }

  const dragProps = (index: number, label: string) => ({
    draggable: true,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", label);
      setDragging(index);
    },
    onDragEnd: endDrag,
  });

  const dividerProps = (index: number, id: DividerId) =>
    readOnly
      ? undefined
      : {
          ...dragProps(index, "Page divider"),
          onContextMenu: (event: MouseEvent<HTMLElement>) => openRowMenu(id, event),
        };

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

  function handleCopyLink(restoreFocus: boolean) {
    if (activePage === undefined || onCopyLink === undefined) return;

    closeMenu(restoreFocus);
    onCopyLink(activePage.id);
  }

  function handleCopyTheme(restoreFocus: boolean) {
    if (onCopyTheme === undefined || !canCopyTheme) return;

    closeMenu(restoreFocus);
    onCopyTheme();
  }

  function handlePasteTheme(restoreFocus: boolean) {
    if (onPasteTheme === undefined) return;

    closeMenu(restoreFocus);
    onPasteTheme();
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

  const menuEntry = entries.find((entry) => entry.id === rowMenu?.id);

  return (
    <section ref={sectionRef} className="pages-section" aria-labelledby={headingId}>
      <div className="pages-header">
        <h2 id={headingId} className="pages-heading">
          <button
            type="button"
            className="pages-toggle"
            aria-expanded={listOpen}
            title={listOpen ? "Hide the page list" : "Show the page list"}
            onKeyDown={handleButtonKeyDown}
            onClick={() => setListOpen(!listOpen)}
          >
            {listOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
            <Files aria-hidden="true" />
            <span>{listOpen ? "Pages" : (activePage?.name ?? "Pages")}</span>
          </button>
        </h2>
        <span className="pages-count" aria-hidden="true">
          {design.pages.length}
        </span>
        {readOnly || !listOpen ? null : (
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
        )}
      </div>

      <ul
        ref={listRef}
        id={listId}
        className="pages-list"
        hidden={!listOpen}
        style={
          effectiveListHeight !== null
            ? { height: effectiveListHeight, maxHeight: "none" }
            : { maxHeight: Math.min(DEFAULT_PAGE_LIST_MAX_HEIGHT, maxListHeight) }
        }
      >
        {entries.map((entry, index) => {
          if (entry.type === "divider") {
            return (
              <li
                key={entry.id}
                className="pages-divider-row"
                data-divider-id={entry.id}
                data-dragging={dragging === index ? "true" : undefined}
                {...dropProps(index)}
                {...dividerProps(index, entry.id)}
              >
                <hr className="pages-divider-line" aria-label="Page divider" />
                {readOnly ? null : (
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
                )}
              </li>
            );
          }

          const isActive = entry.id === design.activePageId;
          const isEditing = !readOnly && editingId === entry.id;

          return (
            <li
              key={entry.id}
              className="pages-row"
              data-active={isActive ? "true" : undefined}
              data-dragging={dragging === index ? "true" : undefined}
              {...dropProps(index)}
            >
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
                    {...(readOnly ? undefined : dragProps(index, entry.name))}
                    onContextMenu={(event) => openRowMenu(entry.id, event)}
                    aria-label={"Switch to " + entry.name}
                    aria-current={isActive ? "page" : undefined}
                    title={entry.name}
                    onKeyDown={handleButtonKeyDown}
                    onClick={() => {
                      if (!isActive) change({ kind: "select", id: entry.id });
                    }}
                    onDoubleClick={() => {
                      if (!readOnly) startRename(entry);
                    }}
                  >
                    <PageGlyph icon={entry.icon} />
                    <span className="pages-switch-name">{entry.name}</span>
                  </button>
                  {isActive && !readOnly ? (
                    <button
                      ref={triggerRef}
                      type="button"
                      className="pages-actions-trigger"
                      aria-label="Page actions"
                      aria-expanded={menuOpen}
                      aria-controls={menuId}
                      aria-haspopup="dialog"
                      popoverTarget={menuId}
                      onClick={toggleMenu}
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

      {readOnly ? null : (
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
          {onCopyLink !== undefined ? (
            <button
              type="button"
              className="pages-menu-item"
              disabled={activePage === undefined}
              onKeyDown={handleMenuButtonKeyDown}
              onClick={(event) => {
                handleCopyLink(event.detail === 0);
              }}
            >
              <Link2 aria-hidden="true" />
              Copy link
            </button>
          ) : null}
          {onCopyTheme !== undefined || onPasteTheme !== undefined ? (
            <>
              <hr className="pages-menu-divider" aria-hidden="true" />
              {onCopyTheme !== undefined ? (
                <button
                  type="button"
                  className="pages-menu-item"
                  disabled={!canCopyTheme}
                  onKeyDown={handleMenuButtonKeyDown}
                  onClick={(event) => {
                    handleCopyTheme(event.detail === 0);
                  }}
                >
                  <Copy aria-hidden="true" />
                  Copy theme
                </button>
              ) : null}
              {onPasteTheme !== undefined ? (
                <button
                  type="button"
                  className="pages-menu-item"
                  onKeyDown={handleMenuButtonKeyDown}
                  onClick={(event) => {
                    handlePasteTheme(event.detail === 0);
                  }}
                >
                  <ClipboardPaste aria-hidden="true" />
                  Paste theme
                </button>
              ) : null}
            </>
          ) : null}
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
      )}
      {rowMenu !== null && menuEntry !== undefined ? (
        <Menu
          key={rowMenu.id}
          label={menuEntry.type === "page" ? "Page menu" : "Divider menu"}
          groups={rowCommands(rowMenu.id)}
          anchor={rowMenu.anchor}
          close={() => setRowMenu(null)}
          passKey={() => false}
        />
      ) : null}
      {resize !== undefined && listOpen ? (
        <ResizeSeparator
          orientation="horizontal"
          label="Resize page list"
          controls={listId}
          className="pages-resize-handle"
          title="Drag to resize page list. Double-click to reset."
          value={currentListHeight}
          min={MIN_PAGE_LIST_HEIGHT}
          max={maxListHeight}
          readStart={() =>
            listRef.current === null
              ? currentListHeight
              : Math.round(listRef.current.getBoundingClientRect().height)
          }
          onPreview={setDraftListHeight}
          onCommit={resize.onCommit}
          onReset={resize.onReset}
        />
      ) : null}
    </section>
  );
}
