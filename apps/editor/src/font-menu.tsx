import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { Effect } from "effect";
import { ChevronDown, RefreshCw, Search, Star } from "lucide-react";
import type { LocalFamily, Typography, TypographyToken, TypographyTokenId } from "@draftroom/core";
import { hasBrowserLocalFontAccess } from "./browser-local-fonts.ts";
import { desktopKey } from "./desktop-access.ts";
import { ReloadLocalFonts } from "./desktop-bridge.ts";
import { loadGoogleFontCatalog, type GoogleFontCatalog } from "./google-fonts-catalog.ts";
import { loadGooglePreview } from "./google-fonts-loader.ts";
import { useFontFavourites } from "./font-favourites.ts";
import {
  buildFontMenuRows,
  fontFamilyLabel,
  fontMenuEmptyHint,
  fontMenuRowHeight,
  fontMenuViewportHeight,
  moveActiveRow,
  visibleFontWindow,
  type FontMenuRow,
} from "./font-menu-model.ts";
import { cssFontFamily } from "./typography.ts";
import "./font-menu.css";

type FontMenuProps = {
  readonly value: Typography["family"] | undefined;
  readonly tokens?: readonly TypographyToken[];
  readonly activeTokenId?: TypographyTokenId;
  readonly onSelectToken?: (id: TypographyTokenId) => void;
  readonly fileFamilies: readonly Typography["family"][];
  readonly localFamilies: readonly (typeof LocalFamily.Type)[];
  readonly googleFontsEnabled: boolean;
  readonly onChange: (family: Typography["family"]) => void;
};

const POPOVER_WIDTH = 264;

const VIEWPORT_MARGIN = 8;

const emptyTokens: readonly TypographyToken[] = [];

/** Virtualised, keyboard-accessible font combobox with offline Google catalog search and lazy previews. */
export function FontMenu({
  value,
  tokens = emptyTokens,
  activeTokenId,
  onSelectToken,
  fileFamilies,
  localFamilies,
  googleFontsEnabled,
  onChange,
}: FontMenuProps) {
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const reloadLocalFonts = useContext(ReloadLocalFonts);
  const { favourites, isFavourite, toggleFavourite } = useFontFavourites();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [scrollTop, setScrollTop] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [catalog, setCatalog] = useState<GoogleFontCatalog | null>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const [reloadingFonts, setReloadingFonts] = useState(false);
  const [reloadStatus, setReloadStatus] = useState<string | null>(null);

  const emptyHint = fontMenuEmptyHint({
    isDesktop: desktopKey !== undefined,
    hasLocalFontAccess: hasBrowserLocalFontAccess(),
  });

  const localSet = useMemo(() => new Set<string>(localFamilies), [localFamilies]);
  const isMissingLocal = value?.startsWith("local:") === true && !localSet.has(value);

  const displayLabel =
    value === undefined ? "–" : fontFamilyLabel(value) + (isMissingLocal ? " · Missing" : "");

  const rows = useMemo(
    () =>
      buildFontMenuRows({
        query,
        tokens,
        includeTokens: onSelectToken !== undefined,
        favourites,
        fileFamilies,
        localFamilies,
        catalog,
      }),
    [query, tokens, onSelectToken, favourites, fileFamilies, localFamilies, catalog],
  );

  const windowSlice = visibleFontWindow(rows.length, scrollTop, fontMenuViewportHeight);
  const visibleRows = rows.slice(windowSlice.start, windowSlice.end);

  const resolvedActive =
    activeIndex >= 0 && activeIndex < rows.length && rows[activeIndex]?.kind !== "header"
      ? activeIndex
      : moveActiveRow(rows, -1, "first");

  const activeRow = resolvedActive >= 0 ? rows[resolvedActive] : undefined;

  useEffect(() => {
    if (!open || catalog !== null) return undefined;
    let cancelled = false;

    async function fetchCatalog() {
      const loaded = await Effect.runPromise(
        loadGoogleFontCatalog.pipe(Effect.orElseSucceed(() => null)),
      );

      if (!cancelled && loaded !== null) setCatalog(loaded);
    }

    void fetchCatalog();

    return () => {
      cancelled = true;
    };
  }, [open, catalog]);

  useLayoutEffect(() => {
    if (!open) return undefined;

    function place() {
      const trigger = triggerRef.current;

      if (trigger === null) return;
      const rect = trigger.getBoundingClientRect();

      const maxLeft = Math.max(
        VIEWPORT_MARGIN,
        window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN,
      );

      const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.right - POPOVER_WIDTH, maxLeft));

      const estimatedHeight = fontMenuViewportHeight + 72;

      const top =
        rect.bottom + 4 + estimatedHeight <= window.innerHeight - VIEWPORT_MARGIN
          ? rect.bottom + 4
          : Math.max(VIEWPORT_MARGIN, rect.top - estimatedHeight - 4);

      setPosition({ left: Math.round(left), top: Math.round(top) });
    }

    place();
    searchRef.current?.focus();
    window.addEventListener("resize", place);

    return () => window.removeEventListener("resize", place);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;

    function onPointerDown(event: PointerEvent) {
      const target = event.target;

      if (!(target instanceof Node)) return;

      if (popoverRef.current?.contains(target) === true) return;

      if (triggerRef.current?.contains(target) === true) return;
      setOpen(false);
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    }

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  // Lazily preview only visible Google font rows in their own typeface when allowed.
  useEffect(() => {
    if (!open || !googleFontsEnabled) return undefined;

    const previewFamilies: string[] = [];

    for (let index = windowSlice.start; index < windowSlice.end; index += 1) {
      const row = rows[index];

      if (row?.kind === "family" && row.previewFamily !== undefined) {
        previewFamilies.push(row.previewFamily);
      }
    }

    if (previewFamilies.length === 0) return undefined;

    const timer = window.setTimeout(() => {
      for (const family of previewFamilies) {
        loadGooglePreview(family, googleFontsEnabled, localFamilies);
      }
    }, 80);

    return () => window.clearTimeout(timer);
  }, [open, googleFontsEnabled, localFamilies, rows, windowSlice.start, windowSlice.end]);

  function openMenu() {
    setQuery("");
    setScrollTop(0);
    setActiveIndex(-1);
    setOpen(true);
  }

  function closeMenu() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function commitRow(row: FontMenuRow) {
    if (row.kind === "token") {
      onSelectToken?.(row.token.id);
      closeMenu();

      return;
    }

    if (row.kind === "family") {
      if (row.family !== value) onChange(row.family);
      closeMenu();
    }
  }

  function scrollIndexIntoView(index: number) {
    const list = listRef.current;

    if (list === null || index < 0) return;
    const top = index * fontMenuRowHeight;
    const bottom = top + fontMenuRowHeight;

    if (top < list.scrollTop) {
      list.scrollTop = top;
      setScrollTop(top);
    } else if (bottom > list.scrollTop + fontMenuViewportHeight) {
      const nextTop = bottom - fontMenuViewportHeight;
      list.scrollTop = nextTop;
      setScrollTop(nextTop);
    }
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation();

    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        const next = moveActiveRow(rows, resolvedActive, "next");
        setActiveIndex(next);
        scrollIndexIntoView(next);
        break;
      }

      case "ArrowUp": {
        event.preventDefault();
        const next = moveActiveRow(rows, resolvedActive, "prev");
        setActiveIndex(next);
        scrollIndexIntoView(next);
        break;
      }

      case "Home": {
        event.preventDefault();
        const next = moveActiveRow(rows, resolvedActive, "first");
        setActiveIndex(next);
        scrollIndexIntoView(next);
        break;
      }

      case "End": {
        event.preventDefault();
        const next = moveActiveRow(rows, resolvedActive, "last");
        setActiveIndex(next);
        scrollIndexIntoView(next);
        break;
      }

      case "Enter": {
        event.preventDefault();

        if (activeRow !== undefined) commitRow(activeRow);
        break;
      }

      case "Escape": {
        event.preventDefault();
        closeMenu();
        break;
      }
    }
  }

  return (
    <div className="font-menu">
      <button
        ref={triggerRef}
        type="button"
        className="font-menu-trigger"
        aria-label="Font family"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-value={value}
        title={value === undefined ? "Mixed" : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openMenu();
          }
        }}
      >
        <span className="font-menu-caption">Font family</span>
        <span className="font-menu-value">{displayLabel}</span>
        <ChevronDown className="font-menu-chevron" aria-hidden="true" />
      </button>

      {open
        ? createPortal(
            <dialog
              open
              ref={popoverRef}
              aria-label="Font menu"
              className="font-menu-popover"
              style={{ left: position.left, top: position.top }}
            >
              <div className="font-menu-search">
                <Search aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="text"
                  role="combobox"
                  aria-label="Search fonts"
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-autocomplete="list"
                  aria-activedescendant={
                    activeRow !== undefined ? listId + "-" + activeRow.id : undefined
                  }
                  placeholder="Search fonts…"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.currentTarget.value);
                    setReloadStatus(null);
                    setScrollTop(0);
                    setActiveIndex(-1);

                    if (listRef.current !== null) listRef.current.scrollTop = 0;
                  }}
                  onKeyDown={handleSearchKeyDown}
                />
              </div>

              <div
                ref={listRef}
                id={listId}
                role="menu"
                aria-label="Font options"
                className="font-menu-list"
                style={{ height: fontMenuViewportHeight }}
                onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
              >
                {rows.length === 0 ? (
                  <div className="font-menu-empty" data-testid="font-menu-empty">
                    <p className="font-menu-empty-title">No matching fonts</p>
                    <p className="font-menu-empty-hint">{emptyHint.message}</p>
                    {emptyHint.canReload && reloadLocalFonts !== undefined ? (
                      <button
                        type="button"
                        className="font-menu-reload"
                        disabled={reloadingFonts}
                        onClick={() => {
                          if (reloadingFonts) return;
                          setReloadingFonts(true);
                          setReloadStatus(null);

                          const runReload = async () => {
                            const result = await reloadLocalFonts();
                            setReloadingFonts(false);

                            if (!result.ok) {
                              setReloadStatus(result.reason);
                            } else {
                              setReloadStatus(
                                "Scanned " +
                                  String(result.count) +
                                  (result.count === 1 ? " local font." : " local fonts."),
                              );
                            }
                          };

                          void runReload();
                        }}
                      >
                        <RefreshCw aria-hidden="true" />
                        <span>
                          {reloadingFonts
                            ? "Reloading…"
                            : (emptyHint.buttonLabel ?? "Reload local fonts")}
                        </span>
                      </button>
                    ) : null}
                    {reloadStatus !== null ? (
                      <output className="font-menu-empty-status">{reloadStatus}</output>
                    ) : null}
                  </div>
                ) : (
                  <div
                    className="font-menu-spacer"
                    style={{ height: rows.length * fontMenuRowHeight }}
                  >
                    {visibleRows.map((row, offset) => {
                      const index = windowSlice.start + offset;
                      const top = index * fontMenuRowHeight;

                      if (row.kind === "header") {
                        return (
                          <div
                            key={row.id}
                            role="presentation"
                            className="font-menu-row font-menu-header"
                            style={{
                              height: fontMenuRowHeight,
                              transform: "translateY(" + String(top) + "px)",
                            }}
                          >
                            {row.label}
                          </div>
                        );
                      }

                      const isSelected =
                        row.kind === "token"
                          ? row.token.id === activeTokenId
                          : row.family === value;

                      const isActive = index === resolvedActive;
                      const optionId = listId + "-" + row.id;

                      if (row.kind === "token") {
                        return (
                          <div
                            key={row.id}
                            className="font-menu-row font-menu-option"
                            data-active={isActive ? "true" : undefined}
                            style={{
                              height: fontMenuRowHeight,
                              transform: "translateY(" + String(top) + "px)",
                            }}
                          >
                            <button
                              type="button"
                              id={optionId}
                              role="menuitemradio"
                              aria-checked={isSelected}
                              tabIndex={-1}
                              data-token={row.token.id}
                              className="font-menu-select"
                              onPointerMove={() => setActiveIndex(index)}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => commitRow(row)}
                            >
                              <span
                                className="font-menu-label"
                                style={{
                                  fontFamily: cssFontFamily(row.token.value.typography.family),
                                }}
                              >
                                {row.label}
                              </span>
                              <span className="font-menu-badge">{row.subtitle}</span>
                            </button>
                          </div>
                        );
                      }

                      const fav = isFavourite(row.family);

                      return (
                        <div
                          key={row.id}
                          className="font-menu-row font-menu-option"
                          data-active={isActive ? "true" : undefined}
                          style={{
                            height: fontMenuRowHeight,
                            transform: "translateY(" + String(top) + "px)",
                          }}
                        >
                          <button
                            type="button"
                            id={optionId}
                            role="menuitemradio"
                            aria-checked={isSelected}
                            tabIndex={-1}
                            data-family={row.family}
                            className="font-menu-select"
                            onPointerMove={() => setActiveIndex(index)}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => commitRow(row)}
                          >
                            <span
                              className="font-menu-label"
                              style={{ fontFamily: cssFontFamily(row.family) }}
                            >
                              {row.label}
                            </span>
                            {row.badge !== undefined ? (
                              <span className="font-menu-badge">{row.badge}</span>
                            ) : null}
                          </button>
                          <button
                            type="button"
                            tabIndex={-1}
                            className="font-menu-star"
                            aria-label={(fav ? "Remove " : "Add ") + row.label + " favourite"}
                            aria-pressed={fav}
                            onMouseDown={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                            }}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleFavourite(row.family);
                            }}
                          >
                            <Star fill={fav ? "currentColor" : "none"} aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {!googleFontsEnabled ? (
                <div className="font-menu-footer">Google Fonts disabled in preferences</div>
              ) : null}
            </dialog>,
            document.body,
          )
        : null}
    </div>
  );
}
