import "./theme-panel.css";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { ChevronDown, ChevronRight, Palette, Plus, Search, X } from "lucide-react";
import {
  formatTokensCss,
  themeClipboardMarker,
  type DesignFile,
  type ThemeMode,
  type TokenMoveDirection,
  type TokenRef,
} from "@draftroom/core";
import { stopLayerKeys } from "./activation-keys.ts";
import { isMac } from "./editor-menus.tsx";
import { MenuButton } from "./menu-buttons.tsx";
import { Menu, type MenuAnchor, type MenuItem } from "./menu.tsx";
import { saveOpenEdit } from "./open-edit.ts";
import { session } from "./session.ts";
import {
  buildTokenEntries,
  buildVisibleRows,
  canMoveSelection,
  formatTokenCountLabel,
  selectRange,
  themeRowHeight,
  tokenKey,
  tokenKindGroups,
  visibleRowWindow,
  type MenuTokenKind,
  type TokenEntry,
  type TokenGroupKey,
  type TokenRow,
} from "./theme-panel-model.ts";
import {
  createDraft,
  draftFromRef,
  refOfEditDraft,
  ThemeTokenPopover,
  type PopoverAnchor,
  type TokenDraft,
} from "./theme-token-popover.tsx";
import { tokenCount } from "./token-messages.ts";

function modLabel(key: string): string {
  return isMac ? "⌘" + key : "Ctrl+" + key;
}

function modShiftLabel(key: string): string {
  return isMac ? "⇧⌘" + key : "Ctrl+Shift+" + key;
}

function modAria(key: string): string {
  return isMac ? "Meta+" + key : "Control+" + key;
}

function modShiftAria(key: string): string {
  return isMac ? "Meta+Shift+" + key : "Control+Shift+" + key;
}

/** Unified Paper-style Theme tab: count/search header, empty state, foldable virtualized list, popover editor, multi-select, and context menu. */
export function ThemeTokensSection({
  design,
  activeMode,
  googleFontsEnabled,
  visible: shown,
  readOnly = false,
}: {
  readonly design: DesignFile;
  readonly activeMode: ThemeMode | undefined;
  readonly googleFontsEnabled: boolean;
  /** False while another tab covers the panel or the interface is hidden. */
  readonly visible: boolean;
  readonly readOnly?: boolean;
}) {
  const modeId = activeMode?.id;
  const entries = useMemo(() => buildTokenEntries(design, modeId), [design, modeId]);
  const entryByKey = useMemo(() => new Map(entries.map((entry) => [entry.key, entry])), [entries]);
  const totalCount = entries.length;

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");

  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<TokenGroupKey>>(
    () => new Set(),
  );

  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [anchorKey, setAnchorKey] = useState<string>();
  const [focusedKey, setFocusedKey] = useState<string>();

  const [addMenu, setAddMenu] = useState<{
    readonly from: "add" | "create";
    readonly anchor: MenuAnchor;
  }>();

  const [contextMenu, setContextMenu] = useState<{
    readonly anchor: MenuAnchor;
  }>();

  const [popover, setPopover] = useState<{
    readonly id: number;
    readonly draft: TokenDraft;
    readonly anchor: PopoverAnchor;
  }>();

  const popoverSeqRef = useRef(0);
  const popoverRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  /** A row to focus. It may appear, or move to its new place, only in a later render. */
  const pendingFocusRef = useRef<{ readonly key: string; readonly after?: readonly TokenRow[] }>(
    undefined,
  );

  const focusInsideRef = useRef(false);
  const focusedIndexRef = useRef(0);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  const isEmpty = totalCount === 0;
  const isFiltering = query.trim() !== "";

  const visible = useMemo(
    () => buildVisibleRows(entries, query, collapsedGroups),
    [entries, query, collapsedGroups],
  );

  // Measure the scroll viewport so virtualization adapts to any window size.
  useEffect(() => {
    const el = scrollRef.current;

    if (el === null) return undefined;
    setViewportHeight(el.clientHeight > 0 ? el.clientHeight : 600);

    if (!("ResizeObserver" in globalThis)) return undefined;

    const observer = new ResizeObserver((items) => {
      const next = items[0]?.contentRect.height;

      if (next !== undefined && next > 0) setViewportHeight(next);
    });

    observer.observe(el);

    return () => observer.disconnect();
  }, [isEmpty]);

  // Keep selection valid as tokens are deleted, undone, or switched between documents.
  const activeSelectedKeys = useMemo(() => {
    if (selectedKeys.size === 0) return selectedKeys;
    const next = new Set<string>();

    for (const key of selectedKeys) {
      if (entryByKey.has(key)) next.add(key);
    }

    return next.size === selectedKeys.size ? selectedKeys : next;
  }, [selectedKeys, entryByKey]);

  const activeFocusedKey =
    focusedKey !== undefined && visible.visibleTokenKeys.includes(focusedKey)
      ? focusedKey
      : visible.visibleTokenKeys[0];

  const selectedRefs = useMemo<readonly TokenRef[]>(() => {
    const refs: TokenRef[] = [];

    for (const entry of entries) {
      if (activeSelectedKeys.has(entry.key)) refs.push(entry.ref);
    }

    return refs;
  }, [entries, activeSelectedKeys]);

  function rowElement(key: string | undefined) {
    return key === undefined
      ? undefined
      : (panelRef.current?.querySelector<HTMLElement>(
          '[data-token-key="' + CSS.escape(key) + '"]',
        ) ?? undefined);
  }

  function focusElement(element: HTMLElement | null | undefined) {
    (element ?? panelRef.current)?.focus({ preventScroll: true });
  }

  function scrollRowIntoView(key: string) {
    const container = scrollRef.current;

    if (container === null) return;
    const rowIndex = visible.rows.findIndex((row) => row.key === key);

    if (rowIndex === -1) return;
    const top = rowIndex * themeRowHeight;
    const bottom = top + themeRowHeight;

    if (top < container.scrollTop) {
      container.scrollTop = top;
      setScrollTop(top);
    } else if (bottom > container.scrollTop + container.clientHeight) {
      const nextTop = Math.max(0, bottom - container.clientHeight);
      container.scrollTop = nextTop;
      setScrollTop(nextTop);
    }
  }

  // Keep the focus inside the panel. On the page, the same keys would change the canvas layers.
  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;

    if (pending !== undefined && pending.after !== visible.rows) {
      const target = rowElement(pending.key);

      // The search can hide a new row. Showing it later must not take the focus.
      if (entryByKey.has(pending.key)) pendingFocusRef.current = undefined;

      if (target !== undefined) {
        scrollRowIntoView(pending.key);
        focusElement(target);
      }
    }

    const lost = document.activeElement === null || document.activeElement === document.body;

    if (!lost || !focusInsideRef.current) return;
    const keys = visible.visibleTokenKeys;

    focusElement(
      rowElement(focusedKey) ??
        rowElement(keys[Math.min(focusedIndexRef.current, keys.length - 1)]),
    );
  });

  // Close and save the editing window with the panel it belongs to.
  useEffect(() => {
    if (!shown || readOnly) saveOpenEdit();
  }, [shown, readOnly]);

  function handlePanelBlur(event: FocusEvent<HTMLElement>) {
    const { target, currentTarget } = event;

    // A removed row has lost the focus without anybody choosing another place for it.
    queueMicrotask(() => {
      if (target.isConnected && !currentTarget.contains(document.activeElement))
        focusInsideRef.current = false;
    });
  }

  function focusRow(key: string) {
    setFocusedKey(key);
    pendingFocusRef.current = { key };
    const target = rowElement(key);

    if (target !== undefined) scrollRowIntoView(key);
    // The panel holds the focus until the row exists.
    focusElement(target);
  }

  function selectCreatedRefs(refs: readonly TokenRef[]) {
    const [first] = refs;

    if (first === undefined) return;
    const keys = refs.map(tokenKey);
    const key = tokenKey(first);
    setSelectedKeys(new Set(keys));
    setAnchorKey(key);

    const groups = new Set<TokenGroupKey>(
      refs.map((ref) => (ref.family === "theme" ? ref.kind : ref.family)),
    );

    setCollapsedGroups((current) => new Set([...current].filter((group) => !groups.has(group))));
    focusRow(key);
  }

  /** A window with an invalid edit stays open. Bring the person back to it. */
  function returnToOpenEdit(): boolean {
    if (popover === undefined) return false;
    popoverRef.current?.querySelector("input")?.focus({ preventScroll: true });

    return true;
  }

  function closePopover(returnFocus: boolean) {
    setPopover(undefined);

    if (!returnFocus) return;
    const draft = popover?.draft;
    const key = draft?.mode === "edit" ? tokenKey(refOfEditDraft(draft)) : activeFocusedKey;

    if (key !== undefined && visible.visibleTokenKeys.includes(key)) focusRow(key);
    else focusElement(rowElement(activeFocusedKey));
  }

  function anchorBesideElement(element: Element | null): PopoverAnchor {
    const panelRect = panelRef.current?.getBoundingClientRect();
    const rowRect = element?.getBoundingClientRect();

    return {
      x: (panelRect?.right ?? rowRect?.right ?? 240) + 8,
      y: rowRect?.top ?? (panelRect?.top ?? 80) + 40,
    };
  }

  function openCreatePopover(kind: MenuTokenKind, fromAnchor?: MenuAnchor) {
    if (readOnly || returnToOpenEdit()) return;
    const panelRect = panelRef.current?.getBoundingClientRect();

    const anchor: PopoverAnchor = {
      x: (panelRect?.right ?? fromAnchor?.x ?? 240) + 8,
      y: fromAnchor?.y ?? (panelRect?.top ?? 80) + 36,
    };

    popoverSeqRef.current += 1;
    setPopover({ id: popoverSeqRef.current, draft: createDraft(kind), anchor });
  }

  function openEditPopover(entry: TokenEntry, element: Element | null) {
    if (readOnly || returnToOpenEdit()) return;
    const draft = draftFromRef(design, entry.ref, activeMode);

    if (draft === undefined) return;
    popoverSeqRef.current += 1;
    setPopover({ id: popoverSeqRef.current, draft, anchor: anchorBesideElement(element) });
  }

  function toggleGroup(groupKey: TokenGroupKey) {
    setCollapsedGroups((current) => {
      const next = new Set(current);

      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);

      return next;
    });
  }

  function runMove(direction: TokenMoveDirection) {
    if (readOnly || isFiltering || selectedRefs.length === 0) return;

    // Follow the row to its new place.
    if (session.reorderTokens(selectedRefs, direction) && activeFocusedKey !== undefined)
      pendingFocusRef.current = { key: activeFocusedKey, after: visible.rows };
  }

  /** Select the row that takes the place of the removed ones, and continue there. */
  function continueAfterRemoval() {
    const index = visible.visibleTokenKeys.findIndex((key) => key === activeFocusedKey);
    const remaining = visible.visibleTokenKeys.filter((key) => !activeSelectedKeys.has(key));
    const next = remaining[Math.min(Math.max(0, index), remaining.length - 1)];
    setSelectedKeys(new Set(next === undefined ? [] : [next]));
    setAnchorKey(next);

    if (next === undefined) {
      setFocusedKey(undefined);
      focusElement(undefined);
    } else focusRow(next);
  }

  function runDelete() {
    if (readOnly || selectedRefs.length === 0) return;
    session.deleteTokens(selectedRefs);
    continueAfterRemoval();
  }

  function runDuplicate() {
    if (readOnly || selectedRefs.length === 0) return;
    const created = session.duplicateTokens(selectedRefs);
    selectCreatedRefs(created);
  }

  function runSelectAll() {
    if (visible.visibleTokenKeys.length === 0) return;
    setSelectedKeys(new Set(visible.visibleTokenKeys));
    setAnchorKey(visible.visibleTokenKeys[0]);

    if (activeFocusedKey === undefined && visible.visibleTokenKeys[0] !== undefined) {
      setFocusedKey(visible.visibleTokenKeys[0]);
    }
  }

  function runCopyFromMenu() {
    if (selectedRefs.length === 0) return;
    void session.copyTokensCss(selectedRefs, modeId);
  }

  function runCutFromMenu() {
    if (readOnly || selectedRefs.length === 0) return;

    void (async () => {
      if (await session.cutTokensCss(selectedRefs, modeId)) continueAfterRemoval();
    })();
  }

  function runPasteFromMenu() {
    if (readOnly) return;

    void (async () => {
      const created = await session.pasteTokensFromClipboard();

      if (created.length > 0) selectCreatedRefs(created);
    })();
  }

  function runPasteOverFromMenu() {
    if (readOnly || selectedRefs.length === 0) return;
    void session.pasteOverTokensFromClipboard(selectedRefs, modeId);
  }

  function handleRowClick(entry: TokenEntry, event: MouseEvent<HTMLButtonElement>) {
    if (returnToOpenEdit()) return;
    const multi = event.metaKey || event.ctrlKey;

    if (event.shiftKey) {
      event.preventDefault();
      const range = selectRange(visible.visibleTokenKeys, anchorKey ?? activeFocusedKey, entry.key);
      setSelectedKeys(range);
      setFocusedKey(entry.key);
      event.currentTarget.focus({ preventScroll: true });

      return;
    }

    if (multi) {
      event.preventDefault();
      const next = new Set(activeSelectedKeys);

      if (next.has(entry.key)) next.delete(entry.key);
      else next.add(entry.key);
      setSelectedKeys(next);
      setAnchorKey(entry.key);
      setFocusedKey(entry.key);
      event.currentTarget.focus({ preventScroll: true });

      return;
    }

    setSelectedKeys(new Set([entry.key]));
    setAnchorKey(entry.key);
    setFocusedKey(entry.key);
    event.currentTarget.focus({ preventScroll: true });

    if (!readOnly) openEditPopover(entry, event.currentTarget);
  }

  function handleRowContextMenu(entry: TokenEntry, event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();

    if (!activeSelectedKeys.has(entry.key)) {
      setSelectedKeys(new Set([entry.key]));
      setAnchorKey(entry.key);
    }

    setFocusedKey(entry.key);
    event.currentTarget.focus({ preventScroll: true });
    setContextMenu({ anchor: { x: event.clientX, y: event.clientY } });
  }

  function handlePanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const { target } = event;

    if (target instanceof HTMLInputElement) return;
    handleListKey(event);

    // Backspace, arrows, digits and the like belong to the selected layers everywhere else.
    if (!event.defaultPrevented) stopLayerKeys(event);
  }

  function handleListKey(event: KeyboardEvent<HTMLDivElement>) {
    const { target } = event;

    const onRow =
      target === panelRef.current ||
      (target instanceof Element && target.closest("[data-token-key]") !== null);

    const onHeading = target instanceof Element && target.closest("[data-token-group]") !== null;

    if (!onRow && !onHeading) return;
    const command = event.metaKey || event.ctrlKey;
    const key = event.key;
    const lower = key.toLowerCase();

    // Navigation inside the visible list. Headings take part in it, but nothing else.
    if (key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End") {
      event.preventDefault();
      event.stopPropagation();
      const keys = visible.visibleTokenKeys;

      if (keys.length === 0) return;
      const currentIndex = activeFocusedKey === undefined ? -1 : keys.indexOf(activeFocusedKey);
      let nextIndex = 0;

      switch (key) {
        case "Home":
          nextIndex = 0;
          break;
        case "End":
          nextIndex = keys.length - 1;
          break;
        case "ArrowDown":
          nextIndex = Math.min(keys.length - 1, currentIndex + 1);
          break;
        case "ArrowUp":
          nextIndex = Math.max(0, currentIndex <= 0 ? 0 : currentIndex - 1);
          break;
      }

      const targetKey = keys[nextIndex];

      if (targetKey === undefined) return;

      if (event.shiftKey) {
        const base = anchorKey ?? activeFocusedKey ?? targetKey;
        setAnchorKey(base);
        setSelectedKeys(selectRange(keys, base, targetKey));
      } else {
        setSelectedKeys(new Set([targetKey]));
        setAnchorKey(targetKey);
      }

      focusRow(targetKey);

      return;
    }

    if (command && !event.altKey && !event.shiftKey && lower === "a") {
      event.preventDefault();
      event.stopPropagation();
      runSelectAll();

      return;
    }

    if (!onRow) return;

    if (key === "Enter" && !command && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();

      if (readOnly || activeFocusedKey === undefined) return;
      const entry = entryByKey.get(activeFocusedKey);

      if (entry === undefined) return;

      scrollRowIntoView(activeFocusedKey);
      openEditPopover(entry, rowElement(activeFocusedKey) ?? null);

      return;
    }

    if (command && !event.altKey && !event.shiftKey && lower === "d") {
      event.preventDefault();
      event.stopPropagation();
      runDuplicate();

      return;
    }

    if (command && event.shiftKey && !event.altKey && lower === "v") {
      event.preventDefault();
      event.stopPropagation();
      runPasteOverFromMenu();

      return;
    }

    if (
      command &&
      !event.altKey &&
      !event.shiftKey &&
      (key === "[" || event.code === "BracketLeft")
    ) {
      event.preventDefault();
      event.stopPropagation();
      runMove("up");

      return;
    }

    if (
      command &&
      !event.altKey &&
      !event.shiftKey &&
      (key === "]" || event.code === "BracketRight")
    ) {
      event.preventDefault();
      event.stopPropagation();
      runMove("down");

      return;
    }

    if (
      !command &&
      !event.altKey &&
      !event.shiftKey &&
      (key === "[" || event.code === "BracketLeft")
    ) {
      event.preventDefault();
      event.stopPropagation();
      runMove("first");

      return;
    }

    if (
      !command &&
      !event.altKey &&
      !event.shiftKey &&
      (key === "]" || event.code === "BracketRight")
    ) {
      event.preventDefault();
      event.stopPropagation();
      runMove("last");

      return;
    }

    if ((key === "Backspace" || key === "Delete") && !command && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      runDelete();
    }
  }

  function handleCopy(event: ClipboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    event.stopPropagation();

    if (selectedRefs.length === 0) return;
    const css = formatTokensCss(design, selectedRefs, modeId);

    if (css === "") return;
    event.clipboardData.setData("text/plain", css);
    session.reportNotice("Copied " + tokenCount(selectedRefs.length));
  }

  function handleCut(event: ClipboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    event.stopPropagation();

    if (readOnly || selectedRefs.length === 0) return;

    if (!session.cutTokensTo(event.clipboardData, selectedRefs, modeId)) return;
    runDelete();
    session.reportNotice("Cut " + tokenCount(selectedRefs.length));
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    event.stopPropagation();

    if (readOnly) return;
    const text = event.clipboardData.getData("text/plain");

    if (text === "") return;

    if (text.startsWith(themeClipboardMarker)) {
      session.pasteThemeText(text);

      return;
    }

    const created = session.pasteCssTokensText(text);

    if (created.length > 0) selectCreatedRefs(created);
  }

  const kindGroups = tokenKindGroups.map((group) =>
    group.items.map((item) => ({
      id: item.kind,
      label: item.label,
      detail: item.prefix,
      run: () => openCreatePopover(item.kind, addMenu?.anchor),
    })),
  );

  const starterGroup: readonly MenuItem[] = isEmpty
    ? []
    : [
        {
          id: "starter",
          label: "Use starter theme",
          run: () => {
            session.applyStarterTheme();
          },
        },
      ];

  const canUp = !readOnly && !isFiltering && canMoveSelection(entries, activeSelectedKeys, "up");

  const canDown =
    !readOnly && !isFiltering && canMoveSelection(entries, activeSelectedKeys, "down");

  const canFirst =
    !readOnly && !isFiltering && canMoveSelection(entries, activeSelectedKeys, "first");

  const canLast =
    !readOnly && !isFiltering && canMoveSelection(entries, activeSelectedKeys, "last");

  const hasSelection = selectedRefs.length > 0;

  const contextMenuGroups: readonly (readonly MenuItem[])[] = [
    [
      {
        id: "cut",
        label: "Cut",
        shortcut: modLabel("X"),
        ariaShortcut: modAria("X"),
        disabled: readOnly || !hasSelection,
        run: runCutFromMenu,
      },
      {
        id: "copy",
        label: "Copy",
        shortcut: modLabel("C"),
        ariaShortcut: modAria("C"),
        disabled: !hasSelection,
        run: runCopyFromMenu,
      },
      {
        id: "paste",
        label: "Paste",
        shortcut: modLabel("V"),
        ariaShortcut: modAria("V"),
        disabled: readOnly,
        run: runPasteFromMenu,
      },
      {
        id: "paste-over",
        label: "Paste over",
        shortcut: modShiftLabel("V"),
        ariaShortcut: modShiftAria("V"),
        disabled: readOnly || !hasSelection,
        run: runPasteOverFromMenu,
      },
    ],
    [
      {
        id: "duplicate",
        label: "Duplicate",
        shortcut: modLabel("D"),
        ariaShortcut: modAria("D"),
        disabled: readOnly || !hasSelection,
        run: runDuplicate,
      },
      {
        id: "select-all",
        label: "Select all",
        shortcut: modLabel("A"),
        ariaShortcut: modAria("A"),
        disabled: visible.visibleTokenKeys.length === 0,
        run: runSelectAll,
      },
    ],
    [
      {
        id: "move-up",
        label: "Move up",
        shortcut: modLabel("["),
        ariaShortcut: modAria("["),
        disabled: !canUp,
        run: () => runMove("up"),
      },
      {
        id: "move-down",
        label: "Move down",
        shortcut: modLabel("]"),
        ariaShortcut: modAria("]"),
        disabled: !canDown,
        run: () => runMove("down"),
      },
      {
        id: "move-first",
        label: "Move first",
        shortcut: "[",
        ariaShortcut: "[",
        disabled: !canFirst,
        run: () => runMove("first"),
      },
      {
        id: "move-last",
        label: "Move last",
        shortcut: "]",
        ariaShortcut: "]",
        disabled: !canLast,
        run: () => runMove("last"),
      },
    ],
    [
      {
        id: "delete",
        label: "Delete",
        shortcut: isMac ? "⌫" : "Backspace",
        ariaShortcut: "Backspace",
        danger: true,
        disabled: readOnly || !hasSelection,
        run: runDelete,
      },
    ],
  ];

  const windowSlice = visibleRowWindow(visible.rows.length, scrollTop, viewportHeight);

  const focusedRowIndex = visible.rows.findIndex((row) => row.key === activeFocusedKey);

  // The focused row stays in the list while it is scrolled away, so that it keeps the focus.
  const renderedRows = visible.rows
    .map((row, index) => ({ row, index }))
    .filter(
      ({ index }) =>
        (index >= windowSlice.start && index < windowSlice.end) || index === focusedRowIndex,
    );

  const list = (
    <div
      ref={panelRef}
      role="toolbar"
      aria-orientation="vertical"
      aria-label="Theme tokens"
      tabIndex={-1}
      className="theme-tokens-panel"
      onKeyDown={handlePanelKeyDown}
      onCopy={handleCopy}
      onCut={handleCut}
      onPaste={handlePaste}
      onFocus={() => {
        focusInsideRef.current = true;
      }}
      onBlur={handlePanelBlur}
    >
      <div className="theme-tokens-header">
        {searchOpen ? (
          <div className="theme-tokens-search-inline">
            <Search aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              aria-label="Filter tokens"
              placeholder="Search tokens…"
              value={query}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setQuery("");
                  setSearchOpen(false);
                } else if (event.key === "ArrowDown" && visible.visibleTokenKeys[0] !== undefined) {
                  event.preventDefault();
                  const first = visible.visibleTokenKeys[0];
                  setSelectedKeys(new Set([first]));
                  setAnchorKey(first);
                  focusRow(first);
                }
              }}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setScrollTop(0);

                if (scrollRef.current !== null) scrollRef.current.scrollTop = 0;
              }}
            />
            {isFiltering ? (
              <span className="theme-search-matches" data-testid="token-count">
                {String(visible.matchCount) + " / " + String(totalCount)}
              </span>
            ) : null}
            <button
              type="button"
              aria-label={query !== "" ? "Clear search" : "Close search"}
              title={query !== "" ? "Clear search" : "Close search"}
              onClick={() => {
                if (query !== "") {
                  setQuery("");
                  searchInputRef.current?.focus();
                } else {
                  setSearchOpen(false);
                }
              }}
            >
              <X />
            </button>
          </div>
        ) : (
          <>
            <span className="theme-token-count-label" data-testid="token-count">
              {formatTokenCountLabel(totalCount)}
            </span>
            <button
              type="button"
              className="fill-toggle"
              title="Search tokens"
              aria-label="Search tokens"
              onClick={() => {
                setSearchOpen(true);
                queueMicrotask(() => searchInputRef.current?.focus());
              }}
            >
              <Search />
            </button>
          </>
        )}
        {readOnly ? null : (
          <MenuButton
            className="fill-toggle"
            label="Add token"
            expanded={addMenu?.from === "add"}
            open={(anchor) => setAddMenu({ from: "add", anchor })}
          >
            <Plus />
          </MenuButton>
        )}
      </div>

      {isEmpty ? (
        <div className="left-empty theme-empty">
          <Palette aria-hidden="true" />
          <h2>Theme tokens</h2>
          <p>
            {readOnly
              ? "This file has no theme tokens yet."
              : "Create tokens to get started, or explore the starter theme."}
          </p>
          {readOnly ? null : (
            <div className="theme-empty-actions">
              <MenuButton
                className="left-action"
                label="Create token"
                expanded={addMenu?.from === "create"}
                open={(anchor) => setAddMenu({ from: "create", anchor })}
              >
                Create token
              </MenuButton>
              <button
                type="button"
                className="left-action-secondary"
                onClick={() => session.applyStarterTheme()}
              >
                Use starter theme
              </button>
            </div>
          )}
        </div>
      ) : isFiltering && visible.matchCount === 0 ? (
        <div className="theme-search-empty">
          <p>No matches found</p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              searchInputRef.current?.focus();
            }}
          >
            Clear search
          </button>
        </div>
      ) : (
        <div
          ref={scrollRef}
          className="theme-token-scroll"
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        >
          <div
            className="theme-token-spacer"
            style={{ height: visible.rows.length * themeRowHeight }}
          >
            {renderedRows.map(({ row, index }) => {
              const top = index * themeRowHeight;

              if (row.rowKind === "group") {
                return (
                  <button
                    key={row.key}
                    type="button"
                    className="theme-group-row"
                    style={{ top }}
                    aria-expanded={!row.collapsed}
                    data-token-group={row.groupKey}
                    onClick={() => toggleGroup(row.groupKey)}
                  >
                    {row.collapsed ? (
                      <ChevronRight aria-hidden="true" />
                    ) : (
                      <ChevronDown aria-hidden="true" />
                    )}
                    <span className="theme-group-label">{row.label}</span>
                    <span className="theme-group-count">{row.count}</span>
                  </button>
                );
              }

              const { entry } = row;
              const selected = activeSelectedKeys.has(entry.key);
              const isTabStop = activeFocusedKey === entry.key;

              return (
                <button
                  key={entry.key}
                  type="button"
                  tabIndex={isTabStop ? 0 : -1}
                  aria-pressed={selected}
                  data-selected={selected ? "true" : undefined}
                  data-token-key={entry.key}
                  data-token-kind={entry.groupKey}
                  className="theme-token-row"
                  style={{ top }}
                  title={
                    entry.aliasName !== undefined
                      ? entry.name + " (alias of " + entry.aliasName + ")"
                      : entry.name
                  }
                  onClick={(event) => handleRowClick(entry, event)}
                  onContextMenu={(event) => handleRowContextMenu(entry, event)}
                  onFocus={() => {
                    focusedIndexRef.current = visible.visibleTokenKeys.indexOf(entry.key);
                    setFocusedKey(entry.key);
                  }}
                >
                  {entry.swatchColor !== undefined ? (
                    <i className="theme-token-swatch" style={{ background: entry.swatchColor }} />
                  ) : entry.swatchOpacity !== undefined ? (
                    <i className="theme-token-swatch theme-token-swatch-opacity">
                      <span style={{ opacity: entry.swatchOpacity }} />
                    </i>
                  ) : (
                    <span className="theme-token-badge" aria-hidden="true">
                      {entry.badge}
                    </span>
                  )}
                  <span className="theme-token-name">{entry.name}</span>
                  {entry.displayValue !== "" ? (
                    <small className="theme-token-value">{entry.displayValue}</small>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      {list}
      {popover === undefined ? null : (
        <ThemeTokenPopover
          key={popover.id}
          design={design}
          initialDraft={popover.draft}
          anchor={popover.anchor}
          googleFontsEnabled={googleFontsEnabled}
          ref={popoverRef}
          onClose={closePopover}
          onCreated={(ref) => selectCreatedRefs([ref])}
          onDuplicated={(ref) => selectCreatedRefs([ref])}
        />
      )}

      {addMenu === undefined ? null : (
        <Menu
          label="Token kinds"
          groups={[...kindGroups, starterGroup]}
          anchor={addMenu.anchor}
          close={() => setAddMenu(undefined)}
          passKey={() => false}
        />
      )}

      {contextMenu === undefined ? null : (
        <Menu
          label="Token actions"
          groups={contextMenuGroups}
          anchor={contextMenu.anchor}
          close={() => setContextMenu(undefined)}
          passKey={() => false}
        />
      )}
    </>
  );
}
