import "./shader-menu.css";
import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { Sparkles, X } from "lucide-react";
import { shaderGroupLabels, shaderGroups, shaderRegistry, type ShaderKind } from "@draftroom/core";
import { shaderThumbs } from "./shader-thumbs.ts";

/** Grouped shader library menu opened with S or the toolbar button. */
export function ShaderMenu({
  onSelect,
  onClose,
}: {
  readonly onSelect: (kind: ShaderKind) => void;
  readonly onClose: () => void;
}): ReactElement {
  const id = useId();
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();

    function handlePointerDown(event: PointerEvent) {
      const container = containerRef.current;

      if (container !== null && event.target instanceof Node && !container.contains(event.target)) {
        const trigger =
          event.target instanceof Element ? event.target.closest("[data-shader-trigger]") : null;

        if (trigger === null) onClose();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [onClose]);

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

  return (
    <dialog
      ref={containerRef}
      open
      className="shader-menu"
      aria-label="Shader library"
      data-shader-menu="true"
    >
      <div className="shader-menu-head">
        <h2>
          <Sparkles aria-hidden="true" />
          Shaders
        </h2>
        <button type="button" aria-label="Close shader menu" title="Close (Esc)" onClick={onClose}>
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
