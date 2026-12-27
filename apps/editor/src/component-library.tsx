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
import { createPortal } from "react-dom";
import { Hexagon, Search, X } from "lucide-react";
import { LayerId, type Camera, type DesignFile, type Layer, type Point } from "@draftroom/core";
import { nextArtboardX } from "./artboard.ts";
import {
  centeredPlacement,
  listComponents,
  resolveComponentDrop,
  type ComponentDropTarget,
  type ComponentEntry,
} from "./component-drop.ts";
import { indexScene, type Scene } from "./geometry.ts";
import { Menu, type MenuAnchor } from "./menu.tsx";
import { renderTree } from "./render-tree.tsx";
import { session } from "./session.ts";

function sameLayers(a: readonly Layer[], b: readonly Layer[]): boolean {
  if (a === b) return true;

  if (a.length !== b.length) return false;

  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }

  return true;
}

type ThumbnailProps = {
  readonly branch: readonly Layer[];
};

const ComponentThumbnail = memo(
  function ComponentThumbnail({ branch }: ThumbnailProps) {
    const main = branch[0];

    const scene = useMemo(() => {
      if (main === undefined) return undefined;

      const prefix = "preview/" + main.id + "/";
      const remap = (id: LayerId) => LayerId.make(prefix + id);

      const layers: Layer[] = branch.map((node, index) =>
        index === 0
          ? {
              ...node,
              id: remap(node.id),
              parent: null,
              x: 0,
              y: 0,
              rotation: 0,
              hidden: false,
            }
          : {
              ...node,
              id: remap(node.id),
              parent: node.parent === null ? null : remap(node.parent),
            },
      );

      return indexScene({
        version: 1,
        name: main.name,
        layers,
      });
    }, [branch, main]);

    if (main === undefined || scene === undefined) {
      return <Hexagon aria-hidden="true" className="component-thumb-fallback" />;
    }

    const width = Math.max(1, main.width);
    const height = Math.max(1, main.height);

    return (
      <svg
        aria-hidden="true"
        className="component-thumb-svg"
        width="100%"
        height="100%"
        viewBox={[0, 0, width, height].join(" ")}
        preserveAspectRatio="xMidYMid meet"
      >
        <foreignObject width={width} height={height}>
          <div style={{ position: "relative", width, height }}>
            {renderTree(scene, null, null, null)}
          </div>
        </foreignObject>
      </svg>
    );
  },
  (prev, next) => sameLayers(prev.branch, next.branch),
);

function RenameField({
  value,
  commit,
  cancel,
}: {
  readonly value: string;
  readonly commit: (next: string) => void;
  readonly cancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);

  function finish(save: boolean) {
    if (done.current) return;
    done.current = true;

    if (!save) {
      cancel();

      return;
    }

    const next = (input.current?.value ?? "").trim();

    if (next === "" || next === value) cancel();
    else commit(next);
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
          finish(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(false);
        }
      }}
      onBlur={() => finish(true)}
    />
  );
}

type DragSession = {
  readonly entry: ComponentEntry;
  readonly start: Point;
  readonly pointer: Point;
  readonly active: boolean;
};

type ComponentRowProps = {
  readonly entry: ComponentEntry;
  readonly readOnly: boolean;
  readonly renaming: boolean;
  readonly onPlace: (main: Layer) => void;
  readonly onPointerDown: (
    entry: ComponentEntry,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  readonly onContextMenu: (entry: ComponentEntry, anchor: MenuAnchor) => void;
  readonly onStartRename: (id: LayerId) => void;
  readonly onCommitRename: (id: LayerId, name: string) => void;
  readonly onCancelRename: () => void;
  readonly suppressClickRef: { current: boolean };
};

const ComponentRow = memo(function ComponentRow({
  entry,
  readOnly,
  renaming,
  onPlace,
  onPointerDown,
  onContextMenu,
  onStartRename,
  onCommitRename,
  onCancelRename,
  suppressClickRef,
}: ComponentRowProps) {
  const { main } = entry;
  const deferredBranch = useDeferredValue(entry.branch);

  if (renaming) {
    return (
      <li className="component-row-item" data-component-row={main.id}>
        <div className="component-row component-row-editing">
          <span className="component-thumb" aria-hidden="true">
            <ComponentThumbnail branch={deferredBranch} />
          </span>
          <RenameField
            value={main.name}
            commit={(name) => onCommitRename(main.id, name)}
            cancel={onCancelRename}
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
        onPointerDown={(event) => {
          if (!readOnly && event.button === 0) onPointerDown(entry, event);
        }}
        onClick={() => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;

            return;
          }

          if (!readOnly) onPlace(main);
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
        <span className="component-thumb" aria-hidden="true">
          <ComponentThumbnail branch={deferredBranch} />
        </span>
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
  const searchInput = useRef<HTMLInputElement>(null);
  const suppressClick = useRef(false);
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

  function placeCentered(main: Layer) {
    if (readOnly) return;

    const viewport =
      stage.current === null
        ? null
        : { width: stage.current.clientWidth, height: stage.current.clientHeight };

    const at = centeredPlacement(viewport, camera, main, nextArtboardX(scene.byId.values()));
    const id = LayerId.make(crypto.randomUUID());

    const message = session.component({
      kind: "instantiate",
      id,
      source: main.id,
      parent: null,
      x: at.x,
      y: at.y,
    });

    onError(message);

    if (message === undefined) selectLayer(id);
  }

  function resolveStageDrop(source: Layer, client: Point): ComponentDropTarget | null {
    const stageElement = stage.current?.querySelector<HTMLElement>(".stage") ?? null;

    if (stageElement === null) return null;
    const liveScene = indexScene(session.get().sheet, stageElement);

    return resolveComponentDrop(stageElement, liveScene, camera, source, client, snapPixels);
  }

  const handlePointerMove = useEffectEvent((event: PointerEvent) => {
    if (drag === null) return;
    const point = { x: event.clientX, y: event.clientY };

    if (!drag.active && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < 4) return;
    setDrag((current) => (current === null ? null : { ...current, pointer: point, active: true }));
    onDropPreview(resolveStageDrop(drag.entry.main, point));
  });

  const handlePointerUp = useEffectEvent((event: PointerEvent) => {
    if (drag === null) return;
    const wasActive = drag.active;
    const source = drag.entry.main;
    setDrag(null);
    onDropPreview(null);

    if (!wasActive) return;
    suppressClick.current = true;
    setTimeout(() => {
      suppressClick.current = false;
    }, 0);
    const drop = resolveStageDrop(source, { x: event.clientX, y: event.clientY });

    if (drop === null) return;
    const id = LayerId.make(crypto.randomUUID());

    const message = session.component({
      kind: "instantiate",
      id,
      source: source.id,
      parent: drop.parent,
      x: drop.x,
      y: drop.y,
      before: drop.before,
    });

    onError(message);

    if (message === undefined) selectLayer(id);
  });

  const handleDragKey = useEffectEvent((event: KeyboardEvent) => {
    if (drag !== null && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDrag(null);
      onDropPreview(null);
    }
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

    function onKey(event: KeyboardEvent) {
      handleDragKey(event);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey, true);

    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [dragging]);

  function startDrag(entry: ComponentEntry, event: ReactPointerEvent<HTMLButtonElement>) {
    suppressClick.current = false;

    setDrag({
      entry,
      start: { x: event.clientX, y: event.clientY },
      pointer: { x: event.clientX, y: event.clientY },
      active: false,
    });
  }

  function commitRename(id: LayerId, name: string) {
    setRenamingId(null);
    const message = session.component({ kind: "rename", id, name });
    onError(message);
  }

  function deleteComponent(id: LayerId) {
    const message = session.component({ kind: "demote", id });
    onError(message);
  }

  return (
    <div className="component-library">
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
              onPlace={placeCentered}
              onPointerDown={startDrag}
              onContextMenu={(target, anchor) => setRowMenu({ entry: target, anchor })}
              onStartRename={setRenamingId}
              onCommitRename={commitRename}
              onCancelRename={() => setRenamingId(null)}
              suppressClickRef={suppressClick}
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
                <ComponentThumbnail branch={drag.entry.branch} />
              </span>
              <span className="component-row-name">{drag.entry.main.name}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
