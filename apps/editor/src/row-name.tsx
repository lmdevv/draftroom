import { useLayoutEffect, useRef, useState } from "react";
import type { Layer, LayerId } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { update } from "./inspector-fields.tsx";

/**
 * Visible rows whose layers can be renamed, in top-to-bottom tree order. Folded and blocked
 * branches are left out, and so are the parts of an instance, which are named in the component.
 */
export function visibleEditableRows(
  scene: Scene,
  folded: ReadonlySet<LayerId>,
): readonly LayerId[] {
  const rows: LayerId[] = [];

  function walk(parent: LayerId | null, ancestorBlocked: boolean) {
    for (const layer of scene.children.get(parent) ?? []) {
      const blocked = ancestorBlocked || layer.locked || layer.hidden;

      if (!blocked && layer.sourceNodeId === undefined) rows.push(layer.id);

      if (!folded.has(layer.id)) walk(layer.id, blocked);
    }
  }

  walk(null, false);

  return rows;
}

/** Next or previous visible editable row to rename with Tab or Shift+Tab, or null if none. */
export function nextRenameTarget(
  scene: Scene,
  folded: ReadonlySet<LayerId>,
  current: LayerId,
  step: 1 | -1,
): LayerId | null {
  const rows = visibleEditableRows(scene, folded);

  if (rows.length <= 1) return null;
  const index = rows.indexOf(current);

  if (index < 0) return null;

  return rows[(index + step + rows.length) % rows.length] ?? null;
}

/**
 * A row is as wide as the whole list, so a field that fills it would scroll the list sideways. In a
 * deep row the field has the least width from the styles, and the list scrolls until it is there.
 */
function fitBesideButtons(input: HTMLInputElement) {
  const panel = input.closest(".left-panel")?.getBoundingClientRect();
  const buttons = input.closest(".row")?.querySelector(".row-actions")?.getBoundingClientRect();

  if (panel === undefined || buttons === undefined) return;
  const space = buttons.left - Math.max(input.getBoundingClientRect().left, panel.left);
  input.style.maxWidth = String(Math.max(0, space)) + "px";
  input.style.scrollMarginRight = String(panel.right - buttons.left) + "px";
}

/**
 * Inline layer rename field inside the layer list. Enter, Escape and blur all keep the typed name
 * (falling back to the old name when empty), and Tab / Shift+Tab advances to the adjacent visible
 * editable row without changing the selection.
 */
export function RowName({
  layer,
  onType,
  onStep,
  onFinish,
}: {
  readonly layer: Layer;
  /** The name when the field opened and the text in it, at the start and after every change. */
  readonly onType: (id: LayerId, opened: string, typed: string) => void;
  readonly onStep: (step: 1 | -1) => void;
  readonly onFinish: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const handledRef = useRef(false);
  const [opened] = useState(layer.name);
  const { id } = layer;

  useLayoutEffect(() => {
    const input = inputRef.current;

    if (input === null) return undefined;
    onType(id, opened, input.value);
    fitBesideButtons(input);
    input.scrollIntoView({ block: "nearest" });
    input.focus({ preventScroll: true });
    input.select();

    const panel = input.closest(".left-panel");

    if (panel === null) return undefined;
    const observer = new ResizeObserver(() => fitBesideButtons(input));
    observer.observe(panel);

    return () => observer.disconnect();
  }, [id, onType, opened]);

  function commit(raw: string) {
    const name = raw.trim();

    // Someone else may have renamed the layer since. A field that was not edited keeps their name.
    if (raw === opened || name === opened || name === "" || name === layer.name) return;
    update(layer.id, { name });
  }

  return (
    <input
      ref={inputRef}
      type="text"
      className="row-name-input"
      aria-label="Rename layer"
      defaultValue={opened}
      onChange={(event) => onType(id, opened, event.currentTarget.value)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();

        if (event.nativeEvent.isComposing) return;

        if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();

          if (handledRef.current) return;
          handledRef.current = true;
          commit(event.currentTarget.value);
          onFinish();

          return;
        }

        if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();

          if (handledRef.current) return;
          handledRef.current = true;
          commit(event.currentTarget.value);
          onStep(event.shiftKey ? -1 : 1);
        }
      }}
      onBlur={(event) => {
        if (handledRef.current) return;
        handledRef.current = true;
        commit(event.currentTarget.value);
        onFinish();
      }}
    />
  );
}
