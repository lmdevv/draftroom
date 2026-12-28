import "./shortcut-panel.css";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import {
  commandGroups,
  listedShortcuts,
  matchCommand,
  searchShortcuts,
  shortcutLabel,
} from "./commands.ts";
import { isMac } from "./editor-menus.tsx";
import { needsEnterKey, useFloatingWindow } from "./floating-window.ts";

/** A floating list of every shortcut. The canvas stays usable while it is open. */
export function ShortcutPanel({ close }: { readonly close: () => void }) {
  const [query, setQuery] = useState("");
  const panel = useRef<HTMLElement>(null);
  const floating = useFloatingWindow({ panelRef: panel });
  const search = useRef<HTMLInputElement>(null);
  const found = searchShortcuts(listedShortcuts, query, isMac);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const toggles = matchCommand(event, ({ id }) => id === "shortcuts")?.available === true;

    // The canvas uses the same keys, and would change its selection.
    if (toggles || !(event.ctrlKey || event.metaKey || event.altKey)) event.stopPropagation();

    const closesOnEnter =
      event.key === "Enter" &&
      query === "" &&
      !event.repeat &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing &&
      (event.target === search.current || !needsEnterKey(event.target));

    if (event.key !== "Escape" && !toggles && !closesOnEnter) return;
    event.preventDefault();
    close();
  });

  useEffect(() => {
    const element = panel.current;

    function press(event: KeyboardEvent) {
      onKeyDown(event);
    }

    element?.addEventListener("keydown", press);

    return () => element?.removeEventListener("keydown", press);
  }, []);

  useEffect(() => {
    const returnTo = document.activeElement;
    search.current?.focus();

    return () => {
      if (returnTo instanceof HTMLElement && document.activeElement === document.body)
        returnTo.focus({ preventScroll: true });
    };
  }, []);

  return (
    <section
      ref={panel}
      tabIndex={-1}
      className="shortcut-panel"
      aria-label="Keyboard shortcuts"
      style={floating.style}
    >
      <div
        className="shortcut-title"
        data-dragging={floating.dragging || undefined}
        {...floating.handleProps}
      >
        <h2>Keyboard shortcuts</h2>
        <button type="button" aria-label="Close keyboard shortcuts" onClick={close}>
          <X />
        </button>
      </div>
      <label className="field shortcut-search">
        <Search aria-hidden="true" size={14} />
        <input
          ref={search}
          type="search"
          aria-label="Search shortcuts"
          placeholder="Search shortcuts"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </label>
      <div className="shortcut-groups">
        {found.length === 0 ? <output>No shortcuts match “{query}”.</output> : null}
        {commandGroups.map((group) => {
          const rows = found.filter((item) => item.group === group);

          return rows.length === 0 ? null : (
            <section key={group} aria-label={group}>
              <h3>{group}</h3>
              <dl>
                {rows.map((item) => (
                  <div key={item.id} className="shortcut-row" data-shortcut={item.id}>
                    <dt>{item.label}</dt>
                    <dd>
                      <kbd>{shortcutLabel(item, isMac)}</kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          );
        })}
      </div>
    </section>
  );
}
