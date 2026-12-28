import "./shader-menu.css";
import { useEffect, useEffectEvent, useId, useRef, useState, type ReactElement } from "react";
import { Sparkles, X } from "lucide-react";
import { shaderGroupLabels, shaderGroups, shaderRegistry, type ShaderKind } from "@draftroom/core";
import { needsEnterKey, useFloatingWindow } from "./floating-window.ts";
import { shaderThumbs } from "./shader-thumbs.ts";

/** Commands that the editor or the browser would run on the page behind the gallery. */
const pageCommands = new Set(["a", "c", "d", "s", "v", "x", "z"]);

const fieldCommands = new Set(["d", "s"]);

/** The tile that an arrow key leads to. Up and down keep to the column that is on screen. */
function neighbor(tiles: readonly HTMLElement[], from: number, key: string) {
  const current = tiles[from];

  if (current === undefined) return undefined;

  if (key === "ArrowLeft") return tiles[from - 1];

  if (key === "ArrowRight") return tiles[from + 1];
  const box = current.getBoundingClientRect();
  const down = key === "ArrowDown";
  const candidates = down ? tiles.slice(from + 1) : tiles.slice(0, from).toReversed();
  const beyond = candidates.map((tile) => ({ tile, box: tile.getBoundingClientRect() }));

  // The next row starts at the first tile that lies wholly above or below this one.
  const next = beyond.find((item) =>
    down ? item.box.top >= box.bottom : item.box.bottom <= box.top,
  );

  const row = beyond.filter((item) => Math.abs(item.box.top - (next?.box.top ?? NaN)) < 1);
  const distance = (item: (typeof beyond)[number]) => Math.abs(item.box.left - box.left);

  return row.toSorted((left, right) => distance(left) - distance(right))[0]?.tile;
}

/**
 * Grouped shader library menu opened with S or the toolbar button. While it is open it takes every
 * key, so nothing that is pressed here changes the canvas behind it.
 */
export function ShaderMenu({
  onSelect,
  onClose,
}: {
  readonly onSelect: (kind: ShaderKind) => void;
  readonly onClose: () => void;
}): ReactElement {
  const id = useId();
  const [query, setQuery] = useState("");
  /** The one tile that Tab reaches. */
  const [current, setCurrent] = useState<ShaderKind | null>(null);
  const containerRef = useRef<HTMLDialogElement>(null);
  const floating = useFloatingWindow({ panelRef: containerRef });
  const searchRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const normalized = query.trim().toLowerCase();

  const grouped = shaderGroups.flatMap((group) => {
    const items = shaderRegistry.filter(
      (entry) =>
        entry.group === group &&
        (normalized === "" ||
          entry.label.toLowerCase().includes(normalized) ||
          entry.kind.includes(normalized)),
    );

    return items.length > 0 ? [{ group, label: shaderGroupLabels[group], items }] : [];
  });

  const kinds = grouped.flatMap(({ items }) => items.map((entry) => entry.kind));
  const reachable = current !== null && kinds.includes(current) ? current : kinds[0];

  function leave() {
    onClose();
    document.querySelector<HTMLElement>("[data-shader-trigger]")?.focus();
  }

  const press = useEffectEvent((event: KeyboardEvent) => {
    event.stopPropagation();

    if (event.isComposing) return;
    const { key, target } = event;
    const searching = target === searchRef.current;

    if (event.ctrlKey || event.metaKey || event.altKey) {
      const commands = searching ? fieldCommands : pageCommands;

      if (commands.has(key.toLowerCase())) event.preventDefault();

      return;
    }

    const tiles = [
      ...(containerRef.current?.querySelectorAll<HTMLElement>("[data-shader-option]") ?? []),
    ];

    const index = tiles.findIndex((tile) => tile === target);

    const move = (to: HTMLElement | null | undefined) => {
      event.preventDefault();
      to?.focus();
    };

    switch (key) {
      case "Escape":
        event.preventDefault();
        leave();
        break;
      case "Enter": {
        const [only] = kinds;

        if (searching) {
          event.preventDefault();

          if (only !== undefined && kinds.length === 1) onSelect(only);
        } else if (!event.repeat && !needsEnterKey(target)) {
          event.preventDefault();

          if (query === "") leave();
          else searchRef.current?.focus();
        }

        break;
      }

      case "Tab": {
        // The window holds the focus: search, one tile, close button and around again.
        const reach = tiles.find((tile) => tile.dataset.shaderOption === reachable);
        const stops = [closeRef.current, searchRef.current, reach].filter((stop) => stop != null);
        const at = index >= 0 ? stops.length - 1 : stops.findIndex((stop) => stop === target);
        const step = event.shiftKey ? -1 : 1;
        move(stops[(Math.max(at, 0) + step + stops.length) % stops.length]);
        break;
      }

      case "Home":
      case "End":
        if (index >= 0) move(key === "Home" ? tiles[0] : tiles.at(-1));
        break;
      case "ArrowLeft":
      case "ArrowRight":
        if (index >= 0) move(neighbor(tiles, index, key));
        break;
      case "ArrowDown":
        move(index >= 0 ? neighbor(tiles, index, key) : tiles[0]);
        break;
      case "ArrowUp":
        if (index >= 0) move(neighbor(tiles, index, key) ?? searchRef.current);
        else if (searching) event.preventDefault();
        break;
    }
  });

  const pressOutside = useEffectEvent((event: PointerEvent) => {
    const { target } = event;

    if (!(target instanceof Element) || containerRef.current?.contains(target) === true) return;

    if (target.closest("[data-shader-trigger]") === null) onClose();
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => press(event);
    const onPointer = (event: PointerEvent) => pressOutside(event);
    searchRef.current?.focus();
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);

    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  return (
    <dialog
      ref={containerRef}
      open
      tabIndex={-1}
      className="shader-menu"
      aria-label="Shader library"
      data-shader-menu="true"
      style={floating.style}
    >
      <div
        className="shader-menu-head"
        data-dragging={floating.dragging || undefined}
        {...floating.handleProps}
      >
        <h2>
          <Sparkles aria-hidden="true" />
          Shaders
        </h2>
        <button
          ref={closeRef}
          type="button"
          aria-label="Close shader menu"
          title="Close (Esc)"
          onClick={leave}
        >
          <X aria-hidden="true" />
        </button>
      </div>
      <div className="shader-menu-search">
        <input
          ref={searchRef}
          type="search"
          aria-label="Search shaders"
          placeholder="Filter shaders…"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </div>
      <div className="shader-menu-body">
        {grouped.length === 0 ? (
          <p className="shader-menu-empty">No shaders match “{query}”.</p>
        ) : (
          grouped.map(({ group, label, items }) => {
            const headingId = id + "-" + group;

            return (
              <section key={group} className="shader-menu-group" aria-labelledby={headingId}>
                <h3 id={headingId} className="shader-menu-group-title">
                  {label}
                </h3>
                <ul className="shader-menu-list">
                  {items.map((entry) => (
                    <li key={entry.kind}>
                      <button
                        type="button"
                        className="shader-menu-item"
                        data-shader-option={entry.kind}
                        tabIndex={entry.kind === reachable ? 0 : -1}
                        onFocus={() => setCurrent(entry.kind)}
                        onClick={() => onSelect(entry.kind)}
                      >
                        <img
                          className="shader-menu-thumb"
                          src={shaderThumbs[entry.kind]}
                          alt=""
                          width={128}
                          height={96}
                          loading="eager"
                          decoding="async"
                        />
                        <span>{entry.label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </dialog>
  );
}
