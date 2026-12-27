import "./component-library.css";
import {
  memo,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { Hexagon, Search, X } from "lucide-react";
import {
  LayerId,
  type Camera,
  type ComponentId,
  type DesignFile,
  type Layer,
  type Point,
} from "@draftroom/core";
import { nextArtboardX } from "./artboard.ts";
import {
  centeredPlacement,
  componentsWithin,
  listComponents,
  planInsideSelection,
  resolveComponentDrop,
  visibleCanvas,
  type ComponentDropTarget,
  type ComponentEntry,
} from "./component-drop.ts";
import { ComponentPicture } from "./component-picture.tsx";
import { shortcutLabel } from "./commands.ts";
import { isMac } from "./editor-menus.tsx";
import { indexScene, type Scene } from "./geometry.ts";
import { Menu, type MenuAnchor } from "./menu.tsx";
import { session } from "./session.ts";

function RenameField({
  value,
  commit,
  cancel,
}: {
  readonly value: string;
  /** `byKey` tells whether the keyboard ended the rename, instead of a click somewhere else. */
  readonly commit: (next: string, byKey: boolean) => void;
  readonly cancel: (byKey: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);

  function finish(save: boolean, byKey: boolean) {
    if (done.current) return;
    done.current = true;

    const next = (input.current?.value ?? "").trim();

    if (!save || next === "" || next === value) cancel(byKey);
    else commit(next, byKey);
  }

  return (
    <input
      ref={input}
      type="text"
      className="component-rename-input"
      aria-label="Component name"
      defaultValue={value}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;

        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          finish(true, true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(false, true);
        }
      }}
      onBlur={() => finish(true, false)}
    />
  );
}

type DragSession = {
  readonly entry: ComponentEntry;
  readonly pointerId: number;
  /** Components that the dragged one draws, which therefore cannot contain it. */
  readonly within: ReadonlySet<ComponentId>;
  readonly start: Point;
  readonly pointer: Point;
  readonly active: boolean;
};

type ComponentRowProps = {
  readonly entry: ComponentEntry;
  readonly readOnly: boolean;
  readonly renaming: boolean;
  /** Pictures are drawn only while the list is on screen. */
  readonly drawn: boolean;
  readonly onPlace: (main: Layer) => void;
  readonly onPlaceInside: (main: Layer) => void;
  readonly onPointerDown: (
    entry: ComponentEntry,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  readonly onContextMenu: (entry: ComponentEntry, anchor: MenuAnchor) => void;
  readonly onStartRename: (id: LayerId) => void;
  readonly onCommitRename: (id: LayerId, name: string, byKey: boolean) => void;
  readonly onCancelRename: (id: LayerId, byKey: boolean) => void;
  /** The last press became a drag. The browser clicks the row when it is released there. */
  readonly endedDragRef: { readonly current: boolean };
};

const ComponentRow = memo(function ComponentRow({
  entry,
  readOnly,
  renaming,
  drawn,
  onPlace,
  onPlaceInside,
  onPointerDown,
  onContextMenu,
  onStartRename,
  onCommitRename,
  onCancelRename,
  endedDragRef,
}: ComponentRowProps) {
  const { main } = entry;
  const deferred = useDeferredValue(entry);

  const picture = (
    <span className="component-thumb" aria-hidden="true">
      {drawn ? (
        <ComponentPicture branch={deferred.branch} surroundings={deferred.surroundings} />
      ) : null}
    </span>
  );

  if (renaming) {
    return (
      <li className="component-row-item" data-component-row={main.id}>
        <div className="component-row component-row-editing">
          {picture}
          <RenameField
            value={main.name}
            commit={(name, byKey) => onCommitRename(main.id, name, byKey)}
            cancel={(byKey) => onCancelRename(main.id, byKey)}
          />
        </div>
      </li>
    );
  }

  return (
    <li className="component-row-item" data-component-row={main.id}>
      <button
        type="button"
        className="component-row"
        data-component-id={main.componentId}
        data-component-layer={main.id}
        title={main.name}
        aria-keyshortcuts={readOnly ? undefined : "Shift+Enter F2"}
        onPointerDown={(event) => {
          if (!readOnly && event.button === 0) onPointerDown(entry, event);
        }}
        onClick={(event) => {
          // The keyboard clicks without a pointer, and `detail` is 0 then.
          const endsDrag = event.detail > 0 && endedDragRef.current;

          if (!readOnly && !endsDrag) onPlace(main);
        }}
        onContextMenu={(event) => {
          if (readOnly) return;
          event.preventDefault();
          onContextMenu(entry, { x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.stopPropagation();

            if (readOnly) event.preventDefault();
            else if (event.key === "Enter" && event.shiftKey) {
              event.preventDefault();

              if (!event.repeat) onPlaceInside(main);
            }
          } else if (event.key === "F2" && !readOnly) {
            event.preventDefault();
            event.stopPropagation();
            onStartRename(main.id);
          } else if (
            (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) &&
            !readOnly
          ) {
            event.preventDefault();
            event.stopPropagation();
            const box = event.currentTarget.getBoundingClientRect();
            onContextMenu(entry, { x: box.left + 24, y: box.bottom });
          }
        }}
      >
        {picture}
        <span className="component-row-name">{main.name}</span>
      </button>
    </li>
  );
});

function countLabel(count: number): string {
  if (count === 0) return "No components";

  return count === 1 ? "1 component" : String(count) + " components";
}

/**
 * File-wide list of components with 40x40 previews, search, one-click insertion,
 * drag-to-canvas placement (including frames and stacks), and inline rename/delete.
 */
export function ComponentLibrary({
  design,
  scene,
  selected,
  shown,
  camera,
  stage,
  snapPixels,
  readOnly,
  selectLayer,
  onDropPreview,
  onError,
}: {
  readonly design: DesignFile;
  readonly scene: Scene;
  /** The only selected layer. */
  readonly selected: Layer | undefined;
  /** Whether the list is on screen. */
  readonly shown: boolean;
  readonly camera: Camera;
  readonly stage: { readonly current: HTMLElement | null };
  readonly snapPixels: boolean;
  readonly readOnly: boolean;
  readonly selectLayer: (id: LayerId) => void;
  readonly onDropPreview: (target: ComponentDropTarget | null) => void;
  readonly onError: (message: string | undefined) => void;
}): ReactNode {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [renamingId, setRenamingId] = useState<LayerId | null>(null);

  const [rowMenu, setRowMenu] = useState<{
    readonly entry: ComponentEntry;
    readonly anchor: MenuAnchor;
  } | null>(null);

  const [drag, setDrag] = useState<DragSession | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const endedDrag = useRef(false);
  const entries = useMemo(() => listComponents(design), [design]);
  const normalized = query.trim().toLowerCase();

  const visible = useMemo(
    () =>
      normalized === ""
        ? entries
        : entries.filter((entry) => entry.main.name.toLowerCase().includes(normalized)),
    [entries, normalized],
  );

  useLayoutEffect(() => {
    if (searchOpen) searchInput.current?.focus({ preventScroll: true });
  }, [searchOpen]);

  /** Keep the keyboard in the list. The canvas would take the next key otherwise. */
  function focusRow(id: LayerId | undefined) {
    const rows = [...(root.current?.querySelectorAll<HTMLElement>("[data-component-layer]") ?? [])];
    const row = rows.find((item) => item.dataset.componentLayer === id) ?? rows[0];
    const next = row ?? root.current?.querySelector<HTMLElement>(".components-search-toggle");
    next?.focus({ preventScroll: row === undefined });
  }

  function add(main: Layer, at: Pick<ComponentDropTarget, "parent" | "x" | "y" | "before">) {
    const id = LayerId.make(crypto.randomUUID());

    const message = session.component({
      kind: "instantiate",
      id,
      source: main.id,
      parent: at.parent,
      x: at.x,
      y: at.y,
      before: at.before,
    });

    onError(message);

    if (message === undefined) selectLayer(id);
  }

  function placeCentered(main: Layer) {
    if (readOnly) return;
    const canvas = stage.current?.getBoundingClientRect();
    const panel = root.current?.closest(".left")?.getBoundingClientRect();
    const viewport = canvas === undefined ? null : visibleCanvas(canvas, panel);
    const at = centeredPlacement(viewport, camera, main, nextArtboardX(scene.byId.values()));

    add(main, { parent: null, ...at, before: null });
  }

  function placeInside(main: Layer) {
    if (readOnly) return;
    const element = stage.current?.querySelector<HTMLElement>(".stage") ?? undefined;
    const { design: current, sheet } = session.get();

    const at =
      selected === undefined
        ? undefined
        : planInsideSelection(
            indexScene(sheet, element),
            main,
            componentsWithin(current, main),
            selected.id,
          );

    if (at === undefined) onError("Select a frame that can hold this component.");
    else add(main, at);
  }

  function resolveStageDrop({ entry, within }: DragSession, client: Point) {
    const stageElement = stage.current?.querySelector<HTMLElement>(".stage") ?? null;

    if (stageElement === null) return null;
    const liveScene = indexScene(session.get().sheet, stageElement);

    return resolveComponentDrop(
      stageElement,
      liveScene,
      camera,
      entry.main,
      within,
      client,
      snapPixels,
    );
  }

  function endDrag() {
    endedDrag.current = true;
    setDrag(null);
    onDropPreview(null);
  }

  const handlePointerMove = useEffectEvent((event: PointerEvent) => {
    if (drag === null || event.pointerId !== drag.pointerId) return;

    // The button was released where the page could not see it.
    if ((event.buttons & 1) === 0) {
      endDrag();

      return;
    }

    const point = { x: event.clientX, y: event.clientY };

    if (!drag.active && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < 4) return;
    setDrag((current) => (current === null ? null : { ...current, pointer: point, active: true }));
    onDropPreview(resolveStageDrop(drag, point));
  });

  const handlePointerUp = useEffectEvent((event: PointerEvent) => {
    if (drag === null || event.pointerId !== drag.pointerId) return;

    if (!drag.active) {
      setDrag(null);

      return;
    }

    endDrag();
    const drop = resolveStageDrop(drag, { x: event.clientX, y: event.clientY });

    if (drop !== null) add(drag.entry.main, drop);
  });

  const handlePointerCancel = useEffectEvent((event: PointerEvent) => {
    if (event.pointerId === drag?.pointerId) endDrag();
  });

  const handleDragKey = useEffectEvent((event: KeyboardEvent) => {
    if (drag === null || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    endDrag();
  });

  const dragging = drag !== null;

  useEffect(() => {
    if (!dragging) return undefined;

    function onMove(event: PointerEvent) {
      handlePointerMove(event);
    }

    function onUp(event: PointerEvent) {
      handlePointerUp(event);
    }

    function onCancel(event: PointerEvent) {
      handlePointerCancel(event);
    }

    function onKey(event: KeyboardEvent) {
      handleDragKey(event);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);

    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [dragging]);

  function startDrag(entry: ComponentEntry, event: ReactPointerEvent<HTMLButtonElement>) {
    endedDrag.current = false;

    setDrag({
      entry,
      pointerId: event.pointerId,
      within: componentsWithin(session.get().design, entry.main),
      start: { x: event.clientX, y: event.clientY },
      pointer: { x: event.clientX, y: event.clientY },
      active: false,
    });
  }

  function commitRename(id: LayerId, name: string, byKey: boolean) {
    flushSync(() => {
      setRenamingId(null);
      onError(session.component({ kind: "rename", id, name }));
    });

    if (byKey) focusRow(id);
  }

  function cancelRename(id: LayerId, byKey: boolean) {
    flushSync(() => setRenamingId(null));

    if (byKey) focusRow(id);
  }

  function deleteComponent(id: LayerId) {
    const at = visible.findIndex((entry) => entry.main.id === id);
    const next = visible[at + 1] ?? visible[at - 1];
    const message = session.component({ kind: "demote", id });
    flushSync(() => onError(message));
    focusRow(message === undefined ? next?.main.id : id);
  }

  return (
    <div ref={root} className="component-library">
      <div className="components-header">
        <span className="components-count">{countLabel(entries.length)}</span>
        <button
          type="button"
          className="components-search-toggle"
          aria-label="Search components"
          aria-expanded={searchOpen}
          title="Search components"
          onClick={() => {
            setSearchOpen((open) => {
              if (open) setQuery("");

              return !open;
            });
          }}
        >
          <Search aria-hidden="true" />
        </button>
      </div>
      {searchOpen ? (
        <div className="components-search">
          <input
            ref={searchInput}
            type="search"
            aria-label="Filter components"
            placeholder="Search components"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setQuery("");
                setSearchOpen(false);
              }
            }}
          />
          {query !== "" ? (
            <button
              type="button"
              className="components-search-clear"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                searchInput.current?.focus();
              }}
            >
              <X aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
      {entries.length === 0 ? (
        <div className="components-empty">
          <Hexagon aria-hidden="true" />
          <h2>Components</h2>
          <p>Select a frame and create a component to reuse it across this file.</p>
        </div>
      ) : visible.length === 0 ? (
        <p className="components-no-match">No matching components</p>
      ) : (
        <ul className="component-list" aria-label="Components list">
          {visible.map((entry) => (
            <ComponentRow
              key={entry.main.id}
              entry={entry}
              readOnly={readOnly}
              renaming={!readOnly && renamingId === entry.main.id}
              drawn={shown}
              onPlace={placeCentered}
              onPlaceInside={placeInside}
              onPointerDown={startDrag}
              onContextMenu={(target, anchor) => setRowMenu({ entry: target, anchor })}
              onStartRename={setRenamingId}
              onCommitRename={commitRename}
              onCancelRename={cancelRename}
              endedDragRef={endedDrag}
            />
          ))}
        </ul>
      )}
      {rowMenu === null ? null : (
        <Menu
          label="Component menu"
          anchor={rowMenu.anchor}
          close={() => setRowMenu(null)}
          passKey={() => false}
          groups={[
            [
              {
                id: "add-to-frame",
                label: "Add to selected frame",
                shortcut: shortcutLabel({ keys: ["Shift+Enter"] }, isMac),
                ariaShortcut: "Shift+Enter",
                run: () => placeInside(rowMenu.entry.main),
              },
            ],
            [
              {
                id: "rename-component",
                label: "Rename",
                shortcut: "F2",
                ariaShortcut: "F2",
                run: () => setRenamingId(rowMenu.entry.main.id),
              },
              {
                id: "delete-component",
                label: "Delete",
                run: () => deleteComponent(rowMenu.entry.main.id),
              },
            ],
          ]}
        />
      )}
      {drag?.active === true
        ? createPortal(
            <div
              className="component-drag-ghost"
              data-testid="component-drag-ghost"
              style={{ left: drag.pointer.x + 12, top: drag.pointer.y + 12 }}
            >
              <span className="component-thumb" aria-hidden="true">
                <ComponentPicture
                  branch={drag.entry.branch}
                  surroundings={drag.entry.surroundings}
                />
              </span>
              <span className="component-row-name">{drag.entry.main.name}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
